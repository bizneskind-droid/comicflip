import { describe, expect, it } from 'vitest';
import type { ErrorCode } from '../../src/core/errors';
import { en, errorMessage, ru, t } from '../../src/i18n';

const ALL_ERROR_CODES_MAP: Record<ErrorCode, true> = {
  ARCHIVE_UNSUPPORTED_FORMAT: true,
  ARCHIVE_TOO_LARGE: true,
  ARCHIVE_TOO_MANY_PAGES: true,
  ARCHIVE_TOO_MANY_ENTRIES: true,
  ARCHIVE_ENCRYPTED: true,
  ARCHIVE_MULTIVOLUME: true,
  ARCHIVE_CORRUPT: true,
  ARCHIVE_NO_IMAGES: true,
  PDF_ENCRYPTED: true,
  PDF_RENDER_FAILED: true,
  STORAGE_QUOTA_EXCEEDED: true,
  STORAGE_NOT_FOUND: true,
  HTTP_NETWORK_ERROR: true,
  HTTP_CORS_BLOCKED: true,
  HTTP_TIMEOUT: true,
  HTTP_STATUS_ERROR: true,
  AI_NOT_CONFIGURED: true,
  AI_RATE_LIMITED: true,
  AI_INVALID_RESPONSE: true,
  AI_OAUTH_FAILED: true,
  AI_ABORTED: true,
  UPSCALE_NO_WEBGL2: true,
  UPSCALE_NO_WEIGHTS: true,
  UPSCALE_GPU_TIMEOUT: true,
  UPSCALE_OUT_OF_BOUNDS: true,
  CV_WORKER_FAILED: true,
};

const ALL_ERROR_CODES = Object.keys(ALL_ERROR_CODES_MAP) as ErrorCode[];

function flattenKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'object' && value !== null) {
      keys.push(...flattenKeys(value as Record<string, unknown>, path));
    } else {
      keys.push(path);
    }
  }
  return keys.sort();
}

describe('i18n dictionaries', () => {
  it('keeps exact key parity between ru and en', () => {
    const ruKeys = flattenKeys(ru);
    const enKeys = flattenKeys(en);
    expect(enKeys).toEqual(ruKeys);
  });

  it('has non-empty string values for every key in both locales', () => {
    for (const key of flattenKeys(ru)) {
      expect(t('ru', key as Parameters<typeof t>[1]).trim().length).toBeGreaterThan(0);
      expect(t('en', key as Parameters<typeof t>[1]).trim().length).toBeGreaterThan(0);
    }
  });

  it('translates every ErrorCode in both ru and en', () => {
    for (const code of ALL_ERROR_CODES) {
      const ruMsg = errorMessage('ru', code);
      const enMsg = errorMessage('en', code);
      expect(ruMsg.trim().length).toBeGreaterThan(0);
      expect(enMsg.trim().length).toBeGreaterThan(0);
      expect(ruMsg).not.toBe(code);
      expect(enMsg).not.toBe(code);
    }
  });

  it('interpolates parameters cleanly', () => {
    expect(t('ru', 'library.pageProgress', { current: 12, total: 192 })).toBe('Стр. 12 / 192');
    expect(t('en', 'library.pageProgress', { current: 12, total: 192 })).toBe('Page 12 / 192');
    expect(errorMessage('en', 'HTTP_STATUS_ERROR', { status: 503 })).toBe(
      'Server returned an error (503).',
    );
  });
});
