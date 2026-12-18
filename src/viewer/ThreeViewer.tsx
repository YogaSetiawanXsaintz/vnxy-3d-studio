import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { buildLightClips } from './lightAnimations';
import { RotateCcw, ZoomIn, ZoomOut, RefreshCw, Play, Pause, Grid3x3, Download, Loader2 } from 'lucide-react';
import { buildTestMannequin } from './testModel';

/** What the viewer should show. `url` = a GLB/GLTF file (object URL), `sample` = built-in test mannequin. */
export type ViewerSource = { kind: 'url'; url: string; name: string } | { kind: 'sample' } | null;

export type ModelInfo = {
  name: string;
  meshes: number;
  triangles: number;
  vertices: number;
  materials: number;
  bones: number;
  skinned: boolean;
  animations: string[];
  lightAnimations: number;
  size: [number, number, number];
};

type Props = {
  source: ViewerSource;
  large?: boolean;
  label?: string;
  onInfo?: (info: ModelInfo | null) => void;
  onError?: (message: string) => void;
};

type Core = {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  grid: THREE.GridHelper;
  placeholder: THREE.Mesh;
  clock: THREE.Clock;
  model?: THREE.Object3D;
  mixer?: THREE.AnimationMixer;
  clips: THREE.AnimationClip[];
  restPose: { o: THREE.Object3D; p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 }[];
  home: { position: THREE.Vector3; target: THREE.Vector3 };
};

function disposeObject(obj: THREE.Object3D) {
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mats = mesh.material ? (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) : [];
    for (const m of mats) {
      for (const value of Object.values(m)) {
        if (value instanceof THREE.Texture) value.dispose();
      }
      m.dispose();
    }
  });
}

function describe(obj: THREE.Object3D, name: string, clips: THREE.AnimationClip[], size: THREE.Vector3, lightCount = 0): ModelInfo {
  let meshes = 0, triangles = 0, vertices = 0, bones = 0, skinned = false;
  const materials = new Set<THREE.Material>();
  obj.traverse((child) => {
    if ((child as THREE.Bone).isBone) bones++;
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    meshes++;
    if ((child as THREE.SkinnedMesh).isSkinnedMesh) skinned = true;
    const pos = mesh.geometry.getAttribute('position');
    if (pos) {
      vertices += pos.count;
      triangles += mesh.geometry.index ? mesh.geometry.index.count / 3 : pos.count / 3;
    }
    (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((m) => materials.add(m));
  });
  return {
    name, meshes, triangles: Math.round(triangles), vertices, materials: materials.size, bones, skinned,
    animations: clips.map((c, i) => c.name || `Animasi ${i + 1}`),
    lightAnimations: lightCount,
    size: [size.x, size.y, size.z],
  };
}

export default function ThreeViewer({ source, large, label = 'VNXY · 3D SCENE', onInfo, onError }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const core = useRef<Core | null>(null);
  const [loading, setLoading] = useState(false);
  const [autoRotate, setAutoRotate] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [clipNames, setClipNames] = useState<string[]>([]);
  const [clipIndex, setClipIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [hasModel, setHasModel] = useState(false);
  const [exporting, setExporting] = useState(false);

  // Keep latest callbacks without re-running effects.
  const cb = useRef({ onInfo, onError });
  cb.current = { onInfo, onError };

  // 1) Create renderer, scene, camera and orbit controls once.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const width = Math.max(el.clientWidth, 1), height = Math.max(el.clientHeight, 1);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0b1222');
    const camera = new THREE.PerspectiveCamera(45, width / height, 0.01, 1000);
    camera.position.set(3, 2.4, 4);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: false });
    } catch {
      cb.current.onError?.('Browser ini tidak mendukung WebGL, jadi viewer 3D tidak dapat ditampilkan.');
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.domElement.className = 'viewer-canvas';
    el.prepend(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xbad7ff, 0x172033, 2));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(3, 5, 4);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x6fe9ff, 0.8);
    rim.position.set(-4, 3, -3);
    scene.add(rim);

    const grid = new THREE.GridHelper(8, 16, 0x1c8ca5, 0x1a2d45);
    scene.add(grid);

    const placeholder = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1, 1),
      new THREE.MeshStandardMaterial({ color: 0x1b9dbb, metalness: 0.35, roughness: 0.35 }),
    );
    placeholder.position.y = 1;
    scene.add(placeholder);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 1, 0);
    controls.minDistance = 0.5;
    controls.maxDistance = 40;
    controls.autoRotateSpeed = 2;
    controls.update();

    const c: Core = {
      renderer, scene, camera, controls, grid, placeholder, clock: new THREE.Clock(), clips: [], restPose: [],
      home: { position: camera.position.clone(), target: controls.target.clone() },
    };
    core.current = c;

    let frame = 0;
    const loop = () => {
      frame = requestAnimationFrame(loop);
      const dt = c.clock.getDelta();
      if (!c.model) placeholder.rotation.y += 0.004;
      c.mixer?.update(dt);
      controls.update();
      renderer.render(scene, camera);
    };
    loop();

    const resize = () => {
      const w = Math.max(el.clientWidth, 1), h = Math.max(el.clientHeight, 1);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    ro?.observe(el);
    window.addEventListener('resize', resize);

    return () => {
      cancelAnimationFrame(frame);
      ro?.disconnect();
      window.removeEventListener('resize', resize);
      controls.dispose();
      if (c.model) disposeObject(c.model);
      disposeObject(placeholder);
      renderer.dispose();
      renderer.domElement.remove();
      core.current = null;
    };
  }, []);

  // 2) Load / replace the model whenever the source changes.
  useEffect(() => {
    const c = core.current;
    if (!c) return;
    let cancelled = false;

    const clear = () => {
      c.mixer?.stopAllAction();
      c.mixer = undefined;
      c.clips = [];
      c.restPose = [];
      if (c.model) {
        c.scene.remove(c.model);
        disposeObject(c.model);
        c.model = undefined;
      }
      setClipNames([]);
      setHasModel(false);
    };

    const install = (obj: THREE.Object3D, name: string, clips: THREE.AnimationClip[]) => {
      clear();
      obj.traverse((child) => {
        if ((child as THREE.SkinnedMesh).isSkinnedMesh) child.frustumCulled = false;
      });
      // Center the model on the grid and stand it on the floor.
      const box = new THREE.Box3().setFromObject(obj);
      if (box.isEmpty()) {
        cb.current.onError?.('Model tidak berisi geometri yang dapat ditampilkan.');
        return;
      }
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      obj.position.x -= center.x;
      obj.position.z -= center.z;
      obj.position.y -= box.min.y;
      c.scene.add(obj);
      c.model = obj;
      c.placeholder.visible = false;

      // Fit the camera to the model.
      const maxDim = Math.max(size.x, size.y, size.z) || 1;
      const fov = THREE.MathUtils.degToRad(c.camera.fov);
      const dist = (maxDim / (2 * Math.tan(fov / 2))) * 1.5;
      c.camera.near = Math.max(dist / 200, 0.001);
      c.camera.far = dist * 200;
      c.camera.updateProjectionMatrix();
      c.controls.target.set(0, size.y / 2, 0);
      c.camera.position.set(dist * 0.55, size.y / 2 + dist * 0.25, dist * 0.85);
      c.controls.minDistance = dist * 0.05;
      c.controls.maxDistance = dist * 10;
      c.controls.update();
      c.home = { position: c.camera.position.clone(), target: c.controls.target.clone() };
      c.grid.scale.setScalar(Math.max(maxDim / 3, 0.01));

      // Remember the rest pose of every bone, so switching clips never keeps leftovers of the previous one.
      obj.traverse((o) => {
        if ((o as THREE.Bone).isBone) c.restPose.push({ o, p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() });
      });
      // Gentle procedural clips for humanoid (Mixamo-style) rigs.
      const hasVnxy = clips.some((cl) => cl.name.startsWith('VNXY '));
      const light = c.restPose.length && !hasVnxy ? buildLightClips(obj) : [];
      const all = [...clips, ...light.map((l) => l.clip)];
      const names = [...clips.map((cl, i) => cl.name || `Animasi ${i + 1}`), ...light.map((l) => l.label)];
      if (all.length) {
        c.mixer = new THREE.AnimationMixer(obj);
        c.clips = all;
        c.mixer.clipAction(all[0]).play();
      }
      setClipNames(names);
      setClipIndex(0);
      setPlaying(true);
      setHasModel(true);
      cb.current.onInfo?.(describe(obj, name, clips, size, light.length));
    };

    if (!source) {
      clear();
      c.placeholder.visible = true;
      c.grid.scale.setScalar(1);
      c.controls.target.set(0, 1, 0);
      c.camera.position.set(3, 2.4, 4);
      c.camera.near = 0.01; c.camera.far = 1000; c.camera.updateProjectionMatrix();
      c.controls.minDistance = 0.5; c.controls.maxDistance = 40;
      c.controls.update();
      c.home = { position: c.camera.position.clone(), target: c.controls.target.clone() };
      cb.current.onInfo?.(null);
      return;
    }

    if (source.kind === 'sample') {
      install(buildTestMannequin(), 'VNXY Test Mannequin (model uji)', []);
      return;
    }

    setLoading(true);
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.load(
      source.url,
      (gltf) => {
        if (cancelled) { disposeObject(gltf.scene); return; }
        setLoading(false);
        install(gltf.scene, source.name, gltf.animations || []);
      },
      undefined,
      (err) => {
        if (cancelled) return;
        setLoading(false);
        console.error('GLB load error', err);
        cb.current.onError?.(
          'File tidak dapat dibaca sebagai model 3D. Pastikan file berformat .glb (atau .gltf yang semua datanya tertanam dalam satu file). Model yang memakai kompresi Draco belum didukung.',
        );
      },
    );
    return () => { cancelled = true; };
  }, [source]);

  // Toolbar actions
  useEffect(() => { if (core.current) core.current.controls.autoRotate = autoRotate; }, [autoRotate]);
  useEffect(() => { if (core.current) core.current.grid.visible = showGrid; }, [showGrid]);

  const zoom = (factor: number) => {
    const c = core.current;
    if (!c) return;
    const offset = c.camera.position.clone().sub(c.controls.target);
    const len = THREE.MathUtils.clamp(offset.length() * factor, c.controls.minDistance, c.controls.maxDistance);
    offset.setLength(len);
    c.camera.position.copy(c.controls.target).add(offset);
    c.controls.update();
  };
  const reset = () => {
    const c = core.current;
    if (!c) return;
    c.camera.position.copy(c.home.position);
    c.controls.target.copy(c.home.target);
    // Update once without damping so leftover swing from earlier drags is cleared.
    c.controls.enableDamping = false;
    c.controls.update();
    c.controls.enableDamping = true;
  };
  const restore = (c: Core) => {
    for (const r of c.restPose) { r.o.position.copy(r.p); r.o.quaternion.copy(r.q); r.o.scale.copy(r.s); }
  };
  const selectClip = (i: number) => {
    const c = core.current;
    if (!c?.mixer || !c.clips[i]) return;
    c.mixer.stopAllAction();
    restore(c);
    c.mixer.clipAction(c.clips[i]).reset().play();
    c.mixer.timeScale = 1;
    setClipIndex(i);
    setPlaying(true);
  };
  const togglePlay = () => {
    const c = core.current;
    if (!c?.mixer) return;
    const next = !playing;
    c.mixer.timeScale = next ? 1 : 0;
    setPlaying(next);
  };

  const exportAnimated = async () => {
    const c = core.current;
    if (!c?.model || exporting) return;
    setExporting(true);
    const wasPlaying = playing;
    try {
      c.mixer?.stopAllAction();
      restore(c);
      const pos = c.model.position.clone();
      c.model.position.set(0, 0, 0); // export in the model's own coordinates
      const out = await new GLTFExporter().parseAsync(c.model, { binary: true, animations: c.clips });
      c.model.position.copy(pos);
      const url = URL.createObjectURL(new Blob([out as ArrayBuffer], { type: 'model/gltf-binary' }));
      const a = document.createElement('a');
      a.href = url; a.download = 'vnxy-animasi.glb'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) {
      cb.current.onError?.('Gagal mengekspor GLB beranimasi: ' + ((e as Error)?.message || String(e)));
    } finally {
      if (c.mixer && c.clips[clipIndex]) { c.mixer.clipAction(c.clips[clipIndex]).reset().play(); c.mixer.timeScale = wasPlaying ? 1 : 0; }
      setExporting(false);
    }
  };

  return (
    <div className="viewer-wrap">
      <div className={large ? 'viewport large' : 'viewport'} ref={host}>
        <div className="viewport-label">{label}</div>
        <div className="viewport-hint">
          {loading ? 'Memuat model…' : hasModel ? 'Model 3D dimuat' : '3D placeholder · belum ada model'}
        </div>
      </div>
      <div className="viewer-tools">
        <button title="Reset kamera" aria-label="Reset kamera" onClick={reset}><RotateCcw size={16} /></button>
        <button title="Putar otomatis 360°" aria-label="Putar otomatis" className={autoRotate ? 'on' : ''} onClick={() => setAutoRotate((v) => !v)}><RefreshCw size={16} /></button>
        <button title="Tampilkan grid" aria-label="Tampilkan grid" className={showGrid ? 'on' : ''} onClick={() => setShowGrid((v) => !v)}><Grid3x3 size={16} /></button>
        <span>Geser untuk memutar · cubit/scroll untuk zoom · dua jari untuk geser</span>
        <button title="Zoom in" aria-label="Zoom in" onClick={() => zoom(0.8)}><ZoomIn size={16} /></button>
        <button title="Zoom out" aria-label="Zoom out" onClick={() => zoom(1.25)}><ZoomOut size={16} /></button>
      </div>
      {clipNames.length > 0 && (
        <div className="viewer-anim">
          <button onClick={togglePlay} aria-label={playing ? 'Jeda animasi' : 'Putar animasi'}>{playing ? <Pause size={14} /> : <Play size={14} />}</button>
          <select value={clipIndex} onChange={(e) => selectClip(Number(e.target.value))}>
            {clipNames.map((n, i) => <option key={i} value={i}>{n}</option>)}
          </select>
          <small>Animasi bawaan file + animasi ringan VNXY</small>
          <button onClick={exportAnimated} disabled={exporting} title="Unduh GLB beserta semua animasi" aria-label="Unduh GLB beserta animasi">{exporting ? <Loader2 size={14} className="spin" /> : <Download size={14} />}</button>
        </div>
      )}
    </div>
  );
}
