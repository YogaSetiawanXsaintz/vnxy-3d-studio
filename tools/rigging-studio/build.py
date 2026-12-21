#!/usr/bin/env python3
"""Membangun public/rigging-studio/index.html.

Editor bentuk tubuh & pratinjau gerak disalin dari Panel Gift (public/gift-admin/index.html), supaya Rigging Studio
selalu memakai mesin dan cara memotong yang sama dengan panel & aplikasi Your Friends.
Jalankan lagi setelah Panel Gift berubah:  python3 tools/rigging-studio/build.py
"""
import os, re
here = os.path.dirname(os.path.abspath(__file__))
root = os.path.dirname(os.path.dirname(here))
panel = open(os.path.join(root, 'public/gift-admin/index.html'), encoding='utf-8').read()
lines = panel.split('\n')
def idx(pred, start=0):
    for i in range(start, len(lines)):
        if pred(lines[i]): return i
    raise SystemExit('Penanda tidak ditemukan di gift-admin/index.html')
s0 = idx(lambda l: l.strip() == '<style>'); s1 = idx(lambda l: l.strip() == '</style>', s0)
css = '\n'.join(lines[s0 + 1:s1])
f0 = idx(lambda l: l.startswith('var FX_WHOLE')); f1 = idx(lambda l: l.startswith('LBL.Sound'), f0)
fx = '\n'.join(lines[f0:f1 + 1])
esc = lines[idx(lambda l: l.startswith('function esc('))]
a = idx(lambda l: l.startswith('// ---------- Bentuk tubuh (templat)'))
b = idx(lambda l: l.startswith('// Gambar kecil dari pratinjau'), a)
seg = '\n'.join(lines[a:b])
ver = re.search(r"parted\.js\?v=([0-9.]+)", panel).group(1)
part = lambda n: open(os.path.join(here, n), encoding='utf-8').read()
out = part('head.html') + css + '\n' + part('mid.html').replace('__V__', ver) + fx + '\n' + esc + '\n\n' + seg + '\n' + part('tail.js')
dst = os.path.join(root, 'public/rigging-studio/index.html')
os.makedirs(os.path.dirname(dst), exist_ok=True)
open(dst, 'w', encoding='utf-8').write(out)
print('OK', dst, len(out), 'bytes, mesin v' + ver)
