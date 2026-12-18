import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

/**
 * "Simple rig": a spine-and-head skeleton fitted to any standing character, without AI or GPU.
 *
 * Bones (Mixamo names so the light animations recognise them):
 *   Root (floor, keeps the feet planted) → Hips → Spine → Spine1 → Spine2 → Neck → Head
 * The neck is placed at the narrowest horizontal slice between 68 % and 92 % of the height.
 * Skin weights depend on height only, blended smoothly between neighbouring bones.
 * Good for gentle motions (breathing, head turn, sway, nod). It has no arm or leg bones.
 */
export type SimpleRigResult = { blob: Blob; neckRatio: number; bones: number; neckFound: boolean };

const smooth = (t: number) => { const x = THREE.MathUtils.clamp(t, 0, 1); return x * x * (3 - 2 * x); };

export async function simpleRig(glb: Blob): Promise<SimpleRigResult> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.parseAsync(await glb.arrayBuffer(), '');
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);

  const meshes: THREE.Mesh[] = [];
  scene.traverse((o) => { if ((o as THREE.Mesh).isMesh && !(o as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(o as THREE.Mesh); });
  if (!meshes.length) throw new Error('Model tidak berisi mesh yang bisa diberi tulang (atau sudah bertulang).');

  // Bake every mesh into world space, so the skeleton and geometry share one coordinate system.
  const geos = meshes.map((m) => { const g = (m.geometry as THREE.BufferGeometry).clone(); g.applyMatrix4(m.matrixWorld); return g; });
  const box = new THREE.Box3();
  geos.forEach((g) => { g.computeBoundingBox(); box.union(g.boundingBox!); });
  const size = box.getSize(new THREE.Vector3());
  const H = size.y || 1, y0 = box.min.y;

  // Horizontal width per height slice → narrowest slice near the top = neck.
  const slices = 60;
  const minX = new Array(slices).fill(Infinity), maxX = new Array(slices).fill(-Infinity);
  const sumX = new Array(slices).fill(0), sumZ = new Array(slices).fill(0), cnt = new Array(slices).fill(0);
  for (const g of geos) {
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const s = Math.min(slices - 1, Math.max(0, Math.floor(((y - y0) / H) * slices)));
      if (x < minX[s]) minX[s] = x; if (x > maxX[s]) maxX[s] = x;
      sumX[s] += x; sumZ[s] += z; cnt[s]++;
    }
  }
  // Neck = a narrow slice with clearly wider slices both above (head) and below (shoulders).
  // Long hair can hide the neck; then fall back to a typical proportion.
  const width = (s: number) => (cnt[s] ? maxX[s] - minX[s] : 0);
  let neckSlice = -1, best = Infinity;
  for (let s = Math.floor(0.6 * slices); s <= Math.floor(0.88 * slices); s++) {
    const w = width(s);
    if (!w) continue;
    let above = 0, below = 0;
    for (let k = s + 1; k <= Math.min(slices - 1, s + Math.round(0.12 * slices)); k++) above = Math.max(above, width(k));
    for (let k = Math.max(0, s - Math.round(0.12 * slices)); k < s; k++) below = Math.max(below, width(k));
    if (above > w * 1.12 && below > w * 1.12 && w < best) { best = w; neckSlice = s; }
  }
  const neckFound = neckSlice >= 0;
  if (!neckFound) neckSlice = Math.round(0.78 * slices);
  const neckRatio = (neckSlice + 0.5) / slices;
  const centre = (from: number, to: number) => {
    let sx = 0, sz = 0, n = 0;
    for (let s = Math.floor(from * slices); s < Math.ceil(to * slices); s++) { sx += sumX[s]; sz += sumZ[s]; n += cnt[s]; }
    return n ? new THREE.Vector2(sx / n, sz / n) : new THREE.Vector2((box.min.x + box.max.x) / 2, (box.min.z + box.max.z) / 2);
  };
  const torso = centre(0.4, neckRatio), head = centre(neckRatio, 1);

  // Bone heights (as a share of the height).
  const hipsR = Math.min(0.5, neckRatio - 0.3);
  const plan: { name: string; r: number; c: THREE.Vector2 }[] = [
    { name: 'Root', r: 0, c: torso },
    { name: 'Hips', r: hipsR, c: torso },
    { name: 'Spine', r: hipsR + (neckRatio - hipsR) * 0.25, c: torso },
    { name: 'Spine1', r: hipsR + (neckRatio - hipsR) * 0.5, c: torso },
    { name: 'Spine2', r: hipsR + (neckRatio - hipsR) * 0.75, c: torso },
    { name: 'Neck', r: neckRatio, c: head },
    { name: 'Head', r: Math.min(0.98, neckRatio + 0.04), c: head },
  ];
  const bones: THREE.Bone[] = [];
  const worldPos: THREE.Vector3[] = [];
  plan.forEach((b, i) => {
    const bone = new THREE.Bone();
    bone.name = 'mixamorig:' + b.name;
    const wp = new THREE.Vector3(b.c.x, y0 + b.r * H, b.c.y);
    worldPos.push(wp);
    if (i === 0) bone.position.copy(wp);
    else { bone.position.copy(wp).sub(worldPos[i - 1]); bones[i - 1].add(bone); }
    bones.push(bone);
  });

  // Height-based weights between neighbouring bones. Below the hips the Root keeps the legs and feet still.
  const heights = plan.map((b) => y0 + b.r * H);
  const rootBlendTop = heights[1], rootBlendBottom = y0 + Math.max(0, hipsR - 0.15) * H;
  const root = new THREE.Group();
  root.name = 'VNXY_SimpleRig';
  root.add(bones[0]);
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);

  geos.forEach((g, gi) => {
    const p = g.getAttribute('position');
    const idx = new Uint16Array(p.count * 4), wts = new Float32Array(p.count * 4);
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      let a = 0, b = 0, t = 0;
      if (y <= rootBlendTop) { a = 0; b = 1; t = (y - rootBlendBottom) / Math.max(1e-6, rootBlendTop - rootBlendBottom); }
      else if (y >= heights[heights.length - 1]) { a = heights.length - 1; b = a; t = 0; }
      else {
        for (let k = 1; k < heights.length - 1; k++) {
          if (y >= heights[k] && y < heights[k + 1]) { a = k; b = k + 1; t = (y - heights[k]) / (heights[k + 1] - heights[k]); break; }
        }
      }
      const wb = smooth(t);
      idx[i * 4] = a; idx[i * 4 + 1] = b; wts[i * 4] = 1 - wb; wts[i * 4 + 1] = wb;
      if (a === b) { wts[i * 4] = 1; wts[i * 4 + 1] = 0; }
    }
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(idx, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(wts, 4));
    const src = meshes[gi];
    const sk = new THREE.SkinnedMesh(g, src.material);
    sk.name = src.name || `Body_${gi}`;
    root.add(sk);
    sk.bind(skeleton, new THREE.Matrix4());
  });

  const out = await new GLTFExporter().parseAsync(root, { binary: true });
  geos.forEach((g) => g.dispose());
  return { blob: new Blob([out as ArrayBuffer], { type: 'model/gltf-binary' }), neckRatio, bones: bones.length, neckFound };
}
