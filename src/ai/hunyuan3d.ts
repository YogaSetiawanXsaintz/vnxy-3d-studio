/**
 * Image → 3D via the free public Hugging Face Space "tencent/Hunyuan3D-2" (open-source model).
 *
 * - Called directly from the browser; no API key or token is used or stored.
 * - The Space runs on ZeroGPU: Hugging Face gives every visitor a small free daily GPU quota
 *   (per IP when not logged in). When it runs out, the Space answers with a quota error.
 * - Output: an untextured (white) mesh as GLB. Texture generation is disabled on that Space.
 *
 * Protocol: Gradio 4.x queue API (POST /queue/join + GET /queue/data server-sent events).
 */
export const HUNYUAN_SPACE = 'tencent/Hunyuan3D-2';
const BASE = 'https://tencent-hunyuan3d-2.hf.space';
const API_NAME = 'shape_generation';

export type GenProgress =
  | { stage: 'connect' }
  | { stage: 'upload' }
  | { stage: 'queue'; position?: number; eta?: number }
  | { stage: 'running'; detail?: string }
  | { stage: 'download' };

export class AiError extends Error {
  constructor(message: string, public kind: 'quota' | 'busy' | 'network' | 'space' | 'invalid' = 'space') {
    super(message);
  }
}

function explain(raw: string): AiError {
  const msg = raw || 'Space mengembalikan error tanpa pesan.';
  if (/quota|runs limit|exceeded/i.test(msg)) {
    return new AiError(
      'Kuota GPU gratis Hugging Face untuk koneksi/perangkat ini sudah habis hari ini. Kuota dipulihkan sekitar 24 jam setelah pemakaian pertama. Coba lagi nanti atau dari jaringan lain. (Pesan asli: ' + msg + ')',
      'quota',
    );
  }
  if (/No such file or directory/i.test(msg) && /gradio_cache|white_mesh/i.test(msg)) {
    return new AiError(
      'Server Hugging Face sedang bermasalah: model sudah diproses, tetapi file hasilnya hilang di server mereka sebelum dikirim. Ini bukan kesalahan foto atau aplikasi, dan biasanya hanya sesekali. Tekan Generate 3D sekali lagi (catatan: percobaan ini tetap memakai kuota GPU harian). (Pesan asli: ' + msg + ')',
      'busy',
    );
  }
  if (/no gpu|gpu.*(busy|available)|queue is full|too many/i.test(msg)) {
    return new AiError('GPU gratis sedang penuh. Coba lagi beberapa menit lagi. (Pesan asli: ' + msg + ')', 'busy');
  }
  return new AiError('Mesin AI gagal memproses gambar: ' + msg, 'space');
}

async function findFnIndex(signal?: AbortSignal): Promise<number> {
  const res = await fetch(BASE + '/config', { signal });
  if (!res.ok) throw new AiError(`Space tidak dapat dihubungi (HTTP ${res.status}). Mungkin sedang tidur atau dalam perbaikan.`, 'network');
  const cfg = await res.json();
  const deps: { api_name?: string }[] = cfg.dependencies || [];
  const i = deps.findIndex((d) => d.api_name === API_NAME);
  if (i < 0) throw new AiError('Space sudah berubah: endpoint /' + API_NAME + ' tidak ditemukan.', 'space');
  return i;
}

/** Quick health check: true when the Space answers. */
export async function checkEngine(): Promise<boolean> {
  try { await findFnIndex(); return true; } catch { return false; }
}

/** Every address where the Space might serve the finished GLB, most likely first. */
export function resultCandidates(output: unknown[]): string[] {
  const urls: string[] = [];
  const out = output[0] as { url?: string | null; path?: string } | string | null;
  const path = typeof out === 'string' ? out : out?.path || '';
  const html = typeof output[1] === 'string' ? output[1] : '';
  // The Space serves its save folder (gradio_cache/<uuid>/…) at /static/<uuid>/…
  const iframe = html.match(/src=["']\/static\/([^"']+)\/[^"'/]+["']/);
  if (iframe) urls.push(`${BASE}/static/${iframe[1]}/white_mesh.glb`);
  const cache = path.match(/gradio_cache\/(.+)$/);
  if (cache) urls.push(`${BASE}/static/${cache[1]}`);
  if (typeof out === 'object' && out?.url) urls.push(out.url);
  if (path) urls.push(`${BASE}/file=${path}`);
  return [...new Set(urls)];
}

async function tryFetch(url: string, signal?: AbortSignal): Promise<ArrayBuffer | string> {
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return `HTTP ${res.status}`;
    const buf = await res.arrayBuffer();
    const head = String.fromCharCode(...new Uint8Array(buf, 0, Math.min(4, buf.byteLength)));
    return head === 'glTF' ? buf : 'bukan GLB';
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    return 'diblokir/gagal koneksi';
  }
}

/** Download the GLB: first directly, then through this site's own Cloudflare function (/api/model). */
async function downloadResult(output: unknown[], signal?: AbortSignal): Promise<ArrayBuffer> {
  const tried: string[] = [];
  for (const url of resultCandidates(output)) {
    const direct = await tryFetch(url, signal);
    if (typeof direct !== 'string') return direct;
    const viaSite = await tryFetch('/api/model?url=' + encodeURIComponent(url), signal);
    if (typeof viaSite !== 'string') return viaSite;
    tried.push(`${url.replace(BASE, '')} → langsung: ${direct}, via situs: ${viaSite}`);
  }
  throw new AiError('AI selesai, tetapi file GLB hasilnya tidak bisa diunduh. Detail: ' + (tried.join(' | ') || 'Space tidak mengirim alamat file.'), 'network');
}

export async function generateShape(image: Blob, onProgress: (p: GenProgress) => void, signal?: AbortSignal): Promise<Blob> {
  try {
    onProgress({ stage: 'connect' });
    const fnIndex = await findFnIndex(signal);

    onProgress({ stage: 'upload' });
    const fd = new FormData();
    fd.append('files', image, 'input.png');
    const up = await fetch(BASE + '/upload', { method: 'POST', body: fd, signal });
    if (!up.ok) throw new AiError(`Upload gambar ke Space gagal (HTTP ${up.status}).`, 'network');
    const [path] = (await up.json()) as string[];

    const sessionHash = Math.random().toString(36).slice(2, 13);
    const file = { path, meta: { _type: 'gradio.FileData' }, orig_name: 'input.png' };
    // caption, image, mv front/back/left/right, steps, guidance, seed, octree, remove bg, chunks, random seed
    const data = [null, file, null, null, null, null, 30, 5, 1234, 256, true, 8000, true];
    const join = await fetch(BASE + '/queue/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data, event_data: null, fn_index: fnIndex, trigger_id: null, session_hash: sessionHash }),
      signal,
    });
    if (!join.ok) throw new AiError(`Space menolak permintaan (HTTP ${join.status}).`, 'network');
    onProgress({ stage: 'queue' });

    const stream = await fetch(`${BASE}/queue/data?session_hash=${sessionHash}`, { signal });
    if (!stream.ok || !stream.body) throw new AiError(`Koneksi antrean gagal (HTTP ${stream.status}).`, 'network');
    const reader = stream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let output: unknown[] | null = null;

    outer: while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf('\n\n')) >= 0) {
        const chunk = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 2);
        const line = chunk.split('\n').find((l) => l.startsWith('data:'));
        if (!line) continue;
        let msg: any;
        try { msg = JSON.parse(line.slice(5).trim()); } catch { continue; }
        switch (msg.msg) {
          case 'estimation':
            onProgress({ stage: 'queue', position: msg.rank, eta: msg.rank_eta });
            break;
          case 'process_starts':
            onProgress({ stage: 'running' });
            break;
          case 'progress':
            onProgress({ stage: 'running', detail: msg.progress_data?.[0]?.desc || undefined });
            break;
          case 'process_completed':
            if (!msg.success || msg.output?.error) throw explain(String(msg.output?.error ?? msg.output?.title ?? ''));
            output = msg.output?.data ?? null;
            break outer;
          case 'unexpected_error':
            throw explain(String(msg.message ?? ''));
          case 'close_stream':
            break outer;
        }
      }
    }
    reader.cancel().catch(() => {});
    if (!output || (!output[0] && !output[1])) throw new AiError('Space selesai tanpa mengirim file model.', 'space');

    onProgress({ stage: 'download' });
    const buf = await downloadResult(output, signal);
    return new Blob([buf], { type: 'model/gltf-binary' });
  } catch (e) {
    if (e instanceof AiError) throw e;
    if ((e as Error)?.name === 'AbortError') throw new AiError('Proses dibatalkan.', 'network');
    throw new AiError('Tidak dapat terhubung ke mesin AI: ' + ((e as Error)?.message || String(e)), 'network');
  }
}
