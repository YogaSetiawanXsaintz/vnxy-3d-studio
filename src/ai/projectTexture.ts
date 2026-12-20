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
export type ProjectOptions = { fromBack?: boolean | 'auto'; tileSize?: number; backImage?: Blob };
export type ProjectResult = { blob: Blob; fromBack: boolean; matchFront: number; matchBack: number; usedBackImage: boolean; backFlipped: boolean; backMatch: number; hiddenTriangles: number; fitBefore: number; fitAfter: number };

type Rect = { x: number; y: number; w: number; h: number };

const canvas = (w: number, h: number) => {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return c;
};
const ctx2d = (c: HTMLCanvasElement) => c.getContext('2d', { willReadFrequently: true })!;

/** Background colour (average of the corners) and character bounding box. */
function analyse(img: ImageBitmap): { bg: number[]; rect: Rect } {
  const scale = Math.min(1, 400 / Math.max(img.width, img.height));
  const c = canvas(img.width * scale, img.height * scale), x = ctx2d(c);
  x.drawImage(img, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height).data, w = c.width, h = c.height;
  const at = (px: number, py: number) => { const i = (py * w + px) * 4; return [d[i], d[i + 1], d[i + 2], d[i + 3]]; };
  const corners = [at(0, 0), at(w - 1, 0), at(0, h - 1), at(w - 1, h - 1)];
  const bg = [0, 1, 2].map((k) => corners.reduce((a, cc) => a + cc[k], 0) / 4);
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
    const [r, g, b, a] = at(px, py);
    if (a < 128 || Math.abs(r - bg[0]) + Math.abs(g - bg[1]) + Math.abs(b - bg[2]) < 60) continue;
    if (px < minX) minX = px; if (px > maxX) maxX = px; if (py < minY) minY = py; if (py > maxY) maxY = py;
  }
  const rect = maxX < 0 ? { x: 0, y: 0, w: img.width, h: img.height }
    : { x: minX / scale, y: minY / scale, w: (maxX - minX + 1) / scale, h: (maxY - minY + 1) / scale };
  return { bg, rect };
}

/** The character cropped to its bounding box, with the background made transparent. */
function keyedTile(img: ImageBitmap, r: Rect, bg: number[], tw: number, th: number): HTMLCanvasElement {
  const c = canvas(tw, th), x = ctx2d(c);
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
  const id = x.getImageData(0, 0, c.width, c.height), d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 128 || Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) < 60) d[i + 3] = 0;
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
  const tile = opts.tileSize ?? 1024;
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
  const zFront = new Float32Array(DW * DH).fill(-Infinity);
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

  // Atlas: left half = front picture (edges padded); right half = back picture if given,
  // otherwise nearest-edge colours of the front picture.
  const atlas = canvas(tw * 2, th), ax2 = ctx2d(atlas);
  ax2.drawImage(padOpaque(keyed), 0, 0);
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
  } else {
    ax2.drawImage(edgeColourTile(keyed, tw, th), tw, 0);
  }
  const texture = new THREE.CanvasTexture(atlas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.name = 'vnxy_projected';
  const material = new THREE.MeshStandardMaterial({
    map: texture, roughness: 0.9, metalness: 0,
    emissive: new THREE.Color(0xffffff), emissiveMap: texture, emissiveIntensity: 0.35, // keeps picture colours readable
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
      if (facing >= -0.15 && !seenFront) hidden++;
      [a, b, c].forEach((p, k) => {
        let u = (p.x - box.min.x) / (size.x || 1);
        if (fromBack) u = 1 - u;
        // A picture taken from behind shows the character mirrored left↔right.
        // (unless the picture was drawn facing the same way as the front, see backFlipped).
        if (half === 0.5 && usedBackImage && !backFlipped) u = 1 - u;
        let v = (p.y - box.min.y) / (size.y || 1);
        if (half === 0) { u = picU(u); v = picV(v); } // front picture: silhouette-fitted
        uv[(i + k) * 2] = half + THREE.MathUtils.clamp(u, 0.001, 0.999) * 0.5;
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
  return { blob: new Blob([out as ArrayBuffer], { type: 'model/gltf-binary' }), fromBack, matchFront, matchBack, usedBackImage, backFlipped, backMatch, hiddenTriangles: hidden, fitBefore, fitAfter: fit.iou };
}
