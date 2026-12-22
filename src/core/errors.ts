export type ErrorCode =
  | 'ARCHIVE_UNSUPPORTED_FORMAT'
  | 'ARCHIVE_TOO_LARGE'
  | 'ARCHIVE_TOO_MANY_PAGES'
  | 'ARCHIVE_TOO_MANY_ENTRIES'
  | 'ARCHIVE_ENCRYPTED'
  | 'ARCHIVE_MULTIVOLUME'
  | 'ARCHIVE_CORRUPT'
  | 'ARCHIVE_NO_IMAGES'
  | 'PDF_ENCRYPTED'
  | 'PDF_RENDER_FAILED'
  | 'STORAGE_QUOTA_EXCEEDED'
  | 'STORAGE_NOT_FOUND'
  | 'HTTP_NETWORK_ERROR'
  | 'HTTP_CORS_BLOCKED'
  | 'HTTP_TIMEOUT'
  | 'HTTP_STATUS_ERROR'
  | 'AI_NOT_CONFIGURED'
  | 'AI_RATE_LIMITED'
  | 'AI_INVALID_RESPONSE'
  | 'AI_OAUTH_FAILED'
  | 'AI_ABORTED'
  | 'UPSCALE_NO_WEBGL2'
  | 'UPSCALE_NO_WEIGHTS'
  | 'UPSCALE_GPU_TIMEOUT'
  | 'UPSCALE_OUT_OF_BOUNDS'
  | 'CV_WORKER_FAILED';

export class ComicFlipError extends Error {
  readonly code: ErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: ErrorCode, message?: string, details?: Record<string, unknown>) {
    super(message ?? code);
    this.name = 'ComicFlipError';
    this.code = code;
    this.details = details;
  }
}
