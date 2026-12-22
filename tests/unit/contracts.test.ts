import { describe, expect, it } from 'vitest';
import { ComicFlipError } from '../../src/core/errors';
import { ARCHIVE_LIMITS } from '../../src/core/types';

describe('core contracts', () => {
  it('exposes archive limits and typed errors', () => {
    expect(ARCHIVE_LIMITS.MAX_PAGES).toBe(600);
    const err = new ComicFlipError('ARCHIVE_ENCRYPTED', 'Encrypted archive');
    expect(err.code).toBe('ARCHIVE_ENCRYPTED');
    expect(err).toBeInstanceOf(Error);
  });
});
