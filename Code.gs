/**
 * ARABIAN NIGHT – Sistem Pendaftaran QR, Cabutan Bertuah & Undian Best Dress
 * Kelab Bahagian Pengurusan, Suruhanjaya Perkhidmatan Pendidikan
 *
 * CARA PASANG:
 * 1) Buka Google Sheet baharu > Extensions (Sambungan) > Apps Script. Padam kod sedia ada dan tampal SEMUA kod ini.
 * 2) Tukar ADMIN_PIN_DEFAULT di bawah (atau tetapkan Script Property "ADMIN_PIN").
 * 3) Deploy > New deployment > jenis "Web app": Execute as = Me, Who has access = Anyone. Salin URL berakhir /exec.
 * 4) Tampal URL itu ke pemboleh ubah API_URL dalam index.html, kemudian muat naik index.html ke GitHub Pages.
 *
 * KEMAS KINI SEDIA ADA (URL /exec kekal sama): Deploy > Manage deployments > (pensil) Edit > Version: New version > Deploy.
 *
 * VERSI PANTAS (2026-12-03):
 * - Spreadsheet & helaian dibuka SEKALI setiap permintaan (sebelum ini openById dipanggil berulang kali).
 * - Gambar selfie dicache (CacheService) – foto pemenang keluar tanpa membaca helaian Foto.
 * - setFoto (muat naik selfie 40KB) tidak lagi mengambil kunci skrip: pendaftaran peserta lain tidak tertahan.
 * - Cabutan: baris baharu ditambah (appendRow) dan bukannya menulis semula seluruh helaian Cabutan.
 * - PIN dibaca daripada cache (bukan PropertiesService) pada setiap permintaan.
 *
 * SELFIE HD (2026-12-03): gambar 800px disimpan dalam Google Drive (folder 'Arabian Night Selfie', peribadi).
 * SELEPAS kemas kini ini, buka editor Apps Script, pilih fungsi setupDrive dan tekan Run SEKALI untuk memberi kebenaran Drive.
 * Selagi belum dibuat, selfie disimpan versi kecil seperti dahulu (tiada yang gagal).
 */
var ADMIN_PIN_DEFAULT = '1234'; // <-- TUKAR PIN INI
// ID Google Sheet (bahagian antara /d/ dan /edit dalam URL Sheet). Diperlukan jika skrip TIDAK dicipta melalui Extensions > Apps Script dalam Sheet itu.
var SHEET_ID = ''; // <-- TAMPAL ID Sheet anda di sini (repo awam: ID tidak disimpan di GitHub)
// Memo untuk SATU permintaan: Spreadsheet dan helaian dibuka sekali sahaja (openById mengambil ~0.3–0.5 s setiap panggilan).
var SS_ = null, SH_ = {};
function ss_() { if (!SS_) SS_ = SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActiveSpreadsheet(); return SS_; }

/* ===== ENJIN DIKONGSI (Apps Script + mod demo) ===== */
var UNITS = ['Pejabat SUB (U)', 'Unit Sumber Manusia', 'Unit Pentadbiran', 'Unit Kewangan', 'Unit Perolehan', 'Unit Latihan', 'Unit Aset', 'Unit Pendaftaran', 'Unit Komunikasi Korporat'];

function clean(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
function norm(s) { return clean(s).toLowerCase(); }
function err(m, c) { return { ok: false, error: m, code: c || 'err' }; }

// 5 kali cabutan bagi setiap sesi: Sesi 1..12 (60–4), kemudian Hadiah Ketiga (3), Kedua (2), Pertama (1)
function defaultSessions() {
  var o = [], d = 60;
  for (var i = 1; i <= 11; i++, d -= 5) o.push({ nama: 'Sesi ' + i, dari: d, hingga: d - 4, hadiah: '' });
  o.push({ nama: 'Sesi 12', dari: 5, hingga: 4, hadiah: '' });
  o.push({ nama: 'Hadiah Ketiga', dari: 3, hingga: 3, hadiah: '' });
  o.push({ nama: 'Hadiah Kedua', dari: 2, hingga: 2, hadiah: '' });
  o.push({ nama: 'Hadiah Pertama', dari: 1, hingga: 1, hadiah: '' });
  return o;
}
function defaultConfig() {
  return {
    total: 60,
    voteOpen: false,
    sessions: defaultSessions(),
    prizes: {}
  };
}
function newStore() { return { peserta: [], cabutan: [], undi: [], config: defaultConfig(), holds: {} }; }

function assignedMap(store) {
  var m = {};
  store.cabutan.forEach(function (c) { if (!c.absent) m[c.cabutan] = 1; });
  return m;
}
// Cabutan hanya melibatkan peserta yang BENAR-BENAR berdaftar: kira turun dari bilangan berdaftar (maks. jumlah).
function drawTop(store) { return Math.min(store.config.total, store.peserta.length); }
function nextCabutan(store) {
  var a = assignedMap(store);
  for (var n = drawTop(store); n >= 1; n--) { if (!a[n]) return n; }
  return 0;
}
// Sesi sebenar: jika peserta berdaftar kurang daripada jumlah, nombor disusun semula dalam kumpulan yang sama saiz
// (5 cabutan setiap sesi; baki kecil di sesi pertama) dan sesi terakhir (Hadiah Utama) dikekalkan.
function effSessions(cfg, reg) {
  var top = Math.min(cfg.total, reg), src = (cfg.sessions || []).slice().sort(function (x, y) { return y.dari - x.dari; }), out = [];
  if (!src.length || top < 1) return out;
  if (top >= cfg.total) { src.forEach(function (s) { out.push({ nama: s.nama, dari: s.dari, hingga: s.hingga, hadiah: s.hadiah || '' }); }); return out; }
  // sesi akhir (satu cabutan setiap satu: Hadiah Ketiga/Kedua/Pertama) dikekalkan; selebihnya dibahagi 5 cabutan setiap sesi
  var tail = [];
  while (src.length > 1 && src[src.length - 1].dari === src[src.length - 1].hingga) tail.unshift(src.pop());
  if (!tail.length) tail = [src.pop()];
  var tailTot = 0; tail.forEach(function (t) { tailTot += t.dari - t.hingga + 1; });
  tailTot = Math.min(tailTot, top);
  var tailOut = [], lo = 1, i;
  for (i = tail.length - 1; i >= 0 && lo <= tailTot; i--) {
    var n = Math.min(tail[i].dari - tail[i].hingga + 1, tailTot - lo + 1);
    tailOut.unshift({ nama: tail[i].nama, dari: lo + n - 1, hingga: lo, hadiah: tail[i].hadiah || '' }); lo += n;
  }
  var rest = src, L = rest.length ? rest[0].dari - rest[0].hingga + 1 : 5, restN = top - tailTot, chunks = [], cur = top;
  if (restN % L) chunks.push(restN % L);
  for (i = 0; i < Math.floor(restN / L); i++) chunks.push(L);
  chunks.forEach(function (n, idx) {
    var ri = rest.length - (chunks.length - idx);
    out.push({ nama: 'Sesi', dari: cur, hingga: cur - n + 1, hadiah: ri >= 0 ? (rest[ri].hadiah || '') : '' }); cur -= n;
  });
  tailOut.forEach(function (t) { out.push(t); });
  var k = 0;
  out.forEach(function (s) { if (/^Sesi( \d+)?$/.test(s.nama)) s.nama = 'Sesi ' + (++k); });
  return out;
}
// Naik taraf tetapan lama tanpa menyentuh hadiah yang diisi pengguna.
function migrateConfig(store) {
  var c = store.config, ss = c.sessions || [];
  if (c.total === 59 && ss.length === 5 && ss[0].dari === 59 && ss[0].hingga === 55 && ss[4].hingga === 1) {
    c.total = 60; c.sessions = defaultConfig().sessions;
  }
  // tetapan lalai lama (5 sesi) -> lalai baharu (5 cabutan setiap sesi), hanya jika tiada hadiah sesi diisi
  if (ss.length === 5 && ss[0].dari === 60 && (ss[1].dari === 55 || ss[1].dari === 54) && ss[4].hingga === 1 && !ss.some(function (x) { return x.hadiah; })) c.sessions = defaultSessions();
  if (ss.length === 12 && ss[11].nama === 'Hadiah Utama' && ss[11].dari === 5 && ss[11].hingga === 1 && !ss.some(function (x) { return x.hadiah; })) c.sessions = defaultSessions();
  if (c.prizes) ['1', '2', '3'].forEach(function (k) { if (c.prizes[k] === 'Hadiah Podium No. ' + k) delete c.prizes[k]; });
}
function drawnMap(store) {
  var m = {};
  store.cabutan.forEach(function (c) { m[c.no] = 1; });
  return m;
}
function poolOf(store) {
  var d = drawnMap(store);
  return store.peserta.filter(function (p) { return !d[p.no]; });
}
function toInt(v, def) { var n = parseInt(v, 10); return isNaN(n) ? def : n; }

function sanitizeConfig(inp, cur) {
  var c = JSON.parse(JSON.stringify(cur));
  if (inp.total != null) {
    var t = toInt(inp.total, c.total);
    if (t < 1 || t > 300) return null;
    c.total = t;
  }
  if (inp.voteOpen != null) c.voteOpen = !!inp.voteOpen;
  if (inp.sessions) {
    var ss = [];
    for (var i = 0; i < inp.sessions.length && i < 12; i++) {
      var s = inp.sessions[i];
      var d = toInt(s.dari, 0), h = toInt(s.hingga, 0);
      if (d < 1 || h < 1 || h > d) return null;
      ss.push({ nama: clean(s.nama).slice(0, 40) || ('Sesi ' + (i + 1)), dari: d, hingga: h, hadiah: clean(s.hadiah).slice(0, 90) });
    }
    c.sessions = ss;
  }
  if (inp.prizes) {
    var pr = {};
    Object.keys(inp.prizes).forEach(function (k) {
      var n = toInt(k, 0), v = clean(inp.prizes[k]).slice(0, 90);
      if (n >= 1 && v) pr[String(n)] = v;
    });
    c.prizes = pr;
  }
  return c;
}

function candidatesOf(store, cat) {
  var tagged = store.peserta.filter(function (p) { return p.calon === cat; });
  // Automatik ikut jantina: Lelaki -> Sultan, Perempuan -> Queen (rekod lama tanpa jantina masuk kedua-dua senarai).
  var g = cat === 'raja' ? 'L' : 'P';
  var list = tagged.length ? tagged : store.peserta.filter(function (p) { return !p.jantina || p.jantina === g; });
  return list.map(function (p) { return { no: p.no, nama: p.nama, unit: p.unit }; })
    .sort(function (a, b) { return a.no - b.no; });
}

// Selfie HD: sehingga ~70KB JPEG (96k aksara base64). Pelayan menyimpannya dalam Google Drive; jika Drive tidak tersedia,
// klien menghantar semula versi kecil (<= 42k aksara) yang muat dalam satu sel Sheet.
var FOTO_MAX = 96000;
function checkFoto(f, need) {
  f = String(f || '');
  if (!f) return need ? 'Sila ambil gambar selfie anda.' : '';
  if (f.indexOf('data:image/jpeg;base64,') !== 0 || f.length > FOTO_MAX) return 'Gambar selfie tidak sah atau terlalu besar. Cuba ambil semula.';
  return '';
}
// Nombor "tempah" sementara (5 minit): peserta nampak nombor serta-merta semasa menekan Daftar; pendaftaran sebenar menyusul di latar.
var HOLD_MS = 5 * 60 * 1000;
function holdsOf(store) {
  var H = store.holds || (store.holds = {}), now = Date.now();
  Object.keys(H).forEach(function (k) { if (now - H[k].t > HOLD_MS) delete H[k]; });
  return H;
}
function freeNos(store, avoidHeld, strict) {
  var used = {}, H = holdsOf(store), a = [], b = [];
  store.peserta.forEach(function (p) { used[p.no] = 1; });
  for (var n = 1; n <= store.config.total; n++) { if (!used[n]) { b.push(n); if (!H[n]) a.push(n); } }
  return avoidHeld ? (strict ? a : (a.length ? a : b)) : b;
}
function doRegister(store, req, env, needFoto) {
  var nama = clean(req.nama).replace(/^[=+\-@]+/, '').toUpperCase().slice(0, 80);
  var unit = clean(req.unit);
  if (nama.length < 3) return err('Sila masukkan nama penuh anda.');
  if (UNITS.indexOf(unit) < 0) return err('Sila pilih unit anda.');
  var fe = checkFoto(req.foto, needFoto); if (fe) return err(fe, 'foto');
  var jantina = String(req.jantina || '').toUpperCase();
  if (jantina !== 'L' && jantina !== 'P') return err('Sila pilih jantina anda.');
  var key = norm(nama), found = null;
  store.peserta.forEach(function (p) { if (norm(p.nama) === key && p.unit === unit) found = p; });
  if (found) return { ok: true, existing: true, no: found.no, nama: found.nama, unit: found.unit };
  var total = store.config.total;
  if (store.peserta.length >= total) return err('Maaf, kesemua ' + total + ' nombor telah diagihkan.', 'penuh');
  var H = holdsOf(store), tok = clean(req.tok).slice(0, 24), rn = toInt(req.rno, 0), no = 0;
  var free = freeNos(store, false);
  if (rn && tok && H[rn] && H[rn].k === tok && free.indexOf(rn) >= 0) no = rn;
  else { var pool = freeNos(store, true); no = pool[Math.floor(env.random() * pool.length)]; }
  if (tok) Object.keys(H).forEach(function (k) { if (H[k].k === tok) delete H[k]; });
  delete H[no];
  var rec = { no: no, nama: nama, unit: unit, masa: env.now(), calon: '', jantina: jantina };
  store.peserta.push(rec);
  if (req.foto && env.putFoto) env.putFoto(no, req.foto);
  return { ok: true, existing: false, no: no, nama: nama, unit: unit, jumlah: store.peserta.length, _dirty: ['peserta'], _added: { peserta: rec } };
}

function tallyOf(store, cat, field) {
  var cnt = {};
  store.undi.forEach(function (u) { if (u[field]) cnt[u[field]] = (cnt[u[field]] || 0) + 1; });
  return candidatesOf(store, cat).map(function (c) { c.undi = cnt[c.no] || 0; return c; })
    .sort(function (x, y) { return y.undi - x.undi || x.no - y.no; });
}
function topOf(store) {
  function t(cat, f) { var l = tallyOf(store, cat, f); return l.length && l[0].undi > 0 ? l[0] : null; }
  return { raja: t('raja', 'raja'), permaisuri: t('permaisuri', 'permaisuri') };
}

function summary(store) {
  var byUnit = {};
  UNITS.forEach(function (u) { byUnit[u] = 0; });
  store.peserta.forEach(function (p) { byUnit[p.unit] = (byUnit[p.unit] || 0) + 1; });
  return byUnit;
}

function handle(store, req, env) {
  migrateConfig(store);
  var a = req.action, cfg = store.config;
  var open = { info: 1, voteInfo: 1, register: 1, reserve: 1, vote: 1, ping: 1, cek: 1, setFoto: 1 };
  if (!open[a] && String(req.pin == null ? '' : req.pin) !== String(env.pin)) return err('PIN tidak betul.', 'pin');

  switch (a) {
    case 'ping': return { ok: true };

    case 'auth': return { ok: true };

    case 'setFoto': {
      var sn = toInt(req.no, 0), fe2 = checkFoto(req.foto, true); if (fe2) return err(fe2, 'foto');
      if (!store.peserta.some(function (p) { return p.no === sn && norm(p.nama) === norm(req.nama); })) return err('Peserta tidak ditemui.');
      if (env.putFoto) env.putFoto(sn, req.foto);
      return { ok: true };
    }

    case 'cek': {
      var cn = toInt(req.no, 0), ada = store.peserta.some(function (p) { return p.no === cn && norm(p.nama) === norm(req.nama); });
      return { ok: true, ada: ada };
    }

    case 'flush': return { ok: true };

    case 'info':
      return { ok: true, total: cfg.total, registered: store.peserta.length, voteOpen: !!cfg.voteOpen, units: UNITS };

    case 'reserve': {
      if (store.peserta.length >= cfg.total) return err('Maaf, kesemua ' + cfg.total + ' nombor telah diagihkan.', 'penuh');
      var RH = holdsOf(store), rt = clean(req.tok).slice(0, 24), fr = freeNos(store, false), hit = 0;
      if (rt) Object.keys(RH).forEach(function (k) { if (RH[k].k === rt && fr.indexOf(+k) >= 0) hit = +k; });
      if (hit) { RH[hit].t = Date.now(); return { ok: true, no: hit, tok: rt }; }
      var rp = freeNos(store, true, true);
      if (!rp.length) return err('Sila tunggu sebentar.', 'busy');   // semua nombor sedang ditempah: tidak bagi nombor berganda
      var rno = rp[Math.floor(env.random() * rp.length)];
      var ntok = rt || (Math.floor(env.random() * 1e9).toString(36) + Date.now().toString(36)).slice(0, 16);
      RH[rno] = { t: Date.now(), k: ntok };
      return { ok: true, no: rno, tok: ntok };
    }

    case 'register': return doRegister(store, req, env, !req.lateFoto);

    case 'adminAdd': return doRegister(store, req, env);

    case 'foto': { var fno = toInt(req.no, 0); return { ok: true, no: fno, foto: (env.getFoto && env.getFoto(fno)) || '' }; }

    case 'adminList':
      return {
        ok: true, peserta: store.peserta.slice().sort(function (x, y) { return x.no - y.no; }),
        cabutan: store.cabutan, undiCount: store.undi.length, config: cfg, units: UNITS, byUnit: summary(store),
        next: nextCabutan(store), top: topOf(store)
      };

    case 'adminDelete': {
      var no = toInt(req.no, 0);
      var won = store.cabutan.some(function (c) { return c.no === no && !c.absent; });
      if (won) return err('Peserta ini sudah menang. Batalkan cabutan terakhir dahulu.');
      var before = store.peserta.length;
      store.peserta = store.peserta.filter(function (p) { return p.no !== no; });
      if (env.delFoto) env.delFoto(no);
      if (store.peserta.length === before) return err('Peserta tidak ditemui.');
      store.cabutan = store.cabutan.filter(function (c) { return c.no !== no; });
      store.undi = store.undi.filter(function (u) { return u.voterNo !== no; });
      store.undi.forEach(function (u) { if (u.raja === no) u.raja = 0; if (u.permaisuri === no) u.permaisuri = 0; });
      return { ok: true, _dirty: ['peserta', 'cabutan', 'undi'] };
    }

    case 'setCalon': {
      var cn = toInt(req.no, 0), cal = req.calon || '';
      if (['', 'raja', 'permaisuri'].indexOf(cal) < 0) return err('Kategori tidak sah.');
      var pp = store.peserta.filter(function (p) { return p.no === cn; })[0];
      if (!pp) return err('Peserta tidak ditemui.');
      pp.calon = cal;
      return { ok: true, _dirty: ['peserta'] };
    }

    case 'setConfig': {
      var nc = sanitizeConfig(req.config || {}, cfg);
      if (!nc) return err('Tetapan tidak sah. Semak julat nombor cabutan.');
      if (nc.total < store.peserta.length) return err('Jumlah tidak boleh kurang daripada peserta berdaftar (' + store.peserta.length + ').');
      store.config = nc;
      return { ok: true, config: nc, _dirty: ['config'] };
    }

    case 'drawState':
      return { ok: true, config: cfg, sessions: effSessions(cfg, store.peserta.length), cabutan: store.cabutan, next: nextCabutan(store), pool: poolOf(store).map(function (p) { return p.no; }), registered: store.peserta.length };

    case 'draw': {
      var nx = nextCabutan(store);
      if (nx < 1) return err('Semua cabutan telah selesai.', 'tamat');
      var pool = poolOf(store);
      if (!pool.length) return err('Tiada lagi peserta layak. Semak bilangan peserta berdaftar atau ubah jumlah cabutan.', 'kosong');
      var w = pool[Math.floor(env.random() * pool.length)];
      var rec = { cabutan: nx, no: w.no, nama: w.nama, unit: w.unit, masa: env.now(), absent: false };
      store.cabutan.push(rec);
      return { ok: true, winner: rec, next: nextCabutan(store), sisa: pool.length - 1, _dirty: ['cabutan'] };
    }

    case 'undoDraw': {
      if (!store.cabutan.length) return err('Tiada cabutan untuk dibatalkan.');
      var last = store.cabutan.pop();
      return { ok: true, removed: last, next: nextCabutan(store), _dirty: ['cabutan'] };
    }

    case 'absentDraw': {
      if (!store.cabutan.length) return err('Tiada cabutan.');
      var l2 = store.cabutan[store.cabutan.length - 1];
      l2.absent = true;
      return { ok: true, absent: l2, next: nextCabutan(store), _dirty: ['cabutan'] };
    }

    case 'voteInfo':
      return {
        ok: true, voteOpen: !!cfg.voteOpen,
        raja: cfg.voteOpen ? candidatesOf(store, 'raja') : [],
        permaisuri: cfg.voteOpen ? candidatesOf(store, 'permaisuri') : []
      };

    case 'vote': {
      if (!cfg.voteOpen) return err('Undian belum dibuka atau telah ditutup.', 'tutup');
      var dev = clean(req.dev).slice(0, 40);
      if (dev.length < 8) return err('Peranti tidak sah. Muat semula halaman dan cuba lagi.');
      var vn = toInt(req.voterNo, 0);
      var isAdm = !!env.pin && String(req.pin == null ? '' : req.pin) === String(env.pin);
      if (!vn && !isAdm) return err('Sila masukkan No. Bertuah anda (nombor yang anda dapat semasa mendaftar).');
      if (vn && !store.peserta.some(function (p) { return p.no === vn; })) return err('No. Bertuah tidak dijumpai. Semak semula nombor anda.');
      if (store.undi.some(function (u) { return u.voterNama === dev || (vn && u.voterNo === vn); })) return err('Anda telah mengundi. Terima kasih!', 'dup');
      var r = toInt(req.raja, 0), q = toInt(req.permaisuri, 0);
      if ((!r && candidatesOf(store, 'raja').length) || (!q && candidatesOf(store, 'permaisuri').length)) return err('Sila pilih Sultan DAN Queen sebelum menghantar undi.');
      if (!r && !q) return err('Tiada calon untuk diundi.');
      if (r) {
        if (vn && r === vn) return err('Tidak boleh mengundi diri sendiri.');
        if (!candidatesOf(store, 'raja').some(function (c) { return c.no === r; })) return err('Calon Sultan tidak sah.');
      }
      if (q) {
        if (vn && q === vn) return err('Tidak boleh mengundi diri sendiri.');
        if (!candidatesOf(store, 'permaisuri').some(function (c) { return c.no === q; })) return err('Calon Queen tidak sah.');
      }
      var urec = { masa: env.now(), voterNo: vn, voterNama: dev, raja: r, permaisuri: q };
      store.undi.push(urec);
      return { ok: true, _dirty: ['undi'], _added: { undi: urec } };
    }

    case 'results':
      return { ok: true, voteOpen: !!cfg.voteOpen, pengundi: store.undi.length, raja: tallyOf(store, 'raja', 'raja'), permaisuri: tallyOf(store, 'permaisuri', 'permaisuri') };

    case 'reset': {
      var what = req.what;
      if (what === 'cabutan') { store.cabutan = []; return { ok: true, _dirty: ['cabutan'] }; }
      if (what === 'undi') { store.undi = []; return { ok: true, _dirty: ['undi'] }; }
      if (what === 'semua') {
        store.peserta = []; store.cabutan = []; store.undi = []; store.holds = {}; store.config.voteOpen = false;
        if (env.clearFoto) env.clearFoto();
        return { ok: true, _dirty: ['peserta', 'cabutan', 'undi', 'config'] };
      }
      return err('Pilihan tidak sah.');
    }
  }
  return err('Tindakan tidak dikenali: ' + a);
}



var SHEET_DEF_ = {
  peserta: { name: 'Peserta', head: ['No Bertuah', 'Nama', 'Unit', 'Masa Daftar', 'Calon', 'Jantina'] },
  cabutan: { name: 'Cabutan', head: ['No Cabutan', 'No Bertuah', 'Nama', 'Unit', 'Masa', 'Tidak Hadir'] },
  undi:    { name: 'Undi', head: ['Masa', 'No Pengundi', 'Nama Pengundi', 'No Raja', 'No Permaisuri'] },
  foto:    { name: 'Foto', head: ['No Bertuah', 'Gambar (base64)'] },
  config:  { name: 'Config', head: ['Kunci', 'Nilai (JSON)'] }
};

function doGet(e) { return respond_((e && e.parameter) || {}); }
function doPost(e) {
  var body = {};
  try { body = JSON.parse(e.postData.contents); } catch (x) { }
  return respond_(body);
}

function json_(o) {
  return ContentService.createTextOutput(typeof o === 'string' ? o : JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

var READS_ = { cek: 1, foto: 1, info: 1, voteInfo: 1, adminList: 1, drawState: 1, results: 1, ping: 1, auth: 1 };
// Hanya menulis helaian Foto: tidak perlu kunci skrip, tidak mengubah data peserta/cabutan/undi dalam cache.
var NOLOCK_ = { setFoto: 1 };
var STORE_TTL_ = 600;     // saat; setiap tulisan menyegarkan cache, butang "Segar" (flush) memaksa baca semula daripada Sheet
var FOTO_TTL_ = 21600;    // 6 jam
var MAX_NO_ = 300;        // had jumlah nombor (sama seperti sanitizeConfig)

// Simpanan cache seluruh data (peserta/cabutan/undi/config) supaya bacaan & pendaftaran pantas.
// Pendaftaran & undi (laluan pantas) guna cache; tindakan urus setia yang menulis semula sheet sentiasa baca daripada Sheet.
function cacheGet_(cache) { try { var j = cache.get('store'); return j ? JSON.parse(j) : null; } catch (e) { return null; } }
function cachePut_(cache, store) {
  try { var j = JSON.stringify(store); if (j.length < 90000) cache.put('store', j, STORE_TTL_); else cache.remove('store'); } catch (e) { }
}
function pin_(cache) {
  var p = null; try { p = cache.get('pin'); } catch (e) { }
  if (!p) { p = PropertiesService.getScriptProperties().getProperty('ADMIN_PIN') || ADMIN_PIN_DEFAULT; try { cache.put('pin', String(p), 300); } catch (e2) { } }
  return String(p);
}
// Selfie: HD disimpan dalam Google Drive (folder peribadi pemilik skrip, TIDAK dikongsi awam); sel Sheet hanya menyimpan rujukan 'drive:<id>'.
// Gambar dihantar ke skrin sebagai data URL melalui skrip ini, dan dicache (<= 95k aksara) supaya foto pemenang terus keluar.
// Jika Drive gagal (belum diberi kebenaran / kuota), gambar kecil (<= 45k aksara) disimpan terus dalam sel seperti dahulu;
// gambar HD pula ditolak dengan kod 'drive' supaya klien menghantar semula versi kecil.
var FOTO_DIR_ = 'Arabian Night Selfie';
var CACHE_MAX_ = 95000;
function fotoKey_(no) { return 'foto_' + Number(no); }
function fotoName_(no) { return 'selfie-' + ('00' + Number(no)).slice(-3) + '.jpg'; }
function fotoDir_() {
  var props = PropertiesService.getScriptProperties(), id = props.getProperty('FOTO_DIR');
  if (id) { try { var f0 = DriveApp.getFolderById(id); if (!f0.isTrashed()) return f0; } catch (e) { } }
  var it = DriveApp.getFoldersByName(FOTO_DIR_), f = it.hasNext() ? it.next() : DriveApp.createFolder(FOTO_DIR_);
  props.setProperty('FOTO_DIR', f.getId());
  return f;
}
function driveDel_(dir, no) { var it = dir.getFilesByName(fotoName_(no)); while (it.hasNext()) it.next().setTrashed(true); }
function cacheFoto_(cache, no, data) { if (data && data.length <= CACHE_MAX_) { try { cache.put(fotoKey_(no), data, FOTO_TTL_); } catch (e) { } } else { try { cache.remove(fotoKey_(no)); } catch (e2) { } } }
function putFoto_(cache, no, data) {
  var ref = null;
  try {
    var dir = fotoDir_(); driveDel_(dir, no);
    var b64 = data.slice(data.indexOf(',') + 1);
    var f = dir.createFile(Utilities.newBlob(Utilities.base64Decode(b64), 'image/jpeg', fotoName_(no)));
    ref = 'drive:' + f.getId();
  } catch (e) {
    if (data.length > 45000) throw new Error('DRIVE_FAIL: ' + e);
    ref = data;   // kecil: simpan terus dalam sel
  }
  cacheFoto_(cache, no, data);
  delFotoRow_(no); sheet_('foto').appendRow([no, ref]);
}
function getFoto_(cache, no) {
  var c = null; try { c = cache.get(fotoKey_(no)); } catch (e) { }
  if (c) return c;
  var r = fotoRow_(no), v = r ? String(sheet_('foto').getRange(r, 2).getValue() || '') : '';
  if (v.indexOf('drive:') === 0) {
    try { v = 'data:image/jpeg;base64,' + Utilities.base64Encode(DriveApp.getFileById(v.slice(6)).getBlob().getBytes()); }
    catch (e) { v = ''; }
  }
  if (v) cacheFoto_(cache, no, v);
  return v;
}
function delFoto_(cache, no) {
  try { cache.remove(fotoKey_(no)); } catch (e) { }
  try { driveDel_(fotoDir_(), no); } catch (e2) { }
  delFotoRow_(no);
}
function clearFoto_(cache) {
  var keys = []; for (var n = 1; n <= MAX_NO_; n++) keys.push(fotoKey_(n));
  try { cache.removeAll(keys); } catch (e) { }
  try { var it = fotoDir_().getFiles(); while (it.hasNext()) it.next().setTrashed(true); } catch (e2) { }
  var sh = sheet_('foto'), l = sh.getLastRow(); if (l > 1) sh.deleteRows(2, l - 1);
}
/** Jalankan SEKALI secara manual (Run) selepas kemas kini ini: memberi kebenaran Google Drive & mencipta folder selfie. */
function setupDrive() { var f = fotoDir_(); Logger.log('Folder selfie: ' + f.getName() + ' (' + f.getId() + ')'); return f.getId(); }

function respond_(req) {
  var out, act = req.action, readOnly = READS_[act], noLock = NOLOCK_[act], lock = null;
  var cache = CacheService.getScriptCache();
  if (act === 'info') { var hit = cache.get('info'); if (hit) return json_(hit); }
  try {
    var pin = pin_(cache);
    if (!readOnly && !noLock) { lock = LockService.getScriptLock(); lock.waitLock(30000); }
    if (act === 'flush' && String(req.pin) === pin) { cache.remove('store'); cache.remove('info'); cache.remove('pin'); }
    var store = null, fromSheets = false;
    if (act === 'ping' || act === 'auth' || act === 'flush') store = newStore();
    else {
      store = cacheGet_(cache);
      if (!store) { store = loadStore_(null); fromSheets = true; }
    }
    var withHolds = !readOnly && !noLock;
    if (withHolds) { try { var hj = cache.get('holds'); store.holds = hj ? JSON.parse(hj) : {}; } catch (e0) { store.holds = {}; } }
    var res = handle(store, req, {
      pin: pin,
      now: function () { return new Date().toISOString(); },
      random: Math.random,
      putFoto: function (no, data) { putFoto_(cache, no, data); },
      getFoto: function (no) { return getFoto_(cache, no); },
      delFoto: function (no) { delFoto_(cache, no); },
      clearFoto: function () { clearFoto_(cache); }
    });
    if (withHolds) { try { cache.put('holds', JSON.stringify(store.holds || {}), 21600); } catch (e1) { } }
    var dirty = res._dirty || [];
    if (res._added) {                       // tambah satu baris sahaja (pantas)
      if (res._added.peserta) {
        var p = res._added.peserta;
        sheet_('peserta').appendRow([p.no, p.nama, p.unit, p.masa, p.calon || '', p.jantina || '']);
        dirty = dirty.filter(function (k) { return k !== 'peserta'; });
      }
      if (res._added.undi) {
        var u = res._added.undi;
        sheet_('undi').appendRow([u.masa, u.voterNo, u.voterNama, u.raja || '', u.permaisuri || '']);
        dirty = dirty.filter(function (k) { return k !== 'undi'; });
      }
    }
    if (act === 'draw' && res.ok && res.winner) {   // cabutan: tambah satu baris, bukan tulis semula seluruh helaian
      var w = res.winner;
      sheet_('cabutan').appendRow([w.cabutan, w.no, w.nama, w.unit, w.masa, w.absent ? 'YA' : '']);
      dirty = dirty.filter(function (k) { return k !== 'cabutan'; });
    }
    if (dirty.length) saveStore_(store, dirty);
    delete res._dirty; delete res._added;
    var skip = (act === 'ping' || act === 'auth' || act === 'flush' || noLock);
    if (!skip && res.ok && (!readOnly || fromSheets)) cachePut_(cache, store);
    if (!readOnly && !noLock) cache.remove('info');
    out = res;
    if (act === 'info' && res.ok) cache.put('info', JSON.stringify(res), 8);
  } catch (ex) {
    var isDrive = String(ex && ex.message || ex).indexOf('DRIVE_FAIL') >= 0;
    out = isDrive ? { ok: false, error: 'Gambar HD tidak dapat disimpan ke Google Drive.', code: 'drive' } : { ok: false, error: 'Ralat pelayan: ' + ex, code: 'server' };
  } finally {
    if (lock) { try { lock.releaseLock(); } catch (x) { } }
  }
  return json_(out);
}

function fotoRow_(no) {
  var sh = sheet_('foto'), l = sh.getLastRow(); if (l < 2) return 0;
  var v = sh.getRange(2, 1, l - 1, 1).getValues();
  for (var i = 0; i < v.length; i++) { if (Number(v[i][0]) === Number(no)) return i + 2; }
  return 0;
}
function delFotoRow_(no) { var r = fotoRow_(no); if (r) sheet_('foto').deleteRow(r); }

function sheet_(key) {
  if (SH_[key]) return SH_[key];
  var ss = ss_(), d = SHEET_DEF_[key];
  var sh = ss.getSheetByName(d.name);
  if (!sh) {
    sh = ss.insertSheet(d.name);
    sh.getRange(1, 1, 1, d.head.length).setValues([d.head]).setFontWeight('bold').setBackground('#f2c14e');
    sh.setFrozenRows(1);
  }
  SH_[key] = sh;
  return sh;
}
function rows_(key, cols) {
  var sh = sheet_(key), n = sh.getLastRow();
  if (n < 2) return [];
  return sh.getRange(2, 1, n - 1, cols).getValues();
}
function iso_(v) { return v instanceof Date ? v.toISOString() : String(v || ''); }

function loadStore_(needs) {
  var s = newStore();
  var want = function (k) { return !needs || needs.indexOf(k) >= 0; };
  (want('peserta') ? rows_('peserta', 6) : []).forEach(function (r) {
    if (r[0] === '' || r[0] == null) return;
    s.peserta.push({ no: Number(r[0]), nama: String(r[1]), unit: String(r[2]), masa: iso_(r[3]), calon: String(r[4] || ''), jantina: String(r[5] || '') });
  });
  (want('cabutan') ? rows_('cabutan', 6) : []).forEach(function (r) {
    if (r[0] === '' || r[0] == null) return;
    s.cabutan.push({ cabutan: Number(r[0]), no: Number(r[1]), nama: String(r[2]), unit: String(r[3]), masa: iso_(r[4]), absent: String(r[5]).toUpperCase() === 'YA' });
  });
  (want('undi') ? rows_('undi', 5) : []).forEach(function (r) {
    if (r[1] === '' || r[1] == null) return;
    s.undi.push({ masa: iso_(r[0]), voterNo: Number(r[1]), voterNama: String(r[2]), raja: Number(r[3]) || 0, permaisuri: Number(r[4]) || 0 });
  });
  var cr = want('config') ? rows_('config', 2) : [];
  if (cr.length && cr[0][1]) { try { s.config = JSON.parse(cr[0][1]); } catch (x) { } }
  return s;
}

function writeRows_(key, cols, data) {
  var sh = sheet_(key), last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, cols).clearContent();
  if (data.length) sh.getRange(2, 1, data.length, cols).setValues(data);
}
function saveStore_(s, dirty) {
  dirty.forEach(function (k) {
    if (k === 'peserta') writeRows_('peserta', 6, s.peserta.slice().sort(function (a, b) { return a.no - b.no; }).map(function (p) { return [p.no, p.nama, p.unit, p.masa, p.calon || '', p.jantina || '']; }));
    if (k === 'cabutan') writeRows_('cabutan', 6, s.cabutan.map(function (c) { return [c.cabutan, c.no, c.nama, c.unit, c.masa, c.absent ? 'YA' : '']; }));
    if (k === 'undi') writeRows_('undi', 5, s.undi.map(function (u) { return [u.masa, u.voterNo, u.voterNama, u.raja || '', u.permaisuri || '']; }));
    if (k === 'config') writeRows_('config', 2, [['config', JSON.stringify(s.config)]]);
  });
  SpreadsheetApp.flush();
}

/** Jalankan sekali secara manual (Run) untuk menyediakan sheet, memberi kebenaran & memasang menu dalam Google Sheet. */
function setup() {
  ['peserta', 'cabutan', 'undi', 'foto', 'config'].forEach(sheet_);
  var ps = sheet_('peserta'); if (!ps.getRange(1, 6).getValue()) ps.getRange(1, 6).setValue('Jantina').setFontWeight('bold').setBackground('#f2c14e');
  var s = loadStore_();
  saveStore_(s, ['config']);
  pasangMenu();
}

/** Pasang menu "Arabian Night" dalam Google Sheet (sekali sahaja; dipanggil oleh setup). */
function pasangMenu() {
  var ada = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'bukaMenu_'; });
  if (!ada) ScriptApp.newTrigger('bukaMenu_').forSpreadsheet(ss_()).onOpen().create();
  bukaMenu_();
}
function bukaMenu_() {
  try {
    SpreadsheetApp.getUi().createMenu('🌙 Arabian Night')
      .addItem('Padam SEMUA data (peserta, cabutan, undi, selfie)', 'menuPadamSemua')
      .addItem('Set semula cabutan sahaja', 'menuPadamCabutan')
      .addItem('Padam undi Best Dress sahaja', 'menuPadamUndi')
      .addToUi();
  } catch (e) { }
}
function resetData_(what) {
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var c = CacheService.getScriptCache();
    var pin = pin_(c);
    var store = loadStore_(null);
    var res = handle(store, { action: 'reset', pin: pin, what: what }, {
      pin: pin, now: function () { return new Date().toISOString(); }, random: Math.random,
      clearFoto: function () { clearFoto_(c); }
    });
    if (res.ok) saveStore_(store, res._dirty || []);
    c.remove('store'); c.remove('info'); c.remove('holds');
    return res.ok;
  } finally { try { lock.releaseLock(); } catch (x) { } }
}
function sahkan_(mesej, what, selesai) {
  var ui = SpreadsheetApp.getUi();
  if (ui.alert('Arabian Night', mesej + '\n\nTindakan ini TIDAK boleh dibatalkan. Teruskan?', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  ui.alert(resetData_(what) ? selesai : 'Gagal. Cuba lagi.');
}
function menuPadamSemua() { sahkan_('Padam SEMUA peserta, cabutan, undi dan gambar selfie?', 'semua', 'Selesai: semua data telah dipadam.'); }
function menuPadamCabutan() { sahkan_('Set semula semua keputusan cabutan?', 'cabutan', 'Selesai: keputusan cabutan telah dipadam.'); }
function menuPadamUndi() { sahkan_('Padam semua undi Best Dress?', 'undi', 'Selesai: undi telah dipadam.'); }
