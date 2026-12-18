import { useEffect, useRef, useState } from 'react';
import { Upload, Box, Layers3, WandSparkles, FolderOpen, Activity, Settings, Trash2, Image as ImageIcon, Menu, X, AlertCircle, Sparkles, FileBox, Shapes, Eraser } from 'lucide-react';
import ThreeViewer, { type ModelInfo, type ViewerSource } from './viewer/ThreeViewer';
import { deleteImage, getImage, putImage } from './lib/imageStore';

/**
 * `image` = legacy field (old versions saved a temporary blob: URL here, which breaks after reload).
 * `stored` = true when the original image file is saved in IndexedDB (see lib/imageStore.ts).
 */
type Project = { id: string; name: string; image: string; created: string; stored?: boolean };

const DB = 'vnxy-3d-studio-projects';
function loadProjects(): Project[] {
  try { return JSON.parse(localStorage.getItem(DB) || '[]'); } catch { return []; }
}

const fmt = (n: number) => n.toLocaleString('id-ID');

export default function App() {
  const [page, setPage] = useState('Create 3D');
  const [projects, setProjects] = useState<Project[]>(loadProjects);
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

  const deleteProject = (id: string) => {
    deleteImage(id).catch(() => { /* nothing stored */ });
    setProjects((v) => v.filter((p) => p.id !== id));
    if (selected?.id === id) setSelected(null);
  };

  const openModelFile = (f: File) => {
    const name = f.name.toLowerCase();
    if (!name.endsWith('.glb') && !name.endsWith('.gltf')) { setNotice('Pilih file model 3D berformat .glb atau .gltf.'); return; }
    if (lastModelUrl.current) URL.revokeObjectURL(lastModelUrl.current);
    const url = URL.createObjectURL(f);
    lastModelUrl.current = url;
    setModelInfo(null);
    setViewerSource({ kind: 'url', url, name: f.name });
    setNotice(`Memuat ${f.name} ke viewer…`);
  };

  const onModelInfo = (info: ModelInfo | null) => {
    setModelInfo(info);
    if (info) setNotice(`Model "${info.name}" dimuat: ${fmt(info.triangles)} segitiga${info.skinned ? ', memiliki skeleton' : ''}.`);
  };

  const nav = [['Create 3D', WandSparkles], ['My Characters', FolderOpen], ['3D Viewer', Box], ['Rigging Studio', Layers3], ['Animation Studio', Sparkles], ['AI Engine Status', Activity], ['Settings', Settings]] as const;

  return <div className="app">
    <aside className={mobileOpen ? 'sidebar open' : 'sidebar'}>
      <div className="brand"><div className="brand-icon"><Box size={23} /></div><div><b>VNXY<span>TECH</span></b><small>3D STUDIO</small></div><button className="close-menu" onClick={() => setMobileOpen(false)}><X /></button></div>
      <div className="side-label">WORKSPACE</div>
      {nav.map(([n, I]) => <button key={n} className={'nav ' + (page === n ? 'active' : '')} onClick={() => { setPage(n); setMobileOpen(false); }}><I size={18} />{n}{['Rigging Studio', 'Animation Studio'].includes(n) && <small className="locked">SOON</small>}</button>)}
      <div className="side-bottom"><div className="engine-dot"><i /> LOCAL WORKSPACE</div><small>VNXY 3D STUDIO · v1.1</small></div>
    </aside>
    {mobileOpen && <div className="scrim" onClick={() => setMobileOpen(false)} />}

    <main>
      <header><button className="menu-btn" onClick={() => setMobileOpen(true)}><Menu /></button><div className="crumb">Workspace <span>/</span> {page}</div><div className="header-right"><span className="status"><i /> UI ONLINE</span><div className="avatar">V</div></div></header>
      <div className="content">
        <div className="welcome"><div><div className="eyebrow"><span /> PERSONAL 3D WORKSPACE</div><h1>{page === 'Create 3D' ? 'Create something 3D.' : page}</h1><p>Turn your character concepts into a 3D creation workflow.</p></div><div className="welcome-mark">VNXY<span>3D</span></div></div>

        {page === 'Create 3D' && <>
          <div className="stats">
            <div className="stat"><span>PROJECTS</span><b>{projects.length.toString().padStart(2, '0')}</b><small>Saved in this browser</small></div>
            <div className="stat"><span>AI ENGINE</span><b className="yellow">NOT CONNECTED</b><small>Cloud worker setup pending</small></div>
            <div className="stat"><span>EXPORTS</span><b>00</b><small>GLB export not available yet</small></div>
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
              <button className="primary wide" onClick={() => setNotice('AI image-to-3D worker belum terhubung. Belum ada proses generate yang dijalankan.')}><WandSparkles size={17} /> Generate 3D <span className="free-tag">ENGINE PENDING</span></button>
              <div className="notice"><AlertCircle size={16} />{notice}</div>
            </section>
            <section className="panel viewer-panel">
              <div className="panel-head"><div><span className="step">02 / PREVIEW</span><h2>3D viewport</h2><p>Interactive preview area</p></div><span className="live-tag">LIVE VIEW</span></div>
              <ThreeViewer source={viewerSource} onInfo={onModelInfo} onError={setNotice} />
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
                <div><b>{p.name}</b><small>{p.created} · {src ? 'Reference image' : 'Gambar hilang — unggah ulang'}</small></div>
                <button onClick={() => { setSelected(p); setPage('3D Viewer'); setNotice(`"${p.name}" baru berisi gambar referensi. Model 3D belum dibuat karena mesin AI belum terhubung.`); }}>Open</button>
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
          {viewerSource?.kind === 'sample' && <p className="hint-text">Model uji adalah manekin sederhana buatan kode untuk menguji viewer — bukan hasil AI.</p>}
          {modelInfo && <div className="model-info">
            <div><span>MODEL</span><b>{modelInfo.name}</b></div>
            <div><span>MESHES</span><b>{fmt(modelInfo.meshes)}</b></div>
            <div><span>TRIANGLES</span><b>{fmt(modelInfo.triangles)}</b></div>
            <div><span>VERTICES</span><b>{fmt(modelInfo.vertices)}</b></div>
            <div><span>MATERIALS</span><b>{fmt(modelInfo.materials)}</b></div>
            <div><span>SKELETON</span><b>{modelInfo.skinned ? `Ya · ${modelInfo.bones} bone` : 'Tidak ada'}</b></div>
            <div><span>ANIMATIONS</span><b>{modelInfo.animations.length || 'Tidak ada'}</b></div>
            <div><span>SIZE (X·Y·Z)</span><b>{modelInfo.size.map((v) => v.toFixed(2)).join(' · ')}</b></div>
          </div>}
          {selected && <div className="selected-ref">
            {projectImage(selected) && <img src={projectImage(selected)} alt={selected.name} />}
            <div><span className="step">REFERENCE</span><b>{selected.name}</b><small>Gambar referensi · belum ada model 3D</small></div>
          </div>}
          <div className="notice"><AlertCircle size={16} />{notice}</div>
        </section>}

        {['Rigging Studio', 'Animation Studio', 'AI Engine Status', 'Settings'].includes(page) && <section className="panel feature-panel"><div className="feature-icon"><Activity size={30} /></div><h2>{page}</h2><p>{page === 'AI Engine Status' ? 'Cloud AI worker has not been configured.' : page === 'Settings' ? 'Local workspace settings and storage information.' : 'This module is planned for a later development phase.'}</p><span className="coming">{page === 'Settings' ? 'LOCAL STORAGE ENABLED' : 'COMING SOON'}</span><div className="notice"><AlertCircle size={16} />AI generation, rigging, and animation are not active yet. No paid service is connected.</div></section>}

        <footer>© 2026 VNXYTECH <span>Built for personal creation</span></footer>
      </div>
    </main>
  </div>;
}
