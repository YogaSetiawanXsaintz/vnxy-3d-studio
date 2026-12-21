/*
 * YFParted: menghidupkan model GLB tanpa tulang (hasil VNXY 3D Studio).
 * Model dipotong otomatis menjadi kepala, badan, 2 lengan, 2 kaki (berdasarkan posisi
 * pada gambar depan), tiap bagian diberi titik sendi, lalu digerakkan seperti robot.
 * Tambahan: mata berkedip / senyum / sedih / kaget, lampu dada & antena, api roket.
 *
 * build(scene, texture, preset) -> { group, outfits, canMask, setOutfit, setMask, hasMask, emit, update }
 * Aksi: idle wave nod walk dance jump love sleep clap salute shock sad fly robo spin bow cheer think laugh kiss angry star
 */
(function (global) {
  'use strict';
  var T = global.THREE;

  // Preset per model: batas potongan (koordinat gambar depan 0..1) & letak mata/lampu
  var PRESETS = {
    robot: {
      headBottom: 0.452,
      arm: function (nx, ny) {
        if (ny <= 0.46) return 0;
        if ((nx < 0.275 && ny < 0.70) || (nx < 0.215 && ny < 0.88)) return -1;
        if ((nx > 0.73 && ny < 0.70) || (nx > 0.785 && ny < 0.88)) return 1;
        return 0;
      },
      legTop: 0.705,
      joints: { head: [0.5, 0.448], armL: [0.235, 0.52], armR: [0.765, 0.52], legL: [0.36, 0.70], legR: [0.64, 0.70], torso: [0.5, 0.7] },
      eyes: [[0.388, 0.267], [0.649, 0.267]], eyeSize: [0.088, 0.078],
      chest: [0.502, 0.542], antenna: [0.5, 0.03], feet: [[0.36, 1.0], [0.64, 1.0]]
    }
  };

  /**
   * Preset dari data (gift online): { headBottom, legTop, arm:{top,mid,bot,l1,l2,r1,r2}, joints?, eyes?, chest?, antenna?, feet? }
   * Bagian yang tidak diisi dihitung otomatis dari batas potongan.
   */
  function fromData(d) {
    d = d || {};
    var hb = +d.headBottom || 0.33, lt = +d.legTop || 0.62, a = d.arm || {};
    var A = { top: +a.top || hb + 0.03, mid: +a.mid || lt, bot: +a.bot || lt, l1: +a.l1 || 0.28, l2: +a.l2 || (+a.l1 || 0.28), r1: +a.r1 || 0.72, r2: +a.r2 || (+a.r1 || 0.72) };
    var R = { headBottom: hb, legTop: lt, aspect: 1 };
    if (+a.cap > 0) {
      // Lengan = "kapsul" sepanjang garis bahu -> ujung tangan (tebal = cap x tinggi model).
      // Badan yang lebih lebar dari bahu (mis. boneka salju) tidak ikut terseret lengan.
      var cap = Math.max(0.015, Math.min(0.25, +a.cap));
      // titik bahu & ujung tangan per lengan (dari panel); cadangan: batas lama
      function pt(v, x, y) { return v && v.length === 2 && isFinite(v[0]) && isFinite(v[1]) ? [+v[0], +v[1]] : [x, y]; }
      var sl = pt(a.sl, A.l1, A.top), hl = pt(a.hl, A.l2, A.bot), sr = pt(a.sr, A.r1, A.top), hr = pt(a.hr, A.r2, A.bot);
      var segs = [[-1, sl[0], sl[1], hl[0], hl[1]], [1, sr[0], sr[1], hr[0], hr[1]]];
      R.arm = function (nx, ny) {
        var best = 0, bd = 1e9;
        segs.forEach(function (S) {
          var k = R.aspect, ax = S[1] * k, ay = S[2], bx = S[3] * k, by = S[4], px = nx * k, py = ny;
          var vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy || 1e-6, t = ((px - ax) * vx + (py - ay) * vy) / L2;
          // titik ujung tangan biasanya ditaruh di TENGAH tangan/sarung tangan: ujung lengan dibuat lebih panjang & lebar
          // supaya seluruh tangan ikut lengan (tidak terbelah lalu melar)
          var L = Math.sqrt(L2), ext = Math.max(0.35, (cap * 2.2) / (L || 1));
          if (t < 0 || t > 1 + ext) return;
          var tt = Math.min(1, t), dx = px - (ax + vx * tt), dy = py - (ay + vy * tt), d = Math.sqrt(dx * dx + dy * dy);
          var rr = cap * (t > 0.75 ? 1 + Math.min(1, (t - 0.75) / 0.25) * 1.2 : 1);
          // 1 = inti lengan (garis bahu->tangan), 2 = ujung yang diperluas (hanya dipakai bila
          // titiknya memang menyambung ke tangan; dicek di build() supaya paha/tas di dekat tangan tidak ikut)
          if (d < rr && d < bd) { bd = d; best = S[0] * (t <= 1 && d < cap ? 1 : 2); }
        });
        return best;
      };
      R.segs = segs; R.cap = cap;
    }
    return {
      headBottom: hb, legTop: lt, capRef: R,
      arm: R.arm || function (nx, ny) {
        if (ny <= A.top) return 0;
        if ((nx < A.l1 && ny < A.mid) || (nx < A.l2 && ny < A.bot)) return -1;
        if ((nx > A.r1 && ny < A.mid) || (nx > A.r2 && ny < A.bot)) return 1;
        return 0;
      },
      joints: d.joints || { head: [0.5, hb], armL: a.sl ? [+a.sl[0], +a.sl[1]] : [A.l1 - 0.03, A.top + 0.05], armR: a.sr ? [+a.sr[0], +a.sr[1]] : [A.r1 + 0.03, A.top + 0.05],
                            legL: [0.4, lt], legR: [0.6, lt], torso: [0.5, lt] },
      eyes: d.eyes || [], eyeSize: d.eyeSize || [0.08, 0.07],
      chest: d.chest || null, antenna: d.antenna || null, feet: d.feet || [[0.4, 1.0], [0.6, 1.0]],
      blend: isFinite(+d.blend) && d.blend !== null && d.blend !== undefined ? Math.max(0.004, Math.min(0.06, +d.blend)) : null
    };
  }

  function cTex(draw) {
    var c = document.createElement('canvas'); c.width = c.height = 128;
    draw(c.getContext('2d'));
    return new T.CanvasTexture(c);
  }
  function glowSprite(col) {
    return new T.Sprite(new T.SpriteMaterial({
      map: cTex(function (g) {
        var r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
        r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.25, col); r.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = r; g.fillRect(0, 0, 128, 128);
      }), transparent: true, depthWrite: false, blending: T.AdditiveBlending
    }));
  }
  function textSprite(txt) {
    return new T.Sprite(new T.SpriteMaterial({
      map: cTex(function (g) { g.font = '84px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, 64, 70); }),
      transparent: true, depthWrite: false
    }));
  }
  function eyeMat(draw) { return new T.MeshBasicMaterial({ map: cTex(function (g) { g.fillStyle = '#070a12'; g.fillRect(0, 0, 128, 128); if (draw) draw(g); }) }); }
  function neon(g, w) { g.strokeStyle = '#5fd4ff'; g.lineWidth = w; g.lineCap = 'round'; g.shadowColor = '#3ab8ff'; g.shadowBlur = 14; }

  /** Normal halus: titik di posisi yang sama (sambungan tekstur) dihitung bersama. */
  /** Penggabungan titik per sel kisi (vertex clustering). Kisi diperkasar sampai jumlah segitiga <= maxTri. */
  function decimate(P, U, C, I, Mt, maxTri, keepUV) {
    var n = P.length / 3, mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
    for (var i = 0; i < n; i++) for (var a = 0; a < 3; a++) { var v = P[i * 3 + a]; if (v < mn[a]) mn[a] = v; if (v > mx[a]) mx[a] = v; }
    var ext = Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) || 1, G = 300, out = null;
    for (var tries = 0; tries < 8; tries++, G = Math.floor(G * 0.8)) {
      var cell = ext / G, map = new Map(), cid = new Int32Array(n), cc = 0;
      for (var j = 0; j < n; j++) {
        var key = Math.floor((P[j * 3] - mn[0]) / cell) + (G + 1) * (Math.floor((P[j * 3 + 1] - mn[1]) / cell) + (G + 1) * Math.floor((P[j * 3 + 2] - mn[2]) / cell));
        var c = map.get(key); if (c === undefined) { c = cc++; map.set(key, c); } cid[j] = c;
      }
      map = null;
      var keep = 0, T3 = I.length / 3;
      for (var t = 0; t < T3; t++) { var A = cid[I[t * 3]], B = cid[I[t * 3 + 1]], D = cid[I[t * 3 + 2]]; if (A !== B && B !== D && A !== D) keep++; }
      if (keep > maxTri && tries < 7) continue;
      var NP = new Float32Array(cc * 3), NU = new Float32Array(cc * 2), NC = new Float32Array(cc * 3), w = new Float32Array(cc), seen = new Uint8Array(cc);
      for (var q = 0; q < n; q++) {
        var o = cid[q]; w[o]++;
        NP[o * 3] += P[q * 3]; NP[o * 3 + 1] += P[q * 3 + 1]; NP[o * 3 + 2] += P[q * 3 + 2];
        NC[o * 3] += C[q * 3]; NC[o * 3 + 1] += C[q * 3 + 1]; NC[o * 3 + 2] += C[q * 3 + 2];
        if (keepUV) { if (!seen[o]) { seen[o] = 1; NU[o * 2] = U[q * 2]; NU[o * 2 + 1] = U[q * 2 + 1]; } }
        else { NU[o * 2] += U[q * 2]; NU[o * 2 + 1] += U[q * 2 + 1]; }
      }
      for (var r = 0; r < cc; r++) {
        var k = 1 / w[r]; NP[r * 3] *= k; NP[r * 3 + 1] *= k; NP[r * 3 + 2] *= k; NC[r * 3] *= k; NC[r * 3 + 1] *= k; NC[r * 3 + 2] *= k;
        if (!keepUV) { NU[r * 2] *= k; NU[r * 2 + 1] *= k; }
      }
      var NI = new Uint32Array(keep * 3), NM = new Uint8Array(keep), z = 0;
      for (var t2 = 0; t2 < T3; t2++) {
        var a1 = cid[I[t2 * 3]], b1 = cid[I[t2 * 3 + 1]], d1 = cid[I[t2 * 3 + 2]];
        if (a1 !== b1 && b1 !== d1 && a1 !== d1) { NI[z * 3] = a1; NI[z * 3 + 1] = b1; NI[z * 3 + 2] = d1; NM[z] = Mt[t2]; z++; }
      }
      out = { P: NP, U: NU, C: NC, I: NI, M: NM };
      break;
    }
    return out;
  }

  /** Gabung semua mesh → satu geometri (warna per titik) + material per mesh; diringankan bila terlalu padat. */
  function mergeScene(scene, texture) {
    // Gabungkan SEMUA mesh di GLB (banyak model punya rambut/baju/badan sebagai mesh terpisah).
    // Warna disatukan ke warna per titik; tiap mesh sumber tetap memakai tekstur & materialnya sendiri.
    scene.updateMatrixWorld(true);
    var srcs = []; scene.traverse(function (o) { if (o.isMesh && o.geometry && o.geometry.attributes.position) srcs.push(o); });
    // Hitung dulu ukurannya, lalu isi array bertipe (hemat memori untuk model besar hasil AI)
    var nV = 0, nI = 0, gs = [];
    srcs.forEach(function (m) {
      var g = m.geometry.clone(); g.applyMatrix4(m.matrixWorld); gs.push(g);
      nV += g.attributes.position.count; nI += g.index ? g.index.count : g.attributes.position.count;
    });
    var aP = new Float32Array(nV * 3), aU = new Float32Array(nV * 2), aC = new Float32Array(nV * 3), aI = new Uint32Array(nI);
    var triMat = new Uint8Array(nI / 3), mats = [], col = new T.Color(), vo = 0, io = 0, anyMap = false;
    srcs.forEach(function (m, si) {
      var g = gs[si], n = g.attributes.position.count, base = vo, mm = [].concat(m.material)[0] || {};
      var map = (srcs.length === 1 && texture) || mm.map || null; if (map) anyMap = true;
      var mi = Math.min(mats.length, 255);
      mats.push(new T.MeshStandardMaterial({ map: map, vertexColors: true, color: 0xffffff, roughness: 0.6, metalness: 0,
        transparent: !!mm.transparent, opacity: mm.opacity == null ? 1 : mm.opacity, side: mm.side || T.FrontSide }));
      var pa = g.attributes.position, ua = g.attributes.uv, ca = g.attributes.color;
      var cn = ca && ca.normalized ? (ca.array instanceof Uint8Array ? 255 : ca.array instanceof Uint16Array ? 65535 : 1) : 1;
      if (!ca) { if (map) col.setRGB(1, 1, 1); else if (mm.color) col.copy(mm.color); else col.setRGB(0.87, 0.87, 0.87); }
      for (var i = 0; i < n; i++, vo++) {
        aP[vo * 3] = pa.getX(i); aP[vo * 3 + 1] = pa.getY(i); aP[vo * 3 + 2] = pa.getZ(i);
        if (ua) { aU[vo * 2] = ua.getX(i); aU[vo * 2 + 1] = ua.getY(i); }
        if (ca) { aC[vo * 3] = ca.getX(i) / cn; aC[vo * 3 + 1] = ca.getY(i) / cn; aC[vo * 3 + 2] = ca.getZ(i) / cn; }
        else { aC[vo * 3] = col.r; aC[vo * 3 + 1] = col.g; aC[vo * 3 + 2] = col.b; }
      }
      var ix = g.index ? g.index.array : null, cnt = ix ? ix.length : n;
      for (var k = 0; k < cnt; k++) aI[io + k] = base + (ix ? ix[k] : k);
      triMat.fill(mi, io / 3, (io + cnt) / 3); io += cnt;
      g.dispose();
    });
    gs = null;
    // Model terlalu padat (hasil AI bisa 300-400 ribu segitiga) -> diringankan dengan penggabungan titik
    // dalam kisi 3D supaya HP tidak kehabisan memori. Bentuk & warna tetap, detail halus sedikit berkurang.
    var MAX_TRI = 110000;
    if (aI.length / 3 > MAX_TRI) {
      var red = decimate(aP, aU, aC, aI, triMat, MAX_TRI, anyMap);
      aP = red.P; aU = red.U; aC = red.C; aI = red.I; triMat = red.M;
    }
    var geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(aP, 3));
    geo.setAttribute('uv', new T.BufferAttribute(aU, 2));
    geo.setAttribute('color', new T.BufferAttribute(aC, 3));
    geo.setIndex(new T.BufferAttribute(aI, 1));
    return { geo: geo, mats: mats, triMat: triMat };
  }

  /** Untuk model utuh: ganti isi adegan GLB dengan satu mesh ringan (dipakai mesin yf3d untuk gift online). */
  function lite(scene) {
    var mg = mergeScene(scene, null); smoothNormals(mg.geo);
    var g = mg.geo, M = mg.triMat, order = [];
    if (mg.mats.length > 1) { var byM = {}; for (var t = 0; t < M.length; t++) (byM[M[t]] = byM[M[t]] || []).push(t);
      var I = g.index.array, NI = new Uint32Array(I.length), z = 0;
      Object.keys(byM).forEach(function (k) { var L = byM[k], st = z; L.forEach(function (t) { NI[z++] = I[t * 3]; NI[z++] = I[t * 3 + 1]; NI[z++] = I[t * 3 + 2]; }); g.addGroup(st, z - st, +k); });
      g.setIndex(new T.BufferAttribute(NI, 1)); }
    var grp = new T.Group(); grp.add(new T.Mesh(g, mg.mats.length === 1 ? mg.mats[0] : mg.mats));
    scene.traverse(function (o) { if (o.isMesh && o.geometry) o.geometry.dispose(); });
    return grp;
  }

  /**
   * Kulit lentur (skinning) untuk model tanpa tulang.
   * defs: [{name, parent, pos:Vector3}] (koordinat model), hard(nu,nv,nd) -> nama tulang (pembagian tegas),
   * coord(i) -> [nu,nv,nd] koordinat ternormalisasi titik ke-i. Pembagian tegas "dikaburkan" dengan mengambil
   * contoh di sekitar tiap titik (radius w), jadi titik di dekat sambungan dibagi halus ke dua tulang:
   * kulit melentur, tidak patah seperti potongan kaku.
   */
  function skin(geo, mats, triMat, defs, hard, coord, opt) {
    opt = opt || {};
    var w = opt.blend == null ? 0.03 : opt.blend, n = geo.attributes.position.count;
    var bones = {}, list = [], idx = {};
    defs.forEach(function (d) {
      var b = new T.Bone(); b.name = d.name; b.userData.abs = d.pos.clone(); bones[d.name] = b; idx[d.name] = list.length; list.push(b);
      var par = d.parent ? bones[d.parent] : null;
      if (par) { par.add(b); b.position.copy(d.pos).sub(par.userData.abs); } else b.position.copy(d.pos);
    });
    var SI = new Uint16Array(n * 4), SW = new Float32Array(n * 4), off = [-w, 0, w], cnt = {};
    var col = opt.debugColors ? new Float32Array(n * 3) : null, tmp = new T.Color();
    for (var i = 0; i < n; i++) {
      var c = coord(i), names = [];
      for (var a = 0; a < 3; a++) for (var b2 = 0; b2 < 3; b2++) {
        var nm = hard(c[0] + off[a], c[1] + off[b2], c[2]);
        if (idx[nm] == null) nm = defs[0].name;
        if (!cnt[nm]) { cnt[nm] = 0; names.push(nm); } cnt[nm]++;
      }
      names.sort(function (x, y) { return cnt[y] - cnt[x]; });
      var top = names.slice(0, 4), tot = 0;
      top.forEach(function (k) { tot += cnt[k]; });
      top.forEach(function (k, j) { SI[i * 4 + j] = idx[k]; SW[i * 4 + j] = cnt[k] / tot; });
      if (col) {
        var r = 0, g = 0, bb = 0;
        top.forEach(function (k) { tmp.setHex(opt.debugColors[k] || 0x4da3ff); var f = cnt[k] / tot; r += tmp.r * f; g += tmp.g * f; bb += tmp.b * f; });
        col[i * 3] = r; col[i * 3 + 1] = g; col[i * 3 + 2] = bb;
      }
      names.forEach(function (k) { cnt[k] = 0; });
    }
    var gg = new T.BufferGeometry();
    ['position', 'uv', 'normal', 'color'].forEach(function (k) { if (geo.attributes[k]) gg.setAttribute(k, geo.attributes[k]); });
    if (col) gg.setAttribute('color', new T.BufferAttribute(col, 3));
    gg.setAttribute('skinIndex', new T.Uint16BufferAttribute(SI, 4));
    gg.setAttribute('skinWeight', new T.Float32BufferAttribute(SW, 4));
    // indeks dikelompokkan per material sumber
    var I = geo.index.array, byM = {}, M = triMat;
    for (var t = 0; t < I.length / 3; t++) (byM[M[t]] = byM[M[t]] || []).push(t);
    var NI = new Uint32Array(I.length), z = 0, keys = Object.keys(byM);
    keys.forEach(function (k) { var L = byM[k], st = z; L.forEach(function (tt) { NI[z++] = I[tt * 3]; NI[z++] = I[tt * 3 + 1]; NI[z++] = I[tt * 3 + 2]; }); gg.addGroup(st, z - st, +k); });
    gg.setIndex(new T.BufferAttribute(NI, 1));
    var mm;
    if (col) mm = new T.MeshLambertMaterial({ vertexColors: true, skinning: true });
    else mm = mats.map(function (m0) { var m1 = m0.clone(); m1.skinning = true; return m1; });
    var mesh = new T.SkinnedMesh(gg, col || mm.length > 1 ? mm : mm[0]);
    if (!col && mm.length === 1) gg.clearGroups();
    mesh.frustumCulled = false;
    mesh.add(list[0]); mesh.updateMatrixWorld(true);
    mesh.bind(new T.Skeleton(list));
    return { mesh: mesh, bones: bones, list: list };
  }

  function smoothNormals(geo) {
    var pa = geo.attributes.position.array, ix = geo.index.array, n = pa.length / 3, key = new Map(), grp = new Int32Array(n), cnt = 0;
    for (var i = 0; i < n; i++) {
      var k = (Math.round(pa[i * 3] * 1e4) * 73856093) ^ (Math.round(pa[i * 3 + 1] * 1e4) * 19349663) ^ (Math.round(pa[i * 3 + 2] * 1e4) * 83492791);
      var g = key.get(k); if (g === undefined) { g = cnt++; key.set(k, g); } grp[i] = g;
    }
    var A = new Float32Array(cnt * 3), v1 = new T.Vector3(), v2 = new T.Vector3(), v3 = new T.Vector3(), cb = new T.Vector3(), ab = new T.Vector3();
    for (var t = 0; t < ix.length; t += 3) {
      var a = ix[t], b = ix[t + 1], c = ix[t + 2];
      v1.fromArray(pa, a * 3); v2.fromArray(pa, b * 3); v3.fromArray(pa, c * 3);
      cb.subVectors(v3, v2); ab.subVectors(v1, v2); cb.cross(ab);
      for (var q = 0; q < 3; q++) { var gi = grp[ix[t + q]] * 3; A[gi] += cb.x; A[gi + 1] += cb.y; A[gi + 2] += cb.z; }
    }
    var N = new Float32Array(n * 3);
    for (var j = 0; j < n; j++) {
      var o = grp[j] * 3, x = A[o], y = A[o + 1], z = A[o + 2], l = Math.hypot(x, y, z) || 1;
      N[j * 3] = x / l; N[j * 3 + 1] = y / l; N[j * 3 + 2] = z / l;
    }
    geo.setAttribute('normal', new T.BufferAttribute(N, 3));
  }

  /**
   * Segitiga yang menyambungkan lengan dengan bagian lain JAUH dari bahu (mis. tangan yang menempel ke paha
   * pada model satu mesh) dilepas, supaya saat lengan diangkat tidak muncul "tali" panjang yang melar.
   * Sambungan di bahu tetap utuh (di sana kulit memang harus melentur).
   */
  function cutArmSeams(g, list, C, nxy) {
    var SI = g.attributes.skinIndex.array, SW = g.attributes.skinWeight.array, ix = g.index.array, R = C.capRef, k = R.aspect, chain = {};
    list.forEach(function (b, i) { chain[i] = /L$/.test(b.name) && /^(arm|fore)/.test(b.name) ? -1 : /R$/.test(b.name) && /^(arm|fore)/.test(b.name) ? 1 : 0; });
    var seg = {}; R.segs.forEach(function (S) { seg[S[0]] = S; });
    var n0 = g.attributes.position.count, dup = new Map(), extra = []; // [asal, tulang badan]
    for (var t = 0; t < ix.length; t += 3) {
      var cs = [chain[SI[ix[t] * 4]], chain[SI[ix[t + 1] * 4]], chain[SI[ix[t + 2] * 4]]];
      if (cs[0] === cs[1] && cs[1] === cs[2]) continue;
      var side = cs[0] || cs[1] || cs[2], S = seg[side]; if (!S) continue;
      var u = 0, v = 0; for (var q = 0; q < 3; q++) { var p = nxy(ix[t + q]); u += p[0] / 3; v += p[1] / 3; }
      var dx = (u - S[1]) * k, dy = v - S[2], L = Math.hypot((S[3] - S[1]) * k, S[4] - S[2]);
      if (Math.hypot(dx, dy) <= L * 0.22) continue;
      // segitiga ini milik badan seluruhnya: titik lengannya diganti salinan yang ikut badan
      // (permukaan tetap utuh saat diam; saat lengan bergerak, tangan lepas tanpa tali / lubang)
      var bodyBone = -1; for (var q2 = 0; q2 < 3; q2++) if (!cs[q2]) { bodyBone = SI[ix[t + q2] * 4]; break; }
      if (bodyBone < 0) continue;
      for (var q3 = 0; q3 < 3; q3++) {
        if (!cs[q3]) continue;
        var vi = ix[t + q3], key = vi * 64 + bodyBone, nv = dup.get(key);
        if (nv === undefined) { nv = n0 + extra.length; extra.push([vi, bodyBone]); dup.set(key, nv); }
        ix[t + q3] = nv;
      }
    }
    if (!extra.length) return;
    var n1 = n0 + extra.length;
    if (n1 > 65535 && !(ix instanceof Uint32Array)) { var big = new Uint32Array(ix); g.setIndex(new T.BufferAttribute(big, 1)); ix = big; }
    Object.keys(g.attributes).forEach(function (name) {
      var at = g.attributes[name], is = at.itemSize, arr = new at.array.constructor(n1 * is);
      arr.set(at.array.subarray(0, n0 * is));
      extra.forEach(function (e, j) {
        var dst = (n0 + j) * is;
        if (name === 'skinIndex') { arr[dst] = e[1]; for (var c = 1; c < is; c++) arr[dst + c] = 0; }
        else if (name === 'skinWeight') { arr[dst] = 1; for (var c2 = 1; c2 < is; c2++) arr[dst + c2] = 0; }
        else for (var c3 = 0; c3 < is; c3++) arr[dst + c3] = at.array[e[0] * is + c3];
      });
      g.setAttribute(name, new T.BufferAttribute(arr, is, at.normalized));
    });
    g.index.needsUpdate = true;
  }

  /**
   * Lengan kapsul: tentukan titik mana yang BENAR-BENAR bagian lengan.
   * Kapsul 2D (dilihat dari depan) juga menyentuh paha, tas, tali, ujung baju di dekat tangan; dulu ikut
   * terseret saat lengan diangkat -> "tali wayang". Sekarang titik di zona lengan hanya diterima bila:
   *  - potongan mesh-nya sebagian besar (>= 60%) memang di zona lengan (mis. tangan/sarung tangan terpisah), atau
   *  - menyambung lewat permukaan mesh (tanpa keluar zona) ke daerah tangan / inti lengan.
   * Hasil: Int8Array per titik: -1 lengan kiri, 1 lengan kanan, 0 bukan lengan.
   */
  function armMask(geo, n, nxy, C) {
    var pa = geo.attributes.position.array, ix = geo.index.array, R = C.capRef, k = R.aspect, cap = R.cap;
    // titik di posisi sama (sambungan tekstur) disatukan
    var key = new Map(), wid = new Int32Array(n), nw = 0;
    for (var i = 0; i < n; i++) {
      var h = Math.round(pa[i * 3] * 1e4) + ',' + Math.round(pa[i * 3 + 1] * 1e4) + ',' + Math.round(pa[i * 3 + 2] * 1e4);
      var g = key.get(h); if (g === undefined) { g = nw++; key.set(h, g); } wid[i] = g;
    }
    key = null;
    // tetangga (CSR) + komponen (union-find)
    var deg = new Int32Array(nw + 1), T3 = ix.length / 3, par = new Int32Array(nw);
    for (var q = 0; q < nw; q++) par[q] = q;
    function f(x) { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; }
    for (var t = 0; t < T3; t++) {
      var a = wid[ix[t * 3]], b = wid[ix[t * 3 + 1]], c = wid[ix[t * 3 + 2]];
      deg[a] += 2; deg[b] += 2; deg[c] += 2;
      var ra = f(a), rb = f(b), rc = f(c); if (ra !== rb) par[ra] = rb; rb = f(b); if (rc !== rb) par[rc] = rb;
    }
    var st = new Int32Array(nw + 1); for (var j = 0; j < nw; j++) st[j + 1] = st[j] + deg[j];
    var adj = new Int32Array(st[nw]), fill = st.slice(0, nw);
    for (var t2 = 0; t2 < T3; t2++) {
      var A = wid[ix[t2 * 3]], B = wid[ix[t2 * 3 + 1]], D = wid[ix[t2 * 3 + 2]];
      adj[fill[A]++] = B; adj[fill[A]++] = D; adj[fill[B]++] = A; adj[fill[B]++] = D; adj[fill[D]++] = A; adj[fill[D]++] = B;
    }
    // zona & sisi tiap titik gabungan
    var zone = new Int8Array(nw), wu = new Float32Array(nw), wv = new Float32Array(nw), wz = new Float32Array(nw), Hh = C.capRef.H || 1;
    var na = geo.attributes.normal ? geo.attributes.normal.array : null, wnx = new Float32Array(nw), wny = new Float32Array(nw);
    for (var i2 = 0; i2 < n; i2++) { var c2 = nxy(i2); wu[wid[i2]] = c2[0]; wv[wid[i2]] = c2[1]; wz[wid[i2]] = -pa[i2 * 3 + 2] / Hh; if (na) { wnx[wid[i2]] = na[i2 * 3]; wny[wid[i2]] = -na[i2 * 3 + 1]; } }
    var compN = new Map(), compIn = new Map();
    for (var w = 0; w < nw; w++) {
      zone[w] = wv[w] >= C.headBottom ? C.arm(wu[w], wv[w]) : 0;
      var r = f(w); compN.set(r, (compN.get(r) || 0) + 1);
      if (zone[w]) { var kk = r + (zone[w] < 0 ? ':L' : ':R'); compIn.set(kk, (compIn.get(kk) || 0) + 1); }
    }
    var ok = new Int8Array(nw), queue = new Int32Array(nw), qh = 0, qt = 0, wholeC = new Map();
    R.segs.forEach(function (S) {
      var side = S[0], hx = S[3] * k, hy = S[4], tag = side < 0 ? ':L' : ':R', hasHand = new Set(), near = new Uint8Array(nw);
      // garis lengan 3D per potongan sepanjang lengan: kedalaman (z) & tebal diukur dari sisi LUAR lengan
      // (yang pasti lengan, bukan badan/tas), jadi lengan baju longgar ikut utuh tetapi tas punggung,
      // kerudung di dada dan sisi badan tidak
      var ax = S[1] * k, ay = S[2], ddx = hx - ax, ddy = hy - ay, L2d = ddx * ddx + ddy * ddy || 1e-9, Ld = Math.sqrt(L2d);
      var onx = -ddy / Ld, ony = ddx / Ld; if (onx * (ax - 0.5 * k) < 0) { onx = -onx; ony = -ony; } // arah keluar badan
      var NB = 10, bz = [], br = [];
      for (var b0 = 0; b0 < NB; b0++) { bz.push([]); br.push([]); }
      function tOf(w) { return ((wu[w] * k - ax) * ddx + (wv[w] - ay) * ddy) / L2d; }
      for (var w0 = 0; w0 < nw; w0++) {
        var z0 = zone[w0]; if (!z0 || (z0 < 0 ? -1 : 1) !== side) continue;
        var t0 = tOf(w0); if (t0 < 0) continue;
        var tc = Math.min(1, t0), ex = wu[w0] * k - (ax + ddx * tc), ey = wv[w0] - (ay + ddy * tc), out = ex * onx + ey * ony;
        if (out <= 0 && t0 <= 1) continue; // sisi dalam: bisa badan
        var bi = Math.min(NB - 1, Math.floor(tc * NB));
        bz[bi].push(wz[w0]); br[bi].push(w0);
      }
      function pct(a, f, d) { if (a.length < 5) return d; a.sort(function (p, q) { return p - q; }); return a[Math.min(a.length - 1, Math.floor(a.length * f))]; }
      var AZ = [], AR = [];
      for (var b1 = 0; b1 < NB; b1++) {
        var zlo = pct(bz[b1], 0.05, null), zhi = pct(bz[b1], 0.95, null);
        AZ.push(zlo == null ? null : (zlo + zhi) / 2);
        if (zlo == null) { AR.push(null); continue; }
        var ds = br[b1].map(function (w3) {
          var t3 = Math.max(0, Math.min(1, tOf(w3)));
          return Math.hypot(wu[w3] * k - (ax + ddx * t3), wv[w3] - (ay + ddy * t3), wz[w3] - AZ[b1]);
        });
        AR.push(pct(ds, 0.9, null));
      }
      for (var b2 = 0; b2 < NB; b2++) { // isi potongan kosong dari tetangga
        if (AZ[b2] == null) { for (var o = 1; o < NB; o++) { var c3 = AZ[b2 - o] != null ? b2 - o : AZ[b2 + o] != null ? b2 + o : -1; if (c3 >= 0) { AZ[b2] = AZ[c3]; AR[b2] = AR[c3]; break; } } }
        if (AZ[b2] == null) { AZ[b2] = 0; AR[b2] = cap; }
      }
      function far3(w) {
        var t = tOf(w), tc = Math.max(0, Math.min(1, t)), bi = Math.min(NB - 1, Math.floor(tc * NB));
        var ex = wu[w] * k - (ax + ddx * tc), ey = wv[w] - (ay + ddy * tc), ez = wz[w] - AZ[bi];
        var r = Math.max(AR[bi], cap * 0.6), d = Math.hypot(ex, ey, ez);
        if (d > r * (t > 0.8 ? 1.6 : 1.25)) return true; // jauh di depan/belakang: tas, kerudung
        // sisi dalam (ke arah badan) yang permukaannya menghadap KELUAR = sisi badan di bawah ketiak, bukan lengan
        var side2 = ex * onx + ey * ony;
        if (na && t > 0.12 && t < 0.95 && side2 < -r * 0.35 && (wnx[w] * onx + wny[w] * ony) > 0.35) return true;
        return false;
      }
      for (var w1 = 0; w1 < nw; w1++) {
        var z1 = zone[w1]; if (!z1 || (z1 < 0 ? -1 : 1) !== side) continue;
        var dx = wu[w1] * k - hx, dy = wv[w1] - hy;
        if (Math.sqrt(dx * dx + dy * dy) < cap * 0.6) { near[w1] = 1; hasHand.add(f(w1)); }
      }
      for (var w2 = 0; w2 < nw; w2++) {
        var z = zone[w2]; if (!z || (z < 0 ? -1 : 1) !== side) continue;
        var r2 = f(w2), frac = (compIn.get(r2 + tag) || 0) / compN.get(r2);
        // benih: potongan yang memang lengan (>=60% di zona), daerah tangan, atau inti lengan pada mesh
        // yang juga memuat tangan (model satu mesh). Tas/tali/badan yang hanya "kebetulan menimpa" tidak.
        // mesh menyatu (hasil AI): di ketinggian kaki, bagian yang lebih ke dalam dari sisi dalam tangan = paha/pinggul
        if (frac < 0.6 && wv[w2] > C.legTop && Math.abs(wu[w2] - 0.5) * k < Math.abs(S[3] - 0.5) * k - cap * 0.6) continue;
        if (frac < 0.6 && far3(w2)) continue;
        if (frac >= 0.6 || near[w2] || (z === side && hasHand.has(r2))) { ok[w2] = side; queue[qt++] = w2; }
        // potongan lengan terpisah (lengan baju, sarung tangan): SELURUHNYA ikut lengan, termasuk ujungnya
        // yang sedikit keluar zona -> tidak ada "sayap" kain yang melar ke badan
        if (frac >= 0.6) wholeC.set(r2, side);
      }
      // sebar lewat permukaan mesh, tetap di dalam zona lengan sisi ini
      while (qh < qt) {
        var u = queue[qh++];
        for (var e = st[u]; e < st[u + 1]; e++) {
          var v = adj[e]; if (ok[v]) continue;
          var zv = zone[v]; if (!zv || (zv < 0 ? -1 : 1) !== side) continue;
          if (wv[v] > C.legTop && Math.abs(wu[v] - 0.5) * k < Math.abs(S[3] - 0.5) * k - cap * 0.6) continue;
          if (far3(v)) continue;
          ok[v] = side; queue[qt++] = v;
        }
      }
      qh = qt = 0;
      // rapikan pulau kecil: titik yang hampir semua tetangganya lengan ikut lengan, dan sebaliknya
      // (mencegah "benang" tipis yang melar dari lengan ke badan)
      for (var pass = 0; pass < 3; pass++) {
        var flip = [];
        for (var w4 = 0; w4 < nw; w4++) {
          var z4 = zone[w4]; if (!z4 || (z4 < 0 ? -1 : 1) !== side) continue;
          var tot = 0, yes = 0;
          for (var e4 = st[w4]; e4 < st[w4 + 1]; e4++) { tot++; if (ok[adj[e4]] === side) yes++; }
          if (!tot) continue;
          var fr = yes / tot;
          if (ok[w4] !== side && fr >= 0.6) flip.push(w4, side);
          else if (ok[w4] === side && fr <= 0.25 && !near[w4]) flip.push(w4, 0);
        }
        for (var f4 = 0; f4 < flip.length; f4 += 2) ok[flip[f4]] = flip[f4 + 1];
        if (!flip.length) break;
      }
    });
    var out = new Int8Array(n);
    for (var i3 = 0; i3 < n; i3++) { var wc = wholeC.get(f(wid[i3])); out[i3] = wc ? wc * 3 : ok[wid[i3]]; }
    return out;
  }

  // Gerakan yang dikirim untuk karakter lain dipetakan ke gerakan robot
  var ALIAS = { run: 'walk', hug: 'love', shy: 'nod', rose: 'love', selfie: 'wave', thumb: 'nod', pout: 'sad', look: 'idle', trot: 'walk' };

  function build(scene, texture, presetName) {
    var C = typeof presetName === 'object' && presetName ? fromData(presetName) : (PRESETS[presetName] || PRESETS.robot);
    var mg = mergeScene(scene, texture), geo = mg.geo, mats = mg.mats, triMat = mg.triMat;
    smoothNormals(geo);
    var mat = mats.length === 1 ? mats[0] : mats;
    geo.computeBoundingBox();
    var mn = geo.boundingBox.min, mx = geo.boundingBox.max, Wd = mx.x - mn.x, Hd = mx.y - mn.y;
    if (C.capRef) { C.capRef.aspect = Wd / Hd; C.capRef.H = Hd; }
    function P(nx, ny) { return new T.Vector3(mn.x + nx * Wd, mx.y - ny * Hd, 0); }

    // ---- kulit lentur: tulang di tiap sendi (+ siku & lutut otomatis) ----
    var pos = geo.attributes.position.array, nV = pos.length / 3;
    function nxy(i) { return [(pos[i * 3] - mn.x) / Wd, (mx.y - pos[i * 3 + 1]) / Hd, i]; }
    var JO = {};
    Object.keys(C.joints).forEach(function (k) { JO[k] = P(C.joints[k][0], C.joints[k][1]); });
    var armOK = C.capRef && C.capRef.segs ? armMask(geo, nV, nxy, C) : null;
    var segOf = {}; if (armOK) C.capRef.segs.forEach(function (S) { segOf[S[0]] = S.slice(0, 5).concat([C.capRef.aspect]); });
    function armAt(nx, ny, i) {
      if (armOK && i != null && (armOK[i] === 3 || armOK[i] === -3)) return armOK[i] / 3; // potongan lengan utuh
      if (armOK && i != null && (armOK[i] === 1 || armOK[i] === -1)) {
        // titik lengan yang sudah pasti: tetap lengan sampai pangkal bahu (lentur hanya di bahu),
        // jadi tepi lengan baju tidak setengah-tertarik jadi "benang"
        var S = segOf[armOK[i]];
        if (S && ((nx - S[1]) * S[5] * (S[3] - S[1]) * S[5] + (ny - S[2]) * (S[4] - S[2])) >= 0) return armOK[i];
      }
      var a = C.arm(nx, ny);
      if (!a) return 0;
      var s = a < 0 ? -1 : 1;
      if (armOK && i != null && armOK[i] !== s) return 0; // titik ini bukan bagian lengan (paha, tas, tali...)
      return s;
    }
    // ujung lengan (untuk siku) & ujung kaki (untuk lutut)
    var armEnd = { L: C.headBottom, R: C.headBottom };
    for (var i0 = 0; i0 < nV; i0++) { var q = nxy(i0), ar = q[1] >= C.headBottom ? armAt(q[0], q[1], i0) : 0; if (ar < 0 && q[1] > armEnd.L) armEnd.L = q[1]; if (ar > 0 && q[1] > armEnd.R) armEnd.R = q[1]; }
    var longArm = Math.max(armEnd.L - C.joints.armL[1], armEnd.R - C.joints.armR[1]) > 0.28;
    var elbowV = { L: (C.joints.armL[1] + armEnd.L) / 2, R: (C.joints.armR[1] + armEnd.R) / 2 }, elbowX = { L: 0, R: 0 }, ec = { L: 0, R: 0 };
    for (var i1 = 0; i1 < nV; i1++) {
      var q1 = nxy(i1); if (q1[1] < C.headBottom) continue; var a1 = armAt(q1[0], q1[1], i1);
      if (a1 < 0 && Math.abs(q1[1] - elbowV.L) < 0.03) { elbowX.L += q1[0]; ec.L++; }
      if (a1 > 0 && Math.abs(q1[1] - elbowV.R) < 0.03) { elbowX.R += q1[0]; ec.R++; }
    }
    elbowX.L = ec.L ? elbowX.L / ec.L : C.joints.armL[0]; elbowX.R = ec.R ? elbowX.R / ec.R : C.joints.armR[0];
    var kneeV = C.legTop + (1 - C.legTop) * 0.5;
    function hard(nx, ny, vi) {
      if (ny < C.headBottom) return 'head';
      var arm = armAt(nx, ny, vi);
      if (arm < 0) return ny > elbowV.L ? 'foreL' : 'armL';
      if (arm > 0) return ny > elbowV.R ? 'foreR' : 'armR';
      if (ny > C.legTop) return nx < 0.5 ? (ny > kneeV ? 'shinL' : 'legL') : (ny > kneeV ? 'shinR' : 'legR');
      return 'torso';
    }
    var zc = (mn.z + mx.z) / 2;
    function at(u, v) { var p = P(u, v); p.z = zc; return p; }
    var defs = [
      { name: 'base', parent: null, pos: new T.Vector3(0, 0, 0) },
      { name: 'torso', parent: 'base', pos: JO.torso },
      { name: 'head', parent: 'torso', pos: JO.head },
      { name: 'armL', parent: 'torso', pos: JO.armL }, { name: 'foreL', parent: 'armL', pos: at(elbowX.L, elbowV.L) },
      { name: 'armR', parent: 'torso', pos: JO.armR }, { name: 'foreR', parent: 'armR', pos: at(elbowX.R, elbowV.R) },
      { name: 'legL', parent: 'base', pos: JO.legL }, { name: 'shinL', parent: 'legL', pos: at(C.joints.legL[0], kneeV) },
      { name: 'legR', parent: 'base', pos: JO.legR }, { name: 'shinR', parent: 'legR', pos: at(C.joints.legR[0], kneeV) }
    ];
    var debug = global.YFParted && global.YFParted.debugColors;
    var sk = skin(geo, mats, triMat, defs, hard, nxy, { blend: C.blend == null ? 0.03 : C.blend, debugColors: debug ? { head: 0xff5c8a, torso: 0x4da3ff, armL: 0xffc83d, foreL: 0xffc83d, armR: 0x39d98a, foreR: 0x39d98a, legL: 0xb266ff, shinL: 0xb266ff, legR: 0xff8a3d, shinR: 0xff8a3d, base: 0x4da3ff } : null });
    if (armOK) cutArmSeams(sk.mesh.geometry, sk.list, C, nxy);
    var root = new T.Group(), body = new T.Group(); root.add(body); body.add(sk.mesh);
    var G = sk.bones;
    JO.base = new T.Vector3();

    // ---- mata, lampu dada, antena, api roket ----
    var full = new T.Mesh(geo, mat), rc = new T.Raycaster();
    full.updateMatrixWorld();
    function hit(nx, ny) {
      var o = P(nx, ny); o.z = mx.z + 1; rc.set(o, new T.Vector3(0, 0, -1));
      var h = rc.intersectObject(full, false)[0];
      if (h) return h.point;
      o.z = mx.z; return o;
    }
    var darkM = eyeMat(null);
    var happyM = eyeMat(function (g) { neon(g, 16); g.beginPath(); g.arc(64, 92, 40, Math.PI * 1.15, Math.PI * 1.85); g.stroke(); });
    var sadM = eyeMat(function (g) {
      neon(g, 14); g.beginPath(); g.arc(64, 40, 38, Math.PI * 0.2, Math.PI * 0.8); g.stroke();
      g.fillStyle = '#7fdcff'; g.beginPath(); g.ellipse(86, 100, 8, 13, 0, 0, 7); g.fill();
    });
    var shockM = eyeMat(function (g) { neon(g, 12); g.beginPath(); g.arc(64, 64, 38, 0, 7); g.stroke(); g.fillStyle = '#bff0ff'; g.beginPath(); g.arc(64, 64, 10, 0, 7); g.fill(); });
    var eyes = C.eyes.map(function (e) {
      var pl = new T.Mesh(new T.PlaneGeometry(Wd * C.eyeSize[0], Hd * C.eyeSize[1]), darkM);
      pl.position.copy(hit(e[0], e[1])).sub(JO.head); pl.position.z += 0.03;
      G.head.add(pl); pl.visible = false; return pl;
    });
    var chest = glowSprite('rgba(80,190,255,.9)');
    if (C.chest) { chest.position.copy(hit(C.chest[0], C.chest[1])).sub(JO.torso); chest.position.z += 0.02; G.torso.add(chest); }
    var ant = glowSprite('rgba(255,170,80,.9)');
    if (C.antenna) { var ap = P(C.antenna[0], C.antenna[1]); ap.z = (mn.z + mx.z) / 2; ant.position.copy(ap).sub(JO.head); G.head.add(ant); }
    var flames = ['legL', 'legR'].map(function (k, i) {
      var f = glowSprite('rgba(255,140,40,.95)'), fp = P(C.feet[i][0], C.feet[i][1]); fp.z = (mn.z + mx.z) / 2;
      f.position.copy(fp).sub(JO[k]); f.visible = false; G[k].add(f); return f;
    });

    // ---- efek melayang (hati, not, zzz, ...) ----
    var fx = [];
    function emit(kind, n) {
      var e = { heart: '💗', note: '♪', z: '💤', star: '✨', drop: '💧', clap: '👏', ask: '❓', laugh: '😂', kiss: '😘', angry: '💢', party: '🎉' }[kind] || kind;
      for (var i = 0; i < (n || 1); i++) {
        var s = textSprite(e); s.position.set((Math.random() - 0.5) * Wd * 0.8, Hd * (0.75 + Math.random() * 0.2) + mn.y, (mn.z + mx.z) / 2 + 0.3);
        s.scale.set(Wd * 0.18, Wd * 0.18, 1); s.userData = { t: 0, d: i * 0.12, vx: (Math.random() - 0.5) * 0.3 };
        root.add(s); fx.push(s);
      }
    }

    var blinkAt = 1.5, lastFx = 0;
    function update(t, dt, act, at) {
      var a = ALIAS[act] || act;
      ['head', 'armL', 'armR', 'legL', 'legR', 'torso', 'foreL', 'foreR', 'shinL', 'shinR'].forEach(function (k) { G[k].rotation.set(0, 0, 0); });
      body.position.set(0, 0, 0); body.rotation.set(0, 0, 0);
      var br = Math.sin(t * 2.2); body.scale.set(1, 1 + br * 0.008, 1);
      var eye = 'open';
      G.armL.rotation.z = -0.05; G.armR.rotation.z = 0.05;
      if (a === 'idle') { G.head.rotation.y = Math.sin(t * 0.8) * 0.35; G.head.rotation.z = Math.sin(t * 0.6) * 0.06; G.armL.rotation.x = Math.sin(t * 1.1) * 0.06; G.armR.rotation.x = -Math.sin(t * 1.1) * 0.06; }
      if (a === 'wave') { G.armR.rotation.z = 2.0 + Math.sin(t * 9) * 0.32; G.armR.rotation.x = -0.3; G.head.rotation.z = 0.12; body.rotation.z = 0.05; eye = 'happy'; }
      if (a === 'nod') { G.head.rotation.x = Math.abs(Math.sin(t * 7)) * 0.28; eye = 'happy'; }
      if (a === 'walk') { var w = Math.sin(t * 7); G.legL.rotation.x = w * 0.55; G.legR.rotation.x = -w * 0.55; G.armL.rotation.x = -w * 0.5; G.armR.rotation.x = w * 0.5; body.position.y = Math.abs(Math.cos(t * 7)) * 0.04; }
      if (a === 'dance') {
        var d = Math.sin(t * 6); body.rotation.z = d * 0.12; body.position.y = Math.abs(d) * 0.06; G.head.rotation.z = -d * 0.2;
        G.armL.rotation.z = -1.95 + Math.sin(t * 6) * 0.35; G.armR.rotation.z = 1.95 + Math.sin(t * 6 + 1) * 0.35; G.armL.rotation.x = G.armR.rotation.x = -0.25;
        G.legL.rotation.z = Math.max(0, d) * 0.25; G.legR.rotation.z = Math.min(0, d) * 0.25; body.rotation.y = Math.sin(t * 2) * 0.3; eye = 'happy';
        if (t - lastFx > 0.6) { lastFx = t; emit('note', 1); }
      }
      if (a === 'jump') {
        var p = (at % 1.3) / 1.3, h = p < 0.15 ? -0.06 * (p / 0.15) : p < 0.75 ? Math.sin((p - 0.15) / 0.6 * Math.PI) * 0.6 : 0;
        body.position.y = Math.max(h, -0.06);
        if (h > 0.05) { G.armL.rotation.z = -1.9; G.armR.rotation.z = 1.9; G.legL.rotation.x = 0.3; G.legR.rotation.x = -0.2; eye = 'happy'; }
      }
      if (a === 'love') { G.armL.rotation.x = G.armR.rotation.x = -1.3; G.armL.rotation.z = 0.35; G.armR.rotation.z = -0.35; G.head.rotation.z = Math.sin(t * 3) * 0.12; body.rotation.x = 0.05; eye = 'happy'; if (t - lastFx > 0.7) { lastFx = t; emit('heart', 1); } }
      if (a === 'sleep') { G.head.rotation.x = 0.35; G.head.rotation.z = 0.2; body.position.y = Math.sin(t * 1.3) * 0.01; G.armL.rotation.z = 0.05; G.armR.rotation.z = -0.05; eye = 'closed'; if (t - lastFx > 1.1) { lastFx = t; emit('z', 1); } }
      if (a === 'clap') { var c2 = Math.abs(Math.sin(t * 9)); G.armL.rotation.x = G.armR.rotation.x = -1.3; G.armL.rotation.z = 0.45 - c2 * 0.35; G.armR.rotation.z = -0.45 + c2 * 0.35; body.position.y = c2 * 0.015; eye = 'happy'; if (t - lastFx > 0.5) { lastFx = t; emit('clap', 1); } }
      if (a === 'salute') { var up = Math.min(1, at / 0.35); G.armR.rotation.x = -2.35 * up; G.armR.rotation.z = 0.55 * up; G.armR.rotation.y = -1.1 * up; G.head.rotation.z = 0.08; }
      if (a === 'shock') {
        var k2 = Math.min(1, at / 0.18); body.position.z = -0.12 * k2; body.position.y = 0.06 * Math.max(0, 1 - at * 2); body.rotation.x = -0.08 * k2;
        body.position.x = at < 0.8 ? Math.sin(t * 40) * 0.012 : 0;
        G.armL.rotation.z = -1.1 * k2; G.armR.rotation.z = 1.1 * k2; G.armL.rotation.x = G.armR.rotation.x = -0.4 * k2; eye = 'shock';
      }
      if (a === 'sad') { G.head.rotation.x = 0.42; G.head.rotation.z = -0.1; body.rotation.x = 0.08; G.armL.rotation.z = 0.12; G.armR.rotation.z = -0.12; G.armL.rotation.x = G.armR.rotation.x = -0.15; eye = 'sad'; if (t - lastFx > 1.4) { lastFx = t; emit('drop', 1); } }
      if (a === 'fly') {
        var lift = Math.min(1, at / 1.2) * (at > 4.2 ? Math.max(0, (5 - at) / 0.8) : 1);
        body.position.y = lift * 0.26 + Math.sin(t * 3) * 0.03 * lift; body.rotation.x = -0.12 * lift;
        G.armR.rotation.x = -2.5 * lift; G.armR.rotation.z = 0.25 * lift; G.armL.rotation.z = -0.35 * lift; G.armL.rotation.x = 0.25 * lift;
        G.legL.rotation.x = 0.25 * lift; G.legR.rotation.x = 0.1 * lift; if (lift > 0.3) eye = 'happy';
      }
      if (a === 'robo') {
        var step = Math.floor(t * 4) % 4, dir = step % 2 ? 1 : -1;
        G.head.rotation.y = dir * 0.3; body.position.y = (step % 2) * 0.03; body.rotation.y = dir * 0.2;
        G.armL.rotation.z = step === 0 ? -1.57 : step === 2 ? -0.6 : -0.15; G.armR.rotation.z = step === 1 ? 1.57 : step === 3 ? 0.6 : 0.15;
        G.armL.rotation.x = step === 2 ? -1.2 : 0; G.armR.rotation.x = step === 3 ? -1.2 : 0;
        G.legL.rotation.z = step === 0 ? 0.15 : 0; G.legR.rotation.z = step === 1 ? -0.15 : 0;
        if (t - lastFx > 0.5) { lastFx = t; emit('note', 1); }
      }
      // ---- efek baru ----
      if (a === 'spin') { body.rotation.y = Math.min(1, at / 1.6) * Math.PI * 2; G.armL.rotation.z = -1.3; G.armR.rotation.z = 1.3; body.position.y = Math.sin(Math.min(1, at / 1.6) * Math.PI) * 0.08; eye = 'happy'; }
      if (a === 'bow') { var bw = Math.sin(Math.min(1, at / 2.4) * Math.PI); G.torso.rotation.x = 0.55 * bw; G.head.rotation.x = 0.25 * bw; G.armL.rotation.x = G.armR.rotation.x = 0.25 * bw; eye = bw > 0.3 ? 'happy' : eye; }
      if (a === 'cheer') {
        var ch = Math.abs(Math.sin(t * 7)); body.position.y = ch * 0.1; G.armL.rotation.z = -2.6 + ch * 0.3; G.armR.rotation.z = 2.6 - ch * 0.3;
        G.legL.rotation.z = ch * 0.15; G.legR.rotation.z = -ch * 0.15; eye = 'happy'; if (t - lastFx > 0.45) { lastFx = t; emit('party', 1); }
      }
      if (a === 'think') { G.armR.rotation.x = -2.0; G.armR.rotation.z = -0.35; G.head.rotation.z = 0.18; G.head.rotation.x = Math.sin(t * 1.5) * 0.06; G.armL.rotation.x = -0.9; G.armL.rotation.z = 0.6; if (t - lastFx > 1) { lastFx = t; emit('ask', 1); } }
      if (a === 'laugh') { var lg = Math.sin(t * 22); body.position.y = Math.abs(lg) * 0.025; G.head.rotation.x = -0.15 + lg * 0.05; G.torso.rotation.x = -0.06; G.armL.rotation.x = G.armR.rotation.x = -0.9; G.armL.rotation.z = 0.5; G.armR.rotation.z = -0.5; eye = 'happy'; if (t - lastFx > 0.7) { lastFx = t; emit('laugh', 1); } }
      if (a === 'kiss') { var kp = Math.min(1, at / 0.5); G.armR.rotation.x = -2.2 * (at < 1.1 ? kp : Math.max(0, 1 - (at - 1.1) * 3)); G.armR.rotation.z = -0.3; G.head.rotation.z = -0.1; eye = 'happy'; if (at > 1.1 && t - lastFx > 2) { lastFx = t; emit('kiss', 3); } }
      if (a === 'angry') { G.armL.rotation.x = G.armR.rotation.x = -0.5; G.armL.rotation.z = 0.9; G.armR.rotation.z = -0.9; G.head.rotation.y = Math.sin(t * 2) * 0.4; body.position.x = Math.sin(t * 30) * 0.006; eye = 'sad'; if (t - lastFx > 0.8) { lastFx = t; emit('angry', 1); } }
      if (a === 'star') { var sp = Math.min(1, at / 0.4); G.armL.rotation.z = -2.2 * sp; G.armR.rotation.z = 2.2 * sp; G.legL.rotation.z = 0.25 * sp; G.legR.rotation.z = -0.25 * sp; body.position.y = 0.05 * sp; eye = 'happy'; if (t - lastFx > 0.3) { lastFx = t; emit('star', 2); } }
      // siku & lutut mengikuti lengan/kaki: lutut menekuk ke belakang, lengan atas yang terangkat membuat lengan bawah ikut melengkung
      G.shinL.rotation.x = Math.abs(G.legL.rotation.x) * 0.75; G.shinR.rotation.x = Math.abs(G.legR.rotation.x) * 0.75;
      G.foreL.rotation.z = G.armL.rotation.z * 0.18; G.foreR.rotation.z = G.armR.rotation.z * 0.18;
      G.foreL.rotation.x = Math.min(0, G.armL.rotation.x) * 0.25; G.foreR.rotation.x = Math.min(0, G.armR.rotation.x) * 0.25;
      // lengan panjang (proporsi manusia): gerakan ke depan memakai siku, jadi tangan ke dagu/dada
      // tidak menembus wajah atau terlalu jauh ke depan
      if (longArm) ['L', 'R'].forEach(function (s) {
        var A = G['arm' + s], Fo = G['fore' + s], x = A.rotation.x;
        if (x < -0.4) { var k2 = Math.min(1, (-x - 0.4) / 0.5); A.rotation.x = x * (1 - 0.45 * k2); Fo.rotation.x = x * (0.25 + 0.6 * k2); }
      });
      flames.forEach(function (f) {
        var on = a === 'fly' && body.position.y > 0.05; f.visible = on;
        if (on) { var fl = 0.8 + Math.random() * 0.35; f.scale.set(Wd * 0.16 * fl, Wd * 0.3 * fl, 1); }
      });
      var blink = t > blinkAt && t < blinkAt + 0.14; if (t > blinkAt + 0.14) blinkAt = t + 2 + Math.random() * 3;
      eyes.forEach(function (e) {
        if (eye === 'happy') { e.visible = true; e.material = happyM; }
        else if (eye === 'sad') { e.visible = true; e.material = sadM; }
        else if (eye === 'shock') { e.visible = true; e.material = shockM; }
        else if (eye === 'closed' || blink) { e.visible = true; e.material = darkM; }
        else e.visible = false;
      });
      var pul = 0.75 + 0.25 * Math.sin(t * 3), dim = a === 'sleep' || a === 'sad';
      chest.scale.setScalar(Wd * (dim ? 0.12 : 0.2) * pul); chest.material.opacity = dim ? 0.4 : 1;
      ant.scale.setScalar(Wd * 0.14 * (0.8 + 0.2 * Math.sin(t * 4 + 1)));
      for (var j = fx.length - 1; j >= 0; j--) {
        var s = fx[j], u = s.userData; u.t += dt; if (u.t < u.d) { s.material.opacity = 0; continue; }
        var k3 = u.t - u.d; s.position.y += dt * 0.6; s.position.x += u.vx * dt; s.material.opacity = Math.max(0, 1 - k3 / 1.6);
        if (k3 > 1.6) { root.remove(s); fx.splice(j, 1); }
      }
    }

    return {
      group: root, outfits: [], canMask: false,
      setOutfit: function () {}, setMask: function () {}, hasMask: function () { return false; },
      emit: emit, update: update
    };
  }

  global.YFParted = { build: build, lite: lite, merge: mergeScene, smooth: smoothNormals, skin: skin, debugColors: false };
})(window);
