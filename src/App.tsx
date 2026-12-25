import { useEffect, useRef, useState } from 'react';
import { Upload, Box, Layers3, WandSparkles, FolderOpen, Activity, Settings, Trash2, Image as ImageIcon, Menu, X, AlertCircle, Sparkles, FileBox, Shapes, Eraser, Download, Loader2, CircleStop, Palette, FlipHorizontal2, CircleSlash, Bone, ImagePlus, Footprints } from 'lucide-react';
import ThreeViewer, { type ModelInfo, type ViewerSource } from './viewer/ThreeViewer';
import { deleteBack, deleteImage, deleteModel, deleteSide, deleteTextured, getBack, getImage, getModel, getSide, getTextured, putBack, putImage, putModel, putSide, putTextured } from './lib/imageStore';
import type { Side } from './lib/imageStore';
import { projectImageOntoModel } from './ai/projectTexture';
import { simpleRig } from './ai/simpleRig';
import { animateRigged, inspectCharacter, loadAnimation, rigAndAnimate, type AnimResult, type AnimSource, type Markers, type ModelPrep } from './ai/animRig';
import RigMarkers from './viewer/RigMarkers';
import BoneRig from './viewer/BoneRig';
import { AiError, checkEngine, generateShape, HUNYUAN_SPACE, type GenProgress } from './ai/hunyuan3d';

/**
 * `image` = legacy field (old versions saved a temporary blob: URL here, which breaks after reload).
 * `stored` = true when the original image file is saved in IndexedDB (see lib/imageStore.ts).
 */
type Project = { id: string; name: string; image: string; created: string; stored?: boolean; hasModel?: boolean; hasTexture?: boolean; colorBack?: boolean; hasBack?: boolean; sidesStored?: Side[] };

const DB = 'vnxy-3d-studio-projects';
function loadProjects(): Project[] {
  try { return JSON.parse(localStorage.getItem(DB) || '[]'); } catch { return []; }
}

const fmt = (n: number) => n.toLocaleString('id-ID');

function progressText(p: GenProgress): string {
  switch (p.stage) {
    case 'connect': return 'Menghubungi mesin AI (Hunyuan3D-2)…';
    case 'upload': return 'Mengirim gambar…';
    case 'queue': return p.position != null ? `Dalam antrean GPU gratis · posisi ${p.position + 1}${p.eta ? ` · perkiraan ${Math.round(p.eta)} detik` : ''}` : 'Menunggu GPU gratis…';
    case 'running': return 'AI sedang membuat bentuk 3D' + (p.detail ? ` · ${p.detail}` : '…');
    case 'download': return 'Mengunduh dan memeriksa file GLB…';
  }
}

export default function App() {
  const [page, setPage] = useState('Create 3D');
  const [rigFrameH, setRigFrameH] = useState(0);
  const [rigMode, setRigMode] = useState<'gift' | 'bone'>('gift');
  const [boneId, setBoneId] = useState('');
  const [boneModel, setBoneModel] = useState<Blob | null>(null);
  useEffect(() => {
    const on = (e: MessageEvent) => { if (e.origin === location.origin && typeof e.data?.vnxyRigHeight === 'number') setRigFrameH(Math.min(6000, Math.max(600, e.data.vnxyRigHeight))); };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, []);
  const [projects, setProjects] = useState<Project[]>(loadProjects);
  // Rigging Studio (rig tulang): the chosen character's coloured model, else the plain one
  useEffect(() => {
    let alive = true;
    setBoneModel(null);
    if (!boneId) return;
    (async () => {
      const p = loadProjects().find((x) => x.id === boneId);
      const b = (p?.hasTexture ? await getTextured(boneId).catch(() => undefined) : undefined) ?? await getModel(boneId).catch(() => undefined);
      if (alive) setBoneModel(b ?? null);
    })();
    return () => { alive = false; };
  }, [boneId]);
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Project | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileName, setFileName] = useState('');
  const [notice, setNotice] = useState('AI cloud belum dikonfigurasi. Upload dan preview lokal sudah tersedia.');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [category, setCategory] = useState('Anime');
  const [style, setStyle] = useState('Anime 3D');
  const [viewerSource, setViewerSource] = useState<ViewerSource>(null);
  const [modelInfo, setModelInfo] = useState<ModelInfo | null>(null);
  const [generating, setGenerating] = useState(false);
  const [genStatus, setGenStatus] = useState('');
  const [aiModel, setAiModel] = useState<{ projectId: string; url: string; name: string; textured: boolean; colorBack?: boolean } | null>(null);
  const [coloring, setColoring] = useState(false);
  const [rigging, setRigging] = useState(false);
  const [animating, setAnimating] = useState(false);
  const [rigJob, setRigJob] = useState<{ prep: ModelPrep; src: AnimSource; model: Blob; name: string } | null>(null);
  const [rigBusy, setRigBusy] = useState(false);
  const rawModels = useRef<Record<string, Blob>>({});
  const refImages = useRef<Record<string, Blob>>({});
  const backImages = useRef<Record<string, Blob>>({});
  const sideImages = useRef<Record<string, Partial<Record<Side, Blob>>>>({});
  const importedFile = useRef<File | null>(null);
  const [engineOnline, setEngineOnline] = useState<boolean | null>(null);
  const abortGen = useRef<AbortController | null>(null);
  const keepNotice = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const lastModelUrl = useRef<string | null>(null);

  useEffect(() => { localStorage.setItem(DB, JSON.stringify(projects)); }, [projects]);

  // Load saved reference images from IndexedDB once.
  useEffect(() => {
    let alive = true;
    const created: string[] = [];
    (async () => {
      const urls: Record<string, string> = {};
      for (const p of loadProjects()) {
        if (!p.stored) continue;
        try {
          const blob = await getImage(p.id);
          if (blob) { const u = URL.createObjectURL(blob); urls[p.id] = u; created.push(u); }
        } catch { /* image missing — card shows a placeholder */ }
      }
      if (alive) setImageUrls((v) => ({ ...urls, ...v }));
    })();
    return () => { alive = false; created.forEach((u) => URL.revokeObjectURL(u)); };
  }, []);

  const projectImage = (p: Project): string | undefined =>
    p.stored ? imageUrls[p.id] : p.image && !p.image.startsWith('blob:') ? p.image : imageUrls[p.id];

  const saveImage = (f: File) => {
    if (!f.type.startsWith('image/')) { setNotice('Pilih file gambar JPG, PNG, atau WEBP.'); return; }
    if (f.size > 12 * 1024 * 1024) { setNotice('Ukuran gambar maksimal 12 MB.'); return; }
    const url = URL.createObjectURL(f);
    setImage(url); setFile(f); setFileName(f.name);
    setNotice('Gambar siap. Mesin AI belum terhubung, jadi model 3D belum dapat dibuat.');
  };

  const addProject = async () => {
    if (!image || !file) return;
    const id = crypto.randomUUID();
    let stored = false;
    try { await putImage(id, file); stored = true; } catch { stored = false; }
    const p: Project = { id, name: fileName, image: stored ? '' : image, created: new Date().toLocaleDateString('id-ID'), stored };
    setImageUrls((v) => ({ ...v, [id]: image }));
    setProjects((v) => [p, ...v]);
    setSelected(p);
    setPage('My Characters');
    setNotice(stored
      ? 'Proyek gambar disimpan di browser ini. Ini belum merupakan model 3D.'
      : 'Gambar tidak dapat disimpan permanen di browser ini, jadi hanya tersedia sampai halaman ditutup. Ini belum merupakan model 3D.');
  };

  const showModel = (projectId: string, glb: Blob, name: string, textured = false, colorBack?: boolean) => {
    if (lastModelUrl.current) URL.revokeObjectURL(lastModelUrl.current);
    const url = URL.createObjectURL(glb);
    lastModelUrl.current = url;
    setModelInfo(null);
    setAiModel({ projectId, url, name, textured, colorBack });
    setViewerSource({ kind: 'url', url, name });
  };

  const runGenerate = async () => {
    if (generating) return;
    if (!image || !file) { setNotice('Upload gambar karakter terlebih dahulu, lalu tekan Generate 3D.'); return; }
    // Save the reference image as a project first (reuse it if it was already saved).
    let project = projects.find((p) => p.id === selected?.id && p.name === fileName && (imageUrls[p.id] === image));
    if (!project) {
      const id = crypto.randomUUID();
      let stored = false;
      try { await putImage(id, file); stored = true; } catch { stored = false; }
      project = { id, name: fileName, image: stored ? '' : image, created: new Date().toLocaleDateString('id-ID'), stored };
      setImageUrls((v) => ({ ...v, [id]: image }));
      setProjects((v) => [project!, ...v]);
      setSelected(project);
    }
    const target = project;
    const ctrl = new AbortController();
    abortGen.current = ctrl;
    setGenerating(true);
    setNotice('Memproses dengan AI. Biasanya 30 detik sampai beberapa menit, tergantung antrean GPU gratis. Jangan tutup halaman ini.');
    try {
      const glb = await generateShape(file, (p) => setGenStatus(progressText(p)), ctrl.signal);
      const name = target.name.replace(/\.[^.]+$/, '') + '-3d.glb';
      rawModels.current[target.id] = glb;
      let saved = true;
      try { await putModel(target.id, glb); } catch { saved = false; }
      setProjects((v) => v.map((p) => (p.id === target.id ? { ...p, hasModel: saved } : p)));
      keepNotice.current = true;
      showModel(target.id, glb, name);
      setEngineOnline(true);
      setNotice(`Model 3D berhasil dibuat oleh AI (${(glb.size / 1024 / 1024).toFixed(1)} MB). Bentuk tanpa tekstur (putih). ${saved ? 'Tersimpan di browser ini.' : 'Gagal disimpan permanen — unduh file GLB-nya.'}`);
    } catch (e) {
      const err = e instanceof AiError ? e : new AiError(String(e));
      setNotice(err.message);
    } finally {
      setGenerating(false);
      setGenStatus('');
      abortGen.current = null;
    }
  };

  const baseName = (n: string) => n.replace(/\.[^.]+$/, '');

  const colorNotice = (mode: boolean | 'auto' | 'keep', res: { fromBack: boolean; matchFront: number; matchBack: number; fitBefore?: number; fitAfter?: number; partsAligned?: number; visorFixed?: boolean; eyesAligned?: boolean; faceAligned?: boolean }) => {
    const side = res.fromBack ? 'sisi -Z model' : 'sisi +Z model';
    const how = mode === 'auto'
      ? `Arah depan dideteksi otomatis dari siluet (cocok ${Math.round(Math.max(res.matchFront, res.matchBack) * 100)}%): gambar ditempel di ${side}.`
      : mode === 'keep' ? `Gambar depan tetap di ${side}.` : `Arah dibalik manual: gambar ditempel di ${side}.`;
    const r = res as { usedBackImage?: boolean; backFlipped?: boolean; backMatch?: number };
    const backText = r.usedBackImage
      ? r.backFlipped
        ? `Belakang memakai gambar belakang yang kamu unggah. Gambar itu menghadap ke arah yang sama dengan gambar depan (bukan tampak belakang sungguhan), jadi tidak dicerminkan agar warnanya jatuh di tempat yang benar (cocok ${Math.round((r.backMatch ?? 0) * 100)}%).`
        : 'Belakang memakai gambar belakang yang kamu unggah.'
      : 'Belakang diberi warna tepi terdekat (mis. rambut) — unggah "Gambar belakang…" untuk hasil lebih tepat.';
    const fitText = res.fitAfter !== undefined && res.fitBefore !== undefined
      ? ` Posisi gambar diselaraskan ke bentuk model (kecocokan siluet ${Math.round(res.fitBefore * 100)}% → ${Math.round(res.fitAfter * 100)}%)${res.partsAligned ? `; detail seperti kancing & mata dipaskan ke tonjolan model di ${res.partsAligned} bagian badan` : ''}.${res.eyesAligned ? ' Mata di gambar dipaskan ke letak mata pada model.' : ''}${res.faceAligned ? ' Wajah di gambar dipaskan ke bentuk wajah model (letak mata, hidung, mulut & bingkai wajah).' : ''}${res.visorFixed ? ' Pinggir topi yang menonjol diwarnai dengan warna topi (bukan dahi), agar tidak tampak seperti kacamata.' : ''}`
      : '';
    return `${how}${fitText} ${backText} Jika wajah tampak di belakang, tekan "Balik arah warna".`;
  };

  const colorize = async (fromBack: boolean | 'auto', keepSide = false, newSide?: File) => {
    if (!aiModel || coloring) return;
    const id = aiModel.projectId;
    const project = projects.find((p) => p.id === id);
    setColoring(true);
    setNotice('Menempelkan warna dari gambar ke model…');
    try {
      const raw = rawModels.current[id] ?? (await getModel(id));
      const img = refImages.current[id] ?? (file && selected?.id === id ? file : undefined) ?? (await getImage(id));
      if (!raw) throw new Error('model asli tidak ditemukan di browser ini');
      if (!img) throw new Error('gambar referensi tidak ditemukan di browser ini');
      rawModels.current[id] = raw;
      const back = backImages.current[id] ?? (project?.hasBack ? await getBack(id).catch(() => undefined) : undefined);
      if (back) backImages.current[id] = back;
      // side pictures: the new one first (it wins if it shows the same side as a stored one)
      const stored = sideImages.current[id] ?? {};
      for (const sd of project?.sidesStored ?? []) if (!stored[sd]) { const bl = await getSide(id, sd).catch(() => undefined); if (bl) stored[sd] = bl; }
      sideImages.current[id] = stored;
      const sideList: Blob[] = [];
      if (newSide) sideList.push(newSide);
      for (const sd of ['left', 'right'] as Side[]) if (stored[sd]) sideList.push(stored[sd]!);
      const res = await projectImageOntoModel(raw, img, { fromBack, backImage: back, sideImages: sideList });
      let sideText = '';
      if (newSide) {
        const got = res.sides[0];
        if (got) {
          stored[got] = newSide;
          let ok = true;
          try { await putSide(id, got, newSide); } catch { ok = false; }
          if (ok) setProjects((v) => v.map((p) => (p.id === id ? { ...p, sidesStored: Array.from(new Set([...(p.sidesStored ?? []), got])) } : p)));
          sideText = ` Gambar samping dipakai untuk sisi ${got === 'left' ? 'kiri' : 'kanan'} karakter — sisi yang terlihat saat wajahnya menghadap ke ${got === 'left' ? 'kiri' : 'kanan'} layar (cocok ${Math.round((res.sideMatch[0] ?? 0) * 100)}%).`;
        }
      } else if (res.sides.some(Boolean)) {
        sideText = ` Gambar samping dipakai untuk sisi ${res.sides.filter(Boolean).map((x) => (x === 'left' ? 'kiri' : 'kanan')).join(' dan ')}.`;
      }
      let saved = true;
      try { await putTextured(id, res.blob); } catch { saved = false; }
      if (saved) setProjects((v) => v.map((p) => (p.id === id ? { ...p, hasTexture: true, colorBack: res.fromBack } : p)));
      keepNotice.current = true;
      showModel(id, res.blob, baseName(project?.name || 'model') + '-3d-warna.glb', true, res.fromBack);
      setNotice(colorNotice(keepSide ? 'keep' : fromBack, res) + sideText);
    } catch (e) {
      setNotice('Gagal menempel warna: ' + ((e as Error)?.message || String(e)));
    } finally {
      setColoring(false);
    }
  };

  /** Use a picture of the character seen from behind for the back side, then recolour. */
  const addBackImage = async (img: File) => {
    if (!aiModel || coloring) return;
    if (!img.type.startsWith('image/')) { setNotice('Pilih file gambar JPG, PNG, atau WEBP untuk tampak belakang.'); return; }
    const id = aiModel.projectId;
    backImages.current[id] = img;
    let saved = true;
    try { await putBack(id, img); } catch { saved = false; }
    if (saved) setProjects((v) => v.map((p) => (p.id === id ? { ...p, hasBack: true } : p)));
    await colorize(aiModel.colorBack ?? 'auto', aiModel.colorBack !== undefined);
  };

  /** Use a picture of the character seen from the side (left or right — detected automatically), then recolour. */
  const addSideImage = async (img: File) => {
    if (!aiModel || coloring) return;
    if (!img.type.startsWith('image/')) { setNotice('Pilih file gambar JPG, PNG, atau WEBP untuk tampak samping.'); return; }
    await colorize(aiModel.colorBack ?? 'auto', aiModel.colorBack !== undefined, img);
  };

  const showRaw = async () => {
    if (!aiModel) return;
    const id = aiModel.projectId;
    const raw = rawModels.current[id] ?? (await getModel(id).catch(() => undefined));
    const project = projects.find((p) => p.id === id);
    if (raw) { showModel(id, raw, baseName(project?.name || 'model') + '-3d.glb', false); setNotice('Menampilkan model asli dari AI (tanpa warna).'); }
  };

  const colorTools = aiModel && (
    <div className="viewer-actions">
      <a className="import-glb" href={aiModel.url} download={aiModel.name}><Download size={15} /> Download GLB{aiModel.textured ? ' (berwarna)' : ''}</a>
      {coloring
        ? <span className="import-glb"><Loader2 size={15} className="spin" /> Memproses warna…</span>
        : aiModel.textured
          ? <>
            <button className="import-glb" onClick={() => colorize(!aiModel.colorBack)}><FlipHorizontal2 size={15} /> Balik arah warna</button>
            <label className="import-glb"><ImagePlus size={15} /> Gambar belakang…<input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) addBackImage(f); e.target.value = ''; }} /></label>
            <label className="import-glb"><ImagePlus size={15} /> Gambar samping…<input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) addSideImage(f); e.target.value = ''; }} /></label>
            <button className="import-glb" onClick={() => setPage('Rigging Studio')}><Layers3 size={15} /> Rigging Studio</button>
            <button className="import-glb" onClick={showRaw}><CircleSlash size={15} /> Tanpa warna</button>
          </>
          : <button className="import-glb" onClick={() => colorize('auto')}><Palette size={15} /> Warnai dari gambar</button>}
    </div>
  );

  const openProject = async (p: Project) => {
    setSelected(p);
    setPage('3D Viewer');
    if (p.hasModel) {
      try {
        const colored = p.hasTexture ? await getTextured(p.id) : undefined;
        if (colored) { showModel(p.id, colored, baseName(p.name) + '-3d-warna.glb', true, p.colorBack); setNotice(`Model 3D berwarna "${p.name}" dimuat dari penyimpanan browser.`); return; }
        const glb = await getModel(p.id);
        if (glb) { rawModels.current[p.id] = glb; showModel(p.id, glb, baseName(p.name) + '-3d.glb'); setNotice(`Model 3D "${p.name}" dimuat dari penyimpanan browser.`); return; }
      } catch { /* fall through */ }
      setNotice(`Model 3D untuk "${p.name}" tidak ditemukan lagi di browser ini.`);
      return;
    }
    setNotice(`"${p.name}" baru berisi gambar referensi. Buka Create 3D, upload gambarnya, lalu tekan Generate 3D.`);
  };

  const deleteProject = (id: string) => {
    deleteImage(id).catch(() => { /* nothing stored */ });
    deleteModel(id).catch(() => { /* nothing stored */ });
    deleteTextured(id).catch(() => { /* nothing stored */ });
    deleteBack(id).catch(() => { /* nothing stored */ });
    delete backImages.current[id];
    deleteSide(id, 'left').catch(() => { /* nothing stored */ });
    deleteSide(id, 'right').catch(() => { /* nothing stored */ });
    delete sideImages.current[id];
    delete rawModels.current[id];
    setProjects((v) => v.filter((p) => p.id !== id));
    if (selected?.id === id) setSelected(null);
  };

  const openModelFile = (f: File) => {
    const name = f.name.toLowerCase();
    if (!name.endsWith('.glb') && !name.endsWith('.gltf')) { setNotice('Pilih file model 3D berformat .glb atau .gltf.'); return; }
    if (lastModelUrl.current) URL.revokeObjectURL(lastModelUrl.current);
    const url = URL.createObjectURL(f);
    lastModelUrl.current = url;
    importedFile.current = f;
    setAiModel(null);
    setModelInfo(null);
    setViewerSource({ kind: 'url', url, name: f.name });
    setNotice(`Memuat ${f.name} ke viewer…`);
  };

  /** Add the simple spine-and-head rig to whatever model is in the viewer (no AI, no GPU). */
  const rigCurrent = async () => {
    if (rigging || viewerSource?.kind !== 'url') return;
    setRigging(true);
    setNotice('Memasang rig sederhana (tulang punggung, leher, kepala)…');
    try {
      const src = await (await fetch(viewerSource.url)).blob();
      const res = await simpleRig(src);
      const name = baseName(viewerSource.name).replace(/-rig$/, '') + '-rig.glb';
      if (lastModelUrl.current) URL.revokeObjectURL(lastModelUrl.current);
      const url = URL.createObjectURL(res.blob);
      lastModelUrl.current = url;
      importedFile.current = null;
      setAiModel(null);
      setModelInfo(null);
      keepNotice.current = true;
      setViewerSource({ kind: 'url', url, name });
      setNotice(`Rig sederhana terpasang: ${res.bones} tulang (leher ${res.neckFound ? 'terdeteksi' : 'diperkirakan'} di ${Math.round(res.neckRatio * 100)}% tinggi model). Animasi "Napas" diputar; pilih Menoleh/Bergoyang/Mengangguk di daftar animasi. Tekan ikon ⬇ di samping daftar animasi untuk mengunduh GLB beserta animasinya. Rig ini tanpa tulang lengan & kaki.`);
    } catch (e) {
      setNotice('Gagal memasang rig: ' + ((e as Error)?.message || String(e)));
    } finally {
      setRigging(false);
    }
  };

  const errText = (e: unknown) => (e as Error)?.message || String(e);

  const showAnimated = (res: AnimResult, name: string) => {
    if (lastModelUrl.current) URL.revokeObjectURL(lastModelUrl.current);
    const url = URL.createObjectURL(res.blob);
    lastModelUrl.current = url;
    importedFile.current = null;
    setAiModel(null);
    setModelInfo(null);
    keepNotice.current = true;
    setViewerSource({ kind: 'url', url, name: baseName(name).replace(/-(rig|animasi)$/, '') + '-animasi.glb' });
    setNotice(`Animasi "${res.added}" terpasang (${res.bones} tulang, ${res.frames} frame). Daftar animasi ada di bawah viewer; tekan ikon ⬇ di sampingnya untuk mengunduh GLB beserta semua animasi. Mau gerakan lain? Tekan "Tambah animasi…" lagi.`);
  };

  /** Put an animation file (Mixamo GLB/FBX) onto the character in the viewer. */
  const addAnimation = async (f: File) => {
    if (animating || viewerSource?.kind !== 'url') return;
    setAnimating(true);
    setNotice(`Membaca animasi "${f.name}"…`);
    try {
      const src = await loadAnimation(f);
      const model = await (await fetch(viewerSource.url)).blob();
      const check = await inspectCharacter(model);
      if (check.kind === 'rigged') {
        setNotice(`Karakter sudah punya kerangka. Menambahkan animasi "${src.name}"…`);
        showAnimated(await animateRigged(model, src), viewerSource.name);
      } else {
        setRigJob({ prep: check.prep, src, model, name: viewerSource.name });
        setNotice('Karakter belum punya tulang. Cek titik sendi di jendela yang terbuka, lalu tekan "Pasang & gerakkan".');
      }
    } catch (e) {
      setNotice('Gagal menambah animasi: ' + errText(e));
    } finally {
      setAnimating(false);
    }
  };

  const confirmRig = async (markers: Markers) => {
    if (!rigJob || rigBusy) return;
    setRigBusy(true);
    await new Promise((r) => setTimeout(r, 50)); // let the spinner paint before the heavy work
    try {
      const res = await rigAndAnimate(rigJob.prep, markers, rigJob.src);
      setRigJob(null);
      showAnimated(res, rigJob.name);
    } catch (e) {
      setNotice('Gagal memasang kerangka: ' + errText(e));
    } finally {
      setRigBusy(false);
    }
  };

  const flipRig = async () => {
    if (!rigJob || rigBusy) return;
    setRigBusy(true);
    try {
      const check = await inspectCharacter(rigJob.model, !rigJob.prep.flipped);
      if (check.kind === 'mesh') setRigJob({ ...rigJob, prep: check.prep });
    } finally {
      setRigBusy(false);
    }
  };

  /** Color an imported GLB (e.g. made in Google Colab) with a reference photo and keep both as a project. */
  const colorizeImported = async (img: File) => {
    const glb = importedFile.current;
    if (!glb || coloring) return;
    if (!img.type.startsWith('image/')) { setNotice('Pilih file gambar JPG, PNG, atau WEBP sebagai referensi warna.'); return; }
    setColoring(true);
    setNotice('Menempelkan warna dari gambar ke model hasil import…');
    try {
      const res = await projectImageOntoModel(glb, img, { fromBack: 'auto' });
      const colored = res.blob;
      const id = crypto.randomUUID();
      let stored = true;
      try { await putImage(id, img); await putModel(id, glb); await putTextured(id, colored); } catch { stored = false; }
      rawModels.current[id] = glb;
      refImages.current[id] = img;
      const imgUrl = URL.createObjectURL(img);
      const project: Project = { id, name: img.name, image: stored ? '' : imgUrl, created: new Date().toLocaleDateString('id-ID'), stored, hasModel: stored, hasTexture: stored, colorBack: res.fromBack };
      setImageUrls((v) => ({ ...v, [id]: imgUrl }));
      setProjects((v) => [project, ...v]);
      setSelected(project);
      importedFile.current = null;
      keepNotice.current = true;
      showModel(id, colored, baseName(img.name) + '-3d-warna.glb', true, res.fromBack);
      setNotice(`Diwarnai dari "${img.name}"${stored ? ' dan disimpan ke My Characters' : ' (gagal disimpan permanen — unduh file GLB-nya)'}. ` + colorNotice('auto', res));
    } catch (e) {
      setNotice('Gagal menempel warna: ' + ((e as Error)?.message || String(e)));
    } finally {
      setColoring(false);
    }
  };

  const onModelInfo = (info: ModelInfo | null) => {
    setModelInfo(info);
    if (!info) return;
    const detail = `${fmt(info.triangles)} segitiga${info.skinned ? ', memiliki skeleton' : ''}`;
    if (keepNotice.current) { keepNotice.current = false; setNotice((n) => `${n} (${detail})`); return; }
    setNotice(`Model "${info.name}" dimuat: ${detail}.`);
  };

  const nav = [['Create 3D', WandSparkles], ['My Characters', FolderOpen], ['3D Viewer', Box], ['Rigging Studio', Layers3], ['Animation Studio', Sparkles], ['AI Engine Status', Activity], ['Settings', Settings]] as const;

  return <div className="app">
    <aside className={mobileOpen ? 'sidebar open' : 'sidebar'}>
      <div className="brand"><div className="brand-icon"><Box size={23} /></div><div><b>VNXY<span>TECH</span></b><small>3D STUDIO</small></div><button className="close-menu" onClick={() => setMobileOpen(false)}><X /></button></div>
      <div className="side-label">WORKSPACE</div>
      {nav.map(([n, I]) => <button key={n} className={'nav ' + (page === n ? 'active' : '')} onClick={() => { setPage(n); setMobileOpen(false); }}><I size={18} />{n}{n === 'Animation Studio' && <small className="locked">SOON</small>}</button>)}
      <div className="side-bottom"><div className="engine-dot"><i /> LOCAL WORKSPACE</div><small>VNXY 3D STUDIO · v1.13.4</small></div>
    </aside>
    {mobileOpen && <div className="scrim" onClick={() => setMobileOpen(false)} />}
    {rigJob && <RigMarkers prep={rigJob.prep} animName={rigJob.src.name} busy={rigBusy} onCancel={() => { setRigJob(null); setNotice('Penambahan animasi dibatalkan.'); }} onFlip={flipRig} onConfirm={confirmRig} />}

    <main>
      <header><button className="menu-btn" onClick={() => setMobileOpen(true)}><Menu /></button><div className="crumb">Workspace <span>/</span> {page}</div><div className="header-right"><span className="status"><i /> UI ONLINE</span><div className="avatar">V</div></div></header>
      <div className="content">
        <div className="welcome"><div><div className="eyebrow"><span /> PERSONAL 3D WORKSPACE</div><h1>{page === 'Create 3D' ? 'Create something 3D.' : page}</h1><p>Turn your character concepts into a 3D creation workflow.</p></div><div className="welcome-mark">VNXY<span>3D</span></div></div>

        {page === 'Create 3D' && <>
          <div className="stats">
            <div className="stat"><span>PROJECTS</span><b>{projects.length.toString().padStart(2, '0')}</b><small>Saved in this browser</small></div>
            <div className="stat"><span>AI ENGINE</span><b className="yellow">HUNYUAN3D-2 · FREE</b><small>Hugging Face Space · kuota harian terbatas</small></div>
            <div className="stat"><span>3D MODELS</span><b>{projects.filter((p) => p.hasModel).length.toString().padStart(2, '0')}</b><small>GLB dibuat AI, tersimpan di browser</small></div>
          </div>
          <div className="workspace-grid">
            <section className="panel upload-panel">
              <div className="panel-head"><div><span className="step">01 / INPUT</span><h2>Upload reference image</h2><p>Choose one clear character image to start.</p></div><ImageIcon /></div>
              <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) saveImage(f); e.target.value = ''; }} />
              <div className="dropzone" onClick={() => input.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) saveImage(f); }}>
                {image ? <img src={image} className="image-preview" alt="Preview gambar referensi" /> : <><div className="upload-icon"><Upload /></div><b>Drop your image here</b><span>or browse files</span><small>JPG · PNG · WEBP · MAX 12 MB</small></>}
              </div>
              {image && <div className="file-row"><span>{fileName}</span><div><button onClick={addProject}>Save to My Characters</button><button onClick={() => { setImage(null); setFile(null); setFileName(''); }}>Remove</button></div></div>}
              <div className="field-row">
                <label>Character category<select value={category} onChange={(e) => setCategory(e.target.value)}>{['Human', 'Anime', 'Chibi', 'Cartoon', 'Animal', 'Game', 'Fantasy', 'Custom'].map((x) => <option key={x}>{x}</option>)}</select></label>
                <label>Visual style<select value={style} onChange={(e) => setStyle(e.target.value)}>{['Realistic 3D', 'Anime 3D', 'Cute 3D', 'Stylized 3D', 'Low Poly', 'High Detail', 'Game Ready'].map((x) => <option key={x}>{x}</option>)}</select></label>
              </div>
              {generating
                ? <button className="primary wide" onClick={() => abortGen.current?.abort()}><CircleStop size={17} /> Batalkan <span className="free-tag"><Loader2 size={11} className="spin" /> PROSES</span></button>
                : <button className="primary wide" onClick={runGenerate}><WandSparkles size={17} /> Generate 3D <span className="free-tag">FREE · BETA</span></button>}
              {generating && genStatus && <div className="gen-status"><Loader2 size={14} className="spin" />{genStatus}</div>}
              <p className="hint-text">Mesin: {HUNYUAN_SPACE} (open-source). Kategori &amp; gaya belum memengaruhi hasil. Hasil AI berupa bentuk 3D tanpa warna; setelah jadi, tekan "Warnai dari gambar".</p>
              <div className="notice"><AlertCircle size={16} />{notice}</div>
            </section>
            <section className="panel viewer-panel">
              <div className="panel-head"><div><span className="step">02 / PREVIEW</span><h2>3D viewport</h2><p>Interactive preview area</p></div><span className="live-tag">LIVE VIEW</span></div>
              <ThreeViewer source={viewerSource} onInfo={onModelInfo} onError={setNotice} />
              {aiModel && viewerSource?.kind === 'url' && viewerSource.url === aiModel.url && colorTools}
            </section>
          </div>
        </>}

        {page === 'My Characters' && <section className="panel">
          <div className="panel-head"><div><span className="step">LIBRARY</span><h2>My Characters</h2><p>Your projects saved in this browser.</p></div><FolderOpen /></div>
          {projects.length === 0
            ? <div className="empty"><Box size={35} /><b>No projects yet</b><span>Upload an image in Create 3D to start.</span></div>
            : <div className="cards">{projects.map((p) => {
              const src = projectImage(p);
              return <article className="project" key={p.id}>
                {src ? <img src={src} alt={p.name} /> : <div className="img-missing" title="Gambar tidak tersedia lagi. Unggah ulang di Create 3D.">?</div>}
                <div><b>{p.name}</b><small>{p.created} · {p.hasTexture ? '3D model berwarna ✓' : p.hasModel ? '3D model (GLB) ✓' : src ? 'Reference image' : 'Gambar hilang — unggah ulang'}</small></div>
                <button onClick={() => openProject(p)}>Open</button>
                <button onClick={() => deleteProject(p.id)} aria-label="Hapus proyek"><Trash2 size={16} /></button>
              </article>;
            })}</div>}
        </section>}

        {page === '3D Viewer' && <section className="panel">
          <div className="panel-head"><div><span className="step">VIEWER</span><h2>3D Viewer</h2><p>Preview a GLB model or inspect the placeholder scene.</p></div><Box /></div>
          <ThreeViewer source={viewerSource} large onInfo={onModelInfo} onError={setNotice} />
          <div className="viewer-actions">
            <label className="import-glb"><FileBox size={15} /> Import GLB model<input type="file" accept=".glb,.gltf,model/gltf-binary,model/gltf+json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) openModelFile(f); e.target.value = ''; }} /></label>
            <button className="import-glb" onClick={() => { setModelInfo(null); setViewerSource({ kind: 'sample' }); }}><Shapes size={15} /> Load test model</button>
            {viewerSource && <button className="import-glb" onClick={() => { setViewerSource(null); setModelInfo(null); setNotice('Viewer dikosongkan.'); }}><Eraser size={15} /> Clear viewer</button>}
          </div>
          {aiModel && viewerSource?.kind === 'url' && viewerSource.url === aiModel.url && colorTools}
          {viewerSource?.kind === 'url' && modelInfo && !modelInfo.skinned && <div className="viewer-actions">
            {rigging
              ? <span className="import-glb"><Loader2 size={15} className="spin" /> Memasang rig…</span>
              : <button className="import-glb" onClick={rigCurrent}><Bone size={15} /> Rig sederhana (tanpa AI)</button>}
            <span className="hint-text">Menambah tulang punggung, leher & kepala untuk animasi ringan. Warnai model dulu sebelum memasang rig.</span>
          </div>}
          {viewerSource?.kind === 'url' && modelInfo && <div className="viewer-actions">
            {animating
              ? <span className="import-glb"><Loader2 size={15} className="spin" /> Memproses animasi…</span>
              : <label className="import-glb"><Footprints size={15} /> Tambah animasi…<input type="file" accept=".glb,.gltf,.fbx" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) addAnimation(f); e.target.value = ''; }} /></label>}
            <span className="hint-text">File animasi Mixamo (GLB/FBX), mis. Running, Idle, Dance. Karakter tanpa tulang otomatis diberi kerangka lengkap. Warnai model dulu sebelum menambah animasi.</span>
          </div>}
          {viewerSource?.kind === 'url' && (!aiModel || viewerSource.url !== aiModel.url) && !modelInfo?.skinned && <div className="viewer-actions">
            {coloring
              ? <span className="import-glb"><Loader2 size={15} className="spin" /> Memproses warna…</span>
              : <label className="import-glb"><Palette size={15} /> Warnai dari gambar…<input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) colorizeImported(f); e.target.value = ''; }} /></label>}
            <span className="hint-text">Pilih foto yang sama dengan yang dipakai untuk membuat model ini (PNG tanpa background paling bagus).</span>
          </div>}
          {viewerSource?.kind === 'sample' && <p className="hint-text">Model uji adalah manekin sederhana buatan kode untuk menguji viewer — bukan hasil AI.</p>}
          {modelInfo && <div className="model-info">
            <div><span>MODEL</span><b>{modelInfo.name}</b></div>
            <div><span>MESHES</span><b>{fmt(modelInfo.meshes)}</b></div>
            <div><span>TRIANGLES</span><b>{fmt(modelInfo.triangles)}</b></div>
            <div><span>VERTICES</span><b>{fmt(modelInfo.vertices)}</b></div>
            <div><span>MATERIALS</span><b>{fmt(modelInfo.materials)}</b></div>
            <div><span>SKELETON</span><b>{modelInfo.skinned ? `Ya · ${modelInfo.bones} bone` : 'Tidak ada'}</b></div>
            <div><span>ANIMATIONS</span><b>{modelInfo.animations.length || 'Tidak ada'}{modelInfo.lightAnimations ? ` + ${modelInfo.lightAnimations} ringan` : ''}</b></div>
            <div><span>SIZE (X·Y·Z)</span><b>{modelInfo.size.map((v) => v.toFixed(2)).join(' · ')}</b></div>
          </div>}
          {selected && <div className="selected-ref">
            {projectImage(selected) && <img src={projectImage(selected)} alt={selected.name} />}
            <div><span className="step">REFERENCE</span><b>{selected.name}</b><small>Gambar referensi · {selected.hasModel || aiModel?.projectId === selected.id ? 'model 3D dibuat AI' : 'belum ada model 3D'}</small></div>
          </div>}
          <div className="notice"><AlertCircle size={16} />{notice}</div>
        </section>}

        {page === 'AI Engine Status' && <section className="panel">
          <div className="panel-head"><div><span className="step">ENGINE</span><h2>AI Engine Status</h2><p>Mesin image-to-3D yang dipakai aplikasi ini.</p></div><Activity /></div>
          <div className="model-info">
            <div><span>ENGINE</span><b>Hunyuan3D-2 (Tencent, open-source)</b></div>
            <div><span>HOST</span><b>Hugging Face Space · ZeroGPU</b></div>
            <div><span>BIAYA</span><b>Gratis · tanpa token</b></div>
            <div><span>STATUS</span><b>{engineOnline == null ? 'Belum dicek' : engineOnline ? 'Online' : 'Tidak dapat dihubungi'}</b></div>
          </div>
          <div className="viewer-actions"><button className="import-glb" onClick={async () => { setEngineOnline(null); setEngineOnline(await checkEngine()); }}><Activity size={15} /> Cek status sekarang</button></div>
          <div className="notice"><AlertCircle size={16} /><span>Batasan jujur: GPU gratis Hugging Face memberi kuota harian kecil (sekitar 2 menit GPU per hari untuk pengunjung tanpa login, dihitung per jaringan/IP). Biasanya cukup untuk beberapa kali generate. Jika kuota habis, aplikasi menampilkan pesannya dan kamu bisa mencoba lagi besok. Hasil berupa bentuk 3D tanpa tekstur. Animasi: di 3D Viewer tekan "Tambah animasi…" lalu pilih file animasi Mixamo (GLB/FBX).</span></div>
        </section>}

        {page === 'Rigging Studio' && <>
          <div className="rig-tabs" role="tablist" aria-label="Jenis rig">
            <button role="tab" aria-selected={rigMode === 'gift'} className={rigMode === 'gift' ? 'on' : ''} onClick={() => setRigMode('gift')}><b>🎁 Rig gift (Your Friends)</b><small>Bentuk tubuh & gerakan untuk Panel Gift dan aplikasi</small></button>
            <button role="tab" aria-selected={rigMode === 'bone'} className={rigMode === 'bone' ? 'on' : ''} onClick={() => { setRigMode('bone'); if (!boneId) setBoneId(aiModel?.projectId ?? selected?.id ?? ''); }}><b>🦴 Rig tulang (manusia · hewan · GLB)</b><small>Mixamo untuk manusia, 4 kaki + ekor untuk hewan, unduh GLB ber-rig</small></button>
          </div>
          {rigMode === 'gift' && <section className="panel rig-panel"><iframe title="Rigging Studio" className="rig-frame" style={rigFrameH ? { height: rigFrameH } : undefined} src={'/rigging-studio/' + ((aiModel?.projectId ?? selected?.id) ? '?id=' + encodeURIComponent((aiModel?.projectId ?? selected?.id)!) : '')} /></section>}
          {rigMode === 'bone' && <section className="panel bone-panel">
            <div className="bone-pick">
              <span className="step">KARAKTER</span>
              <select aria-label="Pilih karakter" value={boneId} onChange={(e) => setBoneId(e.target.value)}>
                <option value="">— pilih dari My Characters —</option>
                {projects.filter((p) => p.hasModel).map((p) => <option key={p.id} value={p.id}>{p.name}{p.hasTexture ? ' 🎨' : ''}</option>)}
              </select>
            </div>
            <BoneRig model={boneModel} name={projects.find((p) => p.id === boneId)?.name || 'karakter'} onOpenInViewer={(glb, kind) => {
              const p = projects.find((x) => x.id === boneId);
              showModel(boneId, glb, baseName(p?.name || 'karakter') + '-rig.glb', true);
              setPage('3D Viewer');
              setNotice(kind === 'animal'
                ? 'Hewan ber-rig (28 tulang) dibuka dengan 4 animasi: Jalan, Kibas ekor, Menoleh, Napas. Pilih animasinya di viewer, lalu Download GLB.'
                : 'Model ber-rig (27 tulang Mixamo) dibuka. Pakai "Tambah animasi…" untuk menambah gerakan dari Mixamo, lalu Download GLB.');
            }} />
          </section>}
        </>}
        {['Animation Studio', 'Settings'].includes(page) && <section className="panel feature-panel"><div className="feature-icon"><Activity size={30} /></div><h2>{page}</h2><p>{page === 'Settings' ? 'Local workspace settings and storage information.' : 'This module is planned for a later development phase.'}</p><span className="coming">{page === 'Settings' ? 'LOCAL STORAGE ENABLED' : 'COMING SOON'}</span><div className="notice"><AlertCircle size={16} />Animation Studio is not active yet; rigging lives in Rigging Studio. AI generation uses a free Hugging Face Space. No paid service is connected.</div></section>}

        <footer>© 2026 VNXYTECH <span>Built for personal creation</span></footer>
      </div>
    </main>
  </div>;
}
