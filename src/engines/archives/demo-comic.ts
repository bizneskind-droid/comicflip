// Built-in 4-page demo manga/comic CBZ generator for instant offline testing.
// Uses HTML <canvas> in the browser and falls back cleanly in Node/test environments.

import JSZip from 'jszip';

export const DEMO_COMIC_FILENAME = 'ComicFlip_Demo_Issue_01.cbz';
const PAGE_W = 900;
const PAGE_H = 1350;

// Minimal valid 1x1 white PNG for headless/Node environments without Canvas 2D.
const FALLBACK_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00,
  0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xff, 0xff, 0x3f,
  0x00, 0x05, 0xfe, 0x02, 0xfe, 0xa7, 0x35, 0x81, 0x84, 0x00, 0x00, 0x00,
  0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

interface BubbleSpec {
  x: number;
  y: number;
  rx: number;
  ry: number;
  tailX?: number;
  tailY?: number;
  lines: string[];
  fontSize?: number;
}

function drawScreentone(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  spacing: number,
  radius: number,
  color: string,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = color;
  for (let py = y; py < y + h + spacing; py += spacing) {
    const offset = Math.floor((py - y) / spacing) % 2 === 0 ? 0 : spacing / 2;
    for (let px = x + offset; px < x + w + spacing; px += spacing) {
      ctx.beginPath();
      ctx.arc(px, py, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawSpeedLines(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  clipX: number,
  clipY: number,
  clipW: number,
  clipH: number,
  count: number,
  innerR: number,
  outerR: number,
  color: string,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(clipX, clipY, clipW, clipH);
  ctx.clip();
  ctx.strokeStyle = color;
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + (i % 3) * 0.013;
    const r0 = innerR + (i % 5) * 18;
    ctx.lineWidth = i % 4 === 0 ? 4 : 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * r0, cy + Math.sin(angle) * r0);
    ctx.lineTo(cx + Math.cos(angle) * outerR, cy + Math.sin(angle) * outerR);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPanel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
): void {
  ctx.fillStyle = fill;
  ctx.fillRect(x, y, w, h);
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#111113';
  ctx.strokeRect(x, y, w, h);
}

function drawSpeechBubble(ctx: CanvasRenderingContext2D, b: BubbleSpec): void {
  ctx.save();
  ctx.fillStyle = '#FFFFFF';
  ctx.strokeStyle = '#111113';
  ctx.lineWidth = 5;

  if (b.tailX !== undefined && b.tailY !== undefined) {
    ctx.beginPath();
    const angle = Math.atan2(b.tailY - b.y, b.tailX - b.x);
    const sx1 = b.x + Math.cos(angle - 0.25) * (b.rx * 0.65);
    const sy1 = b.y + Math.sin(angle - 0.25) * (b.ry * 0.65);
    const sx2 = b.x + Math.cos(angle + 0.25) * (b.rx * 0.65);
    const sy2 = b.y + Math.sin(angle + 0.25) * (b.ry * 0.65);
    ctx.moveTo(sx1, sy1);
    ctx.lineTo(b.tailX, b.tailY);
    ctx.lineTo(sx2, sy2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.ellipse(b.x, b.y, b.rx, b.ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  const fontSize = b.fontSize ?? 28;
  ctx.fillStyle = '#111113';
  ctx.font = `700 ${fontSize}px system-ui, -apple-system, "Noto Sans JP", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lineH = fontSize * 1.24;
  const startY = b.y - ((b.lines.length - 1) * lineH) / 2;
  b.lines.forEach((line, i) => {
    ctx.fillText(line, b.x, startY + i * lineH);
  });
  ctx.restore();
}

function drawCaptionBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  text: string,
  dark = false,
): void {
  ctx.save();
  ctx.fillStyle = dark ? '#111113' : '#F5F3EC';
  ctx.strokeStyle = '#111113';
  ctx.lineWidth = 4;
  ctx.fillRect(x, y, w, h);
  ctx.strokeRect(x, y, w, h);
  ctx.fillStyle = dark ? '#F5F3EC' : '#111113';
  ctx.font = '700 22px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + w / 2, y + h / 2);
  ctx.restore();
}

function drawPage1Cover(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = '#F5F3EC';
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);

  drawPanel(ctx, 42, 42, PAGE_W - 84, PAGE_H - 84, '#111113');

  // Atmospheric gradient + halftone dot band
  const grad = ctx.createLinearGradient(0, 42, 0, PAGE_H - 42);
  grad.addColorStop(0, '#18181D');
  grad.addColorStop(0.58, '#2C2C34');
  grad.addColorStop(1, '#0A0A0C');
  ctx.fillStyle = grad;
  ctx.fillRect(45, 45, PAGE_W - 90, PAGE_H - 90);

  drawScreentone(ctx, 45, 620, PAGE_W - 90, 685, 16, 3.2, 'rgba(242, 240, 232, 0.14)');
  drawSpeedLines(ctx, PAGE_W / 2, 680, 45, 45, PAGE_W - 90, PAGE_H - 90, 72, 260, 900, 'rgba(242, 240, 232, 0.12)');

  // Vermilion editorial sun / signal disc
  ctx.fillStyle = '#E63B2E';
  ctx.beginPath();
  ctx.arc(PAGE_W / 2, 690, 210, 0, Math.PI * 2);
  ctx.fill();

  // Hero silhouette (tower + character cloak)
  ctx.fillStyle = '#0A0A0C';
  ctx.beginPath();
  ctx.moveTo(260, PAGE_H - 45);
  ctx.lineTo(340, 760);
  ctx.lineTo(420, 640);
  ctx.lineTo(480, 640);
  ctx.lineTo(540, 760);
  ctx.lineTo(660, PAGE_H - 45);
  ctx.closePath();
  ctx.fill();

  // Stylized visor eyes
  ctx.fillStyle = '#F5F3EC';
  ctx.fillRect(422, 680, 24, 9);
  ctx.fillRect(458, 680, 24, 9);

  // Antenna spire
  ctx.strokeStyle = '#F5F3EC';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(450, 640);
  ctx.lineTo(450, 470);
  ctx.stroke();

  // Issue masthead
  ctx.fillStyle = '#E63B2E';
  ctx.fillRect(86, 86, 178, 44);
  ctx.fillStyle = '#F5F3EC';
  ctx.font = '700 22px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('ISSUE #01', 175, 109);

  ctx.fillStyle = '#F5F3EC';
  ctx.font = '900 94px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('MIDNIGHT', 86, 224);
  ctx.fillText('SIGNAL', 86, 314);

  ctx.fillStyle = 'rgba(242, 240, 232, 0.85)';
  ctx.font = '700 32px "Noto Sans JP", system-ui, sans-serif';
  ctx.fillText('真夜中のシグナル', 90, 378);

  drawSpeechBubble(ctx, {
    x: 645,
    y: 960,
    rx: 150,
    ry: 84,
    tailX: 525,
    tailY: 855,
    lines: ['Can you hear it?', '聞こえるか？'],
    fontSize: 27,
  });

  drawCaptionBox(ctx, 86, PAGE_H - 134, 340, 48, 'COMICFLIP DEMO · 01 / 04', true);
}

function drawPage2Rooftop(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = '#F5F3EC';
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);

  // Top wide panel: skyline
  drawPanel(ctx, 42, 42, PAGE_W - 84, 520, '#FFFFFF');
  drawScreentone(ctx, 45, 45, PAGE_W - 90, 260, 14, 2.2, 'rgba(17, 17, 19, 0.16)');

  // Skyline silhouettes
  ctx.fillStyle = '#111113';
  const buildings = [
    [60, 340, 110, 220],
    [160, 290, 95, 270],
    [250, 360, 120, 200],
    [365, 260, 140, 300],
    [500, 320, 110, 240],
    [605, 275, 130, 285],
    [730, 350, 125, 210],
  ] as const;
  for (const [bx, by, bw, bh] of buildings) {
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = '#F5F3EC';
    for (let wy = by + 22; wy < by + bh - 20; wy += 28) {
      for (let wx = bx + 16; wx < bx + bw - 18; wx += 26) {
        if ((wx + wy) % 3 !== 0) ctx.fillRect(wx, wy, 10, 14);
      }
    }
    ctx.fillStyle = '#111113';
  }

  // Rain streaks
  ctx.strokeStyle = 'rgba(17, 17, 19, 0.28)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 42; i++) {
    const rx = 50 + ((i * 89) % (PAGE_W - 100));
    const ry = 50 + ((i * 53) % 440);
    ctx.beginPath();
    ctx.moveTo(rx, ry);
    ctx.lineTo(rx - 22, ry + 75);
    ctx.stroke();
  }

  drawCaptionBox(ctx, 64, 66, 290, 44, 'SECTOR 09 · 02:14 AM', true);
  drawSpeechBubble(ctx, {
    x: 660,
    y: 175,
    rx: 155,
    ry: 78,
    lines: ['The relay is alive.', '中継局が生きている。'],
    fontSize: 25,
  });

  // Bottom-left panel
  drawPanel(ctx, 42, 594, 396, 680, '#EAE6DA');
  drawScreentone(ctx, 45, 597, 390, 674, 12, 2.0, 'rgba(17, 17, 19, 0.14)');
  ctx.fillStyle = '#111113';
  ctx.beginPath();
  ctx.arc(240, 910, 110, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(130, 1000, 220, 270);
  // Highlight collar
  ctx.fillStyle = '#F5F3EC';
  ctx.beginPath();
  ctx.moveTo(190, 1000);
  ctx.lineTo(240, 1070);
  ctx.lineTo(290, 1000);
  ctx.closePath();
  ctx.fill();

  drawSpeechBubble(ctx, {
    x: 240,
    y: 715,
    rx: 152,
    ry: 82,
    tailX: 220,
    tailY: 825,
    lines: ['Wait... that', 'frequency is ours!'],
    fontSize: 26,
  });

  // Bottom-right panel
  drawPanel(ctx, 466, 594, 392, 680, '#FFFFFF');
  drawSpeedLines(ctx, 662, 950, 469, 597, 386, 674, 48, 95, 520, 'rgba(17, 17, 19, 0.25)');
  // Signal wave screen
  ctx.fillStyle = '#111113';
  ctx.fillRect(512, 850, 300, 210);
  ctx.strokeStyle = '#E63B2E';
  ctx.lineWidth = 6;
  ctx.beginPath();
  for (let i = 0; i <= 260; i += 6) {
    const px = 532 + i;
    const py = 955 + Math.sin(i * 0.09) * 52 * Math.sin(i * 0.025);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();

  drawSpeechBubble(ctx, {
    x: 662,
    y: 720,
    rx: 150,
    ry: 78,
    tailX: 660,
    tailY: 840,
    lines: ['ありえない…', 'Still broadcasting?'],
    fontSize: 26,
  });

  drawCaptionBox(ctx, 560, 1204, 276, 46, 'PAGE 02 / 04', false);
}

function drawPage3Action(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = '#F5F3EC';
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);

  // Full action burst panel
  drawPanel(ctx, 42, 42, PAGE_W - 84, 780, '#FFFFFF');
  drawSpeedLines(ctx, 450, 430, 45, 45, PAGE_W - 90, 774, 96, 150, 760, '#111113');

  // Dramatic close-up visor silhouette
  ctx.fillStyle = '#111113';
  ctx.beginPath();
  ctx.moveTo(150, 818);
  ctx.lineTo(270, 280);
  ctx.lineTo(630, 280);
  ctx.lineTo(750, 818);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#E63B2E';
  ctx.fillRect(290, 420, 320, 56);
  ctx.fillStyle = '#F5F3EC';
  ctx.fillRect(320, 438, 110, 18);
  ctx.fillRect(470, 438, 110, 18);

  // Big comic SFX
  ctx.save();
  ctx.translate(220, 180);
  ctx.rotate(-0.14);
  ctx.font = '900 84px system-ui, -apple-system, sans-serif';
  ctx.lineWidth = 10;
  ctx.strokeStyle = '#FFFFFF';
  ctx.fillStyle = '#E63B2E';
  ctx.textAlign = 'center';
  ctx.strokeText('BZZT!', 0, 0);
  ctx.fillText('BZZT!', 0, 0);
  ctx.restore();

  drawSpeechBubble(ctx, {
    x: 650,
    y: 195,
    rx: 158,
    ry: 82,
    tailX: 545,
    tailY: 325,
    lines: ['Hold the line!', '受信を止めろ！'],
    fontSize: 27,
  });

  // Lower strip panel
  drawPanel(ctx, 42, 856, PAGE_W - 84, 418, '#111113');
  drawScreentone(ctx, 45, 859, PAGE_W - 90, 412, 18, 3.6, 'rgba(242, 240, 232, 0.16)');

  // Concentric signal rings
  ctx.strokeStyle = '#F5F3EC';
  ctx.lineWidth = 4;
  for (let r = 60; r <= 300; r += 60) {
    ctx.beginPath();
    ctx.arc(450, 1065, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = '#E63B2E';
  ctx.beginPath();
  ctx.arc(450, 1065, 22, 0, Math.PI * 2);
  ctx.fill();

  drawSpeechBubble(ctx, {
    x: 245,
    y: 1000,
    rx: 162,
    ry: 78,
    lines: ['If I disconnect now,', 'we lose the signal.'],
    fontSize: 24,
  });

  drawSpeechBubble(ctx, {
    x: 658,
    y: 1125,
    rx: 152,
    ry: 76,
    lines: ['大丈夫だ。', 'Let it come through.'],
    fontSize: 24,
  });

  drawCaptionBox(ctx, 64, 1210, 240, 44, 'PAGE 03 / 04', false);
}

function drawPage4Ending(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = '#F5F3EC';
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);

  drawPanel(ctx, 42, 42, PAGE_W - 84, 920, '#0D0D11');
  drawScreentone(ctx, 45, 510, PAGE_W - 90, 449, 14, 2.5, 'rgba(242, 240, 232, 0.18)');

  // Crescent moon
  ctx.fillStyle = '#F5F3EC';
  ctx.beginPath();
  ctx.arc(650, 230, 88, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#0D0D11';
  ctx.beginPath();
  ctx.arc(686, 212, 82, 0, Math.PI * 2);
  ctx.fill();

  // Horizon bridge / silhouette
  ctx.fillStyle = '#050506';
  ctx.fillRect(45, 680, PAGE_W - 90, 279);
  ctx.fillStyle = '#F5F3EC';
  for (let x = 90; x < PAGE_W - 90; x += 68) {
    ctx.fillRect(x, 706, 22, 6);
  }

  // Two small standing silhouettes
  ctx.fillStyle = '#F5F3EC';
  ctx.beginPath();
  ctx.arc(380, 622, 18, 0, Math.PI * 2);
  ctx.arc(470, 616, 20, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#050506';
  ctx.fillRect(362, 640, 36, 54);
  ctx.fillRect(450, 636, 40, 58);

  drawSpeechBubble(ctx, {
    x: 280,
    y: 230,
    rx: 175,
    ry: 86,
    tailX: 365,
    tailY: 360,
    lines: ['Morning will be here', 'before the echo fades.'],
    fontSize: 25,
  });

  drawSpeechBubble(ctx, {
    x: 615,
    y: 470,
    rx: 156,
    ry: 78,
    tailX: 492,
    tailY: 590,
    lines: ['次のページへ。', 'See you in Issue 02.'],
    fontSize: 25,
  });

  // Final colophon bar
  drawPanel(ctx, 42, 998, PAGE_W - 84, 276, '#F5F3EC');
  ctx.fillStyle = '#111113';
  ctx.font = '900 52px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('TO BE CONTINUED...', PAGE_W / 2, 1106);

  ctx.fillStyle = '#E63B2E';
  ctx.font = '700 32px "Noto Sans JP", system-ui, sans-serif';
  ctx.fillText('つづく — 04 / 04', PAGE_W / 2, 1172);

  drawCaptionBox(ctx, 250, 1212, 400, 44, 'DEMO READY · TRY AI & UPSCALE', true);
}

const PAGE_PAINTERS: ReadonlyArray<(ctx: CanvasRenderingContext2D) => void> = [
  drawPage1Cover,
  drawPage2Rooftop,
  drawPage3Action,
  drawPage4Ending,
];

function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob((blob) => {
        if (!blob) {
          resolve(FALLBACK_PNG_BYTES);
          return;
        }
        blob
          .arrayBuffer()
          .then((buf) => resolve(new Uint8Array(buf)))
          .catch(() => resolve(FALLBACK_PNG_BYTES));
      }, 'image/png');
      return;
    }
    resolve(FALLBACK_PNG_BYTES);
  });
}

function buildComicInfoXml(locale: 'ru' | 'en'): string {
  const title = locale === 'ru' ? 'Midnight Signal (Демо)' : 'Midnight Signal (Demo)';
  const summary =
    locale === 'ru'
      ? 'Встроенный демо-комикс ComicFlip на 4 страницы для проверки режимов чтения, апскейла, поиска облачков и ИИ-перевода.'
      : 'Built-in 4-page ComicFlip demo issue for testing reading modes, upscaling, CV bubble detection, and AI translation.';
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<ComicInfo>',
    `  <Title>${title}</Title>`,
    '  <Series>Midnight Signal</Series>',
    '  <Number>1</Number>',
    `  <Summary>${summary}</Summary>`,
    '  <Writer>ComicFlip Demo</Writer>',
    '  <Year>2026</Year>',
    '  <PageCount>4</PageCount>',
    '  <LanguageISO>en</LanguageISO>',
    '  <Manga>No</Manga>',
    '</ComicInfo>',
  ].join('\n');
}

export async function createDemoComicFile(locale: 'ru' | 'en' = 'en'): Promise<File> {
  const zip = new JSZip();
  zip.file('ComicInfo.xml', buildComicInfoXml(locale));

  const hasDomCanvas =
    typeof document !== 'undefined' && typeof document.createElement === 'function';

  for (let i = 0; i < PAGE_PAINTERS.length; i++) {
    const painter = PAGE_PAINTERS[i];
    let bytes: Uint8Array = FALLBACK_PNG_BYTES;

    if (hasDomCanvas && painter) {
      const canvas = document.createElement('canvas');
      canvas.width = PAGE_W;
      canvas.height = PAGE_H;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        painter(ctx);
        bytes = await canvasToPngBytes(canvas);
      }
      canvas.width = 1;
      canvas.height = 1;
    }

    const filename = `page_${String(i + 1).padStart(2, '0')}.png`;
    zip.file(filename, bytes);
  }

  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
  return new File([blob], DEMO_COMIC_FILENAME, {
    type: 'application/vnd.comicbook+zip',
    lastModified: Date.now(),
  });
}
