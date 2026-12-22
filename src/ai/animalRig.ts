import * as THREE from 'three';
import { skinSegments, type BuiltRig, type ModelPrep, type Seg } from './animRig';

/**
 * Rig for four-legged animals with a tail (fox, cat, dog, horse…), set up from the SIDE view.
 * The model faces +z (front = towards the camera of the front picture), up = +y, the animal's left = +x.
 * Markers are (z, y) points on the side silhouette; left and right legs are found in the mesh.
 */
export type AnimalKey = 'head' | 'neck' | 'chest' | 'hips' | 'tailBase' | 'tailMid' | 'tailTip' | 'frontKnee' | 'frontPaw' | 'backKnee' | 'backPaw';
export type AnimalMarkers = Record<AnimalKey, { z: number; y: number }>;
export const ANIMAL_KEYS: AnimalKey[] = ['head', 'neck', 'chest', 'hips', 'tailBase', 'tailMid', 'tailTip', 'frontKnee', 'frontPaw', 'backKnee', 'backPaw'];

const SIDE = ['L', 'R'] as const;
type Def = { name: string; parent?: string; deform: boolean };
const DEFS: Def[] = [
  { name: 'Root', deform: false },
  { name: 'Hips', parent: 'Root', deform: true },
  { name: 'Spine', parent: 'Hips', deform: true },
  { name: 'Chest', parent: 'Spine', deform: true },
  { name: 'Neck', parent: 'Chest', deform: true },
  { name: 'Head', parent: 'Neck', deform: true },
  { name: 'HeadTop', parent: 'Head', deform: false },
  { name: 'Tail1', parent: 'Hips', deform: true },
  { name: 'Tail2', parent: 'Tail1', deform: true },
  { name: 'Tail3', parent: 'Tail2', deform: true },
  { name: 'Tail4', parent: 'Tail3', deform: true },
  { name: 'TailEnd', parent: 'Tail4', deform: false },
  ...SIDE.flatMap((s) => [
    { name: `FrontLeg_${s}`, parent: 'Chest', deform: true },
    { name: `FrontKnee_${s}`, parent: `FrontLeg_${s}`, deform: true },
    { name: `FrontPaw_${s}`, parent: `FrontKnee_${s}`, deform: true },
    { name: `FrontToe_${s}`, parent: `FrontPaw_${s}`, deform: false },
    { name: `BackLeg_${s}`, parent: 'Hips', deform: true },
    { name: `BackKnee_${s}`, parent: `BackLeg_${s}`, deform: true },
    { name: `BackPaw_${s}`, parent: `BackKnee_${s}`, deform: true },
    { name: `BackToe_${s}`, parent: `BackPaw_${s}`, deform: false },
  ]),
];
const CHILD: Record<string, string> = {
  Hips: 'Spine', Spine: 'Chest', Chest: 'Neck', Neck: 'Head', Head: 'HeadTop',
  Tail1: 'Tail2', Tail2: 'Tail3', Tail3: 'Tail4', Tail4: 'TailEnd',
  ...Object.fromEntries(SIDE.flatMap((s) => [
    [`FrontLeg_${s}`, `FrontKnee_${s}`], [`FrontKnee_${s}`, `FrontPaw_${s}`], [`FrontPaw_${s}`, `FrontToe_${s}`],
    [`BackLeg_${s}`, `BackKnee_${s}`], [`BackKnee_${s}`, `BackPaw_${s}`], [`BackPaw_${s}`, `BackToe_${s}`],
  ])),
};

const median = (a: number[]) => { if (!a.length) return NaN; const b = a.slice().sort((p, q) => p - q); return b[b.length >> 1]; };

/** Rough first guess of the markers from the side silhouette (the user drags them into place). */
export function guessAnimal(prep: ModelPrep): AnimalMarkers {
  const b = prep.box, p = prep.pts;
  const H = b.max.y - b.min.y, D = b.max.z - b.min.z, y0 = b.min.y;
  // paws: groups of points near the floor along z
  const low: number[] = [];
  for (let i = 0; i < p.length; i += 3) if (p[i + 1] < y0 + 0.06 * H) low.push(p[i + 2]);
  low.sort((a, c) => a - c);
  let frontZ = b.max.z - 0.25 * D, backZ = b.min.z + 0.3 * D;
  if (low.length > 10) {
    // biggest gap between floor points splits front and back paws
    let gap = 0, at = -1;
    for (let i = 1; i < low.length; i++) if (low[i] - low[i - 1] > gap) { gap = low[i] - low[i - 1]; at = i; }
    if (gap > 0.06 * D && at > 0) { backZ = median(low.slice(0, at)); frontZ = median(low.slice(at)); }
    else { const m = median(low); frontZ = m + 0.12 * D; backZ = m - 0.12 * D; } // paws close together (sitting / chibi)
  }
  // body line: middle height of the mesh above each paw group, higher than the legs
  const bodyY = (z: number) => {
    const ys: number[] = [];
    for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i + 2] - z) < 0.05 * D && p[i + 1] > y0 + 0.3 * H) ys.push(p[i + 1]);
    return ys.length ? Math.min(median(ys), y0 + 0.75 * H) : y0 + 0.5 * H;
  };
  const hips = { z: backZ, y: bodyY(backZ) };
  // above the front legs the head often sits on top of the body: keep the chest near the back line
  const chest = { z: frontZ, y: Math.min(bodyY(frontZ), hips.y + 0.1 * H) };
  // head: the highest part of the front half
  const hy: number[] = [], hz: number[] = [];
  const mid = (frontZ + backZ) / 2;
  for (let i = 0; i < p.length; i += 3) if (p[i + 2] > mid && p[i + 1] > b.max.y - 0.3 * H) { hy.push(p[i + 1]); hz.push(p[i + 2]); }
  const head = hy.length ? { z: median(hz), y: median(hy) } : { z: frontZ + 0.1 * D, y: b.max.y - 0.15 * H };
  const neck = { z: THREE.MathUtils.lerp(chest.z, head.z, 0.4), y: THREE.MathUtils.lerp(chest.y, head.y, 0.45) };
  // tail tip: the point of the back part farthest from the hips (tails curl up, so not just the lowest z)
  let tip = { z: b.min.z + 0.02 * D, y: hips.y }, best = -1;
  for (let i = 0; i < p.length; i += 3) {
    if (p[i + 2] > backZ - 0.05 * D || p[i + 1] < y0 + 0.15 * H) continue;
    const d = Math.hypot(p[i + 2] - hips.z, p[i + 1] - hips.y);
    if (d > best) { best = d; tip = { z: p[i + 2], y: p[i + 1] }; }
  }
  const tailBase = { z: THREE.MathUtils.lerp(hips.z, tip.z, 0.18), y: THREE.MathUtils.lerp(hips.y, tip.y, 0.18) };
  const tailMid = { z: THREE.MathUtils.lerp(tailBase.z, tip.z, 0.55), y: THREE.MathUtils.lerp(tailBase.y, tip.y, 0.5) };
  const legY = (top: number) => THREE.MathUtils.lerp(y0 + 0.03 * H, top, 0.45);
  return {
    head, neck, chest, hips, tailBase, tailMid, tailTip: tip,
    frontKnee: { z: frontZ, y: legY(chest.y) }, frontPaw: { z: frontZ, y: y0 + 0.03 * H },
    backKnee: { z: backZ - 0.03 * D, y: legY(hips.y) }, backPaw: { z: backZ, y: y0 + 0.03 * H },
  };
}

function jointsFromAnimal(prep: ModelPrep, m: AnimalMarkers) {
  const b = prep.box, p = prep.pts;
  const W = b.max.x - b.min.x, H = b.max.y - b.min.y, D = b.max.z - b.min.z;
  const xs: number[] = [];
  for (let i = 0; i < p.length; i += 3) if (p[i + 1] > b.min.y + 0.3 * H) xs.push(p[i]);
  const cx = median(xs) || (b.min.x + b.max.x) / 2;
  // how far left/right of the middle each pair of legs stands
  const legX = (z: number, top: number) => {
    const l: number[] = [], r: number[] = [];
    for (let i = 0; i < p.length; i += 3) {
      if (Math.abs(p[i + 2] - z) > 0.08 * D || p[i + 1] > Math.min(top, b.min.y + 0.25 * H)) continue;
      (p[i] > cx ? l : r).push(p[i] - cx);
    }
    const a = l.length > 5 ? median(l) : 0.18 * W, c = r.length > 5 ? -median(r) : 0.18 * W;
    return Math.max(0.03 * W, (a + c) / 2);
  };
  const fx = legX(m.frontPaw.z, m.chest.y), bx = legX(m.backPaw.z, m.hips.y);
  const P = (q: { z: number; y: number }, x = cx) => new THREE.Vector3(x, q.y, q.z);
  const J: Record<string, THREE.Vector3> = {};
  J.Root = new THREE.Vector3(cx, b.min.y, m.hips.z);
  J.Hips = P(m.hips);
  J.Spine = P({ z: THREE.MathUtils.lerp(m.hips.z, m.chest.z, 0.5), y: THREE.MathUtils.lerp(m.hips.y, m.chest.y, 0.5) });
  J.Chest = P(m.chest);
  J.Neck = P(m.neck);
  J.Head = P({ z: THREE.MathUtils.lerp(m.neck.z, m.head.z, 0.45), y: THREE.MathUtils.lerp(m.neck.y, m.head.y, 0.45) });
  J.HeadTop = P({ z: m.head.z + (m.head.z - m.neck.z) * 0.6, y: m.head.y + (m.head.y - m.neck.y) * 0.6 });
  // tail: quadratic curve through base, middle, tip
  const curve = new THREE.QuadraticBezierCurve3(P(m.tailBase), new THREE.Vector3(), P(m.tailTip));
  curve.v1.copy(P(m.tailMid)).multiplyScalar(2).sub(curve.v0.clone().add(curve.v2).multiplyScalar(0.5)); // passes through the middle marker
  ['Tail1', 'Tail2', 'Tail3', 'Tail4', 'TailEnd'].forEach((n, i) => { J[n] = curve.getPoint(i / 4); });
  for (const s of SIDE) {
    const sg = s === 'L' ? 1 : -1;
    J[`FrontLeg_${s}`] = P({ z: m.chest.z, y: THREE.MathUtils.lerp(m.chest.y, m.frontKnee.y, 0.15) }, cx + sg * fx * 0.8);
    J[`FrontKnee_${s}`] = P(m.frontKnee, cx + sg * fx);
    J[`FrontPaw_${s}`] = P(m.frontPaw, cx + sg * fx);
    J[`FrontToe_${s}`] = new THREE.Vector3(cx + sg * fx, b.min.y, m.frontPaw.z + 0.06 * D);
    J[`BackLeg_${s}`] = P({ z: m.hips.z, y: THREE.MathUtils.lerp(m.hips.y, m.backKnee.y, 0.15) }, cx + sg * bx * 0.8);
    J[`BackKnee_${s}`] = P(m.backKnee, cx + sg * bx);
    J[`BackPaw_${s}`] = P(m.backPaw, cx + sg * bx);
    J[`BackToe_${s}`] = new THREE.Vector3(cx + sg * bx, b.min.y, m.backPaw.z + 0.06 * D);
  }
  return { J, cx };
}

export type AnimalRig = BuiltRig & { clips: THREE.AnimationClip[] };

/** Skeleton (spine, neck, head, 4-bone tail, 4 legs) + skin + ready-made animations. */
export function buildAnimalRig(prep: ModelPrep, m: AnimalMarkers): AnimalRig {
  const { J, cx } = jointsFromAnimal(prep, m);
  const H = prep.box.max.y - prep.box.min.y, D = prep.box.max.z - prep.box.min.z;
  const root = new THREE.Group();
  root.name = 'VNXY_AnimalRig';
  const bones: THREE.Bone[] = [], index = new Map<string, number>(), byName = new Map<string, THREE.Bone>();
  for (const d of DEFS) {
    const bn = new THREE.Bone();
    bn.name = d.name;
    if (d.parent) { bn.position.copy(J[d.name]).sub(J[d.parent]); byName.get(d.parent)!.add(bn); }
    else { bn.position.copy(J[d.name]); root.add(bn); }
    index.set(d.name, bones.length); bones.push(bn); byName.set(d.name, bn);
  }
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);

  const segs: Seg[] = DEFS.filter((d) => d.deform).map((d) => ({ bone: index.get(d.name)!, a: J[d.name], b: J[CHILD[d.name]], r: 0.08 * H, name: d.name }));
  const midZ = (m.chest.z + m.hips.z) / 2, dir = Math.sign(m.chest.z - m.hips.z) || 1;
  const legTopF = Math.max(m.chest.y, m.frontKnee.y + 0.05 * H), legTopB = Math.max(m.hips.y, m.backKnee.y + 0.05 * H);
  const allowed = (si: number, x: number, y: number, z: number) => {
    const n = segs[si].name;
    const front = (z - midZ) * dir > 0;
    if (/^Front/.test(n)) { if (!front || y > legTopF) return false; }
    if (/^Back/.test(n)) { if (front || y > legTopB) return false; }
    if (/_L$/.test(n) && x < cx - 0.01 * H) return false;
    if (/_R$/.test(n) && x > cx + 0.01 * H) return false;
    if (/^Tail/.test(n) && (z - m.hips.z) * dir > 0.15 * Math.abs(m.chest.z - m.hips.z)) return false;
    if ((n === 'Head' || n === 'Neck') && (z - midZ) * dir < 0) return false;
    return true;
  };
  const weights = skinSegments(prep, segs, allowed);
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
  return { root, bones: byName, meshes, clips: animalClips(byName, H, D) };
}

// ---------- ready-made animations (all loop, in place) ----------

const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const deg = THREE.MathUtils.degToRad;

/**
 * Build a clip from functions t(0..1) → rotations (degrees, around world axes) per bone.
 * Bones have no rest rotation, so a rotation in the bone's own axes equals the world axes at rest.
 */
function makeClip(name: string, seconds: number, bones: Map<string, THREE.Bone>, rot: (t: number) => Record<string, [THREE.Vector3, number][]>, pos?: (t: number) => Record<string, THREE.Vector3>) {
  const fps = 30, n = Math.round(seconds * fps) + 1;
  const times = Array.from({ length: n }, (_, i) => i / fps);
  const qv: Record<string, number[]> = {}, pv: Record<string, number[]> = {};
  const q = new THREE.Quaternion(), r = new THREE.Quaternion();
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) % 1;
    const R = rot(t);
    for (const [k, list] of Object.entries(R)) {
      if (!bones.has(k)) continue;
      q.identity();
      for (const [axis, a] of list) q.multiply(r.setFromAxisAngle(axis, deg(a)));
      (qv[k] ??= []).push(q.x, q.y, q.z, q.w);
    }
    if (pos) for (const [k, v] of Object.entries(pos(t))) { const bn = bones.get(k); if (bn) (pv[k] ??= []).push(bn.position.x + v.x, bn.position.y + v.y, bn.position.z + v.z); }
  }
  const tracks: THREE.KeyframeTrack[] = [
    ...Object.entries(qv).map(([k, v]) => new THREE.QuaternionKeyframeTrack(`${k}.quaternion`, times, v)),
    ...Object.entries(pv).map(([k, v]) => new THREE.VectorKeyframeTrack(`${k}.position`, times, v)),
  ];
  return new THREE.AnimationClip(name, seconds, tracks);
}

function animalClips(bones: Map<string, THREE.Bone>, H: number, D: number) {
  const TAU = Math.PI * 2, s = Math.sin;
  // side-to-side axis of each tail bone: across its own direction, in the up/back plane (a tail held up
  // wags around the front-back axis, a tail held out behind wags around the up axis)
  const wp = (n: string) => bones.get(n)?.getWorldPosition(new THREE.Vector3()) ?? new THREE.Vector3();
  const tailAxis = [1, 2, 3, 4].map((i) => {
    const d = wp(i < 4 ? `Tail${i + 1}` : 'TailEnd').sub(wp(`Tail${i}`)); d.x = 0;
    const ax = d.lengthSq() > 1e-12 ? new THREE.Vector3().crossVectors(d.normalize(), X).normalize() : Y.clone();
    return ax.lengthSq() > 0.5 ? ax : Y.clone();
  });
  const tail = (t: number, amp: number, speed = 1) => Object.fromEntries([1, 2, 3, 4].map((i) => [`Tail${i}`, [[tailAxis[i - 1], amp * (0.5 + 0.25 * i) * s(TAU * speed * t - i * 0.7)] as [THREE.Vector3, number]]]));
  // walking legs swing forward (paw towards +z) with a rotation around −X
  const walk = makeClip('Jalan', 1.0, bones, (t) => {
    const a = TAU * t;
    const leg = (ph: number, front: boolean) => {
      const sw = 24 * s(a + ph), lift = Math.max(0, s(a + ph + Math.PI / 2));
      return {
        up: [[X, -sw]] as [THREE.Vector3, number][],
        knee: [[X, front ? 28 * lift : -28 * lift]] as [THREE.Vector3, number][],
        paw: [[X, front ? -18 * lift : 18 * lift]] as [THREE.Vector3, number][],
      };
    };
    const fl = leg(0, true), fr = leg(Math.PI, true), bl = leg(Math.PI, false), br = leg(0, false);
    return {
      FrontLeg_L: fl.up, FrontKnee_L: fl.knee, FrontPaw_L: fl.paw,
      FrontLeg_R: fr.up, FrontKnee_R: fr.knee, FrontPaw_R: fr.paw,
      BackLeg_L: bl.up, BackKnee_L: bl.knee, BackPaw_L: bl.paw,
      BackLeg_R: br.up, BackKnee_R: br.knee, BackPaw_R: br.paw,
      Spine: [[Z, 3 * s(a)]], Chest: [[Y, 3 * s(a)]],
      Neck: [[X, 4 * s(2 * a)]], Head: [[X, -3 * s(2 * a)]],
      ...tail(t, 10),
    };
  }, (t) => ({ Hips: new THREE.Vector3(0, 0.012 * H * Math.abs(s(TAU * t)), 0) }));
  const wag = makeClip('Kibas ekor', 0.8, bones, (t) => ({ ...tail(t, 22), Hips: [[Y, -2 * s(TAU * t)]], Head: [[Z, 3 * s(TAU * t)]] }));
  const look = makeClip('Menoleh', 3.0, bones, (t) => ({
    Neck: [[Y, 16 * s(TAU * t)]], Head: [[Y, 22 * s(TAU * t)], [Z, 5 * s(TAU * t)]], ...tail(t, 6),
  }));
  const idle = makeClip('Napas', 3.0, bones, (t) => ({
    Spine: [[X, 1.5 * s(TAU * t)]], Chest: [[X, -2 * s(TAU * t)]], Neck: [[X, 2 * s(TAU * t + 0.6)]], Head: [[X, -1.5 * s(TAU * t + 0.6)]],
    ...tail(t, 5),
  }));
  void D;
  return [walk, wag, look, idle];
}
