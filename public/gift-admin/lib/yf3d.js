/*
 * YF3D: mesin karakter 3D Your Friends (dipakai karakter melayang & halaman preview).
 *
 * - Daftar hewan + nama animasi standar: Idle, Walk, Trot, Run, Sit, Meow, Jump, Eat, Look, Sound.
 * - Bingkai otomatis: seluruh badan selalu masuk, juga saat hewan menghadap samping.
 * - Menghadap arah gerak (setFacing), menoleh sendiri saat diam, Putar 360°, mode Lihat 3D.
 * - Gerak buatan (prosedural) untuk model tanpa animasi (bebek) atau efek yang tidak ada di model.
 * Model lokal dimuat dari /yf-local/ (dilayani dari assets APK oleh WebView).
 */
var YF3D = (function () {
  'use strict';
  var LOCAL = '/yf-local/models/';
  var ANIMALS = {
    cat:   { name: 'Kucing', url: 'https://vinish-models.pages.dev/cats/orange-tabby.glb', yaw: 0,
             fx: ['Idle', 'Walk', 'Trot', 'Run', 'Sit', 'Meow'], sound: 'Meong!',
             credit: 'Model “Orange Tabby” oleh vinish.dev · CC BY 4.0' },
    pug:   { name: 'Anjing Pug', url: LOCAL + 'pug.glb', yaw: 0, fx: ['Idle', 'Walk', 'Run', 'Jump', 'Sound'], sound: 'Guk guk!' },
    fox:   { name: 'Rubah', url: LOCAL + 'fox.glb', yaw: 0, fx: ['Idle', 'Look', 'Walk', 'Run', 'Jump', 'Eat'], sound: 'Yip!' },
    pig:   { name: 'Babi', url: LOCAL + 'pig.glb', yaw: 0, fx: ['Idle', 'Walk', 'Run', 'Jump', 'Sound'], sound: 'Oink oink!' },
    llama: { name: 'Llama', url: LOCAL + 'llama.glb', yaw: 0, fx: ['Idle', 'Walk', 'Run', 'Jump', 'Sound'], sound: 'Mmmh!' },
    cow:   { name: 'Sapi', url: LOCAL + 'cow.glb', yaw: 0, fx: ['Idle', 'Walk', 'Run', 'Jump', 'Sound'], sound: 'Mooo!' },
    horse: { name: 'Kuda', url: LOCAL + 'horse.glb', yaw: 0, fx: ['Idle', 'Walk', 'Run', 'Jump', 'Sound'], sound: 'Hiiih!' },
    duck:  { name: 'Bebek', builtin: 'duck', yaw: 0, fx: ['Idle', 'Walk', 'Run', 'Jump', 'Sound'], sound: 'Kwek kwek!', procedural: true },
    wolf:  { name: 'Serigala', url: LOCAL + 'wolf.glb', yaw: 0, fx: ['Idle', 'Look', 'Walk', 'Run', 'Jump', 'Attack'], sound: 'Auuuu!' },
    husky: { name: 'Husky', url: LOCAL + 'husky.glb', yaw: 0, fx: ['Idle', 'Look', 'Walk', 'Run', 'Jump', 'Eat'], sound: 'Guk!' },
    shiba: { name: 'Shiba Inu', url: LOCAL + 'shiba.glb', yaw: 0, fx: ['Idle', 'Look', 'Walk', 'Run', 'Jump', 'Eat'], sound: 'Wan wan!' },
    deer:  { name: 'Rusa', url: LOCAL + 'deer.glb', yaw: 0, fx: ['Idle', 'Look', 'Walk', 'Run', 'Jump', 'Eat'], sound: 'Mbeek!' },
    bull:  { name: 'Banteng', url: LOCAL + 'bull.glb', yaw: 0, fx: ['Idle', 'Walk', 'Run', 'Jump', 'Attack', 'Eat'], sound: 'Mhoooo!' },
    sheep: { name: 'Domba', url: LOCAL + 'sheep.glb', yaw: 0, fx: ['Idle', 'Walk', 'Trot', 'Jump', 'Sound'], sound: 'Mbeeek!' },
    // Karakter rahasia (terbuka lewat menu Kode Gift)
    robot:  { name: 'Robot V1', builtin: 'parted', preset: 'robot', url: LOCAL + 'robot.glb', tex: LOCAL + 'robot_tex.jpg', secret: true, yaw: 0,
              sound: 'Bip bup! 🤖', fx: ['Idle', 'Wave', 'Nod', 'Dance', 'Robo', 'Cheer', 'Spin', 'Kiss', 'Laugh', 'Think', 'Bow', 'Clap', 'Salute', 'Love', 'Star', 'Fly', 'Shock', 'Sad', 'Angry', 'Sleep', 'Jump', 'Walk'] },
    nala:   { name: 'Nala', builtin: 'chibi', kind: 'nala', secret: true, yaw: 0, sound: 'Haii! 💗',
              fx: ['Idle', 'Wave', 'Walk', 'Run', 'Jump', 'Dance', 'Selfie', 'Clap', 'Shy', 'Hug', 'Sleep', 'Love'] },
    nabila: { name: 'Nabila', builtin: 'chibi', kind: 'nabila', secret: true, yaw: 0, sound: 'Hehe 🌸',
              fx: ['Idle', 'Wave', 'Thumb', 'Pout', 'Rose', 'Look', 'Walk', 'Run', 'Jump', 'Dance', 'Selfie', 'Clap', 'Shy', 'Hug', 'Sleep', 'Love'] },
    zebra: { name: 'Zebra', url: LOCAL + 'zebra.glb', yaw: 0, fx: ['Idle', 'Walk', 'Trot', 'Jump', 'Sound'], sound: 'Hiiih!' }
  };
  var NEW = ['shiba', 'husky', 'wolf', 'sheep', 'bull', 'zebra', 'deer'];
  var ORDER = ['robot', 'nabila', 'nala', 'cat', 'pug', 'shiba', 'husky', 'wolf', 'fox', 'pig', 'sheep', 'llama', 'cow', 'bull', 'horse', 'zebra', 'deer', 'duck'];
  // Karakter dari gift online (diunduh aplikasi ke HP, dilayani lewat /yf-local/gift/...)
  try {
    (window.YF_ONLINE || []).slice().reverse().forEach(function (c) {
      if (!c || !c.id || ANIMALS[c.id]) return;
      c.secret = true; c.online = true; c.yaw = +c.yaw || 0; ANIMALS[c.id] = c; ORDER.unshift(c.id);
    });
  } catch (e) {}
  /** Gaya karakter: normal, lucu (kepala besar, warna lembut, hati), ganas (gelap, kemerahan, siaga). */
  var STYLES = { normal: 'Normal', lucu: 'Lucu', ganas: 'Ganas' };
  var LABELS = { Idle: 'Diam', Walk: 'Jalan', Trot: 'Lari kecil', Run: 'Lari', Sit: 'Duduk', Meow: 'Meong',
                 Jump: 'Lompat', Eat: 'Makan', Look: 'Mengintai', Sound: 'Bersuara', Attack: 'Menyerang',
                 Wave: 'Melambai', Dance: 'Menari', Selfie: 'Selfie', Clap: 'Tepuk tangan', Shy: 'Malu', Hug: 'Peluk',
                 Sleep: 'Tidur', Love: 'Kirim cinta', Thumb: '👍 Jempol', Pout: '😗 Cemberut', Rose: '🌹 Kasih mawar',
                 Nod: '🙂 Mengangguk', Salute: '🫡 Hormat', Shock: '😲 Kaget', Sad: '😢 Sedih', Fly: '🚀 Terbang', Robo: '🤖 Joget robot', Bounce: '🟢 Pantul jeli', Jelly: '🍮 Goyang jeli', Float: '👻 Melayang', Roll: '🔵 Berguling', Shake: '🙅 Geleng', Peek: '🫣 Mengintip', Flip: '🤸 Salto', Shy: '😳 Malu', Spin: '🌀 Berputar', Bow: '🙇 Membungkuk', Cheer: '🙌 Sorak', Think: '🤔 Berpikir', Laugh: '😂 Tertawa', Kiss: '😘 Cium jauh', Angry: '😤 Ngambek', Star: '✨ Berkilau' };
  LABELS.Dance = LABELS.Dance || 'Menari';
  // Gerakan templat bentuk tubuh (rig.js)
  [['TailWag', '🦊 Kibas ekor'], ['TailFan', '🪭 Kipas ekor'], ['Ears', '👂 Telinga'], ['TailSpin', '💫 Ekor berputar'], ['TailWave', '🌊 Gelombang ekor'],
   ['Howl', '🌙 Melolong'], ['Stretch', '🙆 Menggeliat'], ['Chase', '🔁 Kejar ekor'], ['Scratch', '🐾 Garuk telinga'], ['Swim', '🐟 Berenang'],
   ['Wiggle', '〰️ Meliuk cepat'], ['Puff', '🐡 Mengembang'], ['FloatSleep', '🫧 Tidur mengapung'], ['Sway', '🍃 Bergoyang'], ['Bloom', '🌸 Mekar'],
   ['TopSpin', '🌀 Kelopak berputar'], ['Wilt', '🥀 Layu & segar']].forEach(function (l) { if (!LABELS[l[0]]) LABELS[l[0]] = l[1]; });
  /** Nama aksi mesin chibi untuk tiap efek + lama aksi (detik, lalu kembali Diam). */
  var CHIBI_ACT = { Idle: 'idle', Walk: 'walk', Trot: 'walk', Run: 'run', Jump: 'jump', Wave: 'wave', Dance: 'dance',
                    Selfie: 'selfie', Clap: 'clap', Shy: 'shy', Hug: 'hug', Sleep: 'sleep', Love: 'love', Thumb: 'thumb',
                    Pout: 'pout', Look: 'look', Rose: 'rose', Sound: 'wave', Meow: 'wave',
                    Nod: 'nod', Salute: 'salute', Shock: 'shock', Sad: 'sad', Fly: 'fly', Robo: 'robo', Spin: 'spin', Bow: 'bow', Cheer: 'cheer', Think: 'think', Laugh: 'laugh', Kiss: 'kiss', Angry: 'angry', Star: 'star' };
  var CHIBI_DUR = { wave: 2.6, jump: 3.3, love: 2.6, selfie: 3.4, clap: 3, shy: 3.2, hug: 3.2, thumb: 2.6, pout: 3, look: 3.5, rose: 3.8,
                    nod: 2.2, salute: 2.8, shock: 2.2, sad: 4, fly: 5, robo: 5, spin: 2, bow: 2.6, cheer: 3, think: 3.5, laugh: 3, kiss: 2.6, angry: 3, star: 2.6 };
  var CREDITS = 'Robot V1: model VNXY 3D Studio · Nala & Nabila: dibuat Your Friends · Hewan ternak, anjing, serigala, rusa, banteng, rubah: Quaternius (CC0) · Bebek: dibuat Your Friends · ' +
                'Kucing: “Orange Tabby” vinish.dev (CC BY 4.0) · three.js (MIT)';

  /** Gambar simbol kecil (hati / tanda marah) untuk gaya Lucu & Ganas. */
  function symbolSprite(kind) {
    var c = document.createElement('canvas'); c.width = c.height = 64;
    var g = c.getContext('2d');
    if (kind === 'heart') {
      g.fillStyle = '#ff5c93';
      g.beginPath(); g.moveTo(32, 54);
      g.bezierCurveTo(4, 34, 8, 10, 24, 12); g.bezierCurveTo(30, 13, 32, 18, 32, 22);
      g.bezierCurveTo(32, 18, 34, 13, 40, 12); g.bezierCurveTo(56, 10, 60, 34, 32, 54); g.fill();
      g.fillStyle = 'rgba(255,255,255,.7)'; g.beginPath(); g.arc(22, 22, 5, 0, 7); g.fill();
    } else {
      g.strokeStyle = '#ff2a2a'; g.lineWidth = 8; g.lineCap = 'round';
      [[0, 0], [1, 0], [0, 1], [1, 1]].forEach(function (q) {
        var x = q[0] ? 40 : 24, y = q[1] ? 40 : 24, dx = q[0] ? 1 : -1, dy = q[1] ? 1 : -1;
        g.beginPath(); g.moveTo(x, y + dy * 14); g.quadraticCurveTo(x, y, x + dx * 14, y); g.stroke();
      });
    }
    var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthTest: false }));
    sp.renderOrder = 10;
    return sp;
  }

  /** Bebek low-poly buatan sendiri (tanpa file model). Menghadap +Z. */
  function buildDuck() {
    var M = function (c, r) { return new THREE.MeshStandardMaterial({ color: c, roughness: r || 0.6, flatShading: true }); };
    var yellow = M(0xF2B705), orange = M(0xF26B0F), dark = M(0x1d1d1d), white = M(0xffffff, 0.3);
    dark.name = 'Eye';
    var g = new THREE.Group(), p = {};
    var body = new THREE.Mesh(new THREE.SphereGeometry(0.5, 14, 10), yellow);
    body.scale.set(1, 0.85, 1.25); body.position.y = 0.55; g.add(body);
    var tail = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.35, 8), yellow);
    tail.position.set(0, 0.78, -0.62); tail.rotation.x = -2.2; g.add(tail);
    var head = new THREE.Group(); head.position.set(0, 1.1, 0.38); g.add(head); p.head = head;
    head.add(new THREE.Mesh(new THREE.SphereGeometry(0.34, 14, 10), yellow));
    var beakTop = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.07, 0.28), orange);
    beakTop.position.set(0, -0.02, 0.38); head.add(beakTop);
    var beakLow = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.05, 0.22), orange);
    beakLow.position.set(0, -0.09, 0.35); head.add(beakLow); p.beakLow = beakLow;
    [-1, 1].forEach(function (s) {
      var eye = new THREE.Mesh(new THREE.SphereGeometry(0.065, 10, 8), dark); eye.position.set(0.15 * s, 0.1, 0.27); head.add(eye);
      var shine = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 6), white); shine.position.set(0.16 * s, 0.13, 0.33); head.add(shine);
      var wing = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), yellow);
      wing.scale.set(0.35, 0.7, 1.1); wing.position.set(0.48 * s, 0.6, -0.05); g.add(wing); p['wing' + s] = wing;
      var legG = new THREE.Group(); legG.position.set(0.18 * s, 0.22, 0.05); g.add(legG); p['leg' + s] = legG;
      var leg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.24, 6), orange); leg.position.y = -0.1; legG.add(leg);
      var foot = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.04, 0.24), orange); foot.position.set(0, -0.22, 0.08); legG.add(foot);
    });
    g.userData.parts = p;
    return g;
  }

  /**
   * opts: { el, animal, orbit (bool, untuk preview), background (hex|null),
   *         onReady(api), onError(msg), onProgress(pct), margin (default 1.08) }
   */
  function create(opts) {
    var info = ANIMALS[opts.animal] || ANIMALS.cat;
    var el = opts.el;
    var W = function () { return Math.max(1, el.clientWidth || window.innerWidth); };
    var H = function () { return Math.max(1, el.clientHeight || window.innerHeight); };

    var scene = new THREE.Scene();
    if (opts.background != null) scene.background = new THREE.Color(opts.background);
    var camera = new THREE.PerspectiveCamera(32, W() / H(), 0.01, 200);
    var renderer = new THREE.WebGLRenderer({ antialias: true, alpha: opts.background == null, preserveDrawingBuffer: !!opts.preserve });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, opts.orbit ? 2 : 1.5));
    renderer.setSize(W(), H());
    if (opts.background == null) renderer.setClearColor(0x000000, 0);
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    el.appendChild(renderer.domElement);
    var hemi = new THREE.HemisphereLight(0xffffff, 0x55566a, 2.0); scene.add(hemi);
    var key = new THREE.DirectionalLight(0xffffff, 2.6); key.position.set(2, 4, 3); scene.add(key);
    var fill = new THREE.DirectionalLight(0xffb36b, 1.0); fill.position.set(-3, 1, -2); scene.add(fill);

    // root: arah hadap & putaran | hop: lompatan/goyangan buatan | model
    var root = new THREE.Group(); scene.add(root);
    // Resep efek dari panel (partikel + cahaya + gerakan)
    var hemiBase = null, recipe = window.YFRecipe ? window.YFRecipe.create(root, function () { return size; }, function (k) {
      if (hemiBase == null) hemiBase = hemi.intensity;
      hemi.intensity = hemiBase * (1 + k * 1.5);
      if (!k) hemiBase = null;
    }) : null;
    var hop = new THREE.Group(); root.add(hop);
    var orbit = null;
    if (opts.orbit && THREE.OrbitControls) {
      orbit = new THREE.OrbitControls(camera, renderer.domElement);
      orbit.enableDamping = true; orbit.enablePan = false; orbit.maxPolarAngle = Math.PI * 0.85;
    }

    var mixer = null, actions = {}, active = null, model = null, size = null, ready = false;
    var state = {
      facing: 0, facingAt: 0, yaw: 0, spinFrom: null, spinAt: 0,
      viewYaw: 0, viewPitch: 0, viewing: false,
      fx: 'Idle', fxAt: 0, hopUntil: 0
    };

    var sideAmt = 0; // 0 = menghadap depan, 1 = menghadap samping
    function fit() {
      if (!size) return;
      var t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      var aspect = camera.aspect;
      // Lebar yang terlihat tergantung arah hadap: depan = lebar badan, samping = panjang badan.
      // Preview (bisa diputar bebas) selalu memakai yang terbesar.
      var horiz = opts.orbit ? Math.max(size.x, size.z) : size.x + (Math.max(size.x, size.z) - size.x) * sideAmt;
      var dH = (size.y / 2) / t;
      var dW = (horiz / 2) / (t * aspect);
      // + setengah kedalaman badan: bagian terdekat ke kamera tampak paling besar
      var dist = Math.max(dH, dW) * (opts.margin || 1.1) + Math.max(size.x, size.z) / 2;
      camera.position.set(0, size.y * 0.12, dist);
      camera.lookAt(0, 0, 0);
      camera.near = dist / 100; camera.far = dist * 10;
      camera.updateProjectionMatrix();
      if (orbit) { orbit.target.set(0, 0, 0); orbit.minDistance = dist * 0.5; orbit.maxDistance = dist * 2.2; orbit.update(); }
    }

    /** Bagian layar (0..1) yang ditempati badan hewan, termasuk saat menghadap samping. */
    function bounds() {
      if (!size) return { left: 0.15, top: 0.15, right: 0.15, bottom: 0.15 };
      var horiz = size.x, pts = [], x0 = 1, x1 = 0, y0 = 1, y1 = 0;
      [-1, 1].forEach(function (sx) { [-1, 1].forEach(function (sy) { [-1, 1].forEach(function (sz) {
        pts.push(new THREE.Vector3(sx * horiz / 2, sy * size.y / 2, sz * size.z / 2));
      }); }); });
      camera.updateMatrixWorld();
      pts.forEach(function (p) {
        p.project(camera);
        var x = (p.x + 1) / 2, y = (1 - p.y) / 2;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      });
      var c = function (v) { return Math.max(0, Math.min(0.45, v)); };
      return { left: c(x0), top: c(y0), right: c(1 - x1), bottom: c(1 - y1) };
    }

    function clipFor(name) {
      if (actions[name]) return name;
      var map = { Trot: 'Run', Look: 'Idle', Eat: 'Idle', Sit: 'Idle', Meow: 'Idle', Sound: 'Idle', Jump: 'Idle', Attack: 'Jump' };
      var alt = map[name];
      if (alt && actions[alt]) return alt;
      return actions.Idle ? 'Idle' : Object.keys(actions)[0];
    }

    function play(name) {
      if (chibi) {
        state.fx = name; state.fxAt = performance.now();
        if (name === 'Love') chibi.emit('heart', 10);
        if (name === 'Wave' || name === 'Sound') chibi.emit('heart', 3);
        return;
      }
      if (style === 'ganas' && (name === 'Sound' || name === 'Meow') && actions.Attack) name = 'Attack';
      state.fx = name; state.fxAt = performance.now();
      if (name === 'Jump' && !actions.Jump) state.hopUntil = performance.now() + 900;
      if (name === 'Sound' || name === 'Meow' && !actions.Meow) state.hopUntil = performance.now() + 500;
      if (!mixer) return;
      var c = clipFor(name);
      var a = actions[c];
      if (!a) return;
      a.reset().fadeIn(0.18).play();
      if (active && active !== a) active.fadeOut(0.18);
      active = a;
    }

    var chibi = null;
    var style = STYLES[opts.style] && ['chibi', 'parted', 'rig'].indexOf(info.builtin) < 0 ? opts.style : 'normal';
    var headBone = null, headBase = null, mats = [], fxSprite = null;
    function applyStyle() {
      if (!model) return;
      mats.forEach(function (m) {
        m.color.copy(m.userData.yfColor);
        if (m.emissive) m.emissive.setHex(0x000000);
        var hsl = {}, eye = /eye/i.test(m.name || '');
        if (style === 'ganas') {
          if (eye) { m.color.setRGB(1, 0.05, 0.02); if (m.emissive) m.emissive.setRGB(0.9, 0, 0); } // mata merah menyala
          else { m.color.getHSL(hsl); m.color.setHSL(hsl.h, Math.min(1, hsl.s * 1.15), hsl.l * 0.5); }
        }
      });
      if (fxSprite) { root.remove(fxSprite); fxSprite = null; }
      if (style !== 'normal') { fxSprite = symbolSprite(style === 'lucu' ? 'heart' : 'anger'); root.add(fxSprite); }
    }
    function onModel(scn, anims) {
      model = scn;
      if (!chibi) model.traverse(function (o) {
        if (!headBone && /^head$/i.test(o.name)) headBone = o;
        if (o.isMesh) {
          o.material = Array.isArray(o.material) ? o.material.map(function (m) { return m.clone(); }) : o.material.clone();
          [].concat(o.material).forEach(function (m) { if (m.color) { m.userData.yfColor = m.color.clone(); mats.push(m); } });
        }
      });
      if (!headBone) model.traverse(function (o) { if (!headBone && /head/i.test(o.name) && !/end/i.test(o.name)) headBone = o; });
      if (!headBone && model.userData.parts) headBone = model.userData.parts.head;
      if (headBone) headBase = headBone.scale.clone();
      var box = new THREE.Box3().setFromObject(model);
      size = box.getSize(new THREE.Vector3());
      size.y *= 1.15; // ruang untuk kepala besar (Lucu) & simbol di atas kepala
      var center = box.getCenter(new THREE.Vector3());
      model.position.sub(center);
      hop.add(model);
      // Model gift online: animasi bawaan GLB (nama klipnya bebas) diabaikan, pakai gerak buatan yang sesuai tombol
      if (anims && anims.length && !info.soft) {
        mixer = new THREE.AnimationMixer(model);
        anims.forEach(function (clip) { actions[clip.name] = mixer.clipAction(clip); });
      }
      applyStyle();
      fit();
      ready = true;
      play('Idle');
      if (opts.onReady) opts.onReady(api);
    }
    if (info.builtin === 'duck') {
      setTimeout(function () { onModel(buildDuck(), null); }, 0);
    } else if (info.builtin === 'parted') {
      // Model GLB tanpa tulang (VNXY): dipotong jadi bagian-bagian lalu digerakkan
      renderer.outputEncoding = THREE.LinearEncoding; renderer.toneMapping = THREE.NoToneMapping;
      hemi.color.setHex(0xffffff); hemi.groundColor.setHex(0x606070); hemi.intensity = 1.05;
      key.intensity = 0.5; fill.intensity = 0.2;
      var loadModel = function (tex) {
        new THREE.GLTFLoader().load(info.url, function (gltf) {
          chibi = window.YFParted.build(gltf.scene, tex, info.preset);
          onModel(chibi.group, null);
        }, undefined, function (e) { if (opts.onError) opts.onError('Model gagal dimuat.'); });
      };
      if (info.tex) new THREE.TextureLoader().load(info.tex, function (tex) { tex.flipY = false; loadModel(tex); },
        undefined, function () { loadModel(null); });
      else loadModel(null);
    } else if (info.builtin === 'rig') {
      // Templat bentuk tubuh (hewan berkaki 4, berekor, ikan, benda): dipotong per titik sendi
      renderer.outputEncoding = THREE.LinearEncoding; renderer.toneMapping = THREE.NoToneMapping;
      hemi.color.setHex(0xffffff); hemi.groundColor.setHex(0x606070); hemi.intensity = 1.05;
      key.intensity = 0.5; fill.intensity = 0.2;
      var loadRig = function (tex) {
        new THREE.GLTFLoader().load(info.url, function (gltf) {
          try { chibi = window.YFRig.build(gltf.scene, tex, info.rig || {}); onModel(chibi.group, null); }
          catch (e) { if (opts.onError) opts.onError('Model gagal disiapkan.'); }
        }, undefined, function () { if (opts.onError) opts.onError('Model gagal dimuat.'); });
      };
      if (info.tex) new THREE.TextureLoader().load(info.tex, function (tex) { tex.flipY = false; loadRig(tex); }, undefined, function () { loadRig(null); });
      else loadRig(null);
    } else if (info.object) {
      // objek three.js siap pakai (contoh karakter di panel pembuat)
      setTimeout(function () { onModel(info.object, null); }, 0);
    } else if (info.builtin === 'chibi') {
      setTimeout(function () {
        // Karakter chibi memakai lampu lembut tanpa tone mapping (warna pastel tidak pudar)
        renderer.outputEncoding = THREE.LinearEncoding; renderer.toneMapping = THREE.NoToneMapping;
        hemi.color.setHex(0xfff4ee); hemi.groundColor.setHex(0x3a2838); hemi.intensity = 0.85;
        key.intensity = 0.95; fill.color.setHex(0xff9ad5); fill.intensity = 0.45;
        chibi = window.YFChibi.build(info.kind);
        chibi.setOutfit(parseInt(opts.outfit, 10) || 0);
        if (opts.mask === true || opts.mask === 'true') chibi.setMask(true);
        onModel(chibi.group, null);
      }, 0);
    } else {
      if (info.soft) { // model VNXY (warna sudah jadi): lampu lembut tanpa tone mapping
        renderer.outputEncoding = THREE.LinearEncoding; renderer.toneMapping = THREE.NoToneMapping;
        hemi.color.setHex(0xffffff); hemi.groundColor.setHex(0x606070); hemi.intensity = 1.05;
        key.intensity = 0.5; fill.intensity = 0.2;
      }
      new THREE.GLTFLoader().load(info.url, function (gltf) {
        // gift online: satukan & ringankan model (hemat memori HP), animasi bawaan tidak dipakai
        if (info.soft && window.YFParted && window.YFParted.lite) { try { onModel(window.YFParted.lite(gltf.scene), null); return; } catch (e) {} }
        onModel(gltf.scene, gltf.animations);
      }, function (xhr) {
      if (opts.onProgress && xhr.total > 0) opts.onProgress(Math.round(xhr.loaded / xhr.total * 100));
    }, function (err) {
      if (window.console) console.error('Model 3D gagal dimuat', err);
      if (opts.onError) opts.onError('Model gagal dimuat. Periksa koneksi lalu coba lagi.');
    });
    }

    // Emoji melayang untuk model utuh (gift online & hewan tanpa mesin chibi)
    var floaters = [], lastEmit = 0;
    var EMO = { Love: '💗', Sleep: '💤', Dance: '🎵', Kiss: '😘', Laugh: '😂', Angry: '💢', Star: '✨', Think: '❓', Cheer: '🎉', Wave: '👋', Shy: '💗', Float: '✨', Jelly: '💦' };
    function emitEmoji(txt) {
      if (!size) return;
      var c = document.createElement('canvas'); c.width = c.height = 96; var g = c.getContext('2d');
      g.font = '72px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, 48, 54);
      var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
      var s0 = size.y * 0.16; sp.scale.set(s0, s0, 1);
      sp.position.set((Math.random() - 0.5) * size.x * 0.8, size.y * 0.3, size.z * 0.3);
      sp.userData = { t: 0, vx: (Math.random() - 0.5) * size.y * 0.15 }; root.add(sp); floaters.push(sp);
    }
    var clock = new THREE.Clock(), t = 0, alive = true;
    function frame() {
      if (!alive) return;
      requestAnimationFrame(frame);
      var dt = Math.min(clock.getDelta(), 0.05); t += dt;
      var now = performance.now();
      if (mixer) mixer.update(dt);
      // ---- Gaya Lucu / Ganas ----
      if (headBone && headBase) {
        var hk = style === 'lucu' ? 1.5 : style === 'ganas' ? 1.06 : 1;
        headBone.scale.copy(headBase).multiplyScalar(hk);
      }
      if (fxSprite && size) {
        var hp = new THREE.Vector3();
        if (headBone) { headBone.getWorldPosition(hp); root.worldToLocal(hp); } else hp.set(0, size.y * 0.3, 0);
        var cyc = (t % 2.6) / 2.6, sz = size.y * 0.22;
        fxSprite.position.set(hp.x + size.y * 0.12, hp.y + size.y * (style === 'lucu' ? 0.15 + cyc * 0.08 : 0.12), hp.z);
        fxSprite.material.opacity = style === 'lucu' ? Math.sin(cyc * Math.PI) : 0.55 + 0.45 * Math.abs(Math.sin(t * 5));
        fxSprite.scale.set(sz * (style === 'ganas' ? 0.9 + 0.15 * Math.abs(Math.sin(t * 5)) : 1), sz, 1);
      }

      // ---- Arah hadap ----
      var target;
      if (state.spinFrom !== null) {
        var p = Math.min(1, (now - state.spinAt) / 1800);
        state.yaw = state.spinFrom + p * Math.PI * 2;
        if (p >= 1) { state.spinFrom = null; state.yaw = state.yaw % (Math.PI * 2); }
      } else {
        var moving = state.facing !== 0 && now - state.facingAt < 1200;
        if (moving) target = state.facing * Math.PI / 2;
        else if (state.fx === 'Idle' || state.fx === 'Look') target = Math.sin(t * 0.55) * (state.fx === 'Look' ? 0.9 : 0.55); // menoleh sendiri
        else target = 0;
        if (orbit) target = moving ? target : 0;
        state.yaw += (target - state.yaw) * Math.min(1, dt * 6);
      }
      // ---- Mode Lihat 3D: kembali pelan ke depan setelah selesai ----
      if (!state.viewing) { state.viewYaw *= 0.9; state.viewPitch *= 0.9; }
      root.rotation.set(state.viewPitch, state.yaw + state.viewYaw + (+info.yaw || 0), 0);
      // Kamera mundur pelan saat badan menyamping (supaya ekor/kepala tidak terpotong)
      if (!orbit && size) {
        var want = Math.min(1, Math.abs(Math.sin(state.yaw + state.viewYaw)) + Math.abs(state.viewPitch) * 0.5);
        if (Math.abs(want - sideAmt) > 0.01) { sideAmt += (want - sideAmt) * Math.min(1, dt * 5); fit(); }
      }

      // ---- Gerak buatan ----
      var h = size ? size.y : 1;
      var hb = h / 1.15 / 2; // setengah tinggi asli (titik putar ada di tengah model)
      hop.position.set(0, 0, 0); hop.rotation.set(0, 0, 0); hop.scale.set(1, 1, 1);
      var calm = state.fx === 'Idle' || state.fx === 'Look';
      if (style === 'lucu' && calm) { // memantul imut
        var b2 = Math.sin(t * 3.2);
        hop.scale.set(1 - b2 * 0.025, 1 + b2 * 0.04, 1 - b2 * 0.025);
      } else if (style === 'ganas') { // badan kekar, merunduk siaga, sedikit bergetar
        hop.scale.set(1.08, 0.97, 1.08);
        if (calm) { hop.rotation.x = 0.05; hop.position.x = Math.sin(t * 40) * h * 0.003; }
      }
      if (chibi) {
        var ct = (now - state.fxAt) / 1000;
        if (chibi.rig) {
          var rd = chibi.dur(state.fx);
          if (rd && ct > rd) state.fx = 'Idle';
          chibi.update(t, dt, state.fx, ct);
        } else {
          var ca = CHIBI_ACT[state.fx] || 'idle';
          if (CHIBI_DUR[ca] && ct > CHIBI_DUR[ca]) { state.fx = 'Idle'; ca = 'idle'; }
          chibi.update(t, dt, ca, ct);
        }
      }
      if (!chibi && now < state.hopUntil) {
        var dur = state.fx === 'Jump' ? 900 : 500;
        var q = 1 - (state.hopUntil - now) / dur;
        hop.position.y = Math.sin(Math.max(0, Math.min(1, q)) * Math.PI) * h * (state.fx === 'Jump' ? 0.35 : 0.15);
      }
      var dp = model && model.userData.parts;
      if (dp) {
        var sp2 = state.fx === 'Walk' ? 9 : state.fx === 'Run' ? 16 : 0;
        dp.leg1.rotation.x = sp2 ? Math.sin(t * sp2) * 0.6 : 0;
        dp['leg-1'].rotation.x = sp2 ? -Math.sin(t * sp2) * 0.6 : 0;
        var flap = (state.fx === 'Run' || now < state.hopUntil) ? Math.sin(t * 22) * 0.6 : Math.sin(t * 2) * 0.05;
        dp.wing1.rotation.z = -Math.abs(flap); dp['wing-1'].rotation.z = Math.abs(flap);
        dp.beakLow.position.y = state.fx === 'Sound' && now - state.fxAt < 1200 ? -0.09 - Math.abs(Math.sin(t * 14)) * 0.07 : -0.09;
        dp.head.rotation.y = state.fx === 'Idle' ? Math.sin(t * 1.3) * 0.3 : 0;
      }
      if ((info.procedural || !mixer) && !chibi) {
        var spd = state.fx === 'Walk' ? 9 : state.fx === 'Run' ? 16 : 0;
        if (spd) { // jalan bergoyang khas bebek
          hop.rotation.z = Math.sin(t * spd) * 0.16;
          hop.position.y += Math.abs(Math.sin(t * spd)) * h * 0.04;
        // ---- gerak untuk karakter tanpa lengan / kaki (bola, jeli, hantu, ikan, benda) ----
        } else if (state.fx === 'Bounce') { // memantul gepeng-memanjang, dasar tetap di lantai
          var bp = (t * 1.6) % 1, up = bp < 0.18 ? 0 : Math.sin((bp - 0.18) / 0.82 * Math.PI);
          var sq = bp < 0.18 ? Math.sin(bp / 0.18 * Math.PI) : 0;
          var sy = 1 - sq * 0.28 + up * 0.08, sxz = 1 + sq * 0.2 - up * 0.04;
          hop.scale.set(sxz, sy, sxz); hop.position.y += (sy - 1) * hb + up * h * 0.3;
        } else if (state.fx === 'Jelly') { // bergoyang seperti agar-agar
          var jw = Math.sin(t * 9), jy = 1 + jw * 0.09;
          hop.scale.set(1 - jw * 0.07, jy, 1 - jw * 0.07); hop.position.y += (jy - 1) * hb; hop.rotation.z = Math.sin(t * 4.5) * 0.06;
        } else if (state.fx === 'Float') { // melayang naik-turun seperti hantu
          hop.position.y += h * (0.12 + Math.sin(t * 1.8) * 0.06); hop.rotation.z = Math.sin(t * 1.2) * 0.1; hop.position.x = Math.sin(t * 0.9) * h * 0.05;
        } else if (state.fx === 'Roll') { // berguling ke samping lalu kembali
          var rq = Math.min(1, (now - state.fxAt) / 2400), rr = Math.sin(rq * Math.PI);
          hop.rotation.z = -rq * Math.PI * 2; hop.position.x = rr * h * 0.35; hop.position.y += Math.abs(Math.sin(rq * Math.PI * 2)) * h * 0.06;
        } else if (state.fx === 'Nod') { // mengangguk (seluruh badan)
          hop.rotation.x = Math.max(0, Math.sin(t * 6)) * 0.22;
        } else if (state.fx === 'Shake') { // geleng-geleng
          var sk = Math.max(0, 1 - (now - state.fxAt) / 1600); hop.rotation.y = Math.sin(t * 16) * 0.45 * sk;
        } else if (state.fx === 'Peek') { // tenggelam lalu mengintip muncul
          var pq = Math.min(1, (now - state.fxAt) / 2600), dn = pq < 0.3 ? pq / 0.3 : pq < 0.6 ? 1 : 1 - (pq - 0.6) / 0.4;
          var py = 1 - dn * 0.55; hop.scale.set(1 + dn * 0.08, py, 1 + dn * 0.08); hop.position.y += (py - 1) * hb;
          if (pq > 0.6 && pq < 0.9) hop.rotation.z = Math.sin(t * 10) * 0.08;
        } else if (state.fx === 'Flip') { // salto ke belakang
          var fq = Math.min(1, (now - state.fxAt) / 1300);
          hop.rotation.x = -fq * Math.PI * 2; hop.position.y += Math.sin(fq * Math.PI) * h * 0.45;
        } else if (state.fx === 'Shy') { // malu: mengecil sambil bergoyang pelan
          hop.scale.setScalar(0.9 + Math.sin(t * 2) * 0.015); hop.position.y += -0.1 * hb; hop.rotation.z = Math.sin(t * 2.4) * 0.1; hop.rotation.y = 0.35;
        } else if (state.fx === 'Spin') { // berputar sekali lalu diam
          hop.rotation.y = Math.min(1, (now - state.fxAt) / 1600) * Math.PI * 2;
          hop.position.y += Math.sin(Math.min(1, (now - state.fxAt) / 1600) * Math.PI) * h * 0.08;
        } else if (state.fx === 'Bow') { // membungkuk hormat
          hop.rotation.x = Math.sin(Math.min(1, (now - state.fxAt) / 2400) * Math.PI) * 0.45;
        } else if (state.fx === 'Cheer') { // melompat-lompat gembira
          var chh = Math.abs(Math.sin(t * 7)); hop.position.y += chh * h * 0.12; hop.scale.y = 1 + (1 - chh) * 0.04;
        } else if (state.fx === 'Laugh') { // terguncang tertawa
          hop.position.y += Math.abs(Math.sin(t * 22)) * h * 0.015; hop.rotation.x = -0.08; hop.rotation.z = Math.sin(t * 22) * 0.03;
        } else if (state.fx === 'Angry') { // ngambek, bergetar
          hop.position.x = Math.sin(t * 35) * h * 0.006; hop.rotation.y = Math.sin(t * 2) * 0.5; hop.scale.set(1.04, 0.97, 1.04);
        } else if (state.fx === 'Think') { // memiringkan badan, berpikir
          hop.rotation.z = 0.12 + Math.sin(t * 1.5) * 0.03;
        } else if (state.fx === 'Kiss' || state.fx === 'Star') { // condong lalu bersinar
          hop.rotation.x = -0.08; hop.scale.setScalar(1 + Math.abs(Math.sin(t * 5)) * 0.03);
        } else if (state.fx === 'Wave') { // menyapa: miring kiri-kanan sambil memantul kecil
          hop.rotation.z = Math.sin(t * 8) * 0.12; hop.position.y += Math.abs(Math.sin(t * 8)) * h * 0.02;
        } else if (state.fx === 'Love') { // berdebar
          var hb = Math.pow(Math.abs(Math.sin(t * 4)), 6); hop.scale.set(1 + hb * 0.06, 1 + hb * 0.06, 1 + hb * 0.06);
          hop.rotation.z = Math.sin(t * 2) * 0.06;
        } else if (state.fx === 'Sleep') { // terkantuk-kantuk
          hop.rotation.z = 0.18 + Math.sin(t * 1.2) * 0.03; hop.rotation.x = 0.08; hop.scale.y = 1 + Math.sin(t * 1.3) * 0.015;
        } else if (state.fx === 'Dance') { // goyang ke kiri-kanan sambil memantul
          var dz = Math.sin(t * 6);
          hop.rotation.z = dz * 0.14; hop.rotation.y = Math.sin(t * 3) * 0.35;
          hop.position.y += Math.abs(dz) * h * 0.05;
        } else {
          hop.scale.y = 1 + Math.sin(t * 2.2) * 0.02; // bernapas
          hop.rotation.x = state.fx === 'Sound' ? -Math.abs(Math.sin(t * 18)) * 0.12 : 0;
        }
      }
      if (!chibi && EMO[state.fx] && t - lastEmit > (state.fx === 'Star' ? 0.3 : 0.7)) { lastEmit = t; emitEmoji(EMO[state.fx]); }
      // efek gift berakhir sendiri (kecuali gerak terus-menerus)
      if (!chibi && CHIBI_DUR[CHIBI_ACT[state.fx]] && ['Spin', 'Bow', 'Kiss', 'Star', 'Cheer', 'Think', 'Laugh', 'Angry'].indexOf(state.fx) >= 0 &&
          now - state.fxAt > CHIBI_DUR[CHIBI_ACT[state.fx]] * 1000) state.fx = 'Idle';
      var ONCE = { Roll: 2.5, Shake: 1.7, Peek: 2.7, Flip: 1.5 };
      if (!chibi && ONCE[state.fx] && now - state.fxAt > ONCE[state.fx] * 1000) state.fx = 'Idle';
      for (var fi = floaters.length - 1; fi >= 0; fi--) {
        var fo = floaters[fi], u = fo.userData; u.t += dt;
        fo.position.y += dt * (size ? size.y * 0.35 : 0.5); fo.position.x += u.vx * dt; fo.material.opacity = Math.max(0, 1 - u.t / 1.6);
        if (u.t > 1.6) { root.remove(fo); floaters.splice(fi, 1); }
      }
      if (recipe) recipe.update(dt);
      if (orbit) orbit.update();
      renderer.render(scene, camera);
    }
    frame();

    function resize() {
      camera.aspect = W() / H(); camera.updateProjectionMatrix();
      renderer.setSize(W(), H()); fit();
    }
    window.addEventListener('resize', resize);

    var api = {
      info: info,
      play: play,
      /** Mainkan resep efek dari panel; gerakan badan resep ikut dimainkan. */
      playRecipe: function (r) {
        if (!recipe || !ready) return;
        var c = recipe.play(r);
        if (c.move && c.move !== 'Idle' && c.move !== 'Diam') play(c.move);
      },
      moves: function () { return (info.fx || ['Idle']).slice(); },
      /** -1 = menghadap kiri, 1 = kanan, 0 = depan. Panggil berulang selama bergerak. */
      setFacing: function (d) { state.facing = d; state.facingAt = performance.now(); },
      spin: function () { state.spinFrom = state.yaw; state.spinAt = performance.now(); },
      /** Mode Lihat 3D: geser memutar hewan. */
      view: function (dx, dy) {
        state.viewing = true;
        state.viewYaw += dx * 0.012;
        state.viewPitch = Math.max(-0.5, Math.min(0.9, state.viewPitch + dy * 0.008));
      },
      endView: function () { state.viewing = false; },
      bounds: bounds,
      /** Karakter chibi: model baju & masker. */
      outfits: function () { return chibi ? chibi.outfits : []; },
      canMask: function () { return !!(chibi && chibi.canMask); },
      setOutfit: function (i) { if (chibi) chibi.setOutfit(i); },
      setMask: function (on) { if (chibi) chibi.setMask(on); },
      hasMask: function () { return !!(chibi && chibi.hasMask()); },
      /** Ganti gaya: 'normal', 'lucu', 'ganas'. */
      setStyle: function (st) { style = STYLES[st] ? st : 'normal'; applyStyle(); },
      getStyle: function () { return style; },
      isReady: function () { return ready; },
      /** Hentikan & bersihkan (dipakai saat berganti hewan di halaman preview). */
      destroy: function () {
        alive = false;
        window.removeEventListener('resize', resize);
        if (orbit) orbit.dispose();
        renderer.dispose();
        if (renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
      }
    };
    return api;
  }

  return { ANIMALS: ANIMALS, ORDER: ORDER, NEW: NEW, LABELS: LABELS, STYLES: STYLES, CREDITS: CREDITS, create: create };
})();
