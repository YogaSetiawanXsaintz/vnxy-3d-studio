import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * "Tambah animasi": put a Mixamo-style animation file (GLB/GLTF/FBX) onto any character.
 *
 * 1. The animation file is loaded and its skeleton + clips are read (bones are matched by their
 *    Mixamo names, with or without the "mixamorig:" prefix).
 * 2. If the character has no full skeleton yet, a Mixamo-named skeleton is fitted to its body:
 *    joint positions are guessed from the shape (front-view slices) and the user can drag the
 *    markers (neck, groin, shoulders, elbows, wrists, knees) before it is built. Each vertex is
 *    weighted to its nearest bones, with distances divided by each bone's thickness so a thick
 *    torso is not pulled by a nearby thin arm.
 * 3. The animation is retargeted: every bone points in the same direction as the source bone in
 *    each frame (so different rest poses — A-pose vs. arms down — still look right), the twist
 *    follows the source's change from its rest pose, and the hip movement is scaled to the leg length.
 * 4. The result is exported as one GLB with the skeleton and all animations.
 */

// ---------- names ----------

/** "mixamorig:LeftArm", "mixamorigLeftArm", "mixamorig1_LeftArm" → "leftarm". */
export const boneKey = (name: string) => name.toLowerCase().replace(/^.*mixamorig\d*[:_]?/, '').replace(/[^a-z0-9]/g, '');

const SIDES = ['Left', 'Right'] as const;
type Def = { name: string; parent: string | null; deform: boolean };
const DEFS: Def[] = [
  { name: 'Hips', parent: null, deform: true },
  { name: 'Spine', parent: 'Hips', deform: true },
  { name: 'Spine1', parent: 'Spine', deform: true },
  { name: 'Spine2', parent: 'Spine1', deform: true },
  { name: 'Neck', parent: 'Spine2', deform: true },
  { name: 'Head', parent: 'Neck', deform: true },
  { name: 'HeadTop_End', parent: 'Head', deform: false },
  ...SIDES.flatMap((s) => [
    { name: `${s}Shoulder`, parent: 'Spine2', deform: true },
    { name: `${s}Arm`, parent: `${s}Shoulder`, deform: true },
    { name: `${s}ForeArm`, parent: `${s}Arm`, deform: true },
    { name: `${s}Hand`, parent: `${s}ForeArm`, deform: true },
    { name: `${s}HandTip`, parent: `${s}Hand`, deform: false },
    { name: `${s}UpLeg`, parent: 'Hips', deform: true },
    { name: `${s}Leg`, parent: `${s}UpLeg`, deform: true },
    { name: `${s}Foot`, parent: `${s}Leg`, deform: true },
    { name: `${s}ToeBase`, parent: `${s}Foot`, deform: true },
    { name: `${s}Toe_End`, parent: `${s}ToeBase`, deform: false },
  ]),
];

/** Which bone a bone "points at" (its direction is used for retargeting). Keys are boneKey() names. */
const AIM: Record<string, string[]> = {
  hips: ['spine'], spine: ['spine1', 'spine2', 'neck'], spine1: ['spine2', 'neck'], spine2: ['neck'], neck: ['head'], head: ['headtopend'],
  ...Object.fromEntries(SIDES.flatMap((S) => {
    const s = S.toLowerCase();
    return [
      [`${s}shoulder`, [`${s}arm`]], [`${s}arm`, [`${s}forearm`]], [`${s}forearm`, [`${s}hand`]],
      [`${s}hand`, [`${s}handmiddle1`, `${s}handtip`, `${s}handindex1`]],
      [`${s}upleg`, [`${s}leg`]], [`${s}leg`, [`${s}foot`]], [`${s}foot`, [`${s}toebase`]], [`${s}toebase`, [`${s}toeend`]],
    ];
  })),
};

const REQUIRED = ['hips', 'spine', 'head', 'leftarm', 'leftforearm', 'rightarm', 'rightforearm', 'leftupleg', 'leftleg', 'rightupleg', 'rightleg'];

function bonesOf(root: THREE.Object3D) {
  const map = new Map<string, THREE.Bone>();
  root.traverse((o) => {
    if (!(o as THREE.Bone).isBone) return;
    const k = boneKey(o.name);
    if (!map.has(k)) map.set(k, o as THREE.Bone);
  });
  return map;
}

const baseName = (n: string) => n.replace(/\.[^.]+$/, '');

// ---------- animation source ----------

export type AnimSource = {
  root: THREE.Object3D;
  bones: Map<string, THREE.Bone>;
  clips: THREE.AnimationClip[];
  name: string;
  rest: Map<THREE.Object3D, { p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 }>;
};

function gltfLoader() {
  const l = new GLTFLoader();
  l.setMeshoptDecoder(MeshoptDecoder);
  return l;
}

/** Read a Mixamo-style animation file (.glb / .gltf / .fbx). */
export async function loadAnimation(file: File): Promise<AnimSource> {
  const lower = file.name.toLowerCase();
  const buf = await file.arrayBuffer();
  let root: THREE.Object3D, clips: THREE.AnimationClip[];
  if (lower.endsWith('.fbx')) {
    const obj = new FBXLoader().parse(buf, '');
    root = obj; clips = obj.animations || [];
  } else if (lower.endsWith('.glb') || lower.endsWith('.gltf')) {
    const g = await gltfLoader().parseAsync(buf, '');
    root = g.scene; clips = g.animations || [];
  } else {
    throw new Error('File animasi harus berformat .glb, .gltf, atau .fbx.');
  }
  clips = clips.filter((c) => c.tracks.length > 0 && c.duration > 0);
  if (!clips.length) throw new Error('File ini tidak berisi animasi (tidak ada gerakan yang tersimpan).');
  const bones = bonesOf(root);
  const missing = REQUIRED.filter((k) => !bones.has(k));
  if (missing.length) {
    throw new Error(`Kerangka di file animasi bukan kerangka manusia standar Mixamo (tulang tidak ditemukan: ${missing.slice(0, 4).join(', ')}${missing.length > 4 ? ', …' : ''}).`);
  }
  const rest = new Map<THREE.Object3D, { p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 }>();
  root.traverse((o) => rest.set(o, { p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() }));
  const fileBase = baseName(file.name);
  clips.forEach((c, i) => {
    if (!c.name || /mixamo|layer0|^take|^armature|^scene|^animation_?\d*$/i.test(c.name)) c.name = clips.length > 1 ? `${fileBase} ${i + 1}` : fileBase;
  });
  return { root, bones, clips, name: fileBase, rest };
}

function restoreRest(src: AnimSource) {
  src.rest.forEach((r, o) => { o.position.copy(r.p); o.quaternion.copy(r.q); o.scale.copy(r.s); });
  src.root.updateMatrixWorld(true);
}

// ---------- world helpers ----------

const wPos = (o: THREE.Object3D) => new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
const wQuat = (o: THREE.Object3D) => { const q = new THREE.Quaternion(); o.matrixWorld.decompose(new THREE.Vector3(), q, new THREE.Vector3()); return q; };

/** World direction a bone points at (towards its aim child), or its local +Y axis. */
function aimDir(key: string, bones: Map<string, THREE.Bone>): THREE.Vector3 {
  const b = bones.get(key)!;
  for (const c of AIM[key] || []) {
    const cb = bones.get(c);
    if (cb) {
      const d = wPos(cb).sub(wPos(b));
      if (d.lengthSq() > 1e-12) return d.normalize();
    }
  }
  return new THREE.Vector3(0, 1, 0).applyQuaternion(wQuat(b)).normalize();
}

// ---------- retargeting ----------

/**
 * Bake `clip` (played on `src`) onto the target skeleton under `tgtRoot`. The target must be in its rest pose.
 * Returns a new clip whose tracks address the target bones by name.
 */
export function retargetClip(src: AnimSource, clip: THREE.AnimationClip, tgtRoot: THREE.Object3D, fps = 30): THREE.AnimationClip {
  tgtRoot.updateMatrixWorld(true);
  restoreRest(src);
  const tgtBones = bonesOf(tgtRoot);
  const hips = tgtBones.get('hips');
  const sHips = src.bones.get('hips');
  if (!hips || !sHips) throw new Error('tulang Hips tidak ditemukan');

  // Target bones in parent-first order (only the hierarchy under Hips).
  const order: THREE.Bone[] = [];
  hips.traverse((o) => { if ((o as THREE.Bone).isBone) order.push(o as THREE.Bone); });
  const keyOf = new Map(order.map((b) => [b, boneKey(b.name)] as const));
  const animated = order.filter((b) => {
    const k = keyOf.get(b)!;
    return src.bones.has(k) && AIM[k] !== undefined;
  });
  // Bones without an aim (fingers): copy the source's change from its rest pose in local space.
  const copied = order.filter((b) => {
    const k = keyOf.get(b)!;
    return src.bones.has(k) && AIM[k] === undefined && !/end$|tip$|4$/.test(k);
  });

  const sRestQ = new Map<string, THREE.Quaternion>(), sRestDir = new Map<string, THREE.Vector3>();
  const tRestQ = new Map<THREE.Bone, THREE.Quaternion>(), tRestDir = new Map<THREE.Bone, THREE.Vector3>();
  for (const b of animated) {
    const k = keyOf.get(b)!;
    sRestQ.set(k, wQuat(src.bones.get(k)!));
    sRestDir.set(k, aimDir(k, src.bones));
    tRestQ.set(b, wQuat(b));
    tRestDir.set(b, aimDir(k, tgtBones));
  }
  const restLocalQ = new Map(order.map((b) => [b, b.quaternion.clone()] as const));
  const sHipsRest = wPos(sHips);
  const tHipsRest = wPos(hips);
  const legLen = (bones: Map<string, THREE.Bone>) => {
    const h = bones.get('hips'), f = bones.get('leftfoot') || bones.get('leftleg');
    return h && f ? wPos(h).distanceTo(wPos(f)) : 1;
  };
  const ratio = legLen(tgtBones) / Math.max(1e-6, legLen(src.bones));
  const hipsParent = hips.parent!;
  hipsParent.updateMatrixWorld(true);
  const parentInv = hipsParent.matrixWorld.clone().invert();
  const parentQ = wQuat(hipsParent);

  const frames = Math.max(2, Math.round(clip.duration * fps) + 1);
  const times = new Float32Array(frames);
  const qVals = new Map<THREE.Bone, Float32Array>([...animated, ...copied].map((b) => [b, new Float32Array(frames * 4)] as const));
  const copiedSet = new Set(copied);
  const pVals = new Float32Array(frames * 3);

  // Source world matrices where only bones move: animation on non-bone parents (e.g. an "Armature"
  // node carrying the run's forward travel) is ignored, so the character stays on the spot.
  const restWorld = new Map<THREE.Object3D, THREE.Matrix4>();
  src.root.traverse((o) => restWorld.set(o, o.matrixWorld.clone()));
  const cache = new Map<THREE.Object3D, THREE.Matrix4>();
  const srcWorld = (o: THREE.Object3D): THREE.Matrix4 => {
    let m = cache.get(o);
    if (m) return m;
    m = (o as THREE.Bone).isBone && o.parent ? srcWorld(o.parent).clone().multiply(o.matrix) : restWorld.get(o) ?? o.matrixWorld;
    cache.set(o, m);
    return m;
  };
  const sPos = (o: THREE.Object3D) => new THREE.Vector3().setFromMatrixPosition(srcWorld(o));
  const sQuat = (o: THREE.Object3D) => { const q = new THREE.Quaternion(); srcWorld(o).decompose(new THREE.Vector3(), q, new THREE.Vector3()); return q; };

  const mixer = new THREE.AnimationMixer(src.root);
  const action = mixer.clipAction(clip);
  action.setLoop(THREE.LoopOnce, 1); // so t = duration gives the last pose, not the first again
  action.clampWhenFinished = true;
  action.play();
  const worldQ = new Map<THREE.Bone, THREE.Quaternion>();
  const tmp = new THREE.Quaternion(), D = new THREE.Quaternion(), swing = new THREE.Quaternion();
  const prev = new Map<THREE.Bone, THREE.Quaternion>();

  for (let f = 0; f < frames; f++) {
    const t = Math.min(clip.duration, f / fps);
    times[f] = t;
    mixer.setTime(t);
    src.root.updateMatrixWorld(true);
    cache.clear();
    worldQ.clear();
    for (const b of order) {
      const k = keyOf.get(b)!;
      const pq = b === hips ? parentQ : (worldQ.get(b.parent as THREE.Bone) ?? wQuat(b.parent!));
      let wq: THREE.Quaternion;
      if (copiedSet.has(b)) {
        const sb = src.bones.get(k)!;
        const local = restLocalQ.get(b)!.clone().multiply(src.rest.get(sb)!.q.clone().invert()).multiply(sb.quaternion).normalize();
        const p = prev.get(b);
        if (p && p.dot(local) < 0) local.set(-local.x, -local.y, -local.z, -local.w);
        prev.set(b, local.clone());
        local.toArray(qVals.get(b)!, f * 4);
        wq = pq.clone().multiply(local);
      } else if (qVals.has(b)) {
        const sb = src.bones.get(k)!;
        D.copy(sQuat(sb)).multiply(tmp.copy(sRestQ.get(k)!).invert());
        const r1 = D.clone().multiply(tRestQ.get(b)!);
        const dirS = sRestDir.get(k)!.clone().applyQuaternion(D);
        const dirT = tRestDir.get(b)!.clone().applyQuaternion(D);
        swing.setFromUnitVectors(dirT.normalize(), dirS.normalize());
        wq = swing.clone().multiply(r1);
        const local = pq.clone().invert().multiply(wq).normalize();
        const p = prev.get(b);
        if (p && p.dot(local) < 0) local.set(-local.x, -local.y, -local.z, -local.w);
        prev.set(b, local.clone());
        local.toArray(qVals.get(b)!, f * 4);
      } else {
        wq = pq.clone().multiply(restLocalQ.get(b)!);
      }
      worldQ.set(b, wq);
    }
    sPos(sHips).sub(sHipsRest).multiplyScalar(ratio).toArray(pVals, f * 3); // world offset for now
  }
  // Run/walk clips from Mixamo often travel forward. Keep the motion in place: remove the steady
  // horizontal drift (start → end) but keep the up/down bounce and the side-to-side sway.
  const d0 = new THREE.Vector3().fromArray(pVals, 0), dN = new THREE.Vector3().fromArray(pVals, (frames - 1) * 3);
  for (let f = 0; f < frames; f++) {
    const k = f / (frames - 1);
    const d = new THREE.Vector3().fromArray(pVals, f * 3);
    d.x -= d0.x + (dN.x - d0.x) * k;
    d.z -= d0.z + (dN.z - d0.z) * k;
    tHipsRest.clone().add(d).applyMatrix4(parentInv).toArray(pVals, f * 3);
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(src.root);
  restoreRest(src);

  const tracks: THREE.KeyframeTrack[] = [new THREE.VectorKeyframeTrack(`${hips.name}.position`, Array.from(times), Array.from(pVals))];
  for (const b of [...animated, ...copied]) tracks.push(new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, Array.from(times), Array.from(qVals.get(b)!)));
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}

// ---------- character preparation ----------

export type MarkerKey = 'neck' | 'groin' | 'shoulderL' | 'shoulderR' | 'elbowL' | 'elbowR' | 'wristL' | 'wristR' | 'kneeL' | 'kneeR';
/** Front-view positions (model units; x = the character's left/right, y = up). "L" = the character's own left (+X). */
export type Markers = Record<MarkerKey, { x: number; y: number }>;
export const MARKER_KEYS: MarkerKey[] = ['neck', 'shoulderL', 'shoulderR', 'elbowL', 'elbowR', 'wristL', 'wristR', 'groin', 'kneeL', 'kneeR'];

export type ModelPrep = {
  parts: { geo: THREE.BufferGeometry; material: THREE.Material | THREE.Material[]; name: string }[];
  box: THREE.Box3;
  /** Sample of vertex positions (x,y,z…) used for guessing and depth lookups. */
  pts: Float32Array;
  flipped: boolean;
  guess: Markers;
  centerX: number;
  clips: THREE.AnimationClip[];
};

export type ModelCheck = { kind: 'rigged' } | { kind: 'mesh'; prep: ModelPrep };

/** Load the character. If it already has a full humanoid skeleton the animation is added directly. */
export function prepareFromScene(scene: THREE.Object3D, flip?: boolean): ModelPrep { return prepareMeshes(scene, flip, []); }

export async function inspectCharacter(glb: Blob, flip?: boolean): Promise<ModelCheck> {
  const gltf = await gltfLoader().parseAsync(await glb.arrayBuffer(), '');
  const bones = bonesOf(gltf.scene);
  if (REQUIRED.every((k) => bones.has(k))) return { kind: 'rigged' };
  return { kind: 'mesh', prep: prepareMeshes(gltf.scene, flip, gltf.animations || []) };
}

function prepareMeshes(scene: THREE.Object3D, flip: boolean | undefined, clips: THREE.AnimationClip[]): ModelPrep {
  scene.updateMatrixWorld(true);
  const parts: ModelPrep['parts'] = [];
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    let g = (m.geometry as THREE.BufferGeometry).clone();
    for (const a of ['skinIndex', 'skinWeight']) g.deleteAttribute(a);
    g.morphAttributes = {};
    g.applyMatrix4(m.matrixWorld);
    if (!g.index) { try { g = mergeVertices(g, 1e-6); } catch { /* keep as is */ } }
    parts.push({ geo: g, material: m.material, name: m.name || `Body_${parts.length}` });
  });
  if (!parts.length) throw new Error('Model tidak berisi mesh.');

  const box = new THREE.Box3();
  parts.forEach((p) => { p.geo.computeBoundingBox(); box.union(p.geo.boundingBox!); });
  const all = sample(parts, 120000);
  // Which way does it face? Toes stick out to the front.
  const flipped = flip ?? facesBackward(all, box);
  if (flipped) {
    const c = box.getCenter(new THREE.Vector3());
    const m = new THREE.Matrix4().makeTranslation(c.x, 0, c.z).multiply(new THREE.Matrix4().makeRotationY(Math.PI)).multiply(new THREE.Matrix4().makeTranslation(-c.x, 0, -c.z));
    parts.forEach((p) => { p.geo.applyMatrix4(m); p.geo.computeBoundingBox(); });
    box.makeEmpty(); parts.forEach((p) => box.union(p.geo.boundingBox!));
  }
  const pts = flipped ? sample(parts, 120000) : all;
  const { guess, centerX } = guessMarkers(pts, box, occupancy(parts, box, 100, 120));
  return { parts, box, pts, flipped, guess, centerX, clips };
}

function sample(parts: ModelPrep['parts'], max: number): Float32Array {
  let total = 0;
  parts.forEach((p) => { total += p.geo.getAttribute('position').count; });
  const step = Math.max(1, Math.ceil(total / max));
  const out: number[] = [];
  let i = 0;
  for (const p of parts) {
    const pos = p.geo.getAttribute('position');
    for (let v = 0; v < pos.count; v++, i++) if (i % step === 0) out.push(pos.getX(v), pos.getY(v), pos.getZ(v));
  }
  return new Float32Array(out);
}

function facesBackward(pts: Float32Array, box: THREE.Box3): boolean {
  const H = box.max.y - box.min.y, y0 = box.min.y;
  const zs: number[] = [];
  let fx0 = Infinity, fx1 = -Infinity;
  for (let i = 0; i < pts.length; i += 3) if (pts[i + 1] < y0 + 0.04 * H) { zs.push(pts[i + 2]); fx0 = Math.min(fx0, pts[i]); fx1 = Math.max(fx1, pts[i]); }
  if (zs.length < 20) return false;
  // Ankle centre: just above the feet, only where the feet are (hands hanging low are ignored).
  const pad = (fx1 - fx0) * 0.1;
  let m = 0, k = 0;
  for (let i = 0; i < pts.length; i += 3) {
    const y = pts[i + 1], x = pts[i];
    if (y > y0 + 0.06 * H && y < y0 + 0.11 * H && x > fx0 + pad && x < fx1 - pad) { m += pts[i + 2]; k++; }
  }
  if (k < 10) return false;
  const mid = m / k;
  zs.sort((a, b) => a - b);
  // Toes reach further forward than heels reach back.
  const front = zs[Math.floor(zs.length * 0.98)] - mid, back = mid - zs[Math.floor(zs.length * 0.02)];
  return back > front * 1.25;
}

/** Front-view occupancy grid, filled from triangles (not just vertices) so thin gaps are real gaps. */
export function occupancy(parts: ModelPrep['parts'], box: THREE.Box3, NS: number, NB: number) {
  const H = box.max.y - box.min.y || 1, W = box.max.x - box.min.x || 1, y0 = box.min.y, x0 = box.min.x;
  const occ = new Uint8Array(NS * NB);
  const mark = (x: number, y: number) => {
    const s = Math.min(NS - 1, Math.max(0, Math.floor(((y - y0) / H) * NS)));
    const b = Math.min(NB - 1, Math.max(0, Math.floor(((x - x0) / W) * NB)));
    occ[s * NB + b] = 1;
  };
  const cell = Math.min(H / NS, W / NB) * 0.7;
  for (const part of parts) {
    const pos = part.geo.getAttribute('position'), index = part.geo.index;
    const n = index ? index.count / 3 : pos.count / 3;
    for (let t = 0; t < n; t++) {
      const ia = index ? index.getX(t * 3) : t * 3, ib = index ? index.getX(t * 3 + 1) : t * 3 + 1, ic = index ? index.getX(t * 3 + 2) : t * 3 + 2;
      const ax = pos.getX(ia), ay = pos.getY(ia), bx = pos.getX(ib), by = pos.getY(ib), cx = pos.getX(ic), cy = pos.getY(ic);
      const span = Math.max(Math.abs(bx - ax), Math.abs(cx - ax), Math.abs(by - ay), Math.abs(cy - ay), Math.abs(cx - bx), Math.abs(cy - by));
      const k = Math.min(24, Math.max(1, Math.ceil(span / cell)));
      for (let i = 0; i <= k; i++) for (let j = 0; j <= k - i; j++) {
        const u = i / k, v = j / k, w = 1 - u - v;
        mark(ax * w + bx * u + cx * v, ay * w + by * u + cy * v);
      }
    }
  }
  return occ;
}

type Interval = { a: number; b: number };

function guessMarkers(pts: Float32Array, box: THREE.Box3, occ: Uint8Array): { guess: Markers; centerX: number } {
  const H = box.max.y - box.min.y || 1, W = box.max.x - box.min.x || 1, y0 = box.min.y, x0 = box.min.x;
  const NS = 100, NB = 120;
  const xsMid: number[] = [];
  for (let i = 0; i < pts.length; i += 3) { const y = pts[i + 1]; if (y > y0 + 0.3 * H && y < y0 + 0.75 * H) xsMid.push(pts[i]); }
  xsMid.sort((a, b) => a - b);
  const cx = xsMid.length ? xsMid[xsMid.length >> 1] : (box.min.x + box.max.x) / 2;
  const cb = Math.min(NB - 1, Math.max(0, Math.floor(((cx - x0) / W) * NB)));
  const yOf = (s: number) => y0 + ((s + 0.5) / NS) * H;
  const xOf = (b: number) => x0 + ((b + 0.5) / NB) * W;
  const intervals = (s: number): Interval[] => {
    const out: Interval[] = [];
    let start = -1, gap = 0;
    for (let b = 0; b < NB; b++) {
      if (occ[s * NB + b]) { if (start < 0) start = b; gap = 0; }
      else if (start >= 0) { gap++; if (gap > 1) { out.push({ a: start, b: b - gap }); start = -1; gap = 0; } }
    }
    if (start >= 0) out.push({ a: start, b: NB - 1 - gap });
    return out;
  };
  const central = (s: number): Interval | null => {
    const iv = intervals(s);
    if (!iv.length) return null;
    return iv.find((v) => v.a <= cb && v.b >= cb) ?? iv.reduce((best, v) => (Math.abs((v.a + v.b) / 2 - cb) < Math.abs((best.a + best.b) / 2 - cb) ? v : best));
  };
  /** The body at this height: the central interval, or below the groin the span of both legs. */
  const body = (s: number): Interval | null => {
    const c = central(s);
    if (!c || s >= groinS) return c;
    const iv = intervals(s);
    const l = iv.filter((v) => v.b < cb).sort((p, q) => q.b - p.b)[0], r = iv.filter((v) => v.a > cb).sort((p, q) => p.a - q.a)[0];
    return { a: Math.min(c.a, l ? l.a : c.a), b: Math.max(c.b, r ? r.b : c.b) };
  };
  const cw = (s: number) => { const c = central(s); return c ? c.b - c.a + 1 : 0; };

  // Groin: top of the gap between the legs.
  let groinS = -1;
  for (let s = 2; s < NS * 0.7; s++) {
    const iv = intervals(s);
    const gap = !iv.some((v) => v.a <= cb + 1 && v.b >= cb - 1) && iv.some((v) => v.b < cb) && iv.some((v) => v.a > cb);
    if (gap) groinS = s;
    else if (groinS >= 0 && s > groinS + 1) break;
  }
  if (groinS < 0) groinS = Math.round(NS * 0.47);
  const groinY = yOf(groinS) + (0.5 * H) / NS;

  // Neck: narrow body slice with wider slices both above (head) and below (shoulders).
  let neckS = -1, best = Infinity;
  const win = Math.round(NS * 0.1);
  for (let s = groinS + Math.round(NS * 0.1); s <= NS * 0.93; s++) {
    const w = cw(s);
    if (!w) continue;
    let above = 0, below = 0;
    for (let k = s + 1; k <= Math.min(NS - 1, s + win); k++) above = Math.max(above, cw(k));
    for (let k = Math.max(0, s - win); k < s; k++) below = Math.max(below, cw(k));
    const score = w / Math.min(above, below);
    if (score < 0.9 && score < best) { best = score; neckS = s; }
  }
  if (neckS < 0) neckS = Math.round(groinS + 0.66 * (NS - groinS));
  const neckY = yOf(neckS);
  const midS = Math.round((groinS + neckS) / 2);
  const torsoHalf = (cw(midS) * W) / NB / 2;

  const guess = {} as Markers;
  guess.neck = { x: cx, y: neckY };
  guess.groin = { x: cx, y: groinY };

  for (const [sg, L] of [[1, 'L'], [-1, 'R']] as const) {
    // Arms hanging beside the body: every slice (between the knees and the neck) with an interval
    // outside the body on this side. The arm may touch the body in places, so small breaks are allowed.
    // Several runs can appear (e.g. shoulder pads, then the arm); keep the longest one.
    const runs: { s: number; c: number }[][] = [];
    let run: { s: number; c: number }[] = [];
    const lowest = Math.max(1, Math.round(groinS * 0.4));
    for (let s = neckS; s >= lowest; s--) {
      const c = body(s);
      if (!c) continue;
      const outer = intervals(s).filter((v) => (sg > 0 ? v.a > c.b : v.b < c.a)).sort((p, q) => (sg > 0 ? p.a - q.a : q.b - p.b))[0];
      if (!outer) continue;
      if (run.length && run[run.length - 1].s - s > NS * 0.08) { runs.push(run); run = []; }
      if (s < groinS && run.length === 0) break;
      run.push({ s, c: (outer.a + outer.b) / 2 });
    }
    if (run.length) runs.push(run);
    const path = runs.reduce((best, r) => (r.length && r[0].s - r[r.length - 1].s > (best.length ? best[0].s - best[best.length - 1].s : -1) ? r : best), [] as { s: number; c: number }[]);
    const atY = (y: number) => {
      const s = Math.round(((y - y0) / H) * NS - 0.5);
      const p = path.reduce((b, q) => (Math.abs(q.s - s) < Math.abs(b.s - s) ? q : b), path[0]);
      return xOf(p.c);
    };
    let sh: { x: number; y: number }, el: { x: number; y: number }, wr: { x: number; y: number };
    const shY = neckY - 0.06 * H;
    const botY = path.length ? yOf(path[path.length - 1].s) : shY;
    if (path.length >= NS * 0.08 && botY < shY - 0.15 * H) {
      sh = { x: atY(shY), y: shY };
      const eY = shY + (botY - shY) * 0.42, wY = shY + (botY - shY) * 0.7;
      el = { x: atY(eY), y: eY };
      wr = { x: atY(wY), y: wY };
    } else {
      // Arms stretched out (T/A pose) or touching the body.
      let maxS = -1, maxW = 0;
      for (let s = midS; s <= neckS; s++) { const w = cw(s); if (w > maxW) { maxW = w; maxS = s; } }
      const c = maxS >= 0 ? central(maxS) : null;
      if (c && maxW > cw(midS) * 2.0) {
        const end = xOf(sg > 0 ? c.b : c.a), y = yOf(maxS);
        const sx = cx + sg * torsoHalf * 1.05;
        sh = { x: sx, y }; el = { x: sx + (end - sx) * 0.45, y }; wr = { x: sx + (end - sx) * 0.8, y };
      } else {
        const sy = neckY - 0.07 * H;
        sh = { x: cx + sg * torsoHalf * 0.85, y: sy };
        el = { x: cx + sg * torsoHalf * 1.0, y: sy - 0.15 * H };
        wr = { x: cx + sg * torsoHalf * 1.02, y: sy - 0.28 * H };
      }
    }
    guess[`shoulder${L}`] = sh; guess[`elbow${L}`] = el; guess[`wrist${L}`] = wr;

    // Knee: the leg interval on this side, halfway between the floor and the groin.
    const kS = Math.max(1, Math.round(groinS * 0.5));
    const legs = intervals(kS).filter((v) => sg * ((v.a + v.b) / 2 - cb) > 0).sort((p, q) => Math.abs((p.a + p.b) / 2 - cb) - Math.abs((q.a + q.b) / 2 - cb));
    guess[`knee${L}`] = { x: legs.length ? xOf((legs[0].a + legs[0].b) / 2) : cx + sg * 0.1 * W, y: yOf(kS) };
  }
  return { guess, centerX: cx };
}

/** Average depth (z) of the body around a front-view point. */
function depthAt(prep: ModelPrep, x: number, y: number, r: number): number {
  const p = prep.pts;
  let s = 0, n = 0;
  for (let rr = r; rr < r * 8 && n < 3; rr *= 2) {
    s = 0; n = 0;
    for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i] - x) < rr && Math.abs(p[i + 1] - y) < rr) { s += p[i + 2]; n++; }
  }
  return n ? s / n : (prep.box.min.z + prep.box.max.z) / 2;
}

function jointsFromMarkers(prep: ModelPrep, m: Markers): Record<string, THREE.Vector3> {
  const H = prep.box.max.y - prep.box.min.y, W = prep.box.max.x - prep.box.min.x, floor = prep.box.min.y;
  const r = 0.035 * H;
  const P = (x: number, y: number) => new THREE.Vector3(x, y, depthAt(prep, x, y, r));
  const J: Record<string, THREE.Vector3> = {};
  const neck = P(m.neck.x, m.neck.y);
  const hipsY = m.groin.y + 0.16 * (m.neck.y - m.groin.y);
  J.Hips = P(m.groin.x, hipsY);
  [0.25, 0.5, 0.75].forEach((t, i) => {
    J[['Spine', 'Spine1', 'Spine2'][i]] = P(THREE.MathUtils.lerp(m.groin.x, m.neck.x, t), THREE.MathUtils.lerp(hipsY, m.neck.y, t));
  });
  J.Neck = neck;
  J.Head = new THREE.Vector3(neck.x, neck.y + 0.04 * H, depthAt(prep, neck.x, neck.y + 0.06 * H, r));
  J.HeadTop_End = new THREE.Vector3(neck.x, prep.box.max.y, J.Head.z);
  for (const [S, L] of [['Left', 'L'], ['Right', 'R']] as const) {
    const sh = m[`shoulder${L}`], el = m[`elbow${L}`], wr = m[`wrist${L}`], kn = m[`knee${L}`];
    const arm = P(sh.x, sh.y), fore = P(el.x, el.y), hand = P(wr.x, wr.y);
    const fl = hand.distanceTo(fore);
    J[`${S}Shoulder`] = new THREE.Vector3(THREE.MathUtils.lerp(J.Spine2.x, arm.x, 0.22), THREE.MathUtils.lerp(arm.y, neck.y, 0.3), J.Spine2.z);
    J[`${S}Arm`] = arm; J[`${S}ForeArm`] = fore; J[`${S}Hand`] = hand;
    J[`${S}HandTip`] = hand.clone().add(hand.clone().sub(fore).normalize().multiplyScalar(Math.max(0.02 * H, fl * 0.8)));
    J[`${S}UpLeg`] = P(THREE.MathUtils.lerp(m.groin.x, kn.x, 0.75), THREE.MathUtils.lerp(m.groin.y, hipsY, 0.3));
    J[`${S}Leg`] = P(kn.x, kn.y);
    const ankleY = Math.min(floor + 0.045 * H, kn.y - 0.05 * H);
    const foot = P(kn.x, ankleY);
    J[`${S}Foot`] = foot;
    // Toes: the front-most point of this foot near the floor.
    const half = Math.abs(kn.x - m.groin.x) * 0.5 + 0.03 * W;
    let toeZ = -Infinity;
    const p = prep.pts;
    for (let i = 0; i < p.length; i += 3) if (p[i + 1] < floor + 0.06 * H && Math.abs(p[i] - kn.x) < half && p[i + 2] > toeZ) toeZ = p[i + 2];
    if (!isFinite(toeZ) || toeZ < foot.z + 0.01 * H) toeZ = foot.z + 0.08 * H;
    J[`${S}ToeBase`] = new THREE.Vector3(foot.x, floor + 0.02 * H, THREE.MathUtils.lerp(foot.z, toeZ, 0.6));
    J[`${S}Toe_End`] = new THREE.Vector3(foot.x, floor + 0.01 * H, toeZ);
  }
  return J;
}

// ---------- skin weights ----------

function segDist(px: number, py: number, pz: number, a: THREE.Vector3, b: THREE.Vector3): number {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const l2 = dx * dx + dy * dy + dz * dz || 1e-12;
  let t = ((px - a.x) * dx + (py - a.y) * dy + (pz - a.z) * dz) / l2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ex = a.x + dx * t - px, ey = a.y + dy * t - py, ez = a.z + dz * t - pz;
  return Math.sqrt(ex * ex + ey * ey + ez * ez);
}

export type Seg = { bone: number; a: THREE.Vector3; b: THREE.Vector3; r: number; name: string };

/**
 * Surface (geodesic) distance from every bone to every vertex: multi-source Dijkstra over the mesh edges,
 * starting at the vertices that lie well inside each bone's reach. Vertices that share a position
 * (UV seams, several parts) are one node. Search stops at a few bone thicknesses.
 * Returns null for meshes too large to do quickly.
 */
function surfaceDistances(prep: ModelPrep, segs: Seg[], allowed: (s: number, x: number, y: number, z: number) => boolean) {
  let total = 0;
  for (const part of prep.parts) total += part.geo.getAttribute('position').count;
  if (total > 900000) return null;
  const H = prep.box.max.y - prep.box.min.y || 1;
  const q = 1e-5 * H;
  const node = new Int32Array(total), keyMap = new Map<string, number>();
  const nx: number[] = [], ny: number[] = [], nz: number[] = [];
  let off = 0;
  for (const part of prep.parts) {
    const pos = part.geo.getAttribute('position');
    for (let v = 0; v < pos.count; v++) {
      const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
      const k = Math.round(x / q) + ',' + Math.round(y / q) + ',' + Math.round(z / q);
      let id = keyMap.get(k);
      if (id === undefined) { id = nx.length; keyMap.set(k, id); nx.push(x); ny.push(y); nz.push(z); }
      node[off + v] = id;
    }
    off += pos.count;
  }
  const N = nx.length;
  // edges (CSR)
  const deg = new Int32Array(N + 1), pairs: number[] = [];
  off = 0;
  for (const part of prep.parts) {
    const pos = part.geo.getAttribute('position'), idx = part.geo.index;
    const n = idx ? idx.count : pos.count;
    for (let t = 0; t + 2 < n; t += 3) {
      const a = node[off + (idx ? idx.getX(t) : t)], b = node[off + (idx ? idx.getX(t + 1) : t + 1)], c = node[off + (idx ? idx.getX(t + 2) : t + 2)];
      pairs.push(a, b, b, c, c, a);
    }
    off += pos.count;
  }
  for (let i = 0; i < pairs.length; i += 2) { deg[pairs[i] + 1]++; deg[pairs[i + 1] + 1]++; }
  for (let i = 0; i < N; i++) deg[i + 1] += deg[i];
  const fill = deg.slice(0, N), adj = new Int32Array(deg[N]), len = new Float32Array(deg[N]);
  for (let i = 0; i < pairs.length; i += 2) {
    const a = pairs[i], b = pairs[i + 1];
    const l = Math.hypot(nx[a] - nx[b], ny[a] - ny[b], nz[a] - nz[b]);
    adj[fill[a]] = b; len[fill[a]++] = l; adj[fill[b]] = a; len[fill[b]++] = l;
  }
  const reached = new Uint8Array(N);
  const dist: Float32Array[] = [];
  // binary heap of (dist, node)
  let hd = new Float32Array(1024), hn = new Int32Array(1024), hs = 0;
  const push = (d: number, v: number) => {
    if (hs === hd.length) { const d2 = new Float32Array(hs * 2), n2 = new Int32Array(hs * 2); d2.set(hd); n2.set(hn); hd = d2; hn = n2; }
    let i = hs++;
    while (i > 0) { const p = (i - 1) >> 1; if (hd[p] <= d) break; hd[i] = hd[p]; hn[i] = hn[p]; i = p; }
    hd[i] = d; hn[i] = v;
  };
  const pop = () => {
    const v = hn[0]; const d = hd[--hs], n = hn[hs];
    let i = 0;
    for (;;) { let c = 2 * i + 1; if (c >= hs) break; if (c + 1 < hs && hd[c + 1] < hd[c]) c++; if (hd[c] >= d) break; hd[i] = hd[c]; hn[i] = hn[c]; i = c; }
    hd[i] = d; hn[i] = n;
    return v;
  };
  for (let s = 0; s < segs.length; s++) {
    const D = new Float32Array(N).fill(Infinity), sg = segs[s], cap = sg.r * 4;
    hs = 0;
    for (let v = 0; v < N; v++) {
      if (!allowed(s, nx[v], ny[v], nz[v])) continue;
      const d = segDist(nx[v], ny[v], nz[v], sg.a, sg.b);
      if (d < sg.r * 0.6) { D[v] = d; push(d, v); }
    }
    if (!hs) { dist.push(D); continue; } // no seed: this bone falls back to straight distance (see caller)
    while (hs) {
      const d0 = hd[0], v = pop();
      if (d0 > D[v]) continue;
      reached[v] = 1;
      for (let e = deg[v]; e < deg[v + 1]; e++) {
        const w = adj[e], d = d0 + len[e];
        if (d < D[w] && d < cap && allowed(s, nx[w], ny[w], nz[w])) { D[w] = d; push(d, w); }
      }
    }
    dist.push(D);
  }
  // bones without seeds: mark as "not geodesic" by using straight distance for every node
  for (let s = 0; s < segs.length; s++) {
    const D = dist[s];
    let any = false;
    for (let v = 0; v < N && !any; v++) if (D[v] < Infinity) any = true;
    if (!any) for (let v = 0; v < N; v++) D[v] = segDist(nx[v], ny[v], nz[v], segs[s].a, segs[s].b);
  }
  return { node, dist, reached };
}

function skinWeights(prep: ModelPrep, J: Record<string, THREE.Vector3>, boneIndex: Map<string, number>, m: Markers) {
  const H = prep.box.max.y - prep.box.min.y;
  const tail: Record<string, string> = {
    Hips: 'Spine', Spine: 'Spine1', Spine1: 'Spine2', Spine2: 'Neck', Neck: 'Head', Head: 'HeadTop_End',
    ...Object.fromEntries(SIDES.flatMap((S) => [
      [`${S}Shoulder`, `${S}Arm`], [`${S}Arm`, `${S}ForeArm`], [`${S}ForeArm`, `${S}Hand`], [`${S}Hand`, `${S}HandTip`],
      [`${S}UpLeg`, `${S}Leg`], [`${S}Leg`, `${S}Foot`], [`${S}Foot`, `${S}ToeBase`], [`${S}ToeBase`, `${S}Toe_End`],
    ])),
  };
  const segs: Seg[] = DEFS.filter((d) => d.deform).map((d) => ({ bone: boneIndex.get(d.name)!, a: J[d.name], b: J[tail[d.name]], r: 0.08 * H, name: d.name }));
  const hipsY = J.Hips.y, shoulderY = Math.min(m.shoulderL.y, m.shoulderR.y), gx = m.groin.x;
  const allowed = (si: number, x: number, y: number) => {
    const n = segs[si].name;
    if (/UpLeg|Leg$|Foot|ToeBase/.test(n)) {
      if (y > hipsY + 0.05 * H) return false;
      if (n.startsWith('Left') && x < gx - 0.01 * H) return false;
      if (n.startsWith('Right') && x > gx + 0.01 * H) return false;
    }
    if ((n === 'Head' || n === 'Neck') && y < shoulderY - 0.05 * H) return false;
    // The collar bones only move the shoulder itself, not the middle of the chest.
    if (n === 'LeftShoulder' && x - J.Spine2.x < 0.55 * (J.LeftArm.x - J.Spine2.x)) return false;
    if (n === 'RightShoulder' && x - J.Spine2.x > 0.55 * (J.RightArm.x - J.Spine2.x)) return false;
    return true;
  };

  return skinSegments(prep, segs, allowed);
}

/** Skin weights from bone segments: straight distance / bone thickness, limited by allowed() and by
 * the distance along the surface. Used by the human and the animal rig. */
export function skinSegments(prep: ModelPrep, segs: Seg[], allowed: (s: number, x: number, y: number, z: number) => boolean) {
  const H = prep.box.max.y - prep.box.min.y;
  // Bone thickness: typical distance of the points that are closest to each bone (2 rounds).
  const p = prep.pts;
  for (let round = 0; round < 2; round++) {
    const lists: number[][] = segs.map(() => []);
    for (let i = 0; i < p.length; i += 9) {
      let bi = -1, bd = Infinity;
      for (let s = 0; s < segs.length; s++) {
        if (!allowed(s, p[i], p[i + 1], p[i + 2])) continue;
        const d = segDist(p[i], p[i + 1], p[i + 2], segs[s].a, segs[s].b) / segs[s].r;
        if (d < bd) { bd = d; bi = s; }
      }
      if (bi >= 0) lists[bi].push(segDist(p[i], p[i + 1], p[i + 2], segs[bi].a, segs[bi].b));
    }
    lists.forEach((l, s) => {
      if (l.length < 5) return;
      l.sort((a, b) => a - b);
      segs[s].r = THREE.MathUtils.clamp(l[Math.floor(l.length * 0.75)], 0.02 * H, 0.45 * H);
    });
  }

  // Distance ALONG the surface from each bone (not straight through the air): a hand resting on the thigh
  // or an arm hanging against the body is close to the leg/chest in space, but far along the mesh, so it
  // no longer gets their weight and does not tear when the arm or leg moves.
  const geo = surfaceDistances(prep, segs, allowed);
  const dn = new Float32Array(segs.length);
  let vBase = 0;
  return prep.parts.map((part) => {
    const pos = part.geo.getAttribute('position');
    const base = vBase; vBase += pos.count;
    const idx = new Uint16Array(pos.count * 4), wts = new Float32Array(pos.count * 4);
    const order = new Array(segs.length).fill(0).map((_, i) => i);
    for (let v = 0; v < pos.count; v++) {
      const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
      for (let s = 0; s < segs.length; s++) {
        if (!allowed(s, x, y, z)) { dn[s] = 1e9; continue; }
        const g = geo ? geo.dist[s][geo.node[base + v]] : Infinity;
        // straight distance decides the blend; the surface distance only rules out bones that are far away
        // along the mesh (they would drag this part along when they move)
        const e = segDist(x, y, z, segs[s].a, segs[s].b) / segs[s].r;
        dn[s] = g < Infinity || !geo || !geo.reached[geo.node[base + v]] ? e : 1e9;
      }
      order.sort((a, b) => dn[a] - dn[b]);
      const d0 = dn[order[0]];
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        const w = dn[order[k]] >= 1e8 ? 0 : Math.exp(-(dn[order[k]] - d0) / 0.22);
        idx[v * 4 + k] = segs[order[k]].bone; wts[v * 4 + k] = w; sum += w;
      }
      for (let k = 0; k < 4; k++) wts[v * 4 + k] = wts[v * 4 + k] / sum < 0.01 ? 0 : wts[v * 4 + k] / sum;
      const s2 = wts[v * 4] + wts[v * 4 + 1] + wts[v * 4 + 2] + wts[v * 4 + 3];
      for (let k = 0; k < 4; k++) wts[v * 4 + k] /= s2;
    }
    return { idx, wts };
  });
}

// ---------- build & export ----------

export type AnimResult = { blob: Blob; clipNames: string[]; added: string; bones: number; frames: number };

async function exportGlb(root: THREE.Object3D, clips: THREE.AnimationClip[]): Promise<Blob> {
  const out = await new GLTFExporter().parseAsync(root, { binary: true, animations: clips });
  return new Blob([out as ArrayBuffer], { type: 'model/gltf-binary' });
}

function uniqueName(name: string, taken: string[]) {
  let n = name, i = 2;
  while (taken.includes(n)) n = `${name} ${i++}`;
  return n;
}

export type BuiltRig = { root: THREE.Group; bones: Map<string, THREE.Bone>; meshes: THREE.SkinnedMesh[] };

/** Build a full Mixamo-named skeleton for a character without bones and skin it (rest pose = the model's pose). */
export function buildRig(prep: ModelPrep, markers: Markers): BuiltRig {
  const J = jointsFromMarkers(prep, markers);
  const root = new THREE.Group();
  root.name = 'VNXY_AnimRig';
  const bones: THREE.Bone[] = [];
  const index = new Map<string, number>();
  const byName = new Map<string, THREE.Bone>();
  for (const d of DEFS) {
    const b = new THREE.Bone();
    b.name = 'mixamorig' + d.name;
    const wp = J[d.name];
    if (d.parent) { b.position.copy(wp).sub(J[d.parent]); byName.get(d.parent)!.add(b); }
    else { b.position.copy(wp); root.add(b); }
    index.set(d.name, bones.length);
    bones.push(b); byName.set(d.name, b);
  }
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  const weights = skinWeights(prep, J, index, markers);
  const meshes: THREE.SkinnedMesh[] = [];
  prep.parts.forEach((part, i) => {
    const g = part.geo;
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(weights[i].idx, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights[i].wts, 4));
    const sk = new THREE.SkinnedMesh(g, part.material);
    sk.name = part.name;
    root.add(sk);
    sk.bind(skeleton, new THREE.Matrix4());
    meshes.push(sk);
  });
  root.updateMatrixWorld(true);
  return { root, bones: byName, meshes };
}

/** GLB of a rig built with buildRig (bones + skin + texture), optionally with animation clips. */
export function exportRig(root: THREE.Object3D, clips: THREE.AnimationClip[] = []): Promise<Blob> {
  return exportGlb(root, clips);
}

/** Build a full skeleton for a character without bones, skin it and add the animation. */
export async function rigAndAnimate(prep: ModelPrep, markers: Markers, src: AnimSource): Promise<AnimResult> {
  const { root, bones } = buildRig(prep, markers);
  const clip = retargetClip(src, src.clips[0], root);
  const frames = (clip.tracks[0]?.times.length) || 0;
  const blob = await exportGlb(root, [clip]);
  return { blob, clipNames: [clip.name], added: clip.name, bones: bones.size, frames };
}

/** Add the animation to a character that already has a humanoid (Mixamo-named) skeleton. */
export async function animateRigged(glb: Blob, src: AnimSource): Promise<AnimResult> {
  const gltf = await gltfLoader().parseAsync(await glb.arrayBuffer(), '');
  const scene = gltf.scene;
  const existing = (gltf.animations || []).filter((c) => !c.name.startsWith('VNXY '));
  const clip = retargetClip(src, src.clips[0], scene);
  clip.name = uniqueName(clip.name, existing.map((c) => c.name));
  const clips = [clip, ...existing]; // newest first, so the viewer plays it right away
  let bones = 0;
  scene.traverse((o) => { if ((o as THREE.Bone).isBone) bones++; });
  const blob = await exportGlb(scene, clips);
  return { blob, clipNames: clips.map((c) => c.name), added: clip.name, bones, frames: clip.tracks[0]?.times.length || 0 };
}
