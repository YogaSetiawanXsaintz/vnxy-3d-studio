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

  // ---- gerakan per templat ----
  // Nilai pose: sudut dalam bidang tampilan (searah jarum jam = positif, seperti di pratinjau panel),
  // by/bx dalam "piksel pratinjau" (tinggi karakter ±300), headPitch/turn/tailYaw dalam radian.
  var MOVES = {
    kaki4: {
      Walk: function (t) { var w = Math.sin(t * 7); return { gait: 1, legF: w * 0.45, legB: -w * 0.45, by: -Math.abs(Math.cos(t * 7)) * 5, head: w * 0.05, tailYaw: w * 0.3 }; },
      TailWag: function (t) { return { tailYaw: Math.sin(t * 14) * 0.6, head: 0.05, emit: ['💗', 0.9] }; },
      Nod: function (t) { return { head: Math.max(0, Math.sin(t * 5)) * 0.35 }; },
      Jump: function (t) { var p = (t % 1.3) / 1.3, h = p < 0.7 ? Math.sin(p / 0.7 * Math.PI) : 0; return { by: -h * 60, bodyR: -h * 0.12, legF: -h * 0.7, legB: h * 0.7, tail: h * 0.5 }; },
      Run: function (t) { var w = Math.sin(t * 13); return { legF: w * 0.7, legB: w * 0.7, by: -Math.abs(Math.cos(t * 13)) * 14, bodyR: w * 0.05, tail: -0.4 + w * 0.15 }; },
      Howl: function (t) { var h = Math.min(1, (t % 3.6) / 0.6); return { head: -0.7 * h, tail: -0.3 * h, bodyR: -0.05 * h, emit: h > 0.8 ? ['🎵', 0.5] : null }; },
      Stretch: function (t) { var b = Math.sin(Math.min(1, (t % 3) / 2.4) * Math.PI); return { bodyR: 0.15 * b, legF: -0.6 * b, head: 0.3 * b, tail: -0.6 * b }; },
      Chase: function (t) { var w = Math.sin(t * 10); return { gait: 1, legF: w * 0.4, legB: -w * 0.4, turn: t * 4, tailYaw: Math.sin(t * 18) * 0.4, by: -Math.abs(Math.sin(t * 6)) * 8 }; },
      Scratch: function (t) { return { legB: -1.1 + Math.sin(t * 20) * 0.2, head: 0.25, bodyR: 0.06 }; },
      Sleep: function (t) { return { head: 0.4, by: 28, legF: 0.35, legB: -0.35, knee: 1.0, tail: 0.3, sy: 1 + Math.sin(t * 1.3) * 0.02, emit: ['💤', 1.2] }; }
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

    var pos = geo.attributes.position.array, nV = pos.length / 3;
    function coord(i) {
      var X = pos[i * 3], Y = pos[i * 3 + 1], Z = pos[i * 3 + 2];
      return [((side ? -Z : X) - uMin) / uW, (mx.y - Y) / Hd, ((side ? X : Z) - dMin) / dW];
    }
    function at(u, v, d) { var p = P(u, v); if (d != null) { if (side) p.x = dMin + d * dW; else p.z = dMin + d * dW; } return p; }
    var dir = 1, legLine = 1, KN = 0.55, maxS = 0.001, tipU = 0, tipV = 0;
    // panjang ekor: titik terjauh dari pangkal ekor (untuk membagi ekor jadi beberapa ruas)
    if (J.tail) {
      dir = tpl === 'ikan' ? (J.mid[0] >= J.tail[0] ? 1 : -1) : tpl === 'kaki4' ? (J.neck[0] >= J.back[0] ? 1 : -1) : 1;
      var far = [];
      for (var i0 = 0; i0 < nV; i0++) {
        var c0 = coord(i0), s0 = tpl === 'ekor' ? Math.hypot(c0[0] - J.tail[0], c0[1] - J.tail[1]) : (J.tail[0] - c0[0]) * dir;
        if (s0 > maxS) maxS = s0;
        far.push(s0);
      }
      var cu = 0, cv = 0, cn = 0;
      for (var i1 = 0; i1 < nV; i1++) if (far[i1] > maxS * 0.85) { var c1 = coord(i1); cu += c1[0]; cv += c1[1]; cn++; }
      tipU = cn ? cu / cn : J.tail[0]; tipV = cn ? cv / cn : J.tail[1];
      var TT = cfg.joints && cfg.joints.tailTip; if (TT && isFinite(TT[0]) && isFinite(TT[1])) { tipU = +TT[0]; tipV = +TT[1]; }
    }
    if (tpl === 'kaki4') legLine = Math.min(J.front[1], J.back[1]);
    var kneeF = tpl === 'kaki4' ? J.front[1] + (1 - J.front[1]) * KN : 0, kneeB = tpl === 'kaki4' ? J.back[1] + (1 - J.back[1]) * KN : 0;
    var CJ = cfg.joints || {};
    if (CJ.kneeF && isFinite(CJ.kneeF[1])) kneeF = +CJ.kneeF[1];
    if (CJ.kneeB && isFinite(CJ.kneeB[1])) kneeB = +CJ.kneeB[1];
    // titik tambahan (otomatis bila belum diatur di panel)
    var auto = {};
    if (tpl === 'kaki4') { auto.kneeF = [J.front[0], kneeF]; auto.kneeB = [J.back[0], kneeB]; }
    if (J.tail) auto.tailTip = [tipU, tipV];
    // Pemisah kaki kiri/kanan: dicari dari celah di antara dua kaki (bukan selalu di tengah badan).
    // Kalau dua kaki menyatu (tidak ada celah), sepasang kaki itu digerakkan bersama supaya tidak terbelah.
    var split = { F: 0.5, B: 0.5 }, fused = { F: false, B: false };
    if (tpl === 'kaki4') {
      var vals = { F: [], B: [] };
      for (var i2 = 0; i2 < nV; i2++) {
        var c2 = coord(i2); if (c2[1] < legLine + 0.04) continue;
        var df2 = Math.abs(c2[0] - J.front[0]), db2 = Math.abs(c2[0] - J.back[0]);
        if (Math.min(df2, db2) > 0.12) continue;
        vals[df2 < db2 ? 'F' : 'B'].push(side ? c2[2] : c2[0]);
      }
      ['F', 'B'].forEach(function (k) {
        var v = vals[k]; if (v.length < 20) { fused[k] = true; return; }
        v.sort(function (x, y) { return x - y; });
        var a1 = v[Math.floor(v.length * 0.2)], a2 = v[Math.floor(v.length * 0.8)];
        for (var it = 0; it < 10; it++) {          // 2 kelompok (kaki dekat & kaki jauh)
          var m = (a1 + a2) / 2, s1 = 0, n1 = 0, s2 = 0, n2 = 0;
          v.forEach(function (x) { if (x < m) { s1 += x; n1++; } else { s2 += x; n2++; } });
          if (!n1 || !n2) break; a1 = s1 / n1; a2 = s2 / n2;
        }
        var mid = (a1 + a2) / 2, gapN = 0;
        v.forEach(function (x) { if (Math.abs(x - mid) < 0.03) gapN++; });
        // menyatu bila pusat dua kelompok terlalu dekat atau banyak titik tepat di garis pemisah
        fused[k] = a2 - a1 < (side ? 0.16 : 0.08) || gapN > v.length * 0.06;
        split[k] = mid;
      });
    }
    function tailSeg(s, n) { var f = s / maxS; return n === 3 ? (f < 0.34 ? 't1' : f < 0.67 ? 't2' : 't3') : (f < 0.5 ? 't1' : 't2'); }

    // pembagian tegas per titik (lalu dikaburkan oleh YFParted.skin jadi sambungan lentur)
    function hard(nu, nv, nd) {
      if (tpl === 'kaki4') {
        if (nv > legLine) {
          var df = Math.abs(nu - J.front[0]), db = Math.abs(nu - J.back[0]);
          if (Math.min(df, db) < 0.12 || nv > legLine + 0.08) {
            var fr = df < db, pk = fr ? 'F' : 'B', nearSide = fused[pk] || (side ? nd > split[pk] : nu < split[pk]);
            return (fr ? 'F' : 'B') + (nearSide ? 'n' : 'f') + (nv > (fr ? kneeF : kneeB) ? 'L' : 'U');
          }
        }
        if ((nu - J.neck[0]) * dir > 0 && nv < J.neck[1] + 0.08) return 'head';
        var st = (J.tail[0] - nu) * dir;
        if (st > 0) return tailSeg(st, 3);
        return 'body';
      }
      if (tpl === 'ekor') {
        if (nv < J.neck[1]) {
          if (nv < J.earL[1] + 0.05 && nu < 0.5 && Math.abs(nu - J.earL[0]) < 0.13) return 'earL';
          if (nv < J.earR[1] + 0.05 && nu >= 0.5 && Math.abs(nu - J.earR[0]) < 0.13) return 'earR';
          if (Math.abs(nu - J.neck[0]) < (cfg.bodyW || 0.3) * 1.15) return 'head';
        } else if (Math.abs(nu - J.neck[0]) <= (cfg.bodyW || 0.3) && nd >= (cfg.tailDepth == null ? 0.3 : cfg.tailDepth)) return 'body';
        return tailSeg(Math.hypot(nu - J.tail[0], nv - J.tail[1]), 2);
      }
      if (tpl === 'ikan') {
        var s2 = (J.tail[0] - nu) * dir;
        if (s2 > 0) return tailSeg(s2, 2);
        if ((nu - J.mid[0]) * dir < 0) return 'mid';
        return 'body';
      }
      // benda: dasar, batang bawah, batang atas, bagian atas
      if (nv > J.stem[1]) return 'body';
      if (nv > (J.stem[1] + J.top[1]) / 2) return 'mid';
      if (nv > J.top[1]) return 'mid2';
      return 'top';
    }

    // tulang
    var C0 = new T.Vector3(cx, (mn.y + mx.y) / 2, cz), defs = [{ name: 'base', parent: null, pos: new T.Vector3() }, { name: 'body', parent: 'base', pos: C0 }];
    function bone(n, par, p) { defs.push({ name: n, parent: par, pos: p }); }
    function lerpJ(a, b, f) { return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]; }
    if (tpl === 'kaki4') {
      bone('head', 'body', P(J.neck[0], J.neck[1]));
      [['F', J.front, kneeF], ['B', J.back, kneeB]].forEach(function (L) {
        [['n', side ? Math.min(0.95, split[L[0]] + 0.2) : null], ['f', side ? Math.max(0.05, split[L[0]] - 0.2) : null]].forEach(function (S) {
          var u = side ? L[1][0] : (S[0] === 'n' ? split[L[0]] - 0.15 : split[L[0]] + 0.15), d = side ? S[1] : (L[0] === 'F' ? 0.7 : 0.3);
          if (fused[L[0]]) d = side ? 0.5 : d;
          bone(L[0] + S[0] + 'U', 'body', at(u, L[1][1], d)); bone(L[0] + S[0] + 'L', L[0] + S[0] + 'U', at(u, L[2], d));
        });
      });
      var tp = [tipU, tipV];
      bone('t1', 'body', P(J.tail[0], J.tail[1])); var j2 = lerpJ(J.tail, tp, 0.34), j3 = lerpJ(J.tail, tp, 0.67);
      bone('t2', 't1', P(j2[0], j2[1])); bone('t3', 't2', P(j3[0], j3[1]));
    } else if (tpl === 'ekor') {
      bone('head', 'body', P(J.neck[0], J.neck[1]));
      bone('earL', 'head', P(J.earL[0], J.earL[1] + 0.08)); bone('earR', 'head', P(J.earR[0], J.earR[1] + 0.08));
      bone('t1', 'body', P(J.tail[0], J.tail[1])); var je = lerpJ(J.tail, [tipU, tipV], 0.5); bone('t2', 't1', P(je[0], je[1]));
    } else if (tpl === 'ikan') {
      bone('mid', 'body', P(J.mid[0], J.mid[1])); bone('t1', 'mid', P(J.tail[0], J.tail[1]));
      var jf = lerpJ(J.tail, [tipU, tipV], 0.5); bone('t2', 't1', P(jf[0], jf[1]));
    } else {
      bone('mid', 'body', P(J.stem[0], J.stem[1])); var jm = lerpJ(J.stem, J.top, 0.5);
      bone('mid2', 'mid', P(jm[0], jm[1])); bone('top', 'mid2', P(J.top[0], J.top[1]));
    }
    var debug = !!global.YFRig.debugColors;
    var DC = { body: 0x4da3ff, base: 0x4da3ff, head: 0xff5c8a, earL: 0xffd6f0, earR: 0xffd6f0, t1: 0x00e5ff, t2: 0x00c4dd, t3: 0x00a3c0,
               FnU: 0xb266ff, FnL: 0x9a4ee6, FfU: 0x5b3fa8, FfL: 0x4a3290, BnU: 0xff8a3d, BnL: 0xe8732a, BfU: 0xa8541e, BfL: 0x8c4416,
               mid: 0x7cf0c8, mid2: 0x5fd9b0, top: 0xff9ed2 };
    var sk = global.YFParted.skin(geo, mats, triMat, defs, hard, coord, { debugColors: debug ? DC : null, blend: isFinite(+cfg.blend) && cfg.blend != null ? Math.max(0.004, Math.min(0.06, +cfg.blend)) : 0.035 });
    var G = sk.bones;
    // susunan: mover (dasar: geser, miring, gepeng) > flipper (tengah: salto, berputar) > model berkulit lentur
    var root = new T.Group(), mover = new T.Group(), flipper = new T.Group(), content = new T.Group();
    var base = new T.Vector3(cx, mn.y, cz), center = C0.clone();
    root.add(mover); mover.position.copy(base); mover.add(flipper);
    flipper.position.copy(center).sub(base); flipper.add(content); content.position.copy(center).negate();
    content.add(sk.mesh);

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
      Object.keys(G).forEach(function (k) { G[k].rotation.set(0, 0, 0); G[k].scale.set(1, 1, 1); });
      mover.rotation.set(0, 0, 0); mover.scale.set(1, 1, 1); flipper.rotation.set(0, 0, 0);
      // seluruh badan
      var bx = (pose.bx || 0) * px, by = -(pose.by || 0) * px;
      mover.position.set(base.x + (side ? 0 : bx), base.y + by, base.z + (side ? -bx : 0));
      inPlane(mover, pose.bodyR || 0);
      var sx = pose.sx || 1, sy = pose.sy || 1, sz = pose.sz || 1;
      if (side) mover.scale.set(sz, sy, sx); else mover.scale.set(sx, sy, sz);
      if (pose.flip) inPlane(flipper, pose.flip);
      if (pose.turn) flipper.rotation.y = pose.turn;
      if (G.head && pose.head) inPlane(G.head, pose.head);
      if (G.head && pose.headPitch) G.head.rotation.x = side ? G.head.rotation.x : pose.headPitch;
      ['earL', 'earR', 'top'].forEach(function (k) { if (G[k] && pose[k]) inPlane(G[k], pose[k]); });
      // pose sedikit terlambat untuk ruas berikutnya: ekor & badan ikan meliuk seperti gelombang
      function late(dl) { return f ? f(Math.max(0, actT - dl)) : pose; }
      if (tpl === 'kaki4') {
        var kneeOf = function (a) { return dir * Math.abs(a) * 0.7; };
        [['F', pose.legF || 0], ['B', pose.legB || 0]].forEach(function (L) {
          var near = L[1], farA = pose.gait && !fused[L[0]] ? -L[1] : L[1];
          inPlane(G[L[0] + 'nU'], near); inPlane(G[L[0] + 'nL'], kneeOf(near) + (pose.knee || 0) * dir);
          inPlane(G[L[0] + 'fU'], farA); inPlane(G[L[0] + 'fL'], kneeOf(farA) + (pose.knee || 0) * dir);
        });
        ['t1', 't2', 't3'].forEach(function (k, i) {
          var pl = i ? late(i * 0.1) : pose;
          inPlane(G[k], (pl.tail || 0) * (i ? 0.45 : 1));
          G[k].rotation.y = (pl.tailYaw || 0) * (1 + i * 0.3);
        });
      }
      if (tpl === 'ekor') {
        // ekor/sayap sebagai kipas: membuka (lebar), bergelombang (2 ruas), berputar
        var sp = pose.tailSpread || 0, wv = pose.tailWave == null ? 0.06 : pose.tailWave, ws = pose.tailSp || 2;
        G.t1.scale.set(Math.max(0.5, 1 + sp * 0.5), Math.max(0.7, 1 + sp * 0.15), 1);
        inPlane(G.t1, Math.sin(time * ws) * wv);
        inPlane(G.t2, Math.sin(time * ws - 0.9) * wv * 1.2);
        if (sp < 0) G.t1.rotation.x = -sp * 0.6;
        if (pose.tailSpin) G.t1.rotation.y = pose.tailSpin * Math.PI * 2;
      }
      if (tpl === 'ikan') {
        if (pose.midYaw) G.mid.rotation.y = pose.midYaw;
        G.t1.rotation.y = pose.tailYaw || 0;
        G.t2.rotation.y = (late(0.12).tailYaw || 0) * 1.3;
      }
      if (tpl === 'benda') {
        if (pose.mid) { inPlane(G.mid, pose.mid * 0.55); inPlane(G.mid2, pose.mid * 0.45); } // batang melengkung
        if (pose.topSpin) { if (side) G.top.rotation.x += pose.topSpin; else G.top.rotation.z += pose.topSpin; }
        if (pose.topPitch) G.top.rotation.x += pose.topPitch;
        if (pose.bloom) G.top.scale.setScalar(pose.bloom);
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
      autoJoints: auto,
      legsFused: fused,
      moves: LIST[tpl]
    };
  }

  global.YFRig = { build: build, TEMPLATES: TPL, MOVES: LIST, DUR: DUR, debugColors: false };
})(window);
