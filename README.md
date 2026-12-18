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

## Important
This initial frontend does **not** generate a 3D mesh from an image. A compatible, tested image-to-3D inference worker must be configured separately. Do not expose private API tokens in browser code. Browser-local projects can be lost when site data is cleared; download and back up exported models.
