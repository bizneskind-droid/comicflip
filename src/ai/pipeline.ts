import { ComicFlipError } from '../core/errors';
import type {
  AIProviderAdapter,
  NormRect,
  PageTranslationItem,
  PageTranslationResult,
  TranslationContext,
  TranslationPipelineConfig,
} from '../core/types';
import type { ProviderRegistry } from './registry';

interface QueuedTask {
  run: () => void;
  cancel: () => void;
}

export class TranslationPipeline {
  private active = 0;
  private readonly queue: QueuedTask[] = [];
  private config: TranslationPipelineConfig;

  constructor(
    private readonly registry: ProviderRegistry,
    config: TranslationPipelineConfig,
  ) {
    this.config = { ...config, maxConcurrency: Math.max(1, config.maxConcurrency || 2) };
  }

  updateConfig(config: TranslationPipelineConfig): void {
    this.config = { ...config, maxConcurrency: Math.max(1, config.maxConcurrency || 2) };
    this.drain();
  }

  getConfig(): TranslationPipelineConfig {
    return { ...this.config };
  }

  getActiveCount(): number {
    return this.active;
  }

  getQueueLength(): number {
    return this.queue.length;
  }

  private enqueue<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) {
      return Promise.reject(new ComicFlipError('AI_ABORTED', 'Task aborted before queueing'));
    }

    return new Promise<T>((resolve, reject) => {
      let started = false;
      const onAbort = () => {
        if (started) return;
        const idx = this.queue.indexOf(task);
        if (idx >= 0) this.queue.splice(idx, 1);
        reject(new ComicFlipError('AI_ABORTED', 'Task aborted while queued'));
      };

      const task: QueuedTask = {
        run: () => {
          started = true;
          signal?.removeEventListener('abort', onAbort);
          this.active++;
          fn()
            .then(resolve, reject)
            .finally(() => {
              this.active--;
              this.drain();
            });
        },
        cancel: onAbort,
      };

      signal?.addEventListener('abort', onAbort, { once: true });
      this.queue.push(task);
      this.drain();
    });
  }

  private drain(): void {
    while (this.active < this.config.maxConcurrency && this.queue.length > 0) {
      const next = this.queue.shift();
      next?.run();
    }
  }

  private requireProvider(id: string): AIProviderAdapter {
    const provider = this.registry.get(id);
    if (!provider) {
      throw new ComicFlipError('AI_NOT_CONFIGURED', `AI provider "${id}" is not registered`);
    }
    return provider;
  }

  private shouldUseTwoStep(
    vision: AIProviderAdapter,
    text?: AIProviderAdapter,
  ): boolean {
    if (this.config.mode === '1-step-vision') return false;
    if (this.config.mode === '2-step-ocr-translate') return true;
    return Boolean(
      this.config.textProviderId &&
        this.config.textModelId &&
        text &&
        vision.extractText &&
        text.translateText,
    );
  }

  async translatePage(input: {
    image: string;
    views?: Array<
      | { kind: 'tile'; rect: NormRect; image: string }
      | { kind: 'sheet'; ids: number[]; image: string }
    >;
    boxes: Array<NormRect & { id: number }>;
    context: TranslationContext;
    retry?: boolean;
    known?: PageTranslationItem[];
    signal?: AbortSignal;
  }): Promise<PageTranslationResult> {
    return this.enqueue(async () => {
      const vision = this.requireProvider(this.config.visionProviderId);
      const textProvider = this.config.textProviderId
        ? this.registry.get(this.config.textProviderId)
        : vision;
      const textModelId = this.config.textModelId || this.config.visionModelId;

      if (this.shouldUseTwoStep(vision, textProvider)) {
        if (!vision.extractText) {
          throw new ComicFlipError(
            'AI_NOT_CONFIGURED',
            `Provider "${vision.id}" does not support 2-step OCR extraction`,
          );
        }
        if (!textProvider?.translateText) {
          throw new ComicFlipError(
            'AI_NOT_CONFIGURED',
            `Text provider "${textProvider?.id ?? this.config.textProviderId}" does not support text translation`,
          );
        }
        const ocrItems = await vision.extractText({
          image: input.image,
          boxes: input.boxes,
          direction: input.context.direction,
          modelId: this.config.visionModelId,
          signal: input.signal,
        });
        return textProvider.translateText({
          items: ocrItems,
          context: input.context,
          modelId: textModelId,
          signal: input.signal,
        });
      }

      if (!vision.translatePageVision) {
        throw new ComicFlipError(
          'AI_NOT_CONFIGURED',
          `Provider "${vision.id}" does not support 1-step vision translation`,
        );
      }

      return vision.translatePageVision({
        image: input.image,
        views: input.views,
        boxes: input.boxes,
        context: input.context,
        retry: input.retry,
        known: input.known,
        modelId: this.config.visionModelId,
        signal: input.signal,
      });
    }, input.signal);
  }

  async translateCrop(input: {
    image: string;
    context: TranslationContext;
    signal?: AbortSignal;
  }): Promise<{ source: string; translation: string; uncertain: boolean }> {
    return this.enqueue(async () => {
      const vision = this.requireProvider(this.config.visionProviderId);
      if (!vision.translateCrop) {
        throw new ComicFlipError(
          'AI_NOT_CONFIGURED',
          `Provider "${vision.id}" does not support single-bubble crop translation`,
        );
      }
      return vision.translateCrop({
        image: input.image,
        context: input.context,
        modelId: this.config.visionModelId,
        signal: input.signal,
      });
    }, input.signal);
  }

  async ask(input: {
    question: string;
    image?: string;
    history?: Array<{ question: string; answer: string }>;
    context: Record<string, unknown>;
    signal?: AbortSignal;
  }): Promise<{ answer: string; uncertain: boolean }> {
    return this.enqueue(async () => {
      const useText =
        !input.image && this.config.textProviderId && this.registry.get(this.config.textProviderId);
      const provider = useText || this.requireProvider(this.config.visionProviderId);
      const modelId = useText
        ? (this.config.textModelId || this.config.visionModelId)
        : this.config.visionModelId;
      return provider.ask({
        question: input.question,
        image: input.image,
        history: input.history,
        context: input.context,
        modelId,
        signal: input.signal,
      });
    }, input.signal);
  }
}
