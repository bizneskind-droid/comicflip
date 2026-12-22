// Cylindrical paper curl geometry, commit threshold math, and Canvas 2D scan-band renderer.
// Pure functions computeCurlGeometry and shouldCommitCurl have zero DOM dependencies.

export interface CurlGeometry {
  d: number;
  radius: number;
  fold: number;
  edge: number;
}

export type CurlPageSource = CanvasImageSource & {
  width: number;
  height: number;
};

/**
 * Compute cylinder geometry for a curled page of width `w` at normalized `drag`
 * (0 = flat, ~2.2 = fully turned), optional vertical `tilt`, and normalized `row` (0..1).
 */
export function computeCurlGeometry(w: number, drag: number, tilt = 0, row = 0.5): CurlGeometry {
  const d = Math.max(0, drag * w + (row - 0.5) * tilt * w);
  const radius = Math.min(w * 0.145, d * 0.25, Math.max(0, (2.2 * w - d) * 0.16));
  const fold = w - (d + Math.PI * radius) / 2;
  return { d, radius, fold, edge: 2 * fold + Math.PI * radius - w };
}

/** Decide whether a page curl gesture commits to a turn given normalized travel and velocity. */
export function shouldCommitCurl(travel: number, velocity: number): boolean {
  return travel > 0.25 || (travel > 0.06 && velocity > 0.65);
}

/**
 * Render cylindrical paper curl in scan bands. The flat portion remains stationary;
 * curved strips project by sin(theta), then the paper's back continues past the roll.
 */
export function drawPaperCurl(
  ctx: CanvasRenderingContext2D,
  front: CurlPageSource,
  behind: CurlPageSource | null,
  drag: number,
  mirror = false,
  tilt = 0,
): void {
  const W = front.width;
  const H = front.height;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#101010';
  ctx.fillRect(0, 0, W, H);
  if (behind) ctx.drawImage(behind, 0, 0, W, H);
  if (drag <= 0.004) {
    ctx.drawImage(front, 0, 0);
    return;
  }
  if (drag >= 2.15) return;

  ctx.save();
  if (mirror) {
    ctx.translate(W, 0);
    ctx.scale(-1, 1);
  }
  const { fold: f, radius: R } = computeCurlGeometry(W, drag);
  const shear = (-tilt * W) / (2 * H);

  // Keep the original art stationary on the flat side with a smooth diagonal clip.
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(f - (shear * H) / 2, 0);
  ctx.lineTo(f + (shear * H) / 2, H);
  ctx.lineTo(0, H);
  ctx.closePath();
  ctx.clip();
  if (mirror) {
    ctx.translate(W, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(front, 0, 0);
  ctx.restore();

  if (R < 0.2) {
    ctx.restore();
    return;
  }

  // Folded surfaces lean smoothly with vertical finger movement.
  ctx.transform(1, 0, shear, 1, (-shear * H) / 2, 0);

  const drawFace = (sx: number, sw: number, dx: number, dw: number, back: boolean): void => {
    if (sw <= 0 || dw <= 0.05) return;
    if (!back) {
      if (mirror) {
        ctx.save();
        ctx.translate(dx + dw, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(front, W - sx - sw, 0, sw, H, 0, 0, dw, H);
        ctx.restore();
      } else {
        ctx.drawImage(front, sx, 0, sw, H, dx, 0, dw, H);
      }
      return;
    }
    ctx.fillStyle = '#eee6d4';
    ctx.fillRect(dx, 0, dw + 0.2, H);
    ctx.save();
    ctx.globalAlpha = 0.18;
    if (mirror) {
      ctx.drawImage(front, W - sx - sw, 0, sw, H, dx, 0, dw, H);
    } else {
      ctx.translate(dx + dw, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(front, sx, 0, sw, H, 0, 0, dw, H);
    }
    ctx.restore();
  };

  const shadow = ctx.createLinearGradient(f - R * 0.3, 0, f + R * 2.7, 0);
  shadow.addColorStop(0, 'rgba(0,0,0,0)');
  shadow.addColorStop(0.23, 'rgba(0,0,0,.36)');
  shadow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = shadow;
  ctx.fillRect(f - R * 0.3, 0, R * 3, H);

  const end = f + Math.PI * R;
  const rs = Math.max(0, end);
  if (rs < W) {
    const edge = f - (W - end);
    const width = W - rs;
    drawFace(rs, width, edge, width, true);
    const grad = ctx.createLinearGradient(edge, 0, edge + Math.max(1, width), 0);
    grad.addColorStop(0, 'rgba(49,31,16,.20)');
    grad.addColorStop(0.025, 'rgba(255,255,255,.40)');
    grad.addColorStop(0.09, 'rgba(255,247,224,.13)');
    grad.addColorStop(0.65, 'rgba(255,251,238,.04)');
    grad.addColorStop(1, 'rgba(53,34,17,.12)');
    ctx.fillStyle = grad;
    ctx.fillRect(edge, 0, width, H);
  }

  const segments = 48;
  for (let i = 0; i < segments; i++) {
    const a = (i * Math.PI) / segments;
    const b = ((i + 1) * Math.PI) / segments;
    const s0 = Math.max(0, f + R * a);
    const s1 = Math.min(W, f + R * b);
    if (s1 <= s0) continue;
    const ta = (s0 - f) / R;
    const tb = (s1 - f) / R;
    const x0 = f + R * Math.sin(ta);
    const x1 = f + R * Math.sin(tb);
    drawFace(s0, s1 - s0, Math.min(x0, x1), Math.abs(x1 - x0) + 0.16, (a + b) / 2 > Math.PI / 2);
  }

  // Continuous lighting across the curled paper cylinder.
  const exposed = Math.max(0, Math.min(Math.PI, (W - f) / R));
  const roll = Math.min(R, R * Math.sin(Math.min(Math.PI / 2, exposed)));
  if (roll > 0.1) {
    const shine = ctx.createLinearGradient(f, 0, f + roll, 0);
    shine.addColorStop(0, 'rgba(0,0,0,.10)');
    shine.addColorStop(0.3, 'rgba(255,255,255,.25)');
    shine.addColorStop(0.65, 'rgba(255,255,255,.06)');
    shine.addColorStop(0.95, 'rgba(0,0,0,.29)');
    shine.addColorStop(1, 'rgba(0,0,0,.30)');
    ctx.fillStyle = shine;
    ctx.fillRect(f, 0, roll, H);
  }

  ctx.restore();
}
