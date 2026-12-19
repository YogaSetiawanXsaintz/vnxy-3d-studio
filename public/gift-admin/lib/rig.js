/**
 * YFRig: templat bentuk tubuh untuk model GLB tanpa tulang (hasil AI / VNXY 3D Studio).
 *
 * Model dipotong menjadi bagian-bagian berdasarkan TITIK SENDI yang diatur di panel pembuat
 * (koordinat ternormalisasi 0..1 pada tampak depan atau samping), lalu tiap bagian diputar
 * di sendinya. Satu templat dipakai untuk semua karakter sejenis, jadi karakter baru tidak
 * butuh kode baru.
 *
 *   kaki4  Hewan berkaki 4 (tampak samping): kepala, kaki depan, kaki belakang, ekor
 *   ekor   Berekor/bersayap (tampak depan): kepala, telinga, ekor/sayap sebagai satu kipas
 *   ikan   Ikan/ular (tampak samping): depan, tengah, ekor meliuk
 *   benda  Benda/tanaman (tampak depan): dasar, batang, bagian atas
 *
 * (Manusia/figur memakai parted.js, Tanpa lengan/kaki memakai gerak model utuh di yf3d.js.)
 * Butuh parted.js (penggabungan mesh + peringanan model padat).
 */
(function (global) {
  'use strict';
  var T = global.THREE;

  var TPL = {
    kaki4: { view: 'side', joints: { neck: [0.72, 0.38], front: [0.66, 0.62], back: [0.3, 0.62], tail: [0.16, 0.42] },
             parent: { head: 'body', legF: 'body', legB: 'body', tail: 'body' } },
    ekor:  { view: 'front', joints: { neck: [0.5, 0.4], tail: [0.5, 0.72], earL: [0.38, 0.14], earR: [0.62, 0.14] },
             parent: { head: 'body', earL: 'head', earR: 'head', tail: 'body' } },
    ikan:  { view: 'side', joints: { mid: [0.52, 0.5], tail: [0.26, 0.5] },
             parent: { mid: 'body', tail: 'mid' } },
    benda: { view: 'front', joints: { stem: [0.5, 0.76], top: [0.5, 0.36] },
             parent: { mid: 'body', top: 'mid' } }
  };
  var PIVOT = { head: 'neck', legF: 'front', legB: 'back', tail: 'tail', earL: 'earL', earR: 'earR', mid: { ikan: 'mid', benda: 'stem' }, top: 'top' };
  var COLORS = { body: 0x4da3ff, head: 0xff5c8a, legF: 0xb266ff, legB: 0xff8a3d, tail: 0x00e5ff, earL: 0xffd6f0, earR: 0xffd6f0, mid: 0x7cf0c8, top: 0xff9ed2 };

  // ---- pembagian segitiga ke bagian ----
  function assign(tpl, nu, nv, nd, J, o) {
    if (tpl === 'kaki4') {
      var dir = J.neck[0] >= J.back[0] ? 1 : -1, legLine = Math.min(J.front[1], J.back[1]);
      if ((nu - J.neck[0]) * dir > 0 && nv < legLine + 0.04) return 'head';
      if (nv > legLine) return Math.abs(nu - J.front[0]) < Math.abs(nu - J.back[0]) ? 'legF' : 'legB';
      if ((nu - J.tail[0]) * dir < 0) return 'tail';
      return 'body';
    }
    if (tpl === 'ekor') {
      if (nv < J.neck[1]) {
        if (nv < J.earL[1] + 0.05 && nu < 0.5 && Math.abs(nu - J.earL[0]) < 0.13) return 'earL';
        if (nv < J.earR[1] + 0.05 && nu >= 0.5 && Math.abs(nu - J.earR[0]) < 0.13) return 'earR';
        if (Math.abs(nu - J.neck[0]) < (o.bodyW || 0.3) * 1.15) return 'head';
        return 'tail';
      }
      // ekor/sayap: di luar lebar badan, atau di belakang badan (kedalaman kecil)
      if (Math.abs(nu - J.neck[0]) > (o.bodyW || 0.3) || nd < (o.tailDepth == null ? 0.3 : o.tailDepth)) return 'tail';
      return 'body';
    }
    if (tpl === 'ikan') {
      var d2 = J.mid[0] >= J.tail[0] ? 1 : -1;
      if ((nu - J.tail[0]) * d2 < 0) return 'tail';
      if ((nu - J.mid[0]) * d2 < 0) return 'mid';
      return 'body';
    }
    // benda
    if (nv > J.stem[1]) return 'body';
    if (nv > J.top[1]) return 'mid';
    return 'top';
  }

  // ---- gerakan per templat ----
  // Nilai pose: sudut dalam bidang tampilan (searah jarum jam = positif, seperti di pratinjau panel),
  // by/bx dalam "piksel pratinjau" (tinggi karakter ±300), headPitch/turn/tailYaw dalam radian.
  var MOVES = {
    kaki4: {
      Walk: function (t) { var w = Math.sin(t * 7); return { legF: w * 0.45, legB: -w * 0.45, by: -Math.abs(Math.cos(t * 7)) * 5, head: w * 0.05, tailYaw: w * 0.3 }; },
      TailWag: function (t) { return { tailYaw: Math.sin(t * 14) * 0.6, head: 0.05, emit: ['💗', 0.9] }; },
      Nod: function (t) { return { head: Math.max(0, Math.sin(t * 5)) * 0.35 }; },
      Jump: function (t) { var p = (t % 1.3) / 1.3, h = p < 0.7 ? Math.sin(p / 0.7 * Math.PI) : 0; return { by: -h * 60, bodyR: -h * 0.12, legF: -h * 0.7, legB: h * 0.7, tail: h * 0.5 }; },
      Run: function (t) { var w = Math.sin(t * 13); return { legF: w * 0.7, legB: w * 0.7, by: -Math.abs(Math.cos(t * 13)) * 14, bodyR: w * 0.05, tail: -0.4 + w * 0.15 }; },
      Howl: function (t) { var h = Math.min(1, (t % 3.6) / 0.6); return { head: -0.7 * h, tail: -0.3 * h, bodyR: -0.05 * h, emit: h > 0.8 ? ['🎵', 0.5] : null }; },
      Stretch: function (t) { var b = Math.sin(Math.min(1, (t % 3) / 2.4) * Math.PI); return { bodyR: 0.15 * b, legF: -0.6 * b, head: 0.3 * b, tail: -0.6 * b }; },
      Chase: function (t) { return { turn: t * 4, tailYaw: Math.sin(t * 18) * 0.4, by: -Math.abs(Math.sin(t * 6)) * 8 }; },
      Scratch: function (t) { return { legB: -1.1 + Math.sin(t * 20) * 0.2, head: 0.25, bodyR: 0.06 }; },
      Sleep: function (t) { return { head: 0.45, by: 20, legF: 1.2, legB: -1.2, tail: 0.5, sy: 1 + Math.sin(t * 1.3) * 0.02, emit: ['💤', 1.2] }; }
    },
    ekor: {
      TailWag: function (t) { return { tailWave: 0.35, tailSp: 6 }; },
      TailFan: function (t) { return { tailSpread: 0.6 * Math.min(1, t / 0.8) * (t > 2.8 ? Math.max(0, 1 - (t - 2.8) / 0.6) : 1) }; },
      Ears: function (t) { var e = Math.sin(t * 14); return { earL: (t % 1.2 < 0.4 ? e * 0.3 : 0), earR: (t % 1.2 > 0.6 && t % 1.2 < 1 ? -e * 0.3 : 0), head: Math.sin(t * 1.6) * 0.25 }; },
      Sleep: function (t) { return { headPitch: 0.35, by: 10, tailSpread: -0.35, sy: 1 + Math.sin(t * 1.3) * 0.015, emit: ['💤', 1.2] }; },
      TailSpin: function (t) { return { tailSpin: Math.min(1, (t % 2.4) / 2.2), tailSpread: 0.3 }; },
      TailWave: function (t) { return { tailWave: 0.6, tailSp: 9, by: -Math.abs(Math.sin(t * 4.5)) * 6 }; },
      Howl: function (t) { var h = Math.min(1, (t % 3.6) / 0.6); return { headPitch: -0.55 * h, earL: -0.3 * h, earR: 0.3 * h, tailSpread: 0.25 * h, emit: h > 0.8 ? ['🎵', 0.5] : null }; },
      Jump: function (t) { var p = (t % 1.3) / 1.3, h = p < 0.7 ? Math.sin(p / 0.7 * Math.PI) : 0; return { by: -h * 70, tailSpread: h * 0.6, tailWave: 0.15, earL: -h * 0.2, earR: h * 0.2 }; },
      Spin: function (t) { var q = Math.min(1, (t % 2.4) / 1.8); return { turn: q * Math.PI * 2, tailSpread: 0.5 * Math.sin(q * Math.PI), by: -Math.sin(q * Math.PI) * 18 }; },
      Shy: function (t) { return { earL: 0.55, earR: -0.55, headPitch: 0.22, head: Math.sin(t * 2) * 0.08, tailSpread: -0.25, sx: 0.96, sy: 0.96, emit: ['💗', 1.1] }; }
    },
    ikan: {
      Swim: function (t) { return { midYaw: Math.sin(t * 4) * 0.12, tailYaw: Math.sin(t * 4 - 1) * 0.4, by: Math.sin(t * 2) * 10 }; },
      Wiggle: function (t) { return { midYaw: Math.sin(t * 10) * 0.18, tailYaw: Math.sin(t * 10 - 1) * 0.6 }; },
      Jump: function (t) { var p = (t % 1.4) / 1.4, h = p < 0.7 ? Math.sin(p / 0.7 * Math.PI) : 0; return { by: -h * 90, bodyR: (0.5 - p) * 0.8 * (p < 0.7 ? 1 : 0), tailYaw: Math.sin(t * 12) * 0.4 }; },
      Flip: function (t) { var q = Math.min(1, (t % 1.8) / 1.4); return { flip: q * Math.PI * 2, by: -Math.sin(q * Math.PI) * 100, tailYaw: Math.sin(t * 14) * 0.4 }; },
      Spin: function (t) { var q = Math.min(1, (t % 2) / 1.5); return { turn: q * Math.PI * 2, tailYaw: Math.sin(t * 10) * 0.3 }; },
      Puff: function (t) { var m = t % 2.6, d = m > 1.8 ? Math.max(0, 1 - (m - 1.8) / 0.6) : Math.min(1, m / 0.3); return { sx: 1 + d * 0.3, sy: 1 + d * 0.3, sz: 1 + d * 0.3, tailYaw: Math.sin(t * 25) * 0.2 * d, emit: d > 0.9 ? ['💦', 0.6] : null }; },
      FloatSleep: function (t) { return { by: -20 + Math.sin(t * 1.2) * 8, bodyR: 0.15, midYaw: Math.sin(t * 1.2) * 0.04, tailYaw: Math.sin(t * 1.2 - 1) * 0.1, emit: ['💤', 1.4] }; },
      Angry: function (t) { return { bx: Math.sin(t * 40) * 3, midYaw: Math.sin(t * 30) * 0.05, tailYaw: Math.sin(t * 30) * 0.2, emit: ['💢', 0.8] }; }
    },
    benda: {
      Sway: function (t) { return { mid: Math.sin(t * 2.5) * 0.15, top: Math.sin(t * 2.5 - 0.5) * 0.12 }; },
      Bloom: function (t) { return { bloom: 0.75 + Math.abs(Math.sin(t * 2)) * 0.45, topSpin: t * 0.6, emit: ['🌸', 0.7] }; },
      Nod: function (t) { return { topPitch: Math.max(0, Math.sin(t * 5)) * 0.35 }; },
      TopSpin: function (t) { return { topSpin: t * 4, bloom: 1.05 }; },
      Wilt: function (t) { var q = (t % 4) / 4, d = q < 0.4 ? q / 0.4 : q < 0.6 ? 1 : 1 - (q - 0.6) / 0.4; return { mid: 0.35 * d, top: 0.5 * d, bloom: 1 - d * 0.25, emit: d > 0.9 ? ['💧', 0.8] : null }; },
      Dance: function (t) { var d = Math.sin(t * 6); return { mid: d * 0.22, top: -d * 0.25, by: -Math.abs(d) * 8, emit: ['🎵', 0.6] }; },
      Jump: function (t) { var p = (t % 1.2) / 1.2, h = p < 0.7 ? Math.sin(p / 0.7 * Math.PI) : 0; return { by: -h * 60, sy: 1 - (p > 0.7 ? Math.sin((p - 0.7) / 0.3 * Math.PI) * 0.1 : 0), top: h * 0.1 }; },
      Sleep: function (t) { return { mid: 0.25, top: 0.45, bloom: 0.8, sy: 1 + Math.sin(t * 1.3) * 0.01, emit: ['💤', 1.3] }; }
    }
  };
  // Lama gerakan (detik); setelah itu kembali diam. Tidak ada = terus berulang sampai diganti.
  var DUR = { Jump: 2.6, Howl: 3.6, Stretch: 3, Spin: 2.4, TailSpin: 2.4, TailFan: 3.4, Ears: 3.6, Flip: 1.8, Puff: 2.6, Nod: 2.2, Wilt: 4, Scratch: 2.6 };
  var LIST = {};
  Object.keys(MOVES).forEach(function (k) { LIST[k] = Object.keys(MOVES[k]); });

  function textSprite(txt) {
    var c = document.createElement('canvas'); c.width = c.height = 96; var g = c.getContext('2d');
    g.font = '72px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, 48, 54);
    return new T.Sprite(new T.SpriteMaterial({ map: new T.CanvasTexture(c), transparent: true, depthWrite: false }));
  }

  /**
   * cfg: { template, joints: {nama:[u,v]}, view: 'front'|'side', bodyW, tailDepth }
   */
  function build(scene, texture, cfg) {
    cfg = cfg || {};
    var tpl = TPL[cfg.template] ? cfg.template : 'kaki4', D = TPL[tpl];
    var view = cfg.view === 'front' || cfg.view === 'side' ? cfg.view : D.view;
    var J = {};
    Object.keys(D.joints).forEach(function (k) {
      var v = cfg.joints && cfg.joints[k];
      J[k] = v && v.length === 2 && isFinite(v[0]) && isFinite(v[1]) ? [+v[0], +v[1]] : D.joints[k].slice();
    });
    var mg = global.YFParted.merge(scene, texture), geo = mg.geo, mats = mg.mats, triMat = mg.triMat;
    global.YFParted.smooth(geo);
    var mat = mats.length === 1 ? mats[0] : mats;
    geo.computeBoundingBox();
    var mn = geo.boundingBox.min, mx = geo.boundingBox.max;
    var side = view === 'side';
    // proyeksi: u = horizontal layar, d = kedalaman (besar = dekat kamera)
    var uMin = side ? -mx.z : mn.x, uW = side ? mx.z - mn.z : mx.x - mn.x, Hd = mx.y - mn.y;
    var dMin = side ? mn.x : mn.z, dW = side ? mx.x - mn.x : mx.z - mn.z;
    uW = uW || 1; Hd = Hd || 1; dW = dW || 1;
    var cx = (mn.x + mx.x) / 2, cz = (mn.z + mx.z) / 2;
    function P(u, v) {
      var y = mx.y - v * Hd, hu = uMin + u * uW;
      return side ? new T.Vector3(cx, y, -hu) : new T.Vector3(hu, y, cz);
    }

    var pos = geo.attributes.position.array, idx = geo.index.array, parts = {};
    for (var t = 0; t < idx.length; t += 3) {
      var a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
      var X = (pos[a] + pos[b] + pos[c]) / 3, Y = (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3, Z = (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3;
      var nu = ((side ? -Z : X) - uMin) / uW, nv = (mx.y - Y) / Hd, nd = ((side ? X : Z) - dMin) / dW;
      var p = assign(tpl, nu, nv, nd, J, cfg), mi = triMat[t / 3];
      var L = (parts[p] = parts[p] || [])[mi] || (parts[p][mi] = []);
      L.push(idx[t], idx[t + 1], idx[t + 2]);
    }

    // titik putar tiap bagian (koordinat model)
    var JO = { body: new T.Vector3() };
    Object.keys(D.parent).forEach(function (k) {
      var jn = typeof PIVOT[k] === 'object' ? PIVOT[k][tpl] : PIVOT[k];
      JO[k] = P(J[jn][0], J[jn][1]);
    });
    // susunan: mover (dasar: geser, miring, gepeng) > flipper (tengah: salto, berputar) > model
    var root = new T.Group(), mover = new T.Group(), flipper = new T.Group(), content = new T.Group();
    var base = new T.Vector3(cx, mn.y, cz), center = new T.Vector3(cx, (mn.y + mx.y) / 2, cz);
    root.add(mover); mover.position.copy(base); mover.add(flipper);
    flipper.position.copy(center).sub(base); flipper.add(content); content.position.copy(center).negate();
    var G = {}, debug = !!global.YFRig.debugColors;
    ['body'].concat(Object.keys(D.parent)).forEach(function (k) {
      var pv = new T.Group(); G[k] = pv;
      var L = parts[k];
      if (L) {
        var gg = new T.BufferGeometry();
        ['position', 'uv', 'normal', 'color'].forEach(function (n) { if (geo.attributes[n]) gg.setAttribute(n, geo.attributes[n]); });
        var all = [];
        L.forEach(function (S, m3) { if (!S) return; gg.addGroup(all.length, S.length, m3); for (var z = 0; z < S.length; z++) all.push(S[z]); });
        gg.setIndex(all);
        var m = new T.Mesh(gg, debug ? new T.MeshLambertMaterial({ color: COLORS[k] }) : mat);
        m.position.copy(JO[k]).negate(); pv.add(m);
      }
    });
    content.add(G.body);
    Object.keys(D.parent).forEach(function (k) {
      var par = D.parent[k];
      G[par].add(G[k]); G[k].position.copy(JO[k]).sub(JO[par]);
    });
    var basePos = {}; Object.keys(G).forEach(function (k) { basePos[k] = G[k].position.clone(); });

    // ---- emoji melayang ----
    var fx = [], lastEmit = 0;
    function emit(e, n) {
      for (var i = 0; i < (n || 1); i++) {
        var s = textSprite(e), sz = Hd * 0.16; s.scale.set(sz, sz, 1);
        s.position.set(cx + (Math.random() - 0.5) * uW * 0.5, mx.y - Hd * 0.1, cz + (side ? 0 : (mx.z - mn.z) * 0.6));
        s.userData = { t: -i * 0.12, vx: (Math.random() - 0.5) * Hd * 0.2 }; root.add(s); fx.push(s);
      }
    }

    // ---- terapkan pose ----
    var px = Hd / 300; // "piksel pratinjau" -> satuan model
    function inPlane(g, a) { if (side) g.rotation.x = -a; else g.rotation.z = -a; }
    function update(time, dt, act, actT) {
      var f = MOVES[tpl][act], pose = f ? f(actT) : { head: Math.sin(time * 0.8) * 0.06, sy: 1 + Math.sin(time * 2) * 0.01 };
      Object.keys(G).forEach(function (k) { G[k].rotation.set(0, 0, 0); G[k].scale.set(1, 1, 1); G[k].position.copy(basePos[k]); });
      mover.rotation.set(0, 0, 0); mover.scale.set(1, 1, 1); flipper.rotation.set(0, 0, 0);
      // seluruh badan
      var bx = (pose.bx || 0) * px, by = -(pose.by || 0) * px;
      mover.position.set(base.x + (side ? 0 : bx), base.y + by, base.z + (side ? -bx : 0));
      inPlane(mover, pose.bodyR || 0);
      var sx = pose.sx || 1, sy = pose.sy || 1, sz = pose.sz || 1;
      if (side) mover.scale.set(sz, sy, sx); else mover.scale.set(sx, sy, sz);
      if (pose.flip) inPlane(flipper, pose.flip);
      if (pose.turn) flipper.rotation.y = pose.turn;
      // bagian
      ['head', 'legF', 'legB', 'earL', 'earR', 'mid', 'top', 'tail'].forEach(function (k) { if (G[k] && pose[k]) inPlane(G[k], pose[k]); });
      if (G.head && pose.headPitch) G.head.rotation.x = side ? G.head.rotation.x : pose.headPitch;
      if (G.tail && pose.tailYaw) G.tail.rotation.y = pose.tailYaw;
      if (G.mid && pose.midYaw) G.mid.rotation.y = pose.midYaw;
      if (G.top) {
        if (pose.topSpin) { if (side) G.top.rotation.x += pose.topSpin; else G.top.rotation.z += pose.topSpin; }
        if (pose.topPitch) G.top.rotation.x += pose.topPitch;
        if (pose.bloom) G.top.scale.setScalar(pose.bloom);
      }
      // ekor/sayap sebagai kipas: membuka (lebar), bergelombang, berputar
      if (tpl === 'ekor' && G.tail) {
        var sp = pose.tailSpread || 0, wv = pose.tailWave == null ? 0.06 : pose.tailWave, ws = pose.tailSp || 2;
        G.tail.scale.set(Math.max(0.5, 1 + sp * 0.5), Math.max(0.7, 1 + sp * 0.15), 1);
        inPlane(G.tail, Math.sin(time * ws) * wv);
        if (sp < 0) G.tail.rotation.x = -sp * 0.6;
        if (pose.tailSpin) G.tail.rotation.y = pose.tailSpin * Math.PI * 2;
      }
      if (pose.emit && time - lastEmit > pose.emit[1]) { lastEmit = time; emit(pose.emit[0], 1); }
      for (var i = fx.length - 1; i >= 0; i--) {
        var s = fx[i], u = s.userData; u.t += dt;
        if (u.t < 0) { s.material.opacity = 0; continue; }
        s.position.y += dt * Hd * 0.35; s.position.x += u.vx * dt; s.material.opacity = Math.max(0, 1 - u.t / 1.6);
        if (u.t > 1.6) { root.remove(s); fx.splice(i, 1); }
      }
    }

    return {
      group: root, rig: true, template: tpl, outfits: [], canMask: false,
      setOutfit: function () {}, setMask: function () {}, hasMask: function () { return false; },
      emit: function (kind, n) { emit({ heart: '💗', star: '✨' }[kind] || kind, n); },
      update: update,
      dur: function (name) { return DUR[name] || 0; },
      moves: LIST[tpl]
    };
  }

  global.YFRig = { build: build, TEMPLATES: TPL, MOVES: LIST, DUR: DUR, debugColors: false };
})(window);
