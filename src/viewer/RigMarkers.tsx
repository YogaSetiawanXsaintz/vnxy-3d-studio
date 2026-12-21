import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, FlipHorizontal2, Loader2, RotateCcw, X } from 'lucide-react';
import { MARKER_KEYS, type MarkerKey, type Markers, type ModelPrep } from '../ai/animRig';

const LABEL: Record<MarkerKey, string> = {
  neck: 'Leher', groin: 'Selangkangan',
  shoulderL: 'Bahu', shoulderR: 'Bahu', elbowL: 'Siku', elbowR: 'Siku', wristL: 'Pergelangan', wristR: 'Pergelangan', kneeL: 'Lutut', kneeR: 'Lutut',
};
const PAIR: Partial<Record<MarkerKey, MarkerKey>> = {
  shoulderL: 'shoulderR', shoulderR: 'shoulderL', elbowL: 'elbowR', elbowR: 'elbowL', wristL: 'wristR', wristR: 'wristL', kneeL: 'kneeR', kneeR: 'kneeL',
};
const COLOR: Record<string, string> = { neck: '#ffd166', groin: '#ffd166', shoulder: '#4cc9f0', elbow: '#80ffdb', wrist: '#b8f35a', knee: '#ff8fab' };
const colorOf = (k: MarkerKey) => COLOR[k.replace(/[LR]$/, '')];

type Props = {
  prep: ModelPrep;
  animName: string;
  busy: boolean;
  onCancel: () => void;
  onFlip: () => void;
  onConfirm: (m: Markers) => void;
  /** Shown in the page instead of as a pop-up (Rigging Studio). */
  inline?: boolean;
  step?: string;
  confirmLabel?: string;
  initial?: Markers;
};

/** Front view of the character with draggable joint markers (like Mixamo's auto-rigger). */
export default function RigMarkers({ prep, animName, busy, onCancel, onFlip, onConfirm, inline, step, confirmLabel, initial }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [markers, setMarkers] = useState<Markers>(() => structuredClone(initial ?? prep.guess));
  const [mirror, setMirror] = useState(true);
  const drag = useRef<MarkerKey | null>(null);
  useEffect(() => { setMarkers(structuredClone(initial ?? prep.guess)); }, [prep, initial]);

  // View: fit the model's front (x, y) into the canvas with a small margin.
  const view = useMemo(() => {
    const b = prep.box;
    const W = b.max.x - b.min.x, H = b.max.y - b.min.y;
    const size = 900; // canvas pixels for the larger side
    const scale = (size * 0.9) / Math.max(W, H);
    const cw = Math.round(W * scale + size * 0.1), ch = Math.round(H * scale + size * 0.1);
    const toPx = (x: number, y: number) => ({ x: (x - b.min.x) * scale + size * 0.05, y: ch - ((y - b.min.y) * scale + size * 0.05) });
    const toModel = (px: number, py: number) => ({ x: (px - size * 0.05) / scale + b.min.x, y: (ch - py - size * 0.05) / scale + b.min.y });
    return { cw, ch, toPx, toModel };
  }, [prep]);

  // Draw a shaded silhouette (painter's algorithm, back to front).
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    c.width = view.cw; c.height = view.ch;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#0a1422';
    ctx.fillRect(0, 0, c.width, c.height);
    const tris: { z: number; s: number; p: number[] }[] = [];
    for (const part of prep.parts) {
      const pos = part.geo.getAttribute('position');
      const index = part.geo.index;
      const n = index ? index.count / 3 : pos.count / 3;
      const step = Math.max(1, Math.ceil(n / 250000));
      for (let t = 0; t < n; t += step) {
        const ia = index ? index.getX(t * 3) : t * 3, ib = index ? index.getX(t * 3 + 1) : t * 3 + 1, ic = index ? index.getX(t * 3 + 2) : t * 3 + 2;
        const ax = pos.getX(ia), ay = pos.getY(ia), az = pos.getZ(ia);
        const bx = pos.getX(ib), by = pos.getY(ib), bz = pos.getZ(ib);
        const cx = pos.getX(ic), cy = pos.getY(ic), cz = pos.getZ(ic);
        const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz) || 1;
        const shade = Math.abs(nz * 0.85 + ny * 0.35 + nx * 0.2) / len;
        const A = view.toPx(ax, ay), B = view.toPx(bx, by), C = view.toPx(cx, cy);
        tris.push({ z: (az + bz + cz) / 3, s: shade, p: [A.x, A.y, B.x, B.y, C.x, C.y] });
      }
    }
    tris.sort((a, b) => a.z - b.z);
    for (const t of tris) {
      const v = Math.round(60 + 150 * t.s);
      ctx.fillStyle = ctx.strokeStyle = `rgb(${v},${v + 8},${v + 20})`;
      ctx.beginPath();
      ctx.moveTo(t.p[0], t.p[1]); ctx.lineTo(t.p[2], t.p[3]); ctx.lineTo(t.p[4], t.p[5]); ctx.closePath();
      ctx.fill(); ctx.lineWidth = 0.6; ctx.stroke();
    }
  }, [prep, view]);

  const move = (e: React.PointerEvent) => {
    const k = drag.current, c = canvas.current;
    if (!k || !c) return;
    const r = c.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * view.cw, py = ((e.clientY - r.top) / r.height) * view.ch;
    const p = view.toModel(Math.min(view.cw, Math.max(0, px)), Math.min(view.ch, Math.max(0, py)));
    setMarkers((m) => {
      const next = { ...m, [k]: p };
      const other = PAIR[k];
      if (mirror && other) next[other] = { x: 2 * prep.centerX - p.x, y: p.y };
      if (mirror && (k === 'neck' || k === 'groin')) next[k] = { x: m[k].x, y: p.y };
      return next;
    });
  };

  const bones: [MarkerKey, MarkerKey][] = [['neck', 'groin'], ['shoulderL', 'elbowL'], ['elbowL', 'wristL'], ['shoulderR', 'elbowR'], ['elbowR', 'wristR'], ['groin', 'kneeL'], ['groin', 'kneeR'], ['neck', 'shoulderL'], ['neck', 'shoulderR']];

  return <div className={inline ? 'rig-inline' : 'rig-modal'} role={inline ? undefined : 'dialog'} aria-label="Pasang titik sendi">
    <div className="rig-box">
      <div className="rig-head">
        <div><span className="step">{step ?? `TAMBAH ANIMASI · ${animName}`}</span><h2>Cek titik sendi karakter</h2>
          <p>Titik sudah ditebak otomatis. Geser titik yang meleset ke tengah sendi: leher, bahu, siku, pergelangan, selangkangan, lutut. Wajah karakter harus terlihat (menghadap kamu).</p></div>
        {!inline && <button className="rig-x" onClick={onCancel} aria-label="Tutup"><X size={18} /></button>}
      </div>
      <div className="rig-stage" onPointerMove={move} onPointerUp={() => { drag.current = null; }} onPointerLeave={() => { drag.current = null; }}>
        <canvas ref={canvas} className="rig-canvas" style={{ aspectRatio: `${view.cw} / ${view.ch}` }} />
        <svg className="rig-lines" viewBox={`0 0 ${view.cw} ${view.ch}`} preserveAspectRatio="none">
          {bones.map(([a, b]) => { const A = view.toPx(markers[a].x, markers[a].y), B = view.toPx(markers[b].x, markers[b].y); return <line key={a + b} x1={A.x} y1={A.y} x2={B.x} y2={B.y} />; })}
        </svg>
        {MARKER_KEYS.map((k) => {
          const p = view.toPx(markers[k].x, markers[k].y);
          return <div key={k} className="rig-dot" style={{ left: `${(p.x / view.cw) * 100}%`, top: `${(p.y / view.ch) * 100}%`, background: colorOf(k) }}
            onPointerDown={(e) => { e.preventDefault(); (e.target as HTMLElement).releasePointerCapture?.(e.pointerId); drag.current = k; }}>
            <span>{LABEL[k]}</span>
          </div>;
        })}
      </div>
      <div className="rig-foot">
        <label className="rig-check"><input type="checkbox" checked={mirror} onChange={(e) => setMirror(e.target.checked)} /> Simetris (kiri = kanan)</label>
        <button className="import-glb" onClick={() => setMarkers(structuredClone(prep.guess))} disabled={busy}><RotateCcw size={14} /> Tebak ulang</button>
        <button className="import-glb" onClick={onFlip} disabled={busy} title="Pakai jika yang terlihat adalah punggung karakter"><FlipHorizontal2 size={14} /> Putar 180°</button>
        <button className="primary" onClick={() => onConfirm(markers)} disabled={busy}>{busy ? <><Loader2 size={15} className="spin" /> Memproses…</> : <><Check size={15} /> {confirmLabel ?? 'Pasang & gerakkan'}</>}</button>
      </div>
    </div>
  </div>;
}
