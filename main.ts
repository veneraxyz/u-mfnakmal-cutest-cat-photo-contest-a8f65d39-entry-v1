// Cutest Cat Photo Contest — procedural entry (v2 revision).
// Generates a cute kitten illustration with a software canvas (pixel buffer),
// encodes it as PNG with a hand-written minimal encoder (zlib from stdlib).
// No embedded image data, no base64, no downloads. Fully deterministic.
//
// v2: the kitten's head tilts toward the yarn with its gaze locked on the
// ball, and one paw reaches out to brush it — curiosity and mischief, not
// just peeking. The yarn ball is now the single secondary focus. Fur tufts,
// contact shadows under the paws, varied blanket folds, and highlights all
// keyed to one warm light from the upper left.

import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";

const W = 900;
const H = 900;
const SS = 2; // supersampling factor for smooth edges
const SW = W * SS;
const SH = H * SS;

type RGB = [number, number, number];

const buf = new Uint8Array(SW * SH * 4);

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function blend(x: number, y: number, c: RGB, a: number): void {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  if (ix < 0 || iy < 0 || ix >= SW || iy >= SH) return;
  const i = (iy * SW + ix) * 4;
  const inv = 1 - a;
  buf[i] = Math.round(c[0] * a + buf[i] * inv);
  buf[i + 1] = Math.round(c[1] * a + buf[i + 1] * inv);
  buf[i + 2] = Math.round(c[2] * a + buf[i + 2] * inv);
  buf[i + 3] = 255;
}

// All drawing coords are in 900x900 space; scaled by SS internally.
function circle(cx: number, cy: number, r: number, c: RGB, a = 1): void {
  const x0 = Math.max(0, Math.floor((cx - r) * SS));
  const x1 = Math.min(SW - 1, Math.ceil((cx + r) * SS));
  const y0 = Math.max(0, Math.floor((cy - r) * SS));
  const y1 = Math.min(SH - 1, Math.ceil((cy + r) * SS));
  const ccx = cx * SS;
  const ccy = cy * SS;
  const rr = r * SS;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - ccx;
      const dy = y + 0.5 - ccy;
      if (dx * dx + dy * dy <= rr * rr) blend(x, y, c, a);
    }
  }
}

function ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB, a = 1): void {
  const x0 = Math.max(0, Math.floor((cx - rx) * SS));
  const x1 = Math.min(SW - 1, Math.ceil((cx + rx) * SS));
  const y0 = Math.max(0, Math.floor((cy - ry) * SS));
  const y1 = Math.min(SH - 1, Math.ceil((cy + ry) * SS));
  const ccx = cx * SS;
  const ccy = cy * SS;
  const rx2 = rx * SS;
  const ry2 = ry * SS;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = (x + 0.5 - ccx) / rx2;
      const dy = (y + 0.5 - ccy) / ry2;
      if (dx * dx + dy * dy <= 1) blend(x, y, c, a);
    }
  }
}

function poly(points: Array<[number, number]>, c: RGB, a = 1): void {
  const ys = points.map((p) => p[1] * SS);
  const y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const y1 = Math.min(SH - 1, Math.ceil(Math.max(...ys)));
  for (let y = y0; y <= y1; y++) {
    const yc = y + 0.5;
    const xs: number[] = [];
    for (let i = 0; i < points.length; i++) {
      const p0 = points[i];
      const p1 = points[(i + 1) % points.length];
      const yA = p0[1] * SS;
      const yB = p1[1] * SS;
      if ((yA <= yc && yB > yc) || (yB <= yc && yA > yc)) {
        const t = (yc - yA) / (yB - yA);
        xs.push(p0[0] * SS + t * (p1[0] * SS - p0[0] * SS));
      }
    }
    xs.sort((m, n) => m - n);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.floor(xs[k]));
      const xb = Math.min(SW - 1, Math.ceil(xs[k + 1]));
      for (let x = xa; x <= xb; x++) blend(x, y, c, a);
    }
  }
}

function line(x0: number, y0: number, x1: number, y1: number, w: number, c: RGB, a = 1): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  const steps = Math.max(1, Math.ceil(len / (w * 0.4)));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    circle(x0 + dx * t, y0 + dy * t, w / 2, c, a);
  }
}

// Quadratic bezier stroke, sampled into short line segments.
function curve(
  x0: number, y0: number, cx: number, cy: number, x1: number, y1: number,
  w: number, c: RGB, a = 1,
): void {
  const steps = 24;
  let px = x0;
  let py = y0;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const x = mt * mt * x0 + 2 * mt * t * cx + t * t * x1;
    const y = mt * mt * y0 + 2 * mt * t * cy + t * t * y1;
    line(px, py, x, y, w, c, a);
    px = x;
    py = y;
  }
}

function rrect(x: number, y: number, w: number, h: number, r: number, c: RGB, a = 1): void {
  // Fill via scanline rectangles + corner circles.
  const x0 = x * SS;
  const y0 = y * SS;
  const x1 = (x + w) * SS;
  const y1 = (y + h) * SS;
  for (let yy = Math.floor(y0); yy < y1; yy++) {
    for (let xx = Math.floor(x0); xx < x1; xx++) {
      const px = xx + 0.5;
      const py = yy + 0.5;
      const cx = clamp(px, x0 + r * SS, x1 - r * SS);
      const cy = clamp(py, y0 + r * SS, y1 - r * SS);
      const dx = px - cx;
      const dy = py - cy;
      if (dx * dx + dy * dy <= r * r * SS * SS) blend(xx, yy, c, a);
    }
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpColor(c0: RGB, c1: RGB, t: number): RGB {
  return [lerp(c0[0], c1[0], t), lerp(c0[1], c1[1], t), lerp(c0[2], c1[2], t)];
}

// ---------------- palette ----------------
const CREAM: RGB = [255, 243, 224];
const ORANGE: RGB = [242, 166, 90];
const ORANGE_DARK: RGB = [217, 126, 43];
const ORANGE_LIGHT: RGB = [250, 196, 130];
const PINK: RGB = [244, 143, 143];
const PINK_SOFT: RGB = [250, 178, 178];
const BROWN: RGB = [74, 52, 38];
const SAGE: RGB = [143, 184, 168];
const SAGE_LIGHT: RGB = [178, 210, 194];
const SHADOW: RGB = [110, 150, 135]; // cool sage for contact shadows / fold shading
const CORAL: RGB = [232, 106, 106];
const LAVENDER: RGB = [201, 167, 245];

// ---------------- head tilt ----------------
// The whole head group is drawn through a small clockwise rotation about
// the head centre, so the right side dips toward the yarn ball.
const HEAD_CX = 450;
const HEAD_CY = 400;
const TILT = 0.1; // ~5.7 degrees

function rp(x: number, y: number): [number, number] {
  const dx = x - HEAD_CX;
  const dy = y - HEAD_CY;
  const c = Math.cos(TILT);
  const s = Math.sin(TILT);
  return [HEAD_CX + dx * c - dy * s, HEAD_CY + dx * s + dy * c];
}

function hCircle(x: number, y: number, r: number, c: RGB, a = 1): void {
  const [rx, ry] = rp(x, y);
  circle(rx, ry, r, c, a);
}

function hEllipse(x: number, y: number, rx: number, ry: number, c: RGB, a = 1): void {
  const [ex, ey] = rp(x, y);
  ellipse(ex, ey, rx, ry, c, a);
}

function hPoly(points: Array<[number, number]>, c: RGB, a = 1): void {
  poly(points.map(([x, y]) => rp(x, y)), c, a);
}

function hLine(x0: number, y0: number, x1: number, y1: number, w: number, c: RGB, a = 1): void {
  const [ax, ay] = rp(x0, y0);
  const [bx, by] = rp(x1, y1);
  line(ax, ay, bx, by, w, c, a);
}

function hCurve(
  x0: number, y0: number, cx: number, cy: number, x1: number, y1: number,
  w: number, c: RGB, a = 1,
): void {
  const [ax, ay] = rp(x0, y0);
  const [mx, my] = rp(cx, cy);
  const [bx, by] = rp(x1, y1);
  curve(ax, ay, mx, my, bx, by, w, c, a);
}

// ---------------- scene ----------------
function drawScene(): void {
  // Background: warm vertical gradient.
  const top: RGB = [255, 226, 205];
  const bottom: RGB = [255, 246, 232];
  for (let y = 0; y < SH; y++) {
    const t = y / SH;
    const col = lerpColor(top, bottom, t);
    for (let x = 0; x < SW; x++) {
      const i = (y * SW + x) * 4;
      buf[i] = Math.round(col[0]);
      buf[i + 1] = Math.round(col[1]);
      buf[i + 2] = Math.round(col[2]);
      buf[i + 3] = 255;
    }
  }

  // One warm light source, upper left.
  circle(140, 110, 260, [255, 238, 205], 0.16);
  circle(140, 110, 150, [255, 244, 220], 0.14);

  // Soft glow behind the kitten.
  circle(450, 420, 320, [255, 255, 255], 0.28);
  circle(450, 420, 230, [255, 255, 255], 0.22);

  // Pastel bokeh dots.
  const dots: Array<[number, number, number, RGB, number]> = [
    [140, 150, 26, PINK_SOFT, 0.35],
    [780, 120, 20, LAVENDER, 0.3],
    [90, 420, 18, SAGE_LIGHT, 0.35],
    [830, 400, 24, PINK_SOFT, 0.3],
    [200, 700, 16, LAVENDER, 0.28],
    [740, 120, 14, SAGE_LIGHT, 0.3],
    [620, 90, 12, PINK_SOFT, 0.3],
    [300, 90, 15, [250, 210, 150], 0.35],
  ];
  for (const [x, y, r, c, a] of dots) circle(x, y, r, c, a);

  // Rug.
  ellipse(450, 845, 400, 78, [243, 205, 178], 1);
  ellipse(450, 845, 340, 58, [247, 220, 196], 1);

  // Tail curling up on the right, behind the blanket.
  curve(745, 690, 815, 620, 800, 520, 46, ORANGE);
  curve(800, 520, 792, 450, 745, 425, 42, ORANGE);
  circle(745, 425, 21, CREAM); // pale tail tip
  // Tail stripes.
  line(792, 585, 812, 600, 8, ORANGE_DARK, 0.7);
  line(800, 520, 816, 545, 8, ORANGE_DARK, 0.7);

  // Blanket.
  rrect(70, 600, 760, 270, 42, SAGE);
  // Blanket stripes.
  rrect(70, 700, 760, 26, 10, SAGE_LIGHT, 0.9);
  rrect(70, 790, 760, 26, 10, SAGE_LIGHT, 0.9);
  // Folded top edge of the blanket.
  rrect(70, 600, 760, 52, 26, SAGE_LIGHT);
  rrect(70, 600, 760, 18, 9, [205, 228, 216], 0.9);

  // Varied blanket folds: soft shadow sweeps + ridge highlights.
  curve(110, 662, 320, 692, 520, 668, 12, SHADOW, 0.45);
  curve(140, 654, 330, 684, 520, 660, 5, SAGE_LIGHT, 0.7);
  curve(560, 762, 680, 792, 800, 770, 12, SHADOW, 0.4);
  curve(570, 754, 690, 784, 800, 762, 5, SAGE_LIGHT, 0.6);
  // Fold creases near the top edge.
  line(250, 606, 244, 652, 6, SHADOW, 0.35);
  line(648, 606, 654, 652, 6, SHADOW, 0.35);

  // Soft shadow the chin casts on the blanket.
  ellipse(450, 648, 150, 16, SHADOW, 0.28);

  // Chest patch peeking above the blanket.
  ellipse(450, 615, 135, 62, ORANGE);
  ellipse(450, 630, 80, 40, CREAM);

  // ---- Kitten head (tilted toward the yarn) ----
  // Ears (outer + pink inner).
  hPoly([[288, 310], [330, 138], [432, 282]], ORANGE);
  hPoly([[318, 285], [344, 190], [402, 268]], PINK);
  hPoly([[612, 310], [570, 138], [468, 282]], ORANGE);
  hPoly([[582, 285], [556, 190], [498, 268]], PINK);
  // Ear tuft shading.
  hPoly([[288, 310], [330, 138], [360, 250]], ORANGE_LIGHT, 0.6);
  hPoly([[612, 310], [570, 138], [540, 250]], ORANGE_LIGHT, 0.6);

  // Head.
  hEllipse(450, 400, 205, 185, ORANGE);
  // Cheek fluff.
  hEllipse(268, 470, 34, 48, ORANGE);
  hEllipse(632, 470, 34, 48, ORANGE);

  // Forehead stripes.
  hEllipse(408, 252, 11, 30, ORANGE_DARK, 0.85);
  hEllipse(450, 240, 11, 34, ORANGE_DARK, 0.85);
  hEllipse(492, 252, 11, 30, ORANGE_DARK, 0.85);
  // Cheek stripes.
  hEllipse(300, 330, 22, 9, ORANGE_DARK, 0.55);
  hEllipse(600, 330, 22, 9, ORANGE_DARK, 0.55);

  // Fur irregularity: tufts along the cheek edges, ear edges, and crown.
  hLine(258, 440, 238, 430, 4, ORANGE_LIGHT, 0.8);
  hLine(252, 470, 230, 468, 4, ORANGE, 0.8);
  hLine(258, 500, 238, 510, 4, ORANGE_LIGHT, 0.8);
  hLine(270, 520, 256, 536, 4, ORANGE_DARK, 0.5);
  hLine(642, 440, 662, 430, 4, ORANGE_LIGHT, 0.8);
  hLine(648, 470, 670, 468, 4, ORANGE, 0.8);
  hLine(642, 500, 662, 510, 4, ORANGE_LIGHT, 0.8);
  hLine(630, 520, 644, 536, 4, ORANGE_DARK, 0.5);
  hLine(300, 225, 286, 208, 4, ORANGE_LIGHT, 0.7);
  hLine(320, 182, 308, 164, 4, ORANGE_LIGHT, 0.7);
  hLine(600, 225, 614, 208, 4, ORANGE_LIGHT, 0.7);
  hLine(580, 182, 592, 164, 4, ORANGE_LIGHT, 0.7);
  hLine(420, 228, 412, 210, 4, ORANGE_LIGHT, 0.8);
  hLine(480, 228, 488, 210, 4, ORANGE_LIGHT, 0.8);
  // Warm rim light from the upper left along the head edge.
  hCurve(282, 332, 300, 262, 372, 226, 10, ORANGE_LIGHT, 0.5);

  // Muzzle.
  hEllipse(414, 520, 44, 30, CREAM, 0.95);
  hEllipse(486, 520, 44, 30, CREAM, 0.95);

  // Eyes — big and bright, gaze shifted down-right toward the yarn ball.
  for (const ex of [365, 535]) {
    hEllipse(ex, 410, 47, 53, [255, 255, 255]);
    hCircle(ex + 4, 413, 30, [232, 163, 61]); // amber iris
    hCircle(ex + 7, 416, 15, [43, 33, 24]); // pupil
    hCircle(ex - 5, 401, 10, [255, 255, 255]); // main highlight (upper left)
    hCircle(ex + 13, 425, 4, [255, 255, 255], 0.9); // small highlight
    // Upper eyelid arc.
    hCurve(ex - 44, 392, ex, 352, ex + 44, 392, 7, BROWN, 0.85);
  }
  // Eyelashes.
  hLine(322, 372, 306, 352, 5, BROWN, 0.9);
  hLine(340, 362, 330, 340, 5, BROWN, 0.9);
  hLine(578, 372, 594, 352, 5, BROWN, 0.9);
  hLine(560, 362, 570, 340, 5, BROWN, 0.9);

  // Blush.
  hEllipse(308, 498, 27, 16, PINK, 0.5);
  hEllipse(592, 498, 27, 16, PINK, 0.5);

  // Nose + mouth.
  hPoly([[430, 478], [470, 478], [450, 504]], PINK);
  hCircle(442, 486, 5, [255, 255, 255], 0.55);
  hLine(450, 504, 450, 524, 4, BROWN, 0.8);
  hCurve(450, 524, 432, 542, 414, 536, 4, BROWN, 0.8);
  hCurve(450, 524, 468, 542, 486, 536, 4, BROWN, 0.8);

  // Whiskers.
  const whisker: RGB = [138, 109, 91];
  hLine(300, 488, 208, 466, 3, whisker, 0.8);
  hLine(298, 510, 202, 512, 3, whisker, 0.8);
  hLine(302, 532, 218, 562, 3, whisker, 0.8);
  hLine(600, 488, 692, 466, 3, whisker, 0.8);
  hLine(602, 510, 698, 512, 3, whisker, 0.8);
  hLine(598, 532, 682, 562, 3, whisker, 0.8);

  // ---- Yarn ball + loose strand (the single secondary focus) ----
  curve(700, 735, 640, 700, 585, 682, 5, CORAL);
  curve(585, 682, 560, 672, 545, 655, 5, CORAL);
  // Short strand running to the reaching paw.
  curve(688, 758, 670, 750, 656, 742, 4, CORAL);
  circle(722, 782, 58, CORAL);
  circle(722, 782, 58, [255, 255, 255], 0.08);
  // Wrapping arcs on the ball.
  curve(672, 745, 700, 770, 740, 800, 6, [201, 79, 79], 0.85);
  curve(668, 790, 705, 780, 765, 745, 6, [201, 79, 79], 0.85);
  curve(700, 730, 730, 770, 715, 835, 6, [201, 79, 79], 0.85);
  circle(700, 748, 12, [255, 255, 255], 0.5); // highlight, upper left

  // ---- Paws ----
  // Left paw draped over the blanket fold.
  ellipse(368, 656, 56, 12, SHADOW, 0.35); // contact shadow
  ellipse(368, 622, 54, 36, ORANGE);
  ellipse(368, 634, 40, 22, CREAM, 0.9);
  // Toe beans.
  circle(350, 648, 8, PINK, 0.9);
  circle(368, 652, 8, PINK, 0.9);
  circle(386, 648, 8, PINK, 0.9);
  // Toe lines.
  line(358, 636, 358, 652, 3, ORANGE_DARK, 0.6);
  line(378, 636, 378, 652, 3, ORANGE_DARK, 0.6);

  // Right paw reaching down toward the yarn ball, toes brushing it.
  ellipse(622, 736, 64, 12, SHADOW, 0.35); // contact shadow
  ellipse(590, 694, 55, 31, ORANGE);
  ellipse(636, 720, 39, 25, ORANGE);
  ellipse(606, 708, 42, 18, CREAM, 0.9);
  // Toe beans at the far end.
  circle(650, 738, 8, PINK, 0.9);
  circle(664, 747, 8, PINK, 0.9);
  circle(678, 737, 8, PINK, 0.9);
  // Toe lines.
  line(648, 728, 652, 738, 3, ORANGE_DARK, 0.6);
  line(666, 736, 666, 746, 3, ORANGE_DARK, 0.6);
}

// ---------------- minimal PNG encoder ----------------
const CRC_TABLE: Uint32Array = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 8 + data.length);
  return out;
}

function encodePNG(rgb: Uint8Array, w: number, h: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 3)] = 0; // filter: none
    raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (1 + w * 3) + 1);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------- main ----------------
function main(): void {
  drawScene();
  // Downsample 2x2 -> 900x900 RGB.
  const rgb = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let dy = 0; dy < SS; dy++) {
        for (let dx = 0; dx < SS; dx++) {
          const i = ((y * SS + dy) * SW + (x * SS + dx)) * 4;
          r += buf[i];
          g += buf[i + 1];
          b += buf[i + 2];
        }
      }
      const o = (y * W + x) * 3;
      rgb[o] = Math.round(r / (SS * SS));
      rgb[o + 1] = Math.round(g / (SS * SS));
      rgb[o + 2] = Math.round(b / (SS * SS));
    }
  }
  const png = encodePNG(rgb, W, H);
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, "entry.png");
  fs.writeFileSync(outPath, png);
}

main();
