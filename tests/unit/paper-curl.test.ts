import { describe, expect, it } from 'vitest';
import { computeCurlGeometry, shouldCommitCurl } from '../../src/engines/paper-curl';

describe('paper-curl', () => {
  it('returns flat geometry at drag=0', () => {
    const g = computeCurlGeometry(1000, 0);
    expect(g.d).toBe(0);
    expect(g.radius).toBe(0);
    expect(g.fold).toBe(1000);
    expect(g.edge).toBe(1000);
  });

  it('caps roll radius and keeps geometry finite across full drag range', () => {
    const w = 800;
    for (const drag of [0, 0.1, 0.5, 1.0, 1.5, 2.0, 2.2, 2.5]) {
      const g = computeCurlGeometry(w, drag);
      expect(Number.isFinite(g.d)).toBe(true);
      expect(Number.isFinite(g.radius)).toBe(true);
      expect(Number.isFinite(g.fold)).toBe(true);
      expect(Number.isFinite(g.edge)).toBe(true);
      expect(g.radius).toBeGreaterThanOrEqual(0);
      expect(g.radius).toBeLessThanOrEqual(w * 0.145 + 1e-6);
    }
    const mid = computeCurlGeometry(w, 1.0);
    expect(mid.radius).toBeCloseTo(w * 0.145, 5);
    const end = computeCurlGeometry(w, 2.2);
    expect(end.radius).toBe(0);
  });

  it('applies tilt differently for top and bottom rows', () => {
    const top = computeCurlGeometry(1000, 0.6, 0.2, 0);
    const bottom = computeCurlGeometry(1000, 0.6, 0.2, 1);
    expect(top.d).toBeLessThan(bottom.d);
    expect(top.fold).toBeGreaterThan(bottom.fold);
  });

  it('enforces commit travel and velocity thresholds', () => {
    expect(shouldCommitCurl(0.25, 0)).toBe(false);
    expect(shouldCommitCurl(0.251, 0)).toBe(true);
    expect(shouldCommitCurl(0.06, 0.9)).toBe(false);
    expect(shouldCommitCurl(0.061, 0.65)).toBe(false);
    expect(shouldCommitCurl(0.061, 0.651)).toBe(true);
  });
});
