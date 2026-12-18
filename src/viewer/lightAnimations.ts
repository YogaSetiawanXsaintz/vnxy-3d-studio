import * as THREE from 'three';

/**
 * Gentle, procedural "light" animations for humanoid rigs that use Mixamo-style bone names
 * (Hips, Spine, Spine1, Spine2, Neck, Head …; with or without the "mixamorig:" prefix).
 *
 * Every motion is a small rotation added on top of the bone's current (rest) pose, around
 * world axes (Y = up, X = left/right, Z = toward the viewer), so it works whatever local axes
 * the rig uses and never pulls the arms far away from the body.
 */
export type LightClipInfo = { clip: THREE.AnimationClip; label: string };

const KEYS = ['hips', 'spine', 'spine1', 'spine2', 'neck', 'head'] as const;
type Key = (typeof KEYS)[number];

/** Normalise a bone name: "mixamorig:Spine1", "mixamorigSpine1", "mixamorig_Spine1" → "spine1". */
function boneKey(name: string): string {
  return name.toLowerCase().replace(/^.*mixamorig[:_]?/, '').replace(/[^a-z0-9]/g, '');
}

export function findHumanoidBones(root: THREE.Object3D): Partial<Record<Key, THREE.Bone>> {
  const found: Partial<Record<Key, THREE.Bone>> = {};
  root.traverse((o) => {
    if (!(o as THREE.Bone).isBone) return;
    const k = boneKey(o.name) as Key;
    if ((KEYS as readonly string[]).includes(k) && !found[k]) found[k] = o as THREE.Bone;
  });
  return found;
}

type Motion = { bone: Key; axis: [number, number, number]; deg: number; phase?: number; freq?: number };

const PRESETS: { label: string; duration: number; motions: Motion[] }[] = [
  {
    label: 'Napas (idle)', duration: 4,
    motions: [
      { bone: 'spine1', axis: [1, 0, 0], deg: 1.8 },
      { bone: 'spine2', axis: [1, 0, 0], deg: 1.8, phase: 0.15 },
      { bone: 'head', axis: [1, 0, 0], deg: -1.5, phase: 0.3 },
      { bone: 'hips', axis: [0, 0, 1], deg: 0.8, freq: 0.5 },
    ],
  },
  {
    label: 'Menoleh', duration: 5,
    motions: [
      { bone: 'neck', axis: [0, 1, 0], deg: 9 },
      { bone: 'head', axis: [0, 1, 0], deg: 14, phase: 0.05 },
      { bone: 'spine2', axis: [1, 0, 0], deg: 1.2, freq: 2 },
    ],
  },
  {
    label: 'Bergoyang', duration: 3,
    motions: [
      { bone: 'hips', axis: [0, 0, 1], deg: 3.5 },
      { bone: 'hips', axis: [0, 1, 0], deg: 4, phase: 0.25 },
      { bone: 'spine', axis: [0, 0, 1], deg: -2.5, phase: 0.05 },
      { bone: 'spine2', axis: [0, 0, 1], deg: -1.5, phase: 0.1 },
      { bone: 'head', axis: [0, 0, 1], deg: 3, phase: 0.2 },
    ],
  },
  {
    label: 'Mengangguk', duration: 2,
    motions: [
      { bone: 'head', axis: [1, 0, 0], deg: 9, freq: 2 },
      { bone: 'neck', axis: [1, 0, 0], deg: 3, freq: 2, phase: 0.05 },
      { bone: 'spine2', axis: [1, 0, 0], deg: 1, freq: 1 },
    ],
  },
];

/**
 * Build the light clips for a rigged model. `facing` = +1 when the character faces +Z, -1 when it faces -Z
 * (only flips the sign of nods so "forward" stays forward). Returns [] when the rig is not recognised.
 */
export function buildLightClips(root: THREE.Object3D, facing: 1 | -1 = 1): LightClipInfo[] {
  const bones = findHumanoidBones(root);
  if (!bones.head || !(bones.spine || bones.spine1 || bones.spine2)) return [];
  root.updateMatrixWorld(true);

  const parentWorld = new Map<Key, THREE.Quaternion>();
  const rest = new Map<Key, THREE.Quaternion>();
  for (const k of KEYS) {
    const b = bones[k];
    if (!b) continue;
    const pq = new THREE.Quaternion();
    b.parent?.getWorldQuaternion(pq);
    parentWorld.set(k, pq);
    rest.set(k, b.quaternion.clone());
  }

  const steps = 48;
  const out: LightClipInfo[] = [];
  for (const preset of PRESETS) {
    const byBone = new Map<Key, Motion[]>();
    for (const m of preset.motions) {
      if (!bones[m.bone]) continue;
      byBone.set(m.bone, [...(byBone.get(m.bone) ?? []), m]);
    }
    if (byBone.size === 0) continue;
    const tracks: THREE.KeyframeTrack[] = [];
    for (const [k, motions] of byBone) {
      const bone = bones[k]!;
      const P = parentWorld.get(k)!, Pinv = P.clone().invert(), base = rest.get(k)!;
      const times: number[] = [], values: number[] = [];
      for (let s = 0; s <= steps; s++) {
        const t = (s / steps) * preset.duration;
        const world = new THREE.Quaternion();
        for (const m of motions) {
          const ang = THREE.MathUtils.degToRad(m.deg) * Math.sin(2 * Math.PI * ((m.freq ?? 1) * s / steps - (m.phase ?? 0)));
          const axis = new THREE.Vector3(...m.axis);
          if (axis.x !== 0) axis.multiplyScalar(facing); // "forward" nods follow the facing side
          world.premultiply(new THREE.Quaternion().setFromAxisAngle(axis.normalize(), ang));
        }
        // local' = P⁻¹ · R_world · P · local_rest
        const q = Pinv.clone().multiply(world).multiply(P).multiply(base);
        times.push(t); values.push(q.x, q.y, q.z, q.w);
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(`${bone.name}.quaternion`, times, values));
    }
    out.push({ clip: new THREE.AnimationClip(`VNXY ${preset.label}`, preset.duration, tracks), label: `${preset.label} · ringan` });
  }
  return out;
}
