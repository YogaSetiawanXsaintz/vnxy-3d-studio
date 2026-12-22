import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Bone, Check, Download, Loader2, Pause, Play, RotateCcw } from 'lucide-react';
import { buildRig, exportRig, inspectCharacter, type BuiltRig, type Markers, type ModelPrep } from '../ai/animRig';
import RigMarkers from './RigMarkers';
import AnimalMarkers from './AnimalMarkers';
import { buildAnimalRig, type AnimalMarkers as AnimalM } from '../ai/animalRig';

type Props = {
  /** The character to rig (coloured GLB if there is one). */
  model: Blob | null;
  name: string;
  /** Open the rigged result in the 3D Viewer (where "Tambah animasi…" adds Mixamo moves). */
  onOpenInViewer: (glb: Blob, kind: 'human' | 'animal') => void;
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
type Stretch = { bad: number; total: number; marks: { mesh: THREE.SkinnedMesh; pos: Float32Array }[] };
/** Triangles whose longest edge grew a lot in the current pose (torn / stretched skin), with their posed corners. */
function countStretched(rig: BuiltRig): Stretch {
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let bad = 0, total = 0;
  const marks: Stretch['marks'] = [];
  for (const m of rig.meshes) {
    const g = m.geometry, pos = g.getAttribute('position'), idx = g.index;
    const n = idx ? idx.count / 3 : pos.count / 3;
    const step = Math.max(1, Math.floor(n / 250000));
    const out: number[] = [];
    for (let t = 0; t < n; t += step) {
      const i0 = idx ? idx.getX(t * 3) : t * 3, i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      a.fromBufferAttribute(pos, i0); b.fromBufferAttribute(pos, i1); c.fromBufferAttribute(pos, i2);
      const rest = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
      m.getVertexPosition(i0, a); m.getVertexPosition(i1, b); m.getVertexPosition(i2, c);
      const now = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
      total++;
      if (rest > 0 && now > rest * 2.5 && now - rest > 0.01) { bad++; out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z); }
    }
    if (out.length) marks.push({ mesh: m, pos: new Float32Array(out) });
  }
  return { bad, total, marks };
}

/** Rigging Studio, mode "Rig tulang": Mixamo skeleton + skinning, pose test, GLB export. */
export default function BoneRig({ model, name, onOpenInViewer }: Props) {
  const [prep, setPrep] = useState<ModelPrep | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'rigged-already' | 'markers' | 'pose' | 'error'>('idle');
  const [msg, setMsg] = useState('');
  const [markers, setMarkers] = useState<Markers | undefined>();
  const [pose, setPose] = useState<Pose>(REST);
  const [showBones, setShowBones] = useState(true);
  const [check, setCheck] = useState<Stretch | null>(null);
  const [showMarks, setShowMarks] = useState(true);
  const [busy, setBusy] = useState(false);
  const [rev, setRev] = useState(0); // bumps when a new skeleton is built
  const [kind, setKind] = useState<'human' | 'animal'>('human');
  const [animalM, setAnimalM] = useState<AnimalM | undefined>();
  const [clipName, setClipName] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const mount = useRef<HTMLDivElement>(null);
  const three = useRef<{ renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls; helper?: THREE.SkeletonHelper; marks?: THREE.Mesh[]; rig?: BuiltRig; clips?: THREE.AnimationClip[]; mixer?: THREE.AnimationMixer; clock?: THREE.Clock; action?: THREE.AnimationAction | null; rest?: Map<THREE.Bone, THREE.Quaternion>; restPos?: Map<THREE.Bone, THREE.Vector3>; raf: number } | null>(null);

  // 1. load the character
  useEffect(() => {
    let alive = true;
    setPrep(null); setMarkers(undefined); setAnimalM(undefined); setCheck(null); setPose(REST); setClipName(null); setPlaying(false);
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
    try { const r = await inspectCharacter(model, !prep.flipped); if (r.kind === 'mesh') { setPrep(r.prep); setMarkers(undefined); setAnimalM(undefined); } } finally { setBusy(false); }
  };

  // 2. build the skeleton from the markers and show it
  const build = (m: Markers) => {
    if (!prep) return;
    setMarkers(m); setBusy(true);
    setTimeout(() => {
      try {
        const rig = buildRig(prep, m);
        setupScene(rig);
        setPose(REST); setCheck(null); setClipName(null); setPlaying(false); setState('pose'); setRev((r) => r + 1);
      } catch (e) { setState('error'); setMsg('Gagal memasang tulang: ' + ((e as Error)?.message || e)); }
      setBusy(false);
    }, 30);
  };

  const buildAnimal = (m: AnimalM) => {
    if (!prep) return;
    setAnimalM(m); setBusy(true);
    setTimeout(() => {
      try {
        const rig = buildAnimalRig(prep, m);
        setupScene(rig, rig.clips);
        setCheck(null); setState('pose'); setClipName(null); setPlaying(false); setRev((r) => r + 1);
      } catch (e) { setState('error'); setMsg('Gagal memasang tulang hewan: ' + ((e as Error)?.message || e)); }
      setBusy(false);
    }, 30);
  };

  const setupScene = (rig: BuiltRig, clips: THREE.AnimationClip[] = []) => {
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
    if (clips.length) { const dd = Math.max(size.y, size.z) / (2 * Math.tan(THREE.MathUtils.degToRad(35 / 2))) * 1.25; camera.position.set(c.x - dd * 0.85, c.y + size.y * 0.15, c.z + dd * 0.55); }
    else camera.position.set(c.x + dist * 0.35, c.y + size.y * 0.08, c.z + dist);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(c); controls.update();
    const helper = new THREE.SkeletonHelper(rig.root);
    (helper.material as THREE.LineBasicMaterial).depthTest = false;
    (helper.material as THREE.LineBasicMaterial).color = new THREE.Color(0x20d8ae);
    helper.visible = showBones;
    scene.add(helper);
    const rest = new Map<THREE.Bone, THREE.Quaternion>();
    rig.bones.forEach((b) => rest.set(b, b.quaternion.clone()));
    const restPos = new Map<THREE.Bone, THREE.Vector3>();
    rig.bones.forEach((b) => restPos.set(b, b.position.clone()));
    let lw = -1, lh = -1;
    const resize = () => { const w = el.clientWidth, h = el.clientHeight; if (w === lw && h === lh) return; lw = w; lh = h; if (!w || !h) return; renderer.setSize(w, h, false); renderer.domElement.style.width = '100%'; renderer.domElement.style.height = '100%'; camera.aspect = w / h; camera.updateProjectionMatrix(); };
    resize();
    const mixer = new THREE.AnimationMixer(rig.root), clock = new THREE.Clock();
    const loop = () => { const t = three.current; if (!t) return; const dt = clock.getDelta(); if (t.action && !t.action.paused) { mixer.update(dt); } resize(); renderer.render(scene, camera); t.raf = requestAnimationFrame(loop); };
    three.current = { renderer, scene, camera, controls, helper, rig, rest, restPos, raf: 0, clips, mixer, clock, action: null };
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
  const clearMarks = () => {
    const t = three.current;
    t?.marks?.forEach((mk) => { mk.parent?.remove(mk); mk.geometry.dispose(); (mk.material as THREE.Material).dispose(); });
    if (t) t.marks = [];
  };
  useEffect(() => {
    if (kind === 'animal') {
      if (three.current?.action) return;
      setCheck(null); clearMarks();
      const h = setTimeout(() => { if (three.current?.rig) setCheck(countStretched(three.current.rig)); }, 350);
      return () => clearTimeout(h);
    }
    applyPose(pose); setCheck(null); clearMarks();
    const h = setTimeout(() => { if (three.current?.rig) setCheck(countStretched(three.current.rig)); }, 350);
    return () => clearTimeout(h);
  }, [pose, rev]);
  // stretched triangles are drawn in red on top of the model, so you can see WHERE the skin tears
  useEffect(() => {
    const t = three.current;
    clearMarks();
    if (!t || !check || !showMarks) return;
    t.marks = check.marks.map(({ mesh, pos }) => {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const mk = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xff3355, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
      mk.renderOrder = 2; mk.frustumCulled = false; mesh.add(mk);
      return mk;
    });
  }, [check, showMarks]);

  // animal: play a ready-made animation; pausing shows the stretch check for that moment
  const playClip = (n: string | null) => {
    const t = three.current;
    if (!t?.mixer || !t.rest) return;
    t.mixer.stopAllAction(); t.action = null;
    t.rest.forEach((q, b) => b.quaternion.copy(q));
    t.restPos?.forEach((p, b) => b.position.copy(p));
    clearMarks(); setCheck(null);
    setClipName(n);
    if (!n) { setPlaying(false); t.rig?.root.updateMatrixWorld(true); setTimeout(() => { if (three.current?.rig) setCheck(countStretched(three.current.rig)); }, 50); return; }
    const clip = t.clips?.find((c) => c.name === n);
    if (!clip) return;
    t.action = t.mixer.clipAction(clip); t.action.reset().play(); t.clock?.getDelta();
    setPlaying(true);
  };
  const togglePause = () => {
    const t = three.current;
    if (!t?.action) return;
    if (t.action.paused) { clearMarks(); setCheck(null); t.action.paused = false; t.clock?.getDelta(); setPlaying(true); }
    else { t.action.paused = true; setPlaying(false); t.rig?.root.updateMatrixWorld(true); setCheck(countStretched(t.rig!)); }
  };

  const exportBlob = async () => {
    const t = three.current;
    if (!t?.rig || !t.rest) return null;
    const wasAction = t.action, wasTime = t.action?.time ?? 0, wasPaused = t.action?.paused ?? false;
    t.mixer?.stopAllAction();
    t.rig.bones.forEach((b) => { const q = t.rest!.get(b), p = t.restPos?.get(b); if (q) b.quaternion.copy(q); if (p) b.position.copy(p); });
    t.rig.root.updateMatrixWorld(true);
    t.scene.remove(t.rig.root);
    const marks = (t.marks ?? []).map((mk) => [mk, mk.parent] as const);
    marks.forEach(([mk]) => mk.parent?.remove(mk)); // the red marks are not part of the model
    try { return await exportRig(t.rig.root, t.clips ?? []); }
    finally {
      marks.forEach(([mk, par]) => par?.add(mk)); t.scene.add(t.rig.root);
      if (kind === 'human') applyPose(pose);
      else if (wasAction) { wasAction.play(); wasAction.time = wasTime; wasAction.paused = wasPaused; t.mixer?.update(0); }
    }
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
  const open = async () => { setBusy(true); try { const b = await exportBlob(); if (b) onOpenInViewer(b, kind); } finally { setBusy(false); } };

  if (!model) return <div className="notice">Pilih karakter di atas dulu (dari My Characters).</div>;
  if (state === 'loading') return <div className="notice"><Loader2 size={16} className="spin" />{msg}</div>;
  if (state === 'error') return <div className="notice">{msg}</div>;
  if (state === 'rigged-already') return <div className="notice">Karakter ini sudah punya kerangka tulang Mixamo. Buka di 3D Viewer lalu pakai "Tambah animasi…".</div>;

  const animal = kind === 'animal';
  return <div className="bone-rig">
    {state === 'markers' && <div className="chips-row bone-kind" role="radiogroup" aria-label="Jenis karakter">
      <button role="radio" aria-checked={!animal} className={'import-glb' + (!animal ? ' on' : '')} onClick={() => setKind('human')}>🧍 Manusia / berdiri 2 kaki (Mixamo)</button>
      <button role="radio" aria-checked={animal} className={'import-glb' + (animal ? ' on' : '')} onClick={() => setKind('animal')}>🦊 Hewan berkaki 4 + ekor</button>
    </div>}
    {state === 'markers' && prep && !animal && <RigMarkers inline prep={prep} animName="" step="1 · TITIK SENDI (10 titik)" confirmLabel="Pasang tulang" initial={markers}
      busy={busy} onCancel={() => undefined} onFlip={flip} onConfirm={build} />}
    {state === 'markers' && prep && animal && <AnimalMarkers prep={prep} busy={busy} initial={animalM} onFlip={flip} onConfirm={buildAnimal} />}
    <div className={'bone-pose' + (state === 'pose' ? '' : ' hide')}>
      <div className="bone-view" ref={mount} aria-label="Pratinjau kerangka tulang (geser untuk memutar)" />
      <div className="bone-side">
        {!animal && <>
          <span className="step">2 · UJI POSE</span>
          <div className="chips-row">{PRESETS.map((p) => <button key={p.label} className="import-glb" onClick={() => setPose(p.pose)}>{p.label}</button>)}</div>
          {SLIDERS.map((s) => <label key={s.k} className="bone-slider">{s.label} <b>{pose[s.k]}°</b>
            <input type="range" min={s.min} max={s.max} value={pose[s.k]} onChange={(e) => setPose({ ...pose, [s.k]: +e.target.value })} /></label>)}
        </>}
        {animal && <>
          <span className="step">2 · UJI GERAKAN</span>
          <div className="chips-row">
            <button className={'import-glb' + (clipName === null ? ' on' : '')} onClick={() => playClip(null)}>Diam</button>
            {(three.current?.clips ?? []).map((c) => <button key={c.name} className={'import-glb' + (clipName === c.name ? ' on' : '')} onClick={() => playClip(c.name)}>{c.name}</button>)}
          </div>
          {clipName && <button className="import-glb" onClick={togglePause}>{playing ? <><Pause size={14} /> Jeda &amp; cek tarikan</> : <><Play size={14} /> Lanjut putar</>}</button>}
        </>}
        <div className={'bone-check ' + (check ? (check.bad === 0 ? 'ok' : 'bad') : '')}>
          {animal && playing ? <>▶ Sedang diputar. Tekan "Jeda &amp; cek tarikan" untuk memeriksa saat itu.</>
          : !check ? <><Loader2 size={14} className="spin" /> Memeriksa kulit…</>
            : check.bad === 0 ? <><Check size={14} /> Tidak ada bagian yang tertarik di pose ini.</>
              : (() => {
                const pct = (check.bad / Math.max(1, check.total)) * 100, p = pct < 0.1 ? '<0,1' : pct.toFixed(1).replace('.', ',');
                return pct < 1
                  ? <>⚠ Sedikit tarikan ({p}% permukaan, ditandai merah). Wajar di ketiak/pangkal paha pada pose ekstrem — biasanya tidak terlihat saat animasi.</>
                  : pct < 4
                    ? <>⚠ Ada tarikan ({p}% permukaan, ditandai merah). Merah di ketiak/pangkal paha = wajar bila lengan/kaki menempel ke badan. Merah di kepala, tangan atau benda lain = geser titik sendi terdekat lalu pasang ulang.</>
                    : <>⚠ Banyak tarikan ({p}% permukaan, ditandai merah). Pose ini terlalu ekstrem untuk bentuk model, atau titik sendi meleset — cek bahu/siku/lutut, lalu pasang ulang.</>;
              })()}
        </div>
        <label className="rig-check"><input type="checkbox" checked={showBones} onChange={(e) => setShowBones(e.target.checked)} /> Tampilkan tulang</label>
        <label className="rig-check"><input type="checkbox" checked={showMarks} onChange={(e) => setShowMarks(e.target.checked)} /> Tandai bagian tertarik (merah)</label>
        <span className="step" style={{ marginTop: 10 }}>3 · EKSPOR</span>
        <button className="primary" onClick={open} disabled={busy}>{busy ? <Loader2 size={15} className="spin" /> : <Play size={15} />} Buka di 3D Viewer</button>
        <div className="chips-row">
          <button className="import-glb" onClick={download} disabled={busy}><Download size={14} /> Unduh GLB ber-rig</button>
          <button className="import-glb" onClick={() => { teardown(); setState('markers'); }} disabled={busy}><RotateCcw size={14} /> Ubah titik sendi</button>
        </div>
        <p className="bone-note"><Bone size={13} /> {animal
          ? <>28 tulang hewan (punggung, leher, kepala, 4 ruas ekor, 4 kaki). GLB berisi 4 animasi siap pakai: Jalan, Kibas ekor, Menoleh, Napas. Animasi Mixamo tidak bisa dipakai untuk hewan.</>
          : <>27 tulang standar Mixamo. Di 3D Viewer, tombol "Tambah animasi…" bisa menambah gerakan dari Mixamo (GLB/FBX).</>}</p>
      </div>
    </div>
  </div>;
}
