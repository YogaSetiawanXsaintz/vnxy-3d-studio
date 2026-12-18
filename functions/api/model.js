// Cloudflare Pages Function: GET /api/model?url=<address of a generated GLB>
// Fetches a finished 3D model from the public Hunyuan3D-2 Space on the server side, for browsers
// that cannot download it directly (cross-origin rules). No token, no secrets, no storage.
// Only that one Space host and only its result paths are allowed, so it cannot be used as an open proxy.
const ALLOWED_HOST = 'tencent-hunyuan3d-2.hf.space';
const MAX_BYTES = 60 * 1024 * 1024;

export async function onRequestGet({ request }) {
  const target = new URL(request.url).searchParams.get('url') || '';
  let url;
  try { url = new URL(target); } catch { return new Response('invalid url', { status: 400 }); }
  const pathOk = url.pathname.startsWith('/static/') || url.pathname.startsWith('/file=');
  if (url.protocol !== 'https:' || url.hostname !== ALLOWED_HOST || !pathOk) {
    return new Response('url not allowed', { status: 403 });
  }
  const upstream = await fetch(url.toString(), { headers: { 'User-Agent': 'VNXY-3D-Studio' } });
  if (!upstream.ok) return new Response('upstream HTTP ' + upstream.status, { status: 502 });
  const buf = await upstream.arrayBuffer();
  if (buf.byteLength > MAX_BYTES) return new Response('file too large', { status: 413 });
  const head = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
  if (String.fromCharCode(...head) !== 'glTF') return new Response('not a GLB file', { status: 422 });
  return new Response(buf, {
    headers: { 'Content-Type': 'model/gltf-binary', 'Cache-Control': 'no-store' },
  });
}
