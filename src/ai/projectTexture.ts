import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Colors an untextured AI mesh by projecting the original reference image onto it from the front.
 * Runs entirely in the browser (no GPU quota, no network).
 *
 * Honest limits: the front matches the picture; the back gets a blurred copy of the picture (so the
 * face is not printed on the back of the head) and sides are stretched. It is not real texture generation.
 */
export type ProjectOptions = { fromBack?: boolean; tileSize?: number };

type Rect = { x: number; y: number; w: number; h: number };

/** Find the character inside the picture: transparent pixels or pixels close to the corner (background) colour are ignored. */
function foregroundRect(img: ImageBitmap): Rect {
  const scale = Math.min(1, 400 / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale)), h = Math.max(1, Math.round(img.height * scale));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const px = (x: number, y: number) => { const i = (y * w + x) * 4; return [d[i], d[i + 1], d[i + 2], d[i + 3]]; };
  const corners = [px(0, 0), px(w - 1, 0), px(0, h - 1), px(w - 1, h - 1)];
  const bg = [0, 1, 2].map((k) => corners.reduce((a, cc) => a + cc[k], 0) / 4);
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = px(x, y);
      if (a < 128) continue;
      const dist = Math.abs(r - bg[0]) + Math.abs(g - bg[1]) + Math.abs(b - bg[2]);
      if (dist < 60) continue;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return { x: 0, y: 0, w: img.width, h: img.height };
  return { x: minX / scale, y: minY / scale, w: (maxX - minX + 1) / scale, h: (maxY - minY + 1) / scale };
}

/** Atlas: left half = the character as drawn, right half = a heavy blur of it (used for the back). */
function buildAtlas(img: ImageBitmap, r: Rect, tile: number): HTMLCanvasElement {
  const aspect = r.w / r.h;
  const tw = Math.max(16, Math.round(aspect >= 1 ? tile : tile * aspect));
  const th = Math.max(16, Math.round(aspect >= 1 ? tile / aspect : tile));
  const atlas = document.createElement('canvas');
  atlas.width = tw * 2; atlas.height = th;
  const ctx = atlas.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, tw, th);
  // Blur by shrinking and enlarging again (works in every browser, unlike ctx.filter on iOS Safari).
  const small = document.createElement('canvas');
  small.width = Math.max(4, Math.round(tw / 24)); small.height = Math.max(4, Math.round(th / 24));
  const sctx = small.getContext('2d')!;
  sctx.imageSmoothingEnabled = true;
  sctx.drawImage(atlas, 0, 0, tw, th, 0, 0, small.width, small.height);
  ctx.drawImage(small, 0, 0, small.width, small.height, tw, 0, tw, th);
  return atlas;
}

export async function projectImageOntoModel(glb: Blob, image: Blob, opts: ProjectOptions = {}): Promise<Blob> {
  const fromBack = !!opts.fromBack;
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.parseAsync(await glb.arrayBuffer(), '');
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene);
  if (box.isEmpty()) throw new Error('Model tidak berisi geometri.');
  const size = box.getSize(new THREE.Vector3());

  const bitmap = await createImageBitmap(image);
  const rect = foregroundRect(bitmap);
  const atlas = buildAtlas(bitmap, rect, opts.tileSize ?? 1024);
  bitmap.close?.();

  const texture = new THREE.CanvasTexture(atlas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.name = 'vnxy_projected';
  const material = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.85, metalness: 0, name: 'VNXY_Projected' });

  const inset = (t: number) => 0.01 + THREE.MathUtils.clamp(t, 0, 1) * 0.98; // keep samples inside the character
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), n = new THREE.Vector3();
  const meshes: THREE.Mesh[] = [];
  scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });

  for (const mesh of meshes) {
    let geo = mesh.geometry as THREE.BufferGeometry;
    if (geo.index) geo = geo.toNonIndexed();
    // Each triangle gets its own vertices, so it can use either the front or the back half of the atlas.
    const pos = geo.getAttribute('position');
    const uv = new Float32Array(pos.count * 2);
    const world = (i: number, out: THREE.Vector3) => out.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    for (let i = 0; i + 2 < pos.count; i += 3) {
      world(i, a); world(i + 1, b); world(i + 2, c);
      n.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a)).normalize();
      const facing = fromBack ? -n.z : n.z;
      const half = facing >= -0.15 ? 0 : 0.5;
      [a, b, c].forEach((p, k) => {
        let u = (p.x - box.min.x) / (size.x || 1);
        if (fromBack) u = 1 - u;
        const v = (p.y - box.min.y) / (size.y || 1);
        uv[(i + k) * 2] = half + inset(u) * 0.5;
        uv[(i + k) * 2 + 1] = inset(v);
      });
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    // Re-share identical vertices (only the front/back seam stays split) to keep the file small.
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
  return new Blob([out as ArrayBuffer], { type: 'model/gltf-binary' });
}
