import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Bone, Check, Download, Loader2, Play, RotateCcw } from 'lucide-react';
import { buildRig, exportRig, inspectCharacter, type BuiltRig, type Markers, type ModelPrep } from '../ai/animRig';
import RigMarkers from './RigMarkers';

type Props = {
  /** The character to rig (coloured GLB if there is one). */
  model: Blob | null;
  name: string;
  /** Open the rigged result in the 3D Viewer (where "Tambah animasi…" adds Mixamo moves). */
  onOpenInViewer: (glb: Blob) => void;
};

type Pose = { arm: number; elbow: number; knee: number; head: number };
const REST: Pose = { arm: 0, elbow: 0, knee: 0, head: 0 };
const SLIDERS: { k: keyof Pose; label: string; min: number; max: number }[] = [
  { k: 'arm', label: 'Angkat lengan', min: 0, max: 160 },
  { k: 'elbow', label: 'Tekuk siku', min: 0, max: 130 },
  { k: 'knee', label: 'Tekuk lutut', min: 0, max: 110 },
  { k: 'head', label: 'Tengok kepala', min: -60, max: 60 },
];
const PRESETS: { label: string; pose: Pose }[] = [
  { label: 'Berdiri', pose: REST },
  { label: 'Tangan ke atas', pose: { arm: 150, elbow: 10, knee: 0, head: 0 } },
  { label: 'Pose T', pose: { arm: 80, elbow: 0, knee: 0, head: 0 } },
  { label: 'Lutut ditekuk', pose: { arm: 30, elbow: 60, knee: 100, head: 0 } },
];

/** Rotate a bone by a rotation given in world axes, on top of its rest pose. */
function rotateWorld(bone: THREE.Bone, rest: THREE.Quaternion, axis: THREE.Vector3, deg: number) {
  const parentQ = new THREE.Quaternion();
  bone.parent?.getWorldQuaternion(parentQ);
  const r = new THREE.Quaternion().setFromAxisAngle(axis, THREE.MathUtils.degToRad(deg));
  bone.quaternion.copy(parentQ.clone().invert().multiply(r).multiply(parentQ).multiply(rest));
}

/** Triangles whose longest edge got more than 2.5× longer than at rest: skin pulled like a string. */
function countStretched(rig: BuiltRig): { bad: number; total: number } {
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let bad = 0, total = 0;
  for (const m of rig.meshes) {
    const g = m.geometry, pos = g.getAttribute('position'), idx = g.index;
    const n = idx ? idx.count / 3 : pos.count / 3;
    const step = Math.max(1, Math.floor(n / 40000));
    const posed = (i: number, v: THREE.Vector3) => m.getVertexPosition(i, v);
    for (let t = 0; t < n; t += step) {
      const i0 = idx ? idx.getX(t * 3) : t * 3, i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      a.fromBufferAttribute(pos, i0); b.fromBufferAttribute(pos, i1); c.fromBufferAttribute(pos, i2);
      const rest = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
      posed(i0, a); posed(i1, b); posed(i2, c);
      const now = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
      total++;
      if (rest > 0 && now > rest * 2.5 && now - rest > 0.01) bad++;
    }
  }
  return { bad, total };
}

/** Rigging Studio, mode "Rig tulang": Mixamo skeleton + skinning, pose test, GLB export. */
export default function BoneRig({ model, name, onOpenInViewer }: Props) {
  const [prep, setPrep] = useState<ModelPrep | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'rigged-already' | 'markers' | 'pose' | 'error'>('idle');
  const [msg, setMsg] = useState('');
  const [markers, setMarkers] = useState<Markers | undefined>();
  const [pose, setPose] = useState<Pose>(REST);
  const [showBones, setShowBones] = useState(true);
  const [check, setCheck] = useState<{ bad: number; total: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [rev, setRev] = useState(0); // bumps when a new skeleton is built
  const mount = useRef<HTMLDivElement>(null);
  const three = useRef<{ renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls; helper?: THREE.SkeletonHelper; rig?: BuiltRig; rest?: Map<THREE.Bone, THREE.Quaternion>; raf: number } | null>(null);

  // 1. load the character
  useEffect(() => {
    let alive = true;
    setPrep(null); setMarkers(undefined); setCheck(null); setPose(REST);
    if (!model) { setState('idle'); return; }
    setState('loading'); setMsg('Memuat karakter dan menebak titik sendi…');
    inspectCharacter(model).then((r) => {
      if (!alive) return;
      if (r.kind === 'rigged') { setState('rigged-already'); return; }
      setPrep(r.prep); setState('markers');
    }).catch((e) => { if (alive) { setState('error'); setMsg('Gagal memuat model: ' + ((e as Error)?.message || e)); } });
    return () => { alive = false; };
  }, [model]);

  const flip = async () => {
    if (!model || !prep) return;
    setBusy(true);
    try { const r = await inspectCharacter(model, !prep.flipped); if (r.kind === 'mesh') { setPrep(r.prep); setMarkers(undefined); } } finally { setBusy(false); }
  };

  // 2. build the skeleton from the markers and show it
  const build = (m: Markers) => {
    if (!prep) return;
    setMarkers(m); setBusy(true);
    setTimeout(() => {
      try {
        const rig = buildRig(prep, m);
        setupScene(rig);
        setPose(REST); setCheck(null); setState('pose'); setRev((r) => r + 1);
      } catch (e) { setState('error'); setMsg('Gagal memasang tulang: ' + ((e as Error)?.message || e)); }
      setBusy(false);
    }, 30);
  };

  const setupScene = (rig: BuiltRig) => {
    teardown();
    const el = mount.current;
    if (!el) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.toneMapping = THREE.NeutralToneMapping;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0a1725);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 2.2));
    const d = new THREE.DirectionalLight(0xffffff, 1.4); d.position.set(2, 4, 5); scene.add(d);
    scene.add(rig.root);
    const box = new THREE.Box3().setFromObject(rig.root), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
    const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 100);
    const dist = size.y / (2 * Math.tan(THREE.MathUtils.degToRad(35 / 2))) * 1.35;
    camera.position.set(c.x + dist * 0.35, c.y + size.y * 0.08, c.z + dist);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(c); controls.update();
    const helper = new THREE.SkeletonHelper(rig.root);
    (helper.material as THREE.LineBasicMaterial).depthTest = false;
    (helper.material as THREE.LineBasicMaterial).color = new THREE.Color(0x20d8ae);
    helper.visible = showBones;
    scene.add(helper);
    const rest = new Map<THREE.Bone, THREE.Quaternion>();
    rig.bones.forEach((b) => rest.set(b, b.quaternion.clone()));
    let lw = -1, lh = -1;
    const resize = () => { const w = el.clientWidth, h = el.clientHeight; if (w === lw && h === lh) return; lw = w; lh = h; if (!w || !h) return; renderer.setSize(w, h, false); renderer.domElement.style.width = '100%'; renderer.domElement.style.height = '100%'; camera.aspect = w / h; camera.updateProjectionMatrix(); };
    resize();
    const loop = () => { if (!three.current) return; resize(); renderer.render(scene, camera); three.current.raf = requestAnimationFrame(loop); };
    three.current = { renderer, scene, camera, controls, helper, rig, rest, raf: 0 };
    loop();
  };
  const teardown = () => {
    const t = three.current;
    if (!t) return;
    cancelAnimationFrame(t.raf);
    t.controls.dispose(); t.renderer.dispose(); t.renderer.domElement.remove();
    three.current = null;
  };
  useEffect(() => () => teardown(), []);
  useEffect(() => { if (three.current?.helper) three.current.helper.visible = showBones; }, [showBones]);

  // 3. pose test
  const applyPose = (p: Pose) => {
    const t = three.current;
    if (!t?.rig || !t.rest) return;
    const B = (k: string) => t.rig!.bones.get(k);
    t.rest.forEach((q, b) => b.quaternion.copy(q));
    t.rig.root.updateMatrixWorld(true);
    const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
    const order: [string, THREE.Vector3, number][] = [
      ['Neck', Y, p.head],
      ['LeftArm', Z, p.arm], ['RightArm', Z, -p.arm],
      ['LeftForeArm', X, -p.elbow], ['RightForeArm', X, -p.elbow],
      ['LeftUpLeg', X, -p.knee * 0.6], ['RightUpLeg', X, -p.knee * 0.6],
      ['LeftLeg', X, p.knee], ['RightLeg', X, p.knee],
    ];
    for (const [k, axis, deg] of order) {
      const b = B(k);
      if (!b || !deg) continue;
      rotateWorld(b, t.rest.get(b)!, axis, deg);
      t.rig.root.updateMatrixWorld(true);
    }
  };
  useEffect(() => { applyPose(pose); setCheck(null); const h = setTimeout(() => { if (three.current?.rig) setCheck(countStretched(three.current.rig)); }, 350); return () => clearTimeout(h); }, [pose, rev]);

  const exportBlob = async () => {
    const t = three.current;
    if (!t?.rig || !t.rest) return null;
    t.rest.forEach((q, b) => b.quaternion.copy(q));
    t.rig.root.updateMatrixWorld(true);
    t.scene.remove(t.rig.root);
    try { return await exportRig(t.rig.root); }
    finally { t.scene.add(t.rig.root); applyPose(pose); }
  };
  const download = async () => {
    setBusy(true);
    try {
      const b = await exportBlob();
      if (!b) return;
      const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name.replace(/\.[^.]+$/, '') + '-rig.glb';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    } finally { setBusy(false); }
  };
  const open = async () => { setBusy(true); try { const b = await exportBlob(); if (b) onOpenInViewer(b); } finally { setBusy(false); } };

  if (!model) return <div className="notice">Pilih karakter di atas dulu (dari My Characters).</div>;
  if (state === 'loading') return <div className="notice"><Loader2 size={16} className="spin" />{msg}</div>;
  if (state === 'error') return <div className="notice">{msg}</div>;
  if (state === 'rigged-already') return <div className="notice">Karakter ini sudah punya kerangka tulang Mixamo. Buka di 3D Viewer lalu pakai "Tambah animasi…".</div>;

  return <div className="bone-rig">
    {state === 'markers' && prep && <RigMarkers inline prep={prep} animName="" step="1 · TITIK SENDI (10 titik)" confirmLabel="Pasang tulang" initial={markers}
      busy={busy} onCancel={() => undefined} onFlip={flip} onConfirm={build} />}
    <div className={'bone-pose' + (state === 'pose' ? '' : ' hide')}>
      <div className="bone-view" ref={mount} aria-label="Pratinjau kerangka tulang (geser untuk memutar)" />
      <div className="bone-side">
        <span className="step">2 · UJI POSE</span>
        <div className="chips-row">{PRESETS.map((p) => <button key={p.label} className="import-glb" onClick={() => setPose(p.pose)}>{p.label}</button>)}</div>
        {SLIDERS.map((s) => <label key={s.k} className="bone-slider">{s.label} <b>{pose[s.k]}°</b>
          <input type="range" min={s.min} max={s.max} value={pose[s.k]} onChange={(e) => setPose({ ...pose, [s.k]: +e.target.value })} /></label>)}
        <div className={'bone-check ' + (check ? (check.bad === 0 ? 'ok' : 'bad') : '')}>
          {!check ? <><Loader2 size={14} className="spin" /> Memeriksa kulit…</>
            : check.bad === 0 ? <><Check size={14} /> Tidak ada bagian yang tertarik di pose ini.</>
              : <>⚠ {check.bad} bagian kecil tertarik di pose ini. Geser titik sendi lagi (siku/bahu/lutut) lalu pasang ulang.</>}
        </div>
        <label className="rig-check"><input type="checkbox" checked={showBones} onChange={(e) => setShowBones(e.target.checked)} /> Tampilkan tulang</label>
        <span className="step" style={{ marginTop: 10 }}>3 · EKSPOR</span>
        <button className="primary" onClick={open} disabled={busy}>{busy ? <Loader2 size={15} className="spin" /> : <Play size={15} />} Buka di 3D Viewer</button>
        <div className="chips-row">
          <button className="import-glb" onClick={download} disabled={busy}><Download size={14} /> Unduh GLB ber-rig</button>
          <button className="import-glb" onClick={() => { teardown(); setState('markers'); }} disabled={busy}><RotateCcw size={14} /> Ubah titik sendi</button>
        </div>
        <p className="bone-note"><Bone size={13} /> 27 tulang standar Mixamo. Di 3D Viewer, tombol "Tambah animasi…" bisa menambah gerakan dari Mixamo (GLB/FBX).</p>
      </div>
    </div>
  </div>;
}
