import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Colors an untextured AI mesh by projecting the original reference picture onto it.
 * Runs entirely in the browser (no GPU quota, no network).
 *
 * - Front-facing surfaces get the picture itself.
 * - Back-facing surfaces get the colour of the nearest silhouette edge of the picture
 *   (so the back of the head becomes hair colour instead of a copy of the face).
 * - Which side of the mesh is the front is detected by comparing the mesh silhouette with the
 *   picture silhouette and with its mirror image (unless the caller forces a side).
 * - Surfaces hidden behind nearer ones (seen from the picture side, depth test) take the back colours,
 *   so e.g. a tail behind the head does not get the face.
 * Honest limits: back and sides are estimates.
 */
export type ProjectOptions = { fromBack?: boolean | 'auto'; tileSize?: number; backImage?: Blob; sideImages?: Blob[] };
/** Which side of the character a side picture was used for (null = not used: same side as an earlier picture). */
export type SideUse = 'left' | 'right' | null;
export type ProjectResult = { blob: Blob; fromBack: boolean; matchFront: number; matchBack: number; usedBackImage: boolean; backFlipped: boolean; backMatch: number; hiddenTriangles: number; fitBefore: number; fitAfter: number; partsAligned: number; visorFixed: boolean; eyesAligned: boolean; faceAligned: boolean; sides: SideUse[]; sideMatch: number[] };

type Rect = { x: number; y: number; w: number; h: number };

const canvas = (w: number, h: number) => {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return c;
};
const ctx2d = (c: HTMLCanvasElement) => c.getContext('2d', { willReadFrequently: true })!;

/** Background colour (average of the corners; null when the corners are transparent) and character bounding box. */
function analyse(img: ImageBitmap): { bg: number[] | null; rect: Rect } {
  const scale = Math.min(1, 400 / Math.max(img.width, img.height));
  const c = canvas(img.width * scale, img.height * scale), x = ctx2d(c);
  x.drawImage(img, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height).data, w = c.width, h = c.height;
  const at = (px: number, py: number) => { const i = (py * w + px) * 4; return [d[i], d[i + 1], d[i + 2], d[i + 3]]; };
  const corners = [at(0, 0), at(w - 1, 0), at(0, h - 1), at(w - 1, h - 1)];
  // A PNG with a transparent background has no background colour: its transparent pixels read as black,
  // and keying "black" would also cut out black hair, trousers, shoes… So then only the alpha counts.
  const transparent = corners.filter((cc) => cc[3] < 128).length >= 2;
  const bg = transparent ? null : [0, 1, 2].map((k) => corners.reduce((a, cc) => a + cc[k], 0) / 4);
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
    const [r, g, b, a] = at(px, py);
    if (a < 128 || (bg && Math.abs(r - bg[0]) + Math.abs(g - bg[1]) + Math.abs(b - bg[2]) < 60)) continue;
    if (px < minX) minX = px; if (px > maxX) maxX = px; if (py < minY) minY = py; if (py > maxY) maxY = py;
  }
  const rect = maxX < 0 ? { x: 0, y: 0, w: img.width, h: img.height }
    : { x: minX / scale, y: minY / scale, w: (maxX - minX + 1) / scale, h: (maxY - minY + 1) / scale };
  return { bg, rect };
}

/** The character cropped to its bounding box, with the background made transparent. */
function keyedTile(img: ImageBitmap, r: Rect, bg: number[] | null, tw: number, th: number): HTMLCanvasElement {
  const c = canvas(tw, th), x = ctx2d(c);
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
  const id = x.getImageData(0, 0, c.width, c.height), d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 128 || (bg && Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) < 60)) d[i + 3] = 0;
    else d[i + 3] = 255;
  }
  x.putImageData(id, 0, 0);
  return c;
}

/** Fill transparent pixels with the colour of nearby opaque pixels (pull-push); result is fully opaque. */
function padOpaque(src: HTMLCanvasElement): HTMLCanvasElement {
  const levels: HTMLCanvasElement[] = [];
  let cur = src;
  while (cur.width > 1 || cur.height > 1) {
    const n = canvas(Math.max(1, cur.width >> 1), Math.max(1, cur.height >> 1));
    n.getContext('2d')!.drawImage(cur, 0, 0, n.width, n.height);
    levels.push(n); cur = n;
  }
  const out = canvas(src.width, src.height), o = ctx2d(out);
  for (let i = levels.length - 1; i >= 0; i--) o.drawImage(levels[i], 0, 0, out.width, out.height);
  o.drawImage(src, 0, 0);
  const id = o.getImageData(0, 0, out.width, out.height);
  for (let i = 3; i < id.data.length; i += 4) id.data[i] = 255;
  o.putImageData(id, 0, 0);
  return out;
}

/**
 * The picture with its outer rim (anti-aliased background fringe, dark outline, rim light) cut away and
 * refilled from the colours further in. Surfaces that face sideways see the picture's edge stretched
 * across them; with this tile they get the character's own colour instead of white/dark streaks.
 */
function insetTile(keyed: HTMLCanvasElement, r: number): HTMLCanvasElement {
  const w = keyed.width, h = keyed.height, c = canvas(w, h), x = ctx2d(c);
  x.drawImage(keyed, 0, 0);
  const id = x.getImageData(0, 0, w, h), d = id.data;
  const a = new Uint8Array(w * h), t = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) a[i] = d[i * 4 + 3] > 128 ? 1 : 0;
  // square erosion: running minimum over 2r+1 pixels, rows then columns
  for (let y = 0; y < h; y++) {
    let run = 0;
    for (let xx = 0; xx < w; xx++) { run = a[y * w + xx] ? run + 1 : 0; t[y * w + xx] = run > 2 * r ? 1 : 0; }
    for (let xx = 0; xx < w; xx++) a[y * w + xx] = 0;
    for (let xx = 0; xx < w; xx++) if (t[y * w + xx]) a[y * w + xx - r] = 1;
  }
  for (let xx = 0; xx < w; xx++) {
    let run = 0;
    for (let y = 0; y < h; y++) { run = a[y * w + xx] ? run + 1 : 0; t[y * w + xx] = run > 2 * r ? 1 : 0; }
    for (let y = 0; y < h; y++) a[y * w + xx] = 0;
    for (let y = 0; y < h; y++) if (t[y * w + xx]) a[(y - r) * w + xx] = 1;
  }
  let kept = 0;
  for (let i = 0; i < w * h; i++) { if (!a[i]) d[i * 4 + 3] = 0; else kept++; }
  if (kept < w * h * 0.02) return padOpaque(keyed); // too thin to erode
  x.putImageData(id, 0, 0);
  // soften: on sideways surfaces the picture is stretched a lot, so thin lines (hair strands, armor
  // trim) would become long streaks; a light blur leaves smooth colour areas instead
  const filled = padOpaque(c), out = canvas(w, h), ox = ctx2d(out);
  ox.filter = `blur(${Math.max(1, Math.round(w * 0.012))}px)`;
  ox.drawImage(filled, 0, 0);
  ox.filter = 'none';
  return out;
}

/** Inside the character: colour of the nearest silhouette edge (a few pixels in). Used for the back. */
function edgeColourTile(keyed: HTMLCanvasElement, tw: number, th: number): HTMLCanvasElement {
  const lw = 160, lh = Math.max(8, Math.round((160 * keyed.height) / keyed.width));
  const small = canvas(lw, lh), sx = ctx2d(small);
  sx.drawImage(keyed, 0, 0, lw, lh);
  const id = sx.getImageData(0, 0, lw, lh), d = id.data, n = lw * lh;
  const inside = new Uint8Array(n);
  for (let i = 0; i < n; i++) inside[i] = d[i * 4 + 3] > 128 ? 1 : 0;
  let core = inside; // erode twice so seeds are not the anti-aliased rim
  for (let k = 0; k < 2; k++) {
    const next = new Uint8Array(n);
    for (let y = 1; y < lh - 1; y++) for (let x = 1; x < lw - 1; x++) {
      const i = y * lw + x;
      next[i] = core[i] && core[i - 1] && core[i + 1] && core[i - lw] && core[i + lw] ? 1 : 0;
    }
    core = next;
  }
  const done = new Uint8Array(n), queue = new Int32Array(n);
  let qh = 0, qt = 0;
  for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
    const i = y * lw + x;
    if (!core[i]) continue;
    const edge = x === 0 || y === 0 || x === lw - 1 || y === lh - 1 || !core[i - 1] || !core[i + 1] || !core[i - lw] || !core[i + lw];
    if (edge) { done[i] = 1; queue[qt++] = i; }
  }
  if (qt === 0) { const p = padOpaque(keyed); const big = canvas(tw, th); big.getContext('2d')!.drawImage(p, 0, 0, tw, th); return big; }
  while (qh < qt) {
    const i = queue[qh++], x = i % lw, y = (i / lw) | 0;
    const nb = [x > 0 ? i - 1 : -1, x < lw - 1 ? i + 1 : -1, y > 0 ? i - lw : -1, y < lh - 1 ? i + lw : -1];
    for (const j of nb) {
      if (j < 0 || done[j] || !inside[j]) continue;
      done[j] = 1;
      d[j * 4] = d[i * 4]; d[j * 4 + 1] = d[i * 4 + 1]; d[j * 4 + 2] = d[i * 4 + 2]; d[j * 4 + 3] = 255;
      queue[qt++] = j;
    }
  }
  for (let i = 0; i < n; i++) if (!done[i]) d[i * 4 + 3] = 0;
  sx.putImageData(id, 0, 0);
  // Smooth the streaks of the nearest-edge fill: shrink a lot, then enlarge (soft gradients).
  const padded = padOpaque(small);
  const tiny = canvas(32, Math.max(4, Math.round((32 * lh) / lw)));
  const tx = ctx2d(tiny); tx.imageSmoothingEnabled = true; tx.imageSmoothingQuality = 'high';
  tx.drawImage(padded, 0, 0, tiny.width, tiny.height);
  // Enlarge in two steps so the result is a smooth gradient instead of visible blocks.
  const mid = canvas(128, Math.max(8, Math.round((128 * lh) / lw))), mx = ctx2d(mid);
  mx.imageSmoothingEnabled = true; mx.imageSmoothingQuality = 'high';
  mx.drawImage(tiny, 0, 0, mid.width, mid.height);
  const big = canvas(tw, th), bx = ctx2d(big);
  bx.imageSmoothingEnabled = true; bx.imageSmoothingQuality = 'high';
  bx.drawImage(mid, 0, 0, tw, th);
  return big;
}

/** Binary silhouette of the picture on a small grid. */
function imageMask(keyed: HTMLCanvasElement, gw: number, gh: number): Uint8Array {
  const c = canvas(gw, gh), x = ctx2d(c);
  x.drawImage(keyed, 0, 0, gw, gh);
  const d = x.getImageData(0, 0, gw, gh).data, m = new Uint8Array(gw * gh);
  for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3] > 100 ? 1 : 0;
  return m;
}

function iou(a: Uint8Array, b: Uint8Array, gw: number, gh: number, mirror: boolean): number {
  let inter = 0, uni = 0;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const va = a[y * gw + x], vb = b[y * gw + (mirror ? gw - 1 - x : x)];
    if (va && vb) inter++;
    if (va || vb) uni++;
  }
  return uni ? inter / uni : 0;
}

type Fit = { sx: number; sy: number; tx: number; ty: number; iou: number };

/**
 * The AI mesh never has exactly the proportions of the picture. Find the scale + offset of the picture
 * (around its centre) whose silhouette overlaps the mesh silhouette best, so eyes, mouth and buttons
 * land on the matching shapes instead of being stretched to the outer bounding box.
 * tx, ty are fractions of width/height. Coarse search, then a finer one around the best.
 */
function fitPicture(mesh: Uint8Array, pic: Uint8Array, gw: number, gh: number): Fit {
  const score = (sx: number, sy: number, tx: number, ty: number) => {
    let inter = 0, uni = 0;
    for (let y = 0; y < gh; y++) {
      const py = Math.floor((((y + 0.5) / gh - ty - (1 - sy) / 2) / sy) * gh);
      for (let x = 0; x < gw; x++) {
        const px = Math.floor((((x + 0.5) / gw - tx - (1 - sx) / 2) / sx) * gw);
        const p = px >= 0 && py >= 0 && px < gw && py < gh ? pic[py * gw + px] : 0;
        const m = mesh[y * gw + x];
        if (m && p) inter++;
        if (m || p) uni++;
      }
    }
    return uni ? inter / uni : 0;
  };
  let best: Fit = { sx: 1, sy: 1, tx: 0, ty: 0, iou: score(1, 1, 0, 0) };
  const search = (ds: number, dt: number, n: number) => {
    const c = { ...best };
    for (let a = -n; a <= n; a++) for (let b = -n; b <= n; b++) for (let e = -n; e <= n; e++) for (let f = -n; f <= n; f++) {
      const cand = { sx: c.sx + a * ds, sy: c.sy + b * ds, tx: c.tx + e * dt, ty: c.ty + f * dt };
      const v = score(cand.sx, cand.sy, cand.tx, cand.ty);
      if (v > best.iou + 1e-6) best = { ...cand, iou: v };
    }
  };
  search(0.04, 0.02, 3); // ±12 % scale, ±6 % shift
  search(0.01, 0.005, 2); // refine
  return best;
}

/** Separable blur (3 box passes ≈ Gaussian) of a W×H float grid. */
function blur(src: Float32Array, W: number, H: number, sigma: number): Float32Array {
  const r = Math.max(1, Math.round(sigma * 0.85));
  let a = Float32Array.from(src), b = new Float32Array(W * H);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < H; y++) { // horizontal
      let acc = 0; const row = y * W;
      for (let x = -r; x <= r; x++) acc += a[row + Math.min(W - 1, Math.max(0, x))];
      for (let x = 0; x < W; x++) {
        b[row + x] = acc / (2 * r + 1);
        acc += a[row + Math.min(W - 1, x + r + 1)] - a[row + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < W; x++) { // vertical
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += b[Math.min(H - 1, Math.max(0, y)) * W + x];
      for (let y = 0; y < H; y++) {
        a[y * W + x] = acc / (2 * r + 1);
        acc += b[Math.min(H - 1, y + r + 1) * W + x] - b[Math.max(0, y - r) * W + x];
      }
    }
  }
  return a;
}

/**
 * Body parts of an AI mesh rarely sit exactly where they are in the picture (e.g. the lower body
 * a little higher), so buttons, eyes etc. land beside the bumps the AI modelled for them.
 * The mesh is split into parts at its narrow points (neck, waist…), and each part gets its own
 * small shift so the picture's details line up with the mesh relief (bumps/dents) while the
 * silhouette stays matched. Whole parts move rigidly, so faces are never distorted.
 * depth: front depth in the picture frame (-Infinity = empty); pic: picture luminance/alpha in
 * the same frame (already globally fitted). Returns per-row shift in cells (x, y) or null.
 */
function partShifts(depth: Float32Array, lum: Float32Array, alpha: Uint8Array, W: number, H: number) {
  const valid = new Uint8Array(W * H);
  const d = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) if (depth[i] > -Infinity) { valid[i] = 1; d[i] = depth[i]; }
  const vf = Float32Array.from(valid);
  const relief = (val: Float32Array, m: Float32Array) => {
    const bv = blur(Float32Array.from(val, (x, i) => x * m[i]), W, H, 6), bm = blur(m, W, H, 6);
    const r = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) if (m[i]) r[i] = Math.abs(val[i] - bv[i] / Math.max(bm[i], 1e-6));
    return blur(r, W, H, 2.5);
  };
  const R = relief(d, vf);
  const pf = Float32Array.from(alpha);
  const P = relief(lum, pf);
  // inner mesh area (away from the rim, where depth jumps)
  const inner = new Uint8Array(W * H);
  for (let y = 3; y < H - 3; y++) for (let x = 3; x < W - 3; x++) {
    let ok = 1;
    for (let k = -3; k <= 3 && ok; k++) if (!valid[(y + k) * W + x] || !valid[y * W + x + k]) ok = 0;
    inner[y * W + x] = ok;
  }
  // parts: cut at narrow rows of the central body run (arms ignored)
  const width = new Float32Array(H);
  for (let y = 0; y < H; y++) {
    const row = y * W, c = W >> 1; let k = -1;
    for (let dd = 0; dd < W / 2 && k < 0; dd++) { if (valid[row + c - dd]) k = c - dd; else if (c + dd < W && valid[row + c + dd]) k = c + dd; }
    if (k < 0) continue;
    let l = k, r = k; while (l > 0 && valid[row + l - 1]) l--; while (r < W - 1 && valid[row + r + 1]) r++;
    width[y] = r - l + 1;
  }
  const ws = new Float32Array(H);
  for (let y = 0; y < H; y++) { let s = 0, n = 0; for (let k = -4; k <= 4; k++) if (y + k >= 0 && y + k < H) { s += width[y + k]; n++; } ws[y] = s / n; }
  const cuts: number[] = [], look = Math.round(H * 0.06);
  for (let y = Math.round(H * 0.1); y < Math.round(H * 0.95); y++) {
    let above = 0, below = 0, localMin = true;
    for (let k = 1; k <= look; k++) { if (y - k >= 0) above = Math.max(above, ws[y - k]); if (y + k < H) below = Math.max(below, ws[y + k]); }
    for (let k = -3; k <= 3; k++) if (y + k >= 0 && y + k < H && ws[y + k] < ws[y]) localMin = false;
    if (localMin && ws[y] < 0.85 * above && ws[y] < 0.85 * below && (!cuts.length || y - cuts[cuts.length - 1] > H * 0.1)) cuts.push(y);
  }
  const bounds = [0, ...cuts, H];
  const lim = Math.max(2, Math.round(H * 0.08)), limX = Math.max(1, lim >> 1);
  const fx = new Float32Array(H), fy = new Float32Array(H);
  let moved = 0;
  for (let p = 0; p + 1 < bounds.length; p++) {
    const y0 = bounds[p], y1 = bounds[p + 1];
    const cells: number[] = [];
    for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) if (inner[y * W + x]) cells.push(y * W + x);
    if (cells.length < 50) continue;
    let ma = 0; for (const i of cells) ma += R[i]; ma /= cells.length;
    let na = 0; for (const i of cells) na += (R[i] - ma) ** 2; na = Math.sqrt(na) + 1e-9;
    const score = (dx: number, dy: number) => {
      let mb = 0, n = 0;
      const sample = (i: number) => {
        const x = (i % W) + dx, y = Math.floor(i / W) + dy;
        return x >= 0 && y >= 0 && x < W && y < H ? P[y * W + x] : 0;
      };
      for (const i of cells) { mb += sample(i); n++; }
      mb /= n;
      let ab = 0, bb = 0;
      for (const i of cells) { const v = sample(i) - mb; ab += (R[i] - ma) * v; bb += v * v; }
      const ncc = ab / (na * (Math.sqrt(bb) + 1e-9));
      let inter = 0, uni = 0;
      for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) {
        const m = valid[y * W + x], sx = x + dx, sy = y + dy;
        const q = sx >= 0 && sy >= 0 && sx < W && sy < H ? alpha[sy * W + sx] : 0;
        if (m && q) inter++; if (m || q) uni++;
      }
      return { s: ncc + 0.5 * (uni ? inter / uni : 0) - (0.002 * (dx * dx + dy * dy)) / (lim * lim), ncc };
    };
    const base = score(0, 0);
    let best = { ...base, dx: 0, dy: 0 };
    for (let dy = -lim; dy <= lim; dy++) for (let dx = -limX; dx <= limX; dx++) {
      if (!dx && !dy) continue;
      const r = score(dx, dy);
      if (r.s > best.s) best = { ...r, dx, dy };
    }
    // only move when the details really line up better
    // Only refine parts whose details already roughly correspond (e.g. buttons near their bumps);
    // big shapes like an open mouth give unreliable scores, so such parts stay as fitted.
    // …and never at the cost of the whole outline: if moving this part makes the picture stick out of the
    // model (e.g. the whole body sliding up onto the hood), the details matched by accident.
    const wholeIou = (dx: number, dy: number) => {
      let inter = 0, uni = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const inPart = y >= y0 && y < y1, sx = x + (inPart ? dx : 0), sy = y + (inPart ? dy : 0);
        const q = sx >= 0 && sy >= 0 && sx < W && sy < H ? alpha[sy * W + sx] : 0, m = valid[y * W + x];
        if (m && q) inter++; if (m || q) uni++;
      }
      return uni ? inter / uni : 0;
    };
    if (base.ncc < 0.15 || best.ncc < base.ncc + 0.05 || best.s < base.s + 0.01) continue;
    // A best match at the very edge of the search range means no real match was found inside it.
    if (Math.abs(best.dy) >= lim || Math.abs(best.dx) >= limX) continue;
    if (wholeIou(best.dx, best.dy) < wholeIou(0, 0) - 0.1) continue;
    moved++;
    for (let y = y0; y < y1; y++) { fx[y] = best.dx; fy[y] = best.dy; }
  }
  if (!moved) return null;
  // soften the joins between parts
  const half = Math.max(1, Math.round(H * 0.03));
  const sx = new Float32Array(H), sy = new Float32Array(H);
  for (let y = 0; y < H; y++) {
    let a = 0, b = 0;
    for (let k = -half; k <= half; k++) { const t = Math.min(H - 1, Math.max(0, y + k)); a += fx[t]; b += fy[t]; }
    sx[y] = a / (2 * half + 1); sy[y] = b / (2 * half + 1);
  }
  return { fx: sx, fy: sy, parts: bounds.length - 1, moved };
}

export async function projectImageOntoModel(glb: Blob, image: Blob, opts: ProjectOptions = {}): Promise<ProjectResult> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.parseAsync(await glb.arrayBuffer(), '');
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene);
  if (box.isEmpty()) throw new Error('Model tidak berisi geometri.');
  const size = box.getSize(new THREE.Vector3());
  const meshes: THREE.Mesh[] = [];
  scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });

  // Picture: crop to the character, key out the background.
  const bitmap = await createImageBitmap(image);
  const { bg, rect } = analyse(bitmap);
  // HD: keep the picture's own sharpness (up to 2048 px tall per view) instead of shrinking it to 1024
  const tile = opts.tileSize ?? Math.min(2048, Math.max(1024, Math.round(Math.max(rect.w, rect.h))));
  const aspect = rect.w / rect.h;
  const tw = Math.max(16, Math.round(aspect >= 1 ? tile : tile * aspect));
  const th = Math.max(16, Math.round(aspect >= 1 ? tile / aspect : tile));
  const keyed = keyedTile(bitmap, rect, bg, tw, th);
  bitmap.close?.();

  // Mesh silhouette seen from +Z, compared with the picture and its mirror to find the front side.
  const gw = 96, gh = Math.max(8, Math.min(256, Math.round((96 * size.y) / (size.x || 1))));
  const meshMask = new Uint8Array(gw * gh);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const toGrid = (p: THREE.Vector3) => [((p.x - box.min.x) / (size.x || 1)) * gw, (1 - (p.y - box.min.y) / (size.y || 1)) * gh];
  for (const mesh of meshes) {
    const geo = mesh.geometry as THREE.BufferGeometry, pos = geo.getAttribute('position'), idx = geo.index;
    const tri = idx ? idx.count / 3 : pos.count / 3;
    for (let t = 0; t < tri; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3, i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      a.fromBufferAttribute(pos, i0).applyMatrix4(mesh.matrixWorld);
      b.fromBufferAttribute(pos, i1).applyMatrix4(mesh.matrixWorld);
      c.fromBufferAttribute(pos, i2).applyMatrix4(mesh.matrixWorld);
      const [ax, ay] = toGrid(a), [bx, by] = toGrid(b), [cx, cy] = toGrid(c);
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(gw - 1, Math.ceil(Math.max(ax, bx, cx)));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(gh - 1, Math.ceil(Math.max(ay, by, cy)));
      const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(den) < 1e-9) continue;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const px = x + 0.5, py = y + 0.5;
        const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / den;
        const l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / den;
        if (l1 >= -0.01 && l2 >= -0.01 && 1 - l1 - l2 >= -0.01) meshMask[y * gw + x] = 1;
      }
    }
  }
  const picMask = imageMask(keyed, gw, gh);
  const matchFront = iou(meshMask, picMask, gw, gh, false);
  const matchBack = iou(meshMask, picMask, gw, gh, true);
  const fromBack = opts.fromBack === undefined || opts.fromBack === 'auto' ? matchBack > matchFront + 0.01 : opts.fromBack;

  // Fit the front picture to the mesh silhouette seen from the chosen front side.
  const frontMesh = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) frontMesh[y * gw + x] = meshMask[y * gw + (fromBack ? gw - 1 - x : x)];
  const fit = fitPicture(frontMesh, picMask, gw, gh);
  const fitBefore = fromBack ? matchBack : matchFront;
  const picU = (fu: number) => (fu - fit.tx - (1 - fit.sx) / 2) / fit.sx;
  const picV = (v: number) => 1 - ((1 - v) - fit.ty - (1 - fit.sy) / 2) / fit.sy;

  // Depth seen from the picture side. A surface hidden behind another one
  // (e.g. a tail behind the head) must not get the front picture's colours — it would show the face.
  const sgn = fromBack ? -1 : 1;
  const DW = 320, DH = Math.max(16, Math.min(640, Math.round((DW * size.y) / (size.x || 1))));
  const zFront = new Float32Array(DW * DH).fill(-Infinity), zBack = new Float32Array(DW * DH).fill(Infinity);
  const toD = (p: THREE.Vector3) => [((p.x - box.min.x) / (size.x || 1)) * DW, (1 - (p.y - box.min.y) / (size.y || 1)) * DH];
  for (const mesh of meshes) {
    const geo = mesh.geometry as THREE.BufferGeometry, pos = geo.getAttribute('position'), idx = geo.index;
    const tri = idx ? idx.count / 3 : pos.count / 3;
    for (let t = 0; t < tri; t++) {
      a.fromBufferAttribute(pos, idx ? idx.getX(t * 3) : t * 3).applyMatrix4(mesh.matrixWorld);
      b.fromBufferAttribute(pos, idx ? idx.getX(t * 3 + 1) : t * 3 + 1).applyMatrix4(mesh.matrixWorld);
      c.fromBufferAttribute(pos, idx ? idx.getX(t * 3 + 2) : t * 3 + 2).applyMatrix4(mesh.matrixWorld);
      const [ax, ay] = toD(a), [bx, by] = toD(b), [cx, cy] = toD(c);
      const az = sgn * a.z, bz = sgn * b.z, cz = sgn * c.z;
      const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(den) < 1e-9) continue;
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(DW - 1, Math.ceil(Math.max(ax, bx, cx)));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(DH - 1, Math.ceil(Math.max(ay, by, cy)));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const px = x + 0.5, py = y + 0.5;
        const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / den;
        const l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / den;
        const l3 = 1 - l1 - l2;
        if (l1 < -0.01 || l2 < -0.01 || l3 < -0.01) continue;
        const z = l1 * az + l2 * bz + l3 * cz, k = y * DW + x;
        if (z > zFront[k]) zFront[k] = z;
        if (z < zBack[k]) zBack[k] = z;
      }
    }
  }
  const depthEps = Math.max(size.x, size.y, size.z) * 0.02;
  const cellOf = (p: THREE.Vector3) => {
    const [x, y] = toD(p);
    return Math.min(DH - 1, Math.max(0, Math.floor(y))) * DW + Math.min(DW - 1, Math.max(0, Math.floor(x)));
  };
  const g = new THREE.Vector3();
  let hidden = 0;

  // Per-part fine alignment of picture details (buttons, eyes…) to the mesh relief, at half resolution.
  const FW = DW >> 1, FH = Math.max(8, DH >> 1);
  const fDepth = new Float32Array(FW * FH).fill(-Infinity);
  for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) {
    let m = -Infinity;
    for (let k = 0; k < 4; k++) {
      const yy = Math.min(DH - 1, y * 2 + (k >> 1)), xx = x * 2 + (k & 1);
      const z = zFront[yy * DW + (fromBack ? DW - 1 - xx : xx)];
      if (z > m) m = z;
    }
    fDepth[y * FW + x] = m;
  }
  const pc = canvas(tw, th), pcx = ctx2d(pc);
  pcx.drawImage(keyed, 0, 0);
  const pd = pcx.getImageData(0, 0, tw, th).data;
  const fLum = new Float32Array(FW * FH), fAlpha = new Uint8Array(FW * FH);
  for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) {
    const u = picU((x + 0.5) / FW), v = picV(1 - (y + 0.5) / FH);
    const px = Math.floor(u * tw), py = Math.floor((1 - v) * th);
    if (px < 0 || py < 0 || px >= tw || py >= th) continue;
    const k = (py * tw + px) * 4;
    if (pd[k + 3] < 128) continue;
    fAlpha[y * FW + x] = 1;
    fLum[y * FW + x] = 0.299 * pd[k] + 0.587 * pd[k + 1] + 0.114 * pd[k + 2];
  }
  const shifts = partShifts(fDepth, fLum, fAlpha, FW, FH);

  /** front-side (u, v) of the mesh → (u, v) in the picture */
  const toPicture = (fu: number, v: number): [number, number] => {
    if (shifts) {
      const row = Math.min(FH - 1, Math.max(0, Math.floor((1 - v) * FH)));
      fu += shifts.fx[row] / FW;
      v -= shifts.fy[row] / FH;
    }
    return [picU(fu), picV(v)];
  };

  // Visors (cap brims, hat rims, thick fringes): the AI often makes them stick out further and lower
  // than in the picture, so the forehead/eyebrows/eyes of the picture land on the brim and look like
  // glasses. Find a wide ledge in the upper half (depth drops sharply going down) and colour the brim
  // front + underside with the picture just above it (the cap itself).
  const visor = new Int32Array(DW * 4).fill(-1); // per column: zoneStart, zoneEnd, sourceRow, ledgeRow
  const visorFace = new Float32Array(DW);
  let visorColumns = 0, visorLedge = -1;
  /** picture colour at mesh column x, mesh row y (front frame, after all alignment so far) */
  const rgb = (x: number, y: number): number[] | null => {
    const fu = fromBack ? 1 - (x + 0.5) / DW : (x + 0.5) / DW;
    const [pu, pv] = toPicture(fu, 1 - (y + 0.5) / DH);
    const px = Math.floor(pu * tw), py = Math.floor((1 - pv) * th);
    if (px < 0 || py < 0 || px >= tw || py >= th) return null;
    const k = (py * tw + px) * 4;
    return pd[k + 3] < 128 ? null : [pd[k], pd[k + 1], pd[k + 2]];
  };
  {
    const T = size.y * 0.025, m = Math.round(DH * 0.06), firstLedge = new Int32Array(DW).fill(-1), ledgeEnd = new Int32Array(DW);
    for (let x = 0; x < DW; x++) {
      for (let y = 0; y + 2 < DH * 0.5; y++) {
        const z0 = zFront[y * DW + x], z2 = zFront[(y + 2) * DW + x];
        if (z0 === -Infinity || z2 === -Infinity || z0 - z2 <= T) continue;
        let e = y;
        while (e + 3 < DH && zFront[(e + 1) * DW + x] - zFront[(e + 3) * DW + x] > T * 0.3) e++;
        firstLedge[x] = y; ledgeEnd[x] = e + 2;
        break;
      }
    }
    const ys = Array.from(firstLedge).filter((y) => y >= 0).sort((p, q) => p - q);
    if (ys.length) {
      const med = ys[ys.length >> 1], tol = DH * 0.03;
      const cols: number[] = [];
      for (let x = 0; x < DW; x++) if (firstLedge[x] >= 0 && Math.abs(firstLedge[x] - med) <= tol) cols.push(x);
      let width = 0;
      for (let x = 0; x < DW; x++) if (zFront[med * DW + x] > -Infinity) width++;
      const src = med - m - 1;
      // A brim is the front-most thing around the face; a mouth or jaw ledge sits behind the nose, so it is left alone.
      const lz = cols.map((x) => zFront[firstLedge[x] * DW + x]).sort((p, q) => p - q)[cols.length >> 1] ?? -Infinity;
      let regionMax = -Infinity;
      for (let y = Math.max(0, Math.round(med - DH * 0.1)); y < Math.min(DH, Math.round(med + DH * 0.15)); y++)
        for (let x = 0; x < DW; x++) regionMax = Math.max(regionMax, zFront[y * DW + x]);
      if (src > 0 && width > 0 && cols.length >= width * 0.5 && lz >= regionMax - size.y * 0.02) {
        // Where does the cap end in the picture? If the picture shows the cap higher than the AI shaped it
        // (forehead visible), the forehead would land on the cap; so colour everything from there down to
        // the brim with the cap's own colour.
        const edges: number[] = [];
        for (const x of cols) {
          let top = 0;
          while (top < DH && zFront[top * DW + x] === -Infinity) top++;
          const r0 = top + Math.round(DH * 0.015), ref = [0, 0, 0];
          let n = 0;
          for (let y = r0; y < r0 + 4; y++) { const c = rgb(x, y); if (c) { ref[0] += c[0]; ref[1] += c[1]; ref[2] += c[2]; n++; } }
          if (!n) continue;
          ref[0] /= n; ref[1] /= n; ref[2] /= n;
          let run = 0;
          for (let y = r0 + 4; y < Math.min(DH, ledgeEnd[x] + Math.round(DH * 0.04)); y++) {
            const c = rgb(x, y);
            const far = !c || Math.hypot(c[0] - ref[0], c[1] - ref[1], c[2] - ref[2]) > 70;
            run = far ? run + 1 : 0;
            if (run === 2) { edges.push(y - 1); break; }
          }
        }
        edges.sort((p, q) => p - q);
        const capEnd = edges.length >= cols.length * 0.3 ? edges[edges.length >> 1] : Infinity;
        for (const x of cols) {
          const start = Math.min(firstLedge[x] - m, capEnd);
          visor[x * 4] = start; visor[x * 4 + 1] = ledgeEnd[x]; visor[x * 4 + 2] = Math.max(0, Math.min(firstLedge[x] - m, capEnd - 2) - 1);
          visor[x * 4 + 3] = firstLedge[x];
          visorFace[x] = zFront[Math.min(DH - 1, ledgeEnd[x]) * DW + x];
        }
        visorColumns = cols.length;
        visorLedge = Math.round(cols.map((x) => ledgeEnd[x]).sort((p, q) => p - q)[cols.length >> 1]);
      }
    }
  }
  /** mesh-frame v of a front vertex, moved onto the cap when it lies on a protruding brim */
  // Eyes: AI faces often have the eyes a bit higher or lower than the picture (other face proportions).
  // Find the picture's eyes (two dark irises above the nose) and the mesh's eyes (the bulge just above the
  // lower-lid crease, below the same spot), then slide the picture between brim/forehead and nose so the
  // eyes land on the mesh eyes. Nose and mouth stay where they are. Only used when both sides agree.
  let eyeShift = 0, eyeRow = -1, faceTop = -1, noseRow = -1;
  let headC = -1, headW = 0, noseY = -1; // for the face fit below
  let eyeAnchors: [number, number][] = []; // (mesh row, picture-row offset), piecewise linear
  {
    // centre of the head, not of the whole model: a backpack, tail or raised arm on one side shifts the box
    let top = 0;
    while (top < DH - 1 && !zFront.subarray(top * DW, top * DW + DW).some((z) => z > -Infinity)) top++;
    const mids: number[] = [];
    for (let y = top + Math.round(DH * 0.01); y < Math.min(DH, top + Math.round(DH * 0.12)); y++) {
      let l = -1, r = -1;
      for (let x = 0; x < DW; x++) if (zFront[y * DW + x] > -Infinity) { if (l < 0) l = x; r = x; }
      if (l >= 0) mids.push((l + r) / 2);
    }
    const c = mids.length ? Math.round(mids.sort((p, q) => p - q)[mids.length >> 1]) : DW >> 1;
    {
      const ws: number[] = [];
      for (let y = top + Math.round(DH * 0.01); y < Math.min(DH, top + Math.round(DH * 0.12)); y++) {
        let l = -1, r = -1;
        for (let x = 0; x < DW; x++) if (zFront[y * DW + x] > -Infinity) { if (l < 0) l = x; r = x; }
        if (l >= 0) ws.push(r - l);
      }
      headW = ws.length ? Math.max(...ws) : 0;
    }
    headC = c;
    while (top < DH && zFront[top * DW + c] === -Infinity) top++;
    let start = visorLedge >= 0 ? visorLedge + Math.round(DH * 0.015) : top + Math.round(DH * 0.05);
    let nz = -Infinity, nx = c, ny = -1, firstY = -1, maxPeak = 0, yEnd = DH;
    const side = Math.round(DW * 0.04);
    const peakAt = (x: number, y: number) => {
      const z = zFront[y * DW + x], l = zFront[y * DW + x - side], r = zFront[y * DW + x + side];
      return z === -Infinity || l === -Infinity || r === -Infinity ? -Infinity : z - Math.max(l, r);
    };
    const findNose = () => {
      nz = -Infinity; nx = c; ny = -1; firstY = -1; maxPeak = 0;
      // nose tip = the most "peaked" point (sticks out more than the face beside it); a hair fringe or
      // brim can be further forward, but it is wide and flat, so it does not win here
      // stop above the chin: the first row where the centre falls far back (neck / hood opening)
      yEnd = Math.min(DH, start + Math.round(DH * 0.16));
      for (let y = start + Math.round(DH * 0.03); y < yEnd; y++) {
        const z = zFront[y * DW + c], zs0 = zFront[start * DW + c];
        if (z === -Infinity || (zs0 > -Infinity && z < zs0 - size.y * 0.04)) { yEnd = Math.max(start + Math.round(DH * 0.03), y - Math.round(DH * 0.03)); break; }
      }
      for (let y = start; y < yEnd; y++) for (let x = c - Math.round(DW * 0.05); x <= c + Math.round(DW * 0.05); x++) maxPeak = Math.max(maxPeak, peakAt(x, y));
      // the first clearly peaked spot from the top is the nose (chin, collar, bag come later)
      for (let y = start; y < yEnd && firstY < 0; y++)
        for (let x = c - Math.round(DW * 0.05); x <= c + Math.round(DW * 0.05); x++) if (peakAt(x, y) > maxPeak * 0.6) { firstY = y; break; }
      if (firstY >= 0)
        for (let y = firstY; y < Math.min(yEnd, firstY + Math.round(DH * 0.03)); y++)
          for (let x = c - Math.round(DW * 0.05); x <= c + Math.round(DW * 0.05); x++) {
            const z = zFront[y * DW + x];
            if (peakAt(x, y) > maxPeak * 0.3 && z > nz) { nz = z; ny = y; nx = x; }
          }
    };
    findNose();
    if (ny <= start + DH * 0.03 && visorLedge < 0) {
      // a frame around the face (hijab or hood rim, thick fringe) made the "nose": its edge is a ledge where
      // the depth drops going down. Look again below the strongest such ledge in the upper head.
      let best = 0, by = -1;
      for (let y = top + Math.round(DH * 0.02); y < top + Math.round(DH * 0.16); y++) {
        let drop = 0, k = 0;
        for (let x = c - 3; x <= c + 3; x++) { const za = zFront[y * DW + x], zb = zFront[(y + 4) * DW + x]; if (za > -Infinity && zb > -Infinity) { drop += za - zb; k++; } }
        if (k && drop / k > best) { best = drop / k; by = y; }
      }
      if (by >= 0 && best > size.y * 0.006) { start = by + 4 + Math.round(DH * 0.015); findNose(); }
    }
    noseY = ny > start + DH * 0.03 ? ny : -1;
    const lumAt = (x: number, y: number) => { const q = rgb(x, y); return q ? 0.299 * q[0] + 0.587 * q[1] + 0.114 * q[2] : -1; };
    if (ny > start + DH * 0.03) {
      const skinL: number[] = [];
      for (let y = ny - Math.round(DH * 0.02); y < ny; y++) for (let x = nx - Math.round(DW * 0.05); x <= nx + Math.round(DW * 0.05); x++) { const l = lumAt(x, y); if (l >= 0) skinL.push(l); }
      skinL.sort((p, q) => p - q);
      const skin = skinL[skinL.length >> 1] ?? 0;
      const y0 = Math.max(start - Math.round(DH * 0.03), ny - Math.round(DH * 0.12)), y1 = ny - Math.round(DH * 0.015);
      const eyes: { y: number; x: number }[] = [];
      for (const side of [-1, 1]) {
        const xa = side < 0 ? nx - Math.round(DW * 0.14) : nx + Math.round(DW * 0.02), xb = side < 0 ? nx - Math.round(DW * 0.02) : nx + Math.round(DW * 0.14);
        // lowest band of dark rows above the nose = the eye (eyebrows/hair are higher)
        let bandEnd = -1, bandStart = -1;
        for (let y = y1; y >= y0; y--) {
          let n = 0;
          for (let x = xa; x <= xb; x++) { const l = lumAt(x, y); if (l >= 0 && l < skin * 0.45) n++; }
          const on = n > Math.max(2, DW * 0.008);
          if (on && bandEnd < 0) bandEnd = y;
          if (!on && bandEnd >= 0) { bandStart = y + 1; break; }
        }
        if (bandEnd < 0 || bandStart < 0) break;
        let sy = 0, sx = 0, n = 0;
        for (let y = bandStart; y <= bandEnd; y++) for (let x = xa; x <= xb; x++) { const l = lumAt(x, y); if (l >= 0 && l < skin * 0.45) { sy += y; sx += x; n++; } }
        eyes.push({ y: sy / n, x: sx / n });
      }
      if (eyes.length === 2 && Math.abs(eyes[0].y - eyes[1].y) < DH * 0.02) {
        // mesh eye per side: strongest crease (vertical concavity) near the picture eye, then the bulge above it
        const zs = (x: number, y: number) => { let a = 0, k = 0; for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const z = zFront[(y + dy) * DW + x + dx]; if (z > -Infinity) { a += z; k++; } } return k ? a / k : 0; };
        const d2 = (x0: number, x1: number, y: number) => { let a = 0; for (let x = x0; x <= x1; x++) a += zs(x, y + 2) + zs(x, y - 2) - 2 * zs(x, y); return a / (x1 - x0 + 1); };
        const meshEyes: number[] = [];
        /** where the hair (fringe) ends and the forehead starts in this column: after the steepest backward step */
        const hairEnd = (x: number, y0: number, y1: number) => {
          let bestD = 0, by = -1;
          for (let y = y0; y + 4 < y1; y++) {
            const za = zFront[y * DW + x], zb = zFront[(y + 4) * DW + x];
            if (za === -Infinity || zb === -Infinity) continue;
            if (za - zb > bestD) { bestD = za - zb; by = y; }
          }
          if (by < 0 || bestD < size.y * 0.006) return -1;
          let y = by;
          while (y + 4 < y1 && zFront[y * DW + x] - zFront[(y + 4) * DW + x] > bestD * 0.25) y++;
          return y + 2;
        };
        // a hair fringe makes a strong crease too: look for the eyes below it
        let hairStop = start, meshHairRow = -1;
        if (visorLedge < 0) {
          const hs: number[] = [];
          const eyAvg = (eyes[0].y + eyes[1].y) / 2;
          for (let x = c - Math.round(DW * 0.08); x <= c + Math.round(DW * 0.08); x++) {
            const h = hairEnd(x, top + Math.round(DH * 0.02), Math.round(eyAvg + DH * 0.01));
            if (h >= 0) hs.push(h);
          }
          if (hs.length > DW * 0.1) { meshHairRow = hs.sort((p, q) => p - q)[hs.length >> 1]; hairStop = Math.max(start, meshHairRow); }
        }
        {
          // both eyes sit at the same height: add up their row profiles (one noisy side cannot mislead)
          const ey = (eyes[0].y + eyes[1].y) / 2;
          const a = Math.max(Math.round(ey - DH * 0.04), hairStop + Math.round(DH * 0.005)), b = Math.min(Math.round(ey + DH * 0.06), ny - 2);
          const prof: number[] = [];
          for (let y = a; y < b; y++) {
            let v = 0;
            for (const e of eyes) v += d2(Math.round(e.x - DW * 0.03), Math.round(e.x + DW * 0.03), y);
            prof.push(v);
          }
          // eyeball = the lowest clear bulge (convex row) above the nose; the brow ridge is a bulge too, but higher
          const minV = Math.min(0, ...prof);
          let bulge = -1;
          for (let k = prof.length - 2; k >= 1; k--)
            if (prof[k] <= prof[k - 1] && prof[k] <= prof[k + 1] && prof[k] < minV * 0.3 && a + k < ny - DH * 0.01) { bulge = a + k; break; }
          if (bulge >= 0) meshEyes.push(bulge, bulge);
        }
        if (meshEyes.length === 2 && Math.abs(meshEyes[0] - meshEyes[1]) < DH * 0.015) {
          const pe = (eyes[0].y + eyes[1].y) / 2, me = (meshEyes[0] + meshEyes[1]) / 2;
          const top0 = visorLedge >= 0 ? visorLedge : start - Math.round(DH * 0.03);
          // the mesh eye must sit clearly below the brim/forehead (not a closed eye hidden in the brim's shadow)
          if (Math.abs(pe - me) > DH * 0.004 && Math.abs(pe - me) < DH * 0.04 && me - top0 > DH * 0.03 && me < ny) {
            eyeShift = pe - me; eyeRow = me; faceTop = top0; noseRow = ny + Math.round((ny - me) * 0.6);
            const band = DH * 0.012;
            if (visorLedge >= 0) {
              // under a brim: the strip from the brim to the eyes moves as one piece
              eyeAnchors = [[faceTop - 2, 0], [faceTop - 1, eyeShift], [eyeRow + band, eyeShift], [noseRow, 0]];
            } else {
              // no brim: stretch from the top of the head; if the hairline can be found on both, pin it too
              // (so the forehead skin does not land on the hair and the hair not on the forehead)
              eyeAnchors = [[top, 0]];
              const sk = [0, 0, 0]; let ns = 0;
              for (let y = ny - Math.round(DH * 0.02); y < ny; y++) for (let x = nx - Math.round(DW * 0.04); x <= nx + Math.round(DW * 0.04); x++) { const q = rgb(x, y); if (q) { sk[0] += q[0]; sk[1] += q[1]; sk[2] += q[2]; ns++; } }
              const picHair: number[] = [];
              if (ns && meshHairRow > 0) {
                sk[0] /= ns; sk[1] /= ns; sk[2] /= ns;
                for (let x = c - Math.round(DW * 0.08); x <= c + Math.round(DW * 0.08); x++) {
                  let run = 0;
                  for (let y = top + Math.round(DH * 0.01); y < pe - DH * 0.02; y++) {
                    const q = rgb(x, y);
                    run = q && Math.hypot(q[0] - sk[0], q[1] - sk[1], q[2] - sk[2]) < 60 ? run + 1 : 0;
                    if (run === 2) { picHair.push(y - 1); break; }
                  }
                }
              }
              const span = Math.round(DW * 0.08) * 2 + 1;
              if (picHair.length > span * 0.6) {
                const mh = meshHairRow, ph = picHair.sort((p, q) => p - q)[picHair.length >> 1];
                if (ph > top && Math.abs(ph - mh) < DH * 0.08 && ph < pe - DH * 0.015 && mh < eyeRow - band - 2) eyeAnchors.push([mh, ph - mh]);
              }
              eyeAnchors.push([eyeRow - band, eyeShift], [eyeRow + band, eyeShift], [noseRow, 0]);
            }
          }
        }
      }
    }
  }
  // Whole-face fit (when the eye alignment above found nothing to do): the AI often makes the face a bit
  // smaller, wider or off-centre inside a hijab / hood / hair frame. Line up the picture's face details
  // (colour edges: eyes, brows, nose, mouth, the frame's edge) with the mesh relief (creases and bumps)
  // by a scale + shift of the face area only, fading out towards the outline of the head.
  let faceFit: { tx: number; sx: number; ty: number; sy: number; cx: number; cy: number; ax: number; ay: number } | null = null;
  let faceGain = 0;
  if (!eyeAnchors.length && !visorColumns && noseY > 0 && headW > DW * 0.08) {
    const k = (DH / (size.y || 1)) / (DW / (size.x || 1)); // rows per column of the same length
    const cF = fromBack ? DW - 1 - headC : headC;
    const bx0 = Math.max(1, Math.round(cF - headW * 0.3)), bx1 = Math.min(DW - 2, Math.round(cF + headW * 0.3));
    const by0 = Math.max(1, Math.round(noseY - headW * 0.45 * k)), by1 = Math.min(DH - 2, Math.round(noseY + headW * 0.22 * k));
    const mx = Math.round(headW * 0.2), my = Math.round(headW * 0.2 * k);
    const rx0 = Math.max(0, bx0 - mx), rx1 = Math.min(DW, bx1 + mx), ry0 = Math.max(0, by0 - my), ry1 = Math.min(DH, by1 + my);
    const RW = rx1 - rx0, RH = ry1 - ry0;
    if (RW > 8 && RH > 8 && by1 - by0 > 8) {
      // mesh: |laplacian| of the (smoothed) depth; picture: colour gradient
      const zr = new Float32Array(RW * RH), pr = new Float32Array(RW * RH * 3), ok = new Uint8Array(RW * RH);
      let zmin = Infinity;
      for (let y = 0; y < RH; y++) for (let x = 0; x < RW; x++) {
        const gx = rx0 + x, z = zFront[(ry0 + y) * DW + (fromBack ? DW - 1 - gx : gx)];
        if (z > -Infinity) zmin = Math.min(zmin, z);
      }
      for (let y = 0; y < RH; y++) for (let x = 0; x < RW; x++) {
        const gx = rx0 + x, z = zFront[(ry0 + y) * DW + (fromBack ? DW - 1 - gx : gx)];
        zr[y * RW + x] = z > -Infinity ? z : zmin;
        const q = rgb(gx, ry0 + y);
        if (q) { ok[y * RW + x] = 1; pr[(y * RW + x) * 3] = q[0]; pr[(y * RW + x) * 3 + 1] = q[1]; pr[(y * RW + x) * 3 + 2] = q[2]; }
      }
      const zb = blur(zr, RW, RH, 1);
      const chan = [0, 1, 2].map((ch) => blur(Float32Array.from({ length: RW * RH }, (_, i) => pr[i * 3 + ch]), RW, RH, 1));
      const mf = new Float32Array(RW * RH), pf = new Float32Array(RW * RH);
      for (let y = 1; y < RH - 1; y++) for (let x = 1; x < RW - 1; x++) {
        const i = y * RW + x;
        mf[i] = Math.abs(zb[i - 1] + zb[i + 1] + zb[i - RW] + zb[i + RW] - 4 * zb[i]) / (size.y || 1);
        if (!ok[i]) continue;
        let g2 = 0;
        for (const cb of chan) { const gx = cb[i + 1] - cb[i - 1], gy = cb[i + RW] - cb[i - RW]; g2 += gx * gx + gy * gy; }
        pf[i] = Math.sqrt(g2);
      }
      const logn = (a: Float32Array) => {
        const b2 = blur(a, RW, RH, 1.5), vals: number[] = [];
        for (let y = by0 - ry0; y < by1 - ry0; y++) for (let x = bx0 - rx0; x < bx1 - rx0; x++) vals.push(b2[y * RW + x]);
        vals.sort((p, q) => p - q);
        const med = vals[vals.length >> 1] || 1e-9;
        for (let i = 0; i < b2.length; i++) b2[i] = Math.log1p(b2[i] / med);
        return b2;
      };
      const M = logn(mf), Pf = logn(pf);
      // sample points of the face box (every 2nd cell), mesh values standardised
      const pts: number[] = [], mv: number[] = [];
      for (let y = by0; y < by1; y += 2) for (let x = bx0; x < bx1; x += 2) { pts.push(x, y); mv.push(M[(y - ry0) * RW + (x - rx0)]); }
      const n = mv.length, mm = mv.reduce((p, q) => p + q, 0) / n;
      const ms = Math.sqrt(mv.reduce((p, q) => p + (q - mm) * (q - mm), 0) / n) || 1;
      for (let i = 0; i < n; i++) mv[i] = (mv[i] - mm) / ms;
      const samp = (x: number, y: number) => {
        x -= rx0; y -= ry0;
        if (x < 0 || y < 0 || x > RW - 1.001 || y > RH - 1.001) return 0;
        const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, i = y0 * RW + x0;
        return (Pf[i] * (1 - fx) + Pf[i + 1] * fx) * (1 - fy) + (Pf[i + RW] * (1 - fx) + Pf[i + RW + 1] * fx) * fy;
      };
      const score = (tx: number, sx: number, ty: number, sy: number) => {
        let s1 = 0, s2 = 0, s3 = 0;
        for (let i = 0; i < n; i++) {
          const v = samp(cF + tx + (pts[i * 2] - cF) * sx, by0 + ty + (pts[i * 2 + 1] - by0) * sy);
          s1 += v; s2 += v * v; s3 += v * mv[i];
        }
        const mean = s1 / n, sd = Math.sqrt(Math.max(1e-12, s2 / n - mean * mean));
        return s3 / n / sd;
      };
      const base = score(0, 1, 0, 1);
      const stx = headW * 0.017, sty = headW * 0.017 * k, lim = 8;
      let best = base, bp = [0, 1, 0, 1];
      for (let a = -lim; a <= lim; a++) for (const sx of [0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1])
        for (let b2 = -lim; b2 <= lim; b2++) for (const sy of [0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.25]) {
          const sc = score(a * stx, sx, b2 * sty, sy);
          if (sc > best) { best = sc; bp = [a * stx, sx, b2 * sty, sy]; }
        }
      // polish
      for (let it = 0; it < 3; it++) for (const [j, d] of [[0, stx / 3], [1, 0.0167], [2, sty / 3], [3, 0.0167]] as [number, number][])
        for (const sg of [-1, 1]) { const q = bp.slice(); q[j] += sg * d; const sc = score(q[0], q[1], q[2], q[3]); if (sc > best) { best = sc; bp = q; } }
      faceGain = best - base;
      const atEdge = Math.abs(bp[0]) > stx * (lim - 0.5) || Math.abs(bp[2]) > sty * (lim - 0.5);
      if (faceGain > 0.15 && best > 0.3 && !atEdge)
        faceFit = { tx: bp[0], sx: bp[1], ty: bp[2], sy: bp[3], cx: cF, cy: by0, ax: (bx1 - bx0) / 2, ay: (by1 - by0) / 2 };
    }
  }
  /** front-side (u, v) of the mesh → (u, v) after the face fit */
  const faceWarp = (fu: number, v: number): [number, number] => {
    if (!faceFit) return [fu, v];
    const F = faceFit, x = fu * DW - 0.5, y = (1 - v) * DH - 0.5;
    const ex = (x - F.cx) / F.ax, ey = (y - (F.cy + F.ay)) / F.ay, r = Math.sqrt(Math.sqrt(ex ** 4 + ey ** 4)); // rounded box
    const w = r <= 1 ? 1 : r >= 1.6 ? 0 : 1 - THREE.MathUtils.smoothstep(r, 1, 1.6);
    if (!w) return [fu, v];
    const nx = x + w * (F.cx + F.tx + (x - F.cx) * F.sx - x), ny2 = y + w * (F.cy + F.ty + (y - F.cy) * F.sy - y);
    return [(nx + 0.5) / DW, 1 - (ny2 + 0.5) / DH];
  };

  /** mesh row → picture row offset (rows) for the eye alignment: full at the eyes, fading to 0 at the brim/forehead and the nose */
  // The whole strip from the brim down to just below the eyes moves as one piece (eyes keep their shape);
  // below that it fades out towards the mouth.
  const eyeOffset = (y: number) => {
    const A = eyeAnchors;
    if (!A.length || y <= A[0][0] || y >= A[A.length - 1][0]) return 0;
    for (let i = 1; i < A.length; i++) if (y <= A[i][0]) {
      const [y0, o0] = A[i - 1], [y1, o1] = A[i];
      return o0 + ((o1 - o0) * (y - y0)) / Math.max(1e-6, y1 - y0);
    }
    return 0;
  };

  const visorV = (p: THREE.Vector3, v: number) => {
    const [x, y] = toD(p), xi = Math.min(DW - 1, Math.max(0, Math.floor(x))), yi = Math.floor(y);
    if (eyeAnchors.length) v -= eyeOffset(y) / DH;
    if (!visorColumns) return v;
    const z0 = visor[xi * 4];
    if (z0 < 0 || yi < z0 || yi > visor[xi * 4 + 1]) return v;
    // below the brim edge, the face behind the brim keeps its colours
    if (yi >= visor[xi * 4 + 3] && sgn * p.z < visorFace[xi] + size.y * 0.0125) return v;
    return 1 - (visor[xi * 4 + 2] + 0.5) / DH;
  };

  // Side pictures (optional, left and/or right). Each is matched to the mesh seen from +X and from −X:
  // the profile silhouette tells which way the face points, and so which side of the body it shows.
  type SideView = { cam: 1 | -1; fit: Fit; depth: Float32Array; SW: number; SH: number; tile: HTMLCanvasElement };
  const sideViews: Record<string, SideView> = {};
  const sides: SideUse[] = [], sideMatch: number[] = [];
  if (opts.sideImages?.length) {
    const sgw = 96, sgh = Math.max(8, Math.min(256, Math.round((96 * size.y) / (size.z || 1))));
    const profile = new Uint8Array(sgw * sgh); // seen from −X: image right = +Z
    const SW = 200, SH = Math.max(16, Math.min(640, Math.round((SW * size.y) / (size.z || 1))));
    const depthPlus = new Float32Array(SW * SH).fill(-Infinity), depthMinus = new Float32Array(SW * SH).fill(-Infinity);
    for (const mesh of meshes) {
      const geo = mesh.geometry as THREE.BufferGeometry, pos = geo.getAttribute('position'), idx = geo.index;
      const tri = idx ? idx.count / 3 : pos.count / 3;
      for (let t = 0; t < tri; t++) {
        a.fromBufferAttribute(pos, idx ? idx.getX(t * 3) : t * 3).applyMatrix4(mesh.matrixWorld);
        b.fromBufferAttribute(pos, idx ? idx.getX(t * 3 + 1) : t * 3 + 1).applyMatrix4(mesh.matrixWorld);
        c.fromBufferAttribute(pos, idx ? idx.getX(t * 3 + 2) : t * 3 + 2).applyMatrix4(mesh.matrixWorld);
        for (const [W2, H2, kind] of [[sgw, sgh, 0], [SW, SH, 1]] as const) {
          const P = [a, b, c].map((q) => [((q.z - box.min.z) / (size.z || 1)) * W2, (1 - (q.y - box.min.y) / (size.y || 1)) * H2, q.x]);
          const [[ax, ay, axx], [bx, by, bxx], [cx, cy, cxx]] = P;
          const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
          if (Math.abs(den) < 1e-9) continue;
          const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(W2 - 1, Math.ceil(Math.max(ax, bx, cx)));
          const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(H2 - 1, Math.ceil(Math.max(ay, by, cy)));
          for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
            const px = x + 0.5, py = y + 0.5;
            const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / den;
            const l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / den, l3 = 1 - l1 - l2;
            if (l1 < -0.01 || l2 < -0.01 || l3 < -0.01) continue;
            const k = y * W2 + x;
            if (kind === 0) { profile[k] = 1; continue; }
            const xx = l1 * axx + l2 * bxx + l3 * cxx;
            if (xx > depthPlus[k]) depthPlus[k] = xx;
            if (-xx > depthMinus[k]) depthMinus[k] = -xx;
          }
        }
      }
    }
    for (const blob of opts.sideImages) {
      const bmp = await createImageBitmap(blob);
      const an = analyse(bmp);
      const sAspect = an.rect.w / an.rect.h;
      const stw = Math.max(16, Math.round(sAspect >= 1 ? tile : tile * sAspect)), sth = Math.max(16, Math.round(sAspect >= 1 ? tile / sAspect : tile));
      const sk = keyedTile(bmp, an.rect, an.bg, stw, sth);
      bmp.close?.();
      const pm = imageMask(sk, sgw, sgh);
      const asMinus = iou(profile, pm, sgw, sgh, false), asPlus = iou(profile, pm, sgw, sgh, true);
      const cam: 1 | -1 = asPlus > asMinus ? 1 : -1;
      // character's left is +X when it faces +Z
      const which: SideUse = (cam === 1) === (sgn > 0) ? 'left' : 'right';
      sideMatch.push(Math.max(asPlus, asMinus));
      if (sideViews[cam]) { sides.push(null); continue; }
      const oriented = new Uint8Array(sgw * sgh);
      for (let y = 0; y < sgh; y++) for (let x = 0; x < sgw; x++) oriented[y * sgw + x] = profile[y * sgw + (cam === 1 ? sgw - 1 - x : x)];
      sideViews[cam] = { cam, fit: fitPicture(oriented, pm, sgw, sgh), depth: cam === 1 ? depthPlus : depthMinus, SW, SH, tile: padOpaque(sk) };
      sides.push(which);
    }
  }

  // Atlas, four tiles: front picture (edges padded) | back picture if given, otherwise nearest-edge colours
  // of the front picture | side picture seen from +X | side picture seen from −X.
  const atlas = canvas(tw * 4, th), ax2 = ctx2d(atlas);
  if (sideViews[1]) ax2.drawImage(sideViews[1].tile, tw * 2, 0, tw, th);
  if (sideViews[-1]) ax2.drawImage(sideViews[-1].tile, tw * 3, 0, tw, th);
  ax2.drawImage(padOpaque(keyed), 0, 0);
  // Without side pictures, tile 3 holds the front picture (mixed with the back picture, if given) with the
  // rim cut away, for the surfaces that face sideways (see insetTile).
  const insetSides = !sideViews[1] && !sideViews[-1];
  const rim = Math.max(2, Math.round(tw * 0.015));
  if (insetSides) ax2.drawImage(insetTile(keyed, rim), tw * 2, 0);
  let usedBackImage = false, backFlipped = false, backMatch = 0;
  if (opts.backImage) {
    const backBmp = await createImageBitmap(opts.backImage);
    const back = analyse(backBmp);
    const backKeyed = keyedTile(backBmp, back.rect, back.bg, tw, th);
    ax2.drawImage(padOpaque(backKeyed), tw, 0);
    backBmp.close?.();
    usedBackImage = true;
    // A real back view is the front silhouette mirrored left↔right. Many "back" pictures are drawn
    // facing the same way as the front one (e.g. tails still on the left); those must not be mirrored.
    const backMask = imageMask(backKeyed, gw, gh);
    const frontRef = fromBack ? meshMask.map((_, i) => meshMask[Math.floor(i / gw) * gw + (gw - 1 - (i % gw))]) : meshMask;
    const asBack = iou(frontRef, backMask, gw, gh, true), asSame = iou(frontRef, backMask, gw, gh, false);
    backFlipped = asSame > asBack + 0.02;
    backMatch = Math.max(asBack, asSame);
    if (insetSides) {
      // sides: half front picture, half back picture (lined up left↔right), so the colour does not jump
      // where the front picture ends and the back one begins
      const ib = insetTile(backKeyed, rim);
      const bc = canvas(tw, th), bx = ctx2d(bc);
      if (!backFlipped) { bx.translate(tw, 0); bx.scale(-1, 1); }
      bx.drawImage(ib, 0, 0);
      const fd = ax2.getImageData(tw * 2, 0, tw, th), f = fd.data;
      const bdI = bx.getImageData(0, 0, tw, th), bd = bdI.data;
      // Where both pictures show about the same colour (same material) the two side tiles get the same
      // mix, so there is no seam where front meets back. Where they differ (an eye in front, rock behind)
      // each side keeps its own picture: the front half of the side the front, the back half the back.
      for (let i = 0; i < f.length; i += 4) {
        const diff = Math.abs(f[i] - bd[i]) + Math.abs(f[i + 1] - bd[i + 1]) + Math.abs(f[i + 2] - bd[i + 2]);
        if (diff < 160) for (let k = 0; k < 3; k++) f[i + k] = bd[i + k] = (f[i + k] + bd[i + k]) >> 1;
      }
      ax2.putImageData(fd, tw * 2, 0);
      // tile 4 holds the back side in the back picture's own orientation (undo the mirroring above)
      bx.putImageData(bdI, 0, 0);
      ax2.save(); ax2.beginPath(); ax2.rect(tw * 3, 0, tw, th); ax2.clip();
      if (!backFlipped) { ax2.translate(tw * 4, 0); ax2.scale(-1, 1); ax2.drawImage(bc, 0, 0); } else ax2.drawImage(bc, tw * 3, 0);
      ax2.restore();
    }
  } else {
    ax2.drawImage(edgeColourTile(keyed, tw, th), tw, 0);
  }
  const texture = new THREE.CanvasTexture(atlas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.name = 'vnxy_projected';
  texture.anisotropy = 8;
  // collectible vinyl finish: soft satin surface with a light clear coat (shine on the curves), while a
  // little self-light keeps the picture's colours readable in dark corners
  const material = new THREE.MeshPhysicalMaterial({
    map: texture, roughness: 0.55, metalness: 0, clearcoat: 0.5, clearcoatRoughness: 0.35,
    emissive: new THREE.Color(0xffffff), emissiveMap: texture, emissiveIntensity: 0.25,
    name: 'VNXY_Projected',
  });

  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), n = new THREE.Vector3();
  for (const mesh of meshes) {
    let geo = mesh.geometry as THREE.BufferGeometry;
    if (geo.index) geo = geo.toNonIndexed();
    const pos = geo.getAttribute('position');
    const uv = new Float32Array(pos.count * 2);
    const world = (i: number, out: THREE.Vector3) => out.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    for (let i = 0; i + 2 < pos.count; i += 3) {
      world(i, a); world(i + 1, b); world(i + 2, c);
      n.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a)).normalize();
      const facing = fromBack ? -n.z : n.z;
      // Front picture only where this surface is really seen from the front (not covered by something nearer).
      g.copy(a).add(b).add(c).multiplyScalar(1 / 3);
      const seenFront = sgn * g.z >= zFront[cellOf(g)] - depthEps;
      const half = facing >= -0.15 && seenFront ? 0 : 0.5;
      // Surfaces facing mostly sideways take the side picture of that side, when there is one and they are
      // really seen from that side (not behind an arm, say).
      let sideCam: 1 | -1 | 0 = 0;
      if (Math.abs(n.x) > 0.55 && Math.abs(n.x) > Math.abs(n.z)) {
        const cam: 1 | -1 = n.x > 0 ? 1 : -1, sv = sideViews[cam];
        if (sv) {
          const sx = Math.min(sv.SW - 1, Math.max(0, Math.floor(((g.z - box.min.z) / (size.z || 1)) * sv.SW)));
          const sy = Math.min(sv.SH - 1, Math.max(0, Math.floor((1 - (g.y - box.min.y) / (size.y || 1)) * sv.SH)));
          if (cam * g.x >= sv.depth[sy * sv.SW + sx] - depthEps) sideCam = cam;
        }
      }
      if (facing >= -0.15 && !seenFront) hidden++;
      const sideways = insetSides && Math.abs(n.x) > 0.5 && Math.abs(n.x) > Math.abs(n.z);
      // A sideways surface takes the front picture only on the front half of the body's depth, the back
      // picture behind it (an ear or cheek at the edge of the front picture no longer runs to the back of
      // the head). Where both pictures have the same colour the two tiles are identical, so no seam.
      let hh = half;
      if (sideways) { const k = cellOf(g); if (zBack[k] < Infinity && zFront[k] > -Infinity) hh = sgn * g.z >= (zFront[k] + zBack[k]) / 2 && seenFront ? 0 : 0.5; }
      [a, b, c].forEach((p, k) => {
        let u = (p.x - box.min.x) / (size.x || 1);
        if (fromBack) u = 1 - u;
        // A picture taken from behind shows the character mirrored left↔right.
        // (unless the picture was drawn facing the same way as the front, see backFlipped).
        if (hh === 0.5 && usedBackImage && !backFlipped) u = 1 - u;
        let v = (p.y - box.min.y) / (size.y || 1);
        let slot = sideways ? (hh === 0 ? 2 : usedBackImage ? 3 : 1) : hh === 0 ? 0 : 1;
        if (sideCam) {
          const f = sideViews[sideCam].fit;
          let su = (p.z - box.min.z) / (size.z || 1); // seen from −X: image right = +Z
          if (sideCam === 1) su = 1 - su;
          u = (su - f.tx - (1 - f.sx) / 2) / f.sx;
          v = 1 - ((1 - v) - f.ty - (1 - f.sy) / 2) / f.sy;
          slot = sideCam === 1 ? 2 : 3;
        } else if (sideways && hh === 0) [u, v] = toPicture(u, v);
        else if (hh === 0) { [u, v] = faceWarp(u, visorV(p, v)); [u, v] = toPicture(u, v); } // front picture: silhouette-fitted + per-part detail alignment
        uv[(i + k) * 2] = (slot + THREE.MathUtils.clamp(u, 0.001, 0.999)) / 4;
        uv[(i + k) * 2 + 1] = THREE.MathUtils.clamp(v, 0.001, 0.999);
      });
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    const merged = mergeVertices(geo, 1e-5);
    if (merged !== geo) geo.dispose();
    geo = merged;
    if (geo !== mesh.geometry) mesh.geometry.dispose();
    mesh.geometry = geo;
    const old = mesh.material;
    (Array.isArray(old) ? old : [old]).forEach((m) => m.dispose());
    mesh.material = material;
  }

  const out = await new GLTFExporter().parseAsync(scene, { binary: true });
  texture.dispose();
  return { blob: new Blob([out as ArrayBuffer], { type: 'model/gltf-binary' }), fromBack, matchFront, matchBack, usedBackImage, backFlipped, backMatch, hiddenTriangles: hidden, fitBefore, fitAfter: fit.iou, partsAligned: shifts?.moved ?? 0, visorFixed: visorColumns > 0, eyesAligned: eyeShift !== 0, faceAligned: !!faceFit, sides, sideMatch };
}
