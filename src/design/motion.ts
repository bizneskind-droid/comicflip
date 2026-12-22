// Single-clock GSAP motion helpers for ComicFlip v2 (DESIGN.md).
// Zero custom requestAnimationFrame loops; every helper returns a cleanup fn.

import gsap from 'gsap';

export const EASE_UNFOLD = 'expo.out';
export const EASE_SETTLE = 'power3.out';

export const DURATION = {
  fast: 0.18,
  med: 0.28,
  slow: 0.65,
} as const;

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function withContext(scope: Element | object | undefined, run: () => void): () => void {
  const ctx = gsap.context(run, scope);
  return () => ctx.revert();
}

export function animateScreenEnter(
  target: gsap.TweenTarget,
  scope?: Element | object,
): () => void {
  return withContext(scope, () => {
    if (prefersReducedMotion()) {
      gsap.set(target, { autoAlpha: 1, y: 0 });
      return;
    }
    gsap.fromTo(
      target,
      { autoAlpha: 0, y: 14 },
      {
        autoAlpha: 1,
        y: 0,
        duration: DURATION.med,
        ease: EASE_SETTLE,
        clearProps: 'transform,opacity,visibility',
      },
    );
  });
}

export function animateCoverUnfold(
  target: gsap.TweenTarget,
  scope?: Element | object,
): () => void {
  return withContext(scope, () => {
    if (prefersReducedMotion()) {
      gsap.set(target, { autoAlpha: 1, scale: 1, clipPath: 'inset(0% 0% 0% 0%)' });
      return;
    }
    gsap.fromTo(
      target,
      {
        autoAlpha: 0,
        scale: 0.96,
        clipPath: 'inset(6% 0% 6% 0%)',
      },
      {
        autoAlpha: 1,
        scale: 1,
        clipPath: 'inset(0% 0% 0% 0%)',
        duration: DURATION.slow,
        ease: EASE_UNFOLD,
        clearProps: 'transform,clipPath,opacity,visibility',
      },
    );
  });
}

export function animateStaggerPlates(
  target: gsap.TweenTarget,
  scope?: Element | object,
): () => void {
  return withContext(scope, () => {
    if (prefersReducedMotion()) {
      gsap.set(target, { autoAlpha: 1, y: 0 });
      return;
    }
    gsap.fromTo(
      target,
      { autoAlpha: 0, y: 16 },
      {
        autoAlpha: 1,
        y: 0,
        duration: DURATION.med,
        ease: EASE_SETTLE,
        stagger: { each: 0.04, from: 'start' },
        clearProps: 'transform,opacity,visibility',
      },
    );
  });
}

export interface AnimateDrawerOptions {
  open?: boolean;
  side?: 'right' | 'left' | 'bottom';
  scope?: Element | object;
}

export function animateDrawer(
  target: gsap.TweenTarget,
  options: AnimateDrawerOptions = {},
): () => void {
  const { open = true, side = 'right', scope } = options;
  return withContext(scope, () => {
    const axis = side === 'bottom' ? 'y' : 'x';
    const offset = side === 'left' ? -28 : 28;

    if (prefersReducedMotion()) {
      gsap.set(target, { autoAlpha: open ? 1 : 0, x: 0, y: 0 });
      return;
    }

    if (open) {
      gsap.fromTo(
        target,
        { autoAlpha: 0, [axis]: offset },
        {
          autoAlpha: 1,
          [axis]: 0,
          duration: DURATION.med,
          ease: EASE_SETTLE,
          clearProps: 'transform,opacity,visibility',
        },
      );
    } else {
      gsap.to(target, {
        autoAlpha: 0,
        [axis]: offset,
        duration: DURATION.fast,
        ease: EASE_SETTLE,
      });
    }
  });
}
