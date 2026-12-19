/**
 * YFRecipe: pemutar "resep efek" dari panel pembuat (partikel + cahaya + gerakan badan).
 * Resep: { name, icon, type:'orb'|'emoji', color, emoji, multi, pattern, count, size, speed, dur, move, glow }
 * Pola gerak partikel sama persis dengan pratinjau di panel (kanvas 520x400, karakter di tengah),
 * lalu dipetakan ke ruang 3D di sekitar model.
 */
(function (global) {
  'use strict';
  var T = global.THREE;
  var RAINBOW = ['#ff4d6d', '#ff9f1c', '#ffd23f', '#3ddc84', '#3d8bff', '#7b5cff', '#ff5cd6'];
  var PATTERNS = ['orbit', 'rise', 'rain', 'burst', 'spiral', 'halo', 'firefly', 'bubble', 'confetti', 'leaf', 'meteor', 'vortex', 'shock', 'lightning', 'rainbow', 'heart'];

  function particle(i, n, t, r) {
    // posisi partikel ke-i pada waktu t untuk pola terpilih (koordinat kanvas 520x400)
    var sp = r.speed / 5, cx = 260, cy = 230, k = i / n, ph = (t * sp * 0.5 + k) % 1, s = 1, a = 1, front = true;
    var x, y;
    if (r.pattern === 'orbit') { var an = t * sp * 1.4 + k * Math.PI * 2; x = cx + Math.cos(an) * 170; y = cy + Math.sin(an) * 40 + Math.sin(t * 3 + i) * 12; front = Math.sin(an) > 0; s = 0.75 + 0.25 * Math.sin(an); }
    else if (r.pattern === 'rise') { var an2 = k * Math.PI * 2 + i; x = cx + Math.cos(an2) * (90 + (i % 3) * 25); y = 370 - ph * 300; a = 1 - ph; front = Math.sin(an2) > 0; }
    else if (r.pattern === 'rain') { x = 40 + ((i * 97) % 440) + Math.sin(t * 2 + i) * 10; y = -20 + ph * 420; a = ph < 0.85 ? 1 : (1 - ph) / 0.15; }
    else if (r.pattern === 'burst') { var an3 = k * Math.PI * 2, d = ph * 230; x = cx + Math.cos(an3) * d; y = cy - 20 + Math.sin(an3) * d * 0.8; a = 1 - ph; s = 0.6 + ph * 0.6; }
    else if (r.pattern === 'spiral') { var an4 = ph * Math.PI * 4 + k * Math.PI * 2; x = cx + Math.cos(an4) * (60 + ph * 110); y = 380 - ph * 330; a = 1 - ph * 0.8; front = Math.sin(an4) > 0; }
    else if (r.pattern === 'firefly') { x = cx + Math.sin(t * sp * 0.7 + i * 1.7) * 200 * Math.cos(i); y = cy + Math.sin(t * sp * 0.9 + i * 2.3) * 150; a = 0.3 + 0.7 * Math.abs(Math.sin(t * 3 + i)); front = (i % 2) === 0; }
    else if (r.pattern === 'bubble') { x = 80 + ((i * 131) % 360) + Math.sin(t * 3 + i) * 18; y = 400 - ph * 420; s = 0.6 + (i % 4) * 0.15; a = ph > 0.9 ? (1 - ph) / 0.1 : 1; }
    else if (r.pattern === 'confetti') { var q2 = Math.min(1, t * sp * 0.35), an6 = k * Math.PI * 2 + i, v = 160 + (i % 5) * 30; x = cx + Math.cos(an6) * v * q2; y = cy - 40 - Math.abs(Math.sin(an6)) * v * q2 * 1.2 + q2 * q2 * 320; s = 1; a = 1 - Math.max(0, q2 - 0.8) * 5; r.rot = t * 8 + i; }
    else if (r.pattern === 'leaf') { x = 60 + ((i * 113) % 400) + Math.sin(t * 1.5 + i) * 40; y = -20 + ph * 430; a = ph > 0.9 ? (1 - ph) / 0.1 : 1; r.rot = Math.sin(t * 2 + i) * 0.8; }
    else if (r.pattern === 'meteor') { var mp = (t * sp * 0.45 + k * 1.37) % 1; x = 500 - mp * 560 + (i % 3) * 60; y = -20 + mp * 320 + (i % 4) * 20; a = mp < 0.85 ? 1 : (1 - mp) / 0.15; r.tail = true; }
    else if (r.pattern === 'vortex') { var vp = (t * sp * 0.4 + k) % 1, an7 = vp * Math.PI * 6 + k * Math.PI * 2, rad = (1 - vp) * 200; x = cx + Math.cos(an7) * rad; y = cy + Math.sin(an7) * rad * 0.45; a = vp < 0.9 ? 0.4 + vp * 0.6 : (1 - vp) * 10; s = 1.3 - vp * 0.8; front = Math.sin(an7) > 0; }
    else if (r.pattern === 'heart') { var hb = Math.pow(Math.abs(Math.sin(t * sp * 0.8)), 4); x = cx; y = 70; s = 1.2 + hb * 0.6; front = true; }
    else if (r.pattern === 'shock' || r.pattern === 'lightning' || r.pattern === 'rainbow') { x = -999; y = -999; a = 0; }
    else { var an5 = t * sp + k * Math.PI * 2; x = cx + Math.cos(an5) * 75; y = 60 + Math.sin(an5) * 16; front = Math.sin(an5) > 0; s = 0.8 + 0.2 * Math.sin(an5); }
    return { x: x, y: y, s: s, a: Math.max(0, a), front: front, c: r.multi ? RAINBOW[i % RAINBOW.length] : r.color, rot: r.rot || 0, tail: r.tail };
  }
  
  var texCache = {};
  function orbTex(color) {
    if (texCache['o' + color]) return texCache['o' + color];
    var c = document.createElement('canvas'); c.width = c.height = 64; var x = c.getContext('2d');
    var gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.3, color); gr.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 64, 64); return (texCache['o' + color] = new T.CanvasTexture(c));
  }
  function rectTex(color) {
    if (texCache['r' + color]) return texCache['r' + color];
    var c = document.createElement('canvas'); c.width = c.height = 32; var x = c.getContext('2d');
    x.fillStyle = color; x.fillRect(4, 10, 24, 12); return (texCache['r' + color] = new T.CanvasTexture(c));
  }
  function emojiTex(e) {
    if (texCache['e' + e]) return texCache['e' + e];
    var c = document.createElement('canvas'); c.width = c.height = 96; var x = c.getContext('2d');
    x.font = '72px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(e, 48, 54);
    return (texCache['e' + e] = new T.CanvasTexture(c));
  }
  function clampNum(v, a, b, d) { v = +v; return isFinite(v) ? Math.max(a, Math.min(b, v)) : d; }
  function clean(r) {
    r = r || {};
    return { name: String(r.name || 'Efek').slice(0, 20), icon: String(r.icon || '✨').slice(0, 8),
      type: r.type === 'emoji' ? 'emoji' : 'orb', color: /^#[0-9a-fA-F]{6}$/.test(r.color || '') ? r.color : '#3d8bff',
      emoji: String(r.emoji || '✨').slice(0, 8), multi: !!r.multi, pattern: PATTERNS.indexOf(r.pattern) >= 0 ? r.pattern : 'orbit',
      count: Math.round(clampNum(r.count, 1, 30, 9)), size: clampNum(r.size, 6, 40, 18), speed: clampNum(r.speed, 1, 10, 5),
      dur: clampNum(r.dur, 1, 10, 5), move: String(r.move || 'Idle'), glow: !!r.glow };
  }

  /**
   * root: grup yang ikut posisi karakter; getSize(): Vector3 ukuran model; flash(k): kilatan lampu (0..1)
   */
  function create(root, getSize, flash) {
    var group = new T.Group(); root.add(group);
    var cur = null, t = 0, sprites = [], extras = [];
    function clear() {
      sprites.concat(extras).forEach(function (o) { group.remove(o); if (o.material) o.material.dispose(); if (o.geometry) o.geometry.dispose(); });
      sprites = []; extras = []; cur = null; if (flash) flash(0);
    }
    function play(recipe) {
      clear(); cur = clean(recipe); t = 0;
      var n = cur.count;
      if (['shock', 'lightning', 'rainbow'].indexOf(cur.pattern) < 0) {
        for (var i = 0; i < n; i++) {
          var col = cur.multi ? RAINBOW[i % RAINBOW.length] : cur.color;
          var tex = cur.type === 'emoji' ? emojiTex(cur.emoji) : cur.pattern === 'confetti' ? rectTex(col) : orbTex(col);
          var s = new T.Sprite(new T.SpriteMaterial({ map: tex, transparent: true, depthWrite: false,
            blending: cur.type === 'orb' && cur.pattern !== 'confetti' ? T.AdditiveBlending : T.NormalBlending }));
          group.add(s); sprites.push(s);
        }
      }
      var sz = getSize() || new T.Vector3(1, 1, 1), H = sz.y / 1.15;
      if (cur.glow) {
        var gs = new T.Sprite(new T.SpriteMaterial({ map: orbTex(cur.type === 'orb' ? cur.color : '#ffffff'), transparent: true, depthWrite: false, blending: T.AdditiveBlending }));
        gs.scale.set(H * 1.3, H * 1.3, 1); gs.position.z = -sz.z * 0.3; gs.userData.glow = true; group.add(gs); extras.push(gs);
      }
      if (cur.pattern === 'shock') {
        for (var w = 0; w < n; w++) {
          var ring = new T.Mesh(new T.RingGeometry(0.92, 1, 48), new T.MeshBasicMaterial({ color: cur.multi ? RAINBOW[w % 7] : cur.color, transparent: true, side: T.DoubleSide, depthWrite: false, blending: T.AdditiveBlending }));
          ring.rotation.x = -Math.PI / 2; ring.position.y = -H / 2; ring.userData.shock = w; group.add(ring); extras.push(ring);
        }
      }
      if (cur.pattern === 'rainbow') {
        var cols = cur.multi ? RAINBOW : [cur.color, cur.color, cur.color];
        cols.forEach(function (c, i) {
          var arc = new T.Mesh(new T.TorusGeometry(H * (0.95 - i * 0.07), H * 0.03, 6, 48, Math.PI), new T.MeshBasicMaterial({ color: c, transparent: true, depthWrite: false }));
          arc.position.set(0, -H / 2, -sz.z * 0.8); arc.userData.rainbow = true; group.add(arc); extras.push(arc);
        });
      }
      if (cur.pattern === 'lightning') {
        for (var b = 0; b < n; b++) {
          var lg = new T.BufferGeometry(); lg.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(8 * 3), 3));
          var ln = new T.Line(lg, new T.LineBasicMaterial({ color: cur.multi ? RAINBOW[b % 7] : cur.color, transparent: true }));
          ln.userData.bolt = b; group.add(ln); extras.push(ln);
        }
      }
      return cur;
    }
    function update(dt) {
      if (!cur) return;
      t += dt;
      if (t > cur.dur) { clear(); return; }
      var sz = getSize() || new T.Vector3(1, 1, 1), H = sz.y / 1.15, k = H / 300;
      var fade = Math.min(1, t * 3) * (t > cur.dur - 0.5 ? Math.max(0, (cur.dur - t) / 0.5) : 1);
      var n = sprites.length;
      for (var i = 0; i < n; i++) {
        var p = particle(i, n, t, cur), s = sprites[i];
        s.position.set((p.x - 260) * k, (220 - p.y) * k, (p.front ? 1 : -1) * sz.z * 0.55);
        var sc = cur.size * 2 * p.s * k * 1.1; s.scale.set(sc, sc, 1);
        s.material.opacity = p.a * fade; s.material.rotation = -(p.rot || 0);
        s.renderOrder = p.front ? 2 : 0;
      }
      extras.forEach(function (o) {
        var u = o.userData;
        if (u.glow) o.material.opacity = (0.35 + 0.35 * Math.abs(Math.sin(t * 3))) * fade;
        if (u.shock != null) { var q = ((t * cur.speed / 5) * 0.8 + u.shock / cur.count) % 1, r = H * (0.2 + q * 1.1); o.scale.set(r, r * 0.999, 1); o.material.opacity = (1 - q) * fade; }
        if (u.rainbow) o.material.opacity = 0.6 * fade * Math.min(1, t);
        if (u.bolt != null) {
          var fl = (t * cur.speed / 5 * 1.5) % 1, on = fl < 0.18;
          o.visible = on;
          if (on) {
            var seed = Math.floor(t * cur.speed / 5 * 1.5), a = o.geometry.attributes.position.array;
            var x = (((seed * 97 + u.bolt * 151) % 360) - 180) * k, y = H * 1.3;
            for (var z = 0; z < 8; z++) { a[z * 3] = x; a[z * 3 + 1] = y; a[z * 3 + 2] = sz.z * 0.4; x += Math.sin(seed * 7 + u.bolt * 3 + z * 11) * 40 * k; y -= H * 1.6 / 7; }
            o.geometry.attributes.position.needsUpdate = true; o.material.opacity = fade;
          }
          if (u.bolt === 0 && flash) flash(on ? (0.18 - fl) * 5 * fade : 0);
        }
      });
    }
    return { play: play, update: update, stop: clear, active: function () { return !!cur; } };
  }

  global.YFRecipe = { create: create, clean: clean, PATTERNS: PATTERNS };
})(window);
