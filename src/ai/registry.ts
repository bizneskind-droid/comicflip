import type { AIProviderAdapter } from '../core/types';

export class ProviderRegistry {
  private readonly adapters = new Map<string, AIProviderAdapter>();

  register(adapter: AIProviderAdapter): void {
    this.adapters.set(adapter.id, adapter);
  }

  unregister(id: string): boolean {
    return this.adapters.delete(id);
  }

  get(id: string): AIProviderAdapter | undefined {
    return this.adapters.get(id);
  }

  list(): AIProviderAdapter[] {
    return [...this.adapters.values()];
  }

  async configured(): Promise<AIProviderAdapter[]> {
    const all = this.list();
    const checks = await Promise.all(
      all.map(async (adapter) => ({ adapter, ok: await adapter.isConfigured() })),
    );
    return checks.filter((c) => c.ok).map((c) => c.adapter);
  }
}
