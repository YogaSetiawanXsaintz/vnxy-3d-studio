
// ================= Bagian khusus Rigging Studio =================
function say(el, text, kind) { el.textContent = text; el.className = 'msg' + (kind ? ' ' + kind : ''); }
var F = {}, yf = null, modelObjUrl = null;
function resetForm() {
  F = { tpl: 'figur', joints: {}, views: {}, bodyW: 0.28, tailDepth: 0.3, yaw: 0, blend: null, cap: 0.06, fx: [], modelBlob: null, modelUrl: null, texUrl: null, id: null };
  setTpl('figur');
}
// IndexedDB yang sama dengan VNXY 3D Studio & Panel Gift
function idbReq(mode, fn) {
  return new Promise(function (res) {
    var rq = indexedDB.open('vnxy-3d-studio', 1);
    rq.onupgradeneeded = function () { if (!rq.result.objectStoreNames.contains('images')) rq.result.createObjectStore('images'); };
    rq.onerror = function () { res(null); };
    rq.onsuccess = function () {
      try { var r = fn(rq.result.transaction('images', mode).objectStore('images')); r.onsuccess = function () { res(r.result == null ? null : r.result); }; r.onerror = function () { res(null); }; }
      catch (e) { res(null); }
    };
  });
}
function idbGet(key) { return idbReq('readonly', function (s) { return s.get(key); }); }
function idbPut(key, val) { return idbReq('readwrite', function (s) { return s.put(val, key); }); }

function rigData() {
  var t = F.tpl, j = {}; j[t] = copyJ(F.joints[t] || TPLS[t].joints || {});
  var v = {}; v[t] = F.views[t] || TPLS[t].view || 'front';
  return { v: 1, tpl: t, engine: TPLS[t].engine, joints: j, views: v, bodyW: F.bodyW, tailDepth: F.tailDepth, blend: F.blend, cap: F.cap,
           yaw: F.yaw, fx: F.fx.slice(), savedAt: new Date().toISOString() };
}
function applyRig(r) {
  if (!r || !TPLS[r.tpl]) return false;
  F.tpl = r.tpl;
  Object.keys(r.joints || {}).forEach(function (k) { F.joints[k] = copyJ(r.joints[k]); });
  Object.keys(r.views || {}).forEach(function (k) { F.views[k] = r.views[k]; });
  ['bodyW', 'tailDepth', 'blend', 'cap', 'yaw'].forEach(function (k) { if (r[k] != null) F[k] = +r[k]; });
  setTpl(F.tpl, true);
  if (r.fx) { var all = fxFor(F.tpl); F.fx = r.fx.filter(function (k) { return all.indexOf(k) >= 0; }); setTpl(F.tpl, true); }
  return true;
}

var MINE = [];
function refreshMine(sel) {
  try { MINE = JSON.parse(localStorage.getItem('vnxy-3d-studio-projects') || '[]').filter(function (p) { return p.hasModel; }); } catch (e) { MINE = []; }
  var s = $('mine'); s.innerHTML = '<option value="">— pilih karakter dari My Characters —</option>';
  MINE.forEach(function (p) { var o = document.createElement('option'); o.value = p.id; o.textContent = p.name + (p.hasTexture ? ' 🎨' : ''); s.appendChild(o); });
  $('mineHint').textContent = MINE.length ? 'Yang bertanda 🎨 sudah diwarnai. Diambil langsung dari browser ini.'
    : 'Belum ada model di My Characters pada browser ini. Buat dulu di Create 3D atau import GLB di 3D Viewer.';
  if (sel && MINE.some(function (p) { return p.id === sel; })) { s.value = sel; pick(sel); }
}
function setModel(blob) {
  if (modelObjUrl) URL.revokeObjectURL(modelObjUrl);
  modelObjUrl = blob ? URL.createObjectURL(blob) : null;
  F.modelBlob = blob; F.modelUrl = modelObjUrl;
  rebuild(); ED.url = null; loadEditor();
}
function pick(id) {
  var p = MINE.filter(function (x) { return x.id === id; })[0];
  if (!p) return;
  say($('rmsg'), 'Memuat karakter…');
  (p.hasTexture ? idbGet('tex:' + p.id) : Promise.resolve(null)).then(function (b) { return b || idbGet('model:' + p.id); }).then(function (b) {
    if (!b) { say($('rmsg'), 'Model tidak ditemukan di browser ini.', 'bad'); return; }
    return idbGet('rig:' + p.id).then(function (saved) {
      resetForm(); F.id = p.id; $('cname').value = (p.name || '').replace(/\.[a-z]+$/i, '').slice(0, 24);
      var had = false;
      if (saved) { try { had = applyRig(typeof saved === 'string' ? JSON.parse(saved) : saved); } catch (e) { had = false; } }
      say($('rmsg'), had ? 'Rig tersimpan untuk karakter ini dimuat.' : 'Belum ada rig: titik sendi masih bawaan. Geser ke sambungan karakter.');
      setModel(b instanceof Blob ? b : new Blob([b], { type: 'model/gltf-binary' }));
    });
  });
}
$('mine').onchange = function () {
  var id = $('mine').value;
  try { var u = new URL(location.href); if (id) u.searchParams.set('id', id); else u.searchParams.delete('id'); history.replaceState(null, '', u); } catch (e) {}
  pick(id);
};
function save() {
  if (!F.id || !F.modelUrl) { say($('rmsg'), 'Pilih karakter dulu.', 'bad'); return Promise.resolve(false); }
  return idbPut('rig:' + F.id, JSON.stringify(rigData())).then(function () {
    say($('rmsg'), '✓ Rig disimpan di browser ini. Panel Gift otomatis memakai bentuk tubuh, sambungan & gerakan ini saat karakter ini dipilih.', 'ok');
    return true;
  });
}
$('saveRig').onclick = function () { save(); };
$('toGift').onclick = function () { save().then(function (ok) { if (ok) window.top.location.href = '/gift-admin/?rig=' + encodeURIComponent(F.id); }); };

resetForm();
refreshMine(new URLSearchParams(location.search).get('id'));
// Di dalam VNXY 3D Studio (iframe): laporkan tinggi halaman supaya tidak ada scroll ganda
if (window.parent !== window) {
  document.querySelector('.top').classList.add('hide');
  var lastH = 0, report = function () { var h = document.documentElement.scrollHeight; if (Math.abs(h - lastH) > 4) { lastH = h; window.parent.postMessage({ vnxyRigHeight: h }, location.origin); } };
  try { new ResizeObserver(report).observe(document.body); } catch (e) { setInterval(report, 1000); }
  report();
}
})();
</script>
</body>
</html>
