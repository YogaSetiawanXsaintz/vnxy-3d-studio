import { useEffect, useMemo, useRef, useState } from 'react';
import { FlipHorizontal2, Check, Loader2, RotateCcw } from 'lucide-react';
import type { ModelPrep } from '../ai/animRig';
import { ANIMAL_KEYS, guessAnimal, type AnimalKey, type AnimalMarkers as Markers } from '../ai/animalRig';

const LABEL: Record<AnimalKey, string> = {
  head: 'Kepala', neck: 'Leher', chest: 'Dada', hips: 'Pinggul', tailBase: 'Pangkal ekor', tailMid: 'Tengah ekor', tailTip: 'Ujung ekor',
  frontKnee: 'Siku depan', frontPaw: 'Kaki depan', backKnee: 'Lutut belakang', backPaw: 'Kaki belakang',
};
const COLOR: Record<AnimalKey, string> = {
  head: '#ffd166', neck: '#ffd166', chest: '#4cc9f0', hips: '#4cc9f0', tailBase: '#c77dff', tailMid: '#c77dff', tailTip: '#c77dff',
  frontKnee: '#80ffdb', frontPaw: '#b8f35a', backKnee: '#ff8fab', backPaw: '#ff8fab',
};
const LINES: [AnimalKey, AnimalKey][] = [['head', 'neck'], ['neck', 'chest'], ['chest', 'hips'], ['hips', 'tailBase'], ['tailBase', 'tailMid'], ['tailMid', 'tailTip'],
  ['chest', 'frontKnee'], ['frontKnee', 'frontPaw'], ['hips', 'backKnee'], ['backKnee', 'backPaw']];

type Props = { prep: ModelPrep; busy: boolean; initial?: Markers; onFlip: () => void; onConfirm: (m: Markers) => void };

/** Side view of a four-legged animal with draggable joint markers (head to the right). */
export default function AnimalMarkers({ prep, busy, initial, onFlip, onConfirm }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const guess = useMemo(() => guessAnimal(prep), [prep]);
  const [markers, setMarkers] = useState<Markers>(() => structuredClone(initial ?? guess));
  const drag = useRef<AnimalKey | null>(null);
  useEffect(() => { setMarkers(structuredClone(initial ?? guess)); }, [prep, initial, guess]);

  // screen x = z (front of the animal to the right), screen y = height
  const view = useMemo(() => {
    const b = prep.box;
    const D = b.max.z - b.min.z, H = b.max.y - b.min.y;
    const size = 900, scale = (size * 0.9) / Math.max(D, H);
    const cw = Math.round(D * scale + size * 0.1), ch = Math.round(H * scale + size * 0.1);
    const toPx = (z: number, y: number) => ({ x: (z - b.min.z) * scale + size * 0.05, y: ch - ((y - b.min.y) * scale + size * 0.05) });
    const toModel = (px: number, py: number) => ({ z: (px - size * 0.05) / scale + b.min.z, y: (ch - py - size * 0.05) / scale + b.min.y });
    return { cw, ch, toPx, toModel };
  }, [prep]);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    c.width = view.cw; c.height = view.ch;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#0a1422';
    ctx.fillRect(0, 0, c.width, c.height);
    const tris: { d: number; s: number; p: number[] }[] = [];
    for (const part of prep.parts) {
      const pos = part.geo.getAttribute('position'), index = part.geo.index;
      const n = index ? index.count / 3 : pos.count / 3, step = Math.max(1, Math.ceil(n / 250000));
      for (let t = 0; t < n; t += step) {
        const ia = index ? index.getX(t * 3) : t * 3, ib = index ? index.getX(t * 3 + 1) : t * 3 + 1, ic = index ? index.getX(t * 3 + 2) : t * 3 + 2;
        const ax = pos.getX(ia), ay = pos.getY(ia), az = pos.getZ(ia), bx = pos.getX(ib), by = pos.getY(ib), bz = pos.getZ(ib), cx = pos.getX(ic), cy = pos.getY(ic), cz = pos.getZ(ic);
        const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, len = Math.hypot(nx, ny, nz) || 1;
        const A = view.toPx(az, ay), B = view.toPx(bz, by), C = view.toPx(cz, cy);
        tris.push({ d: (ax + bx + cx) / 3, s: Math.abs(nx * 0.85 + ny * 0.35 + nz * 0.2) / len, p: [A.x, A.y, B.x, B.y, C.x, C.y] });
      }
    }
    tris.sort((a, b) => b.d - a.d); // seen from the animal's right side: far (+x) first
    for (const t of tris) {
      const v = Math.round(60 + 150 * t.s);
      ctx.fillStyle = ctx.strokeStyle = `rgb(${v},${v + 8},${v + 20})`;
      ctx.beginPath(); ctx.moveTo(t.p[0], t.p[1]); ctx.lineTo(t.p[2], t.p[3]); ctx.lineTo(t.p[4], t.p[5]); ctx.closePath();
      ctx.fill(); ctx.lineWidth = 0.6; ctx.stroke();
    }
  }, [prep, view]);

  const move = (e: React.PointerEvent) => {
    const k = drag.current, c = canvas.current;
    if (!k || !c) return;
    const r = c.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * view.cw, py = ((e.clientY - r.top) / r.height) * view.ch;
    const p = view.toModel(Math.min(view.cw, Math.max(0, px)), Math.min(view.ch, Math.max(0, py)));
    setMarkers((m) => ({ ...m, [k]: p }));
  };

  return <div className="rig-inline" aria-label="Pasang titik sendi hewan">
    <div className="rig-box">
      <div className="rig-head">
        <div><span className="step">1 · TITIK SENDI HEWAN (11 titik, tampak samping)</span><h2>Cek titik sendi hewan</h2>
          <p>Hewan dilihat dari samping, kepala harus di KANAN. Geser titik ke tengah sendi: kepala, leher, dada (di atas kaki depan), pinggul (di atas kaki belakang), ekor (pangkal, tengah, ujung), siku &amp; telapak kaki depan, lutut &amp; telapak kaki belakang. Kaki kiri dan kanan dipasang otomatis.</p></div>
      </div>
      <div className="rig-stage" onPointerMove={move} onPointerUp={() => { drag.current = null; }} onPointerLeave={() => { drag.current = null; }}>
        <canvas ref={canvas} className="rig-canvas" style={{ aspectRatio: `${view.cw} / ${view.ch}` }} />
        <svg className="rig-lines" viewBox={`0 0 ${view.cw} ${view.ch}`} preserveAspectRatio="none">
          {LINES.map(([a, b]) => { const A = view.toPx(markers[a].z, markers[a].y), B = view.toPx(markers[b].z, markers[b].y); return <line key={a + b} x1={A.x} y1={A.y} x2={B.x} y2={B.y} />; })}
        </svg>
        {ANIMAL_KEYS.map((k) => {
          const p = view.toPx(markers[k].z, markers[k].y);
          return <div key={k} className="rig-dot" style={{ left: `${(p.x / view.cw) * 100}%`, top: `${(p.y / view.ch) * 100}%`, background: COLOR[k] }}
            onPointerDown={(e) => { e.preventDefault(); (e.target as HTMLElement).releasePointerCapture?.(e.pointerId); drag.current = k; }}>
            <span>{LABEL[k]}</span>
          </div>;
        })}
      </div>
      <div className="rig-foot">
        <button className="import-glb" onClick={() => setMarkers(structuredClone(guess))} disabled={busy}><RotateCcw size={14} /> Tebak ulang</button>
        <button className="import-glb" onClick={onFlip} disabled={busy} title="Pakai jika kepala ada di kiri"><FlipHorizontal2 size={14} /> Balik depan–belakang</button>
        <button className="primary" onClick={() => onConfirm(markers)} disabled={busy}>{busy ? <><Loader2 size={15} className="spin" /> Memproses…</> : <><Check size={15} /> Pasang tulang hewan</>}</button>
      </div>
    </div>
  </div>;
}
