# VNXY 3D STUDIO

Personal browser-based workspace for preparing character references and viewing GLB models.

## Current implementation
- Responsive React + TypeScript + Vite dashboard.
- No login, registration, admin panel, or account system.
- Local browser project list.
- Image upload and preview (JPG/PNG/WEBP, 12 MB limit).
- Three.js 3D viewer (v1.1): drag to orbit 360°, pinch/scroll and buttons to zoom, camera reset, auto-rotate, automatic centering/fitting, model info (meshes, triangles, skeleton, animations), playback of animations embedded in a GLB.
- GLB/GLTF import (single-file .gltf only; Draco-compressed files not supported yet).
- Built-in test mannequin to try the viewer — procedural geometry, not an AI result.
- Reference images are stored in the browser's IndexedDB so they survive a page reload.
- Rigging, animation, and cloud AI are explicitly marked as not connected / coming soon.

## Development
Run `npm install` then `npm run dev`.

## Cloudflare Pages
- Framework preset: React (Vite)
- Build command: `npm run build`
- Build output directory: `dist`

## AI image-to-3D (v1.2, beta)
- "Generate 3D" sends the uploaded image to the free public Hugging Face Space `tencent/Hunyuan3D-2` (open-source model) directly from the browser. No API key or token is used or stored.
- Output: untextured mesh as GLB (validated by its `glTF` header), stored in the browser's IndexedDB and downloadable.
- Limit: Hugging Face ZeroGPU gives each visitor a small free daily GPU quota (per IP when not logged in). When it runs out, the app shows the Space's quota message.
- Category/style selectors do not affect the result yet. Rigging and animation are not implemented yet.

## Important
Do not expose private API tokens in browser code. Browser-local projects can be lost when site data is cleared; download and back up exported models.
