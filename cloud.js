// 資料層：把 Firestore 包成網頁使用的 db / assets 介面，並處理邀請碼、照片、備份
(() => {
  const V = '13.5.1', CDN = `https://www.gstatic.com/firebasejs/${V}/`, KEY = 'trip-code';
  const COLS = ['itinerary', 'categories', 'expenses', 'flights', 'stays', 'prep', 'packing', 'shopping', 'spots', 'people', 'diary', 'tasks', 'phrases'];
  const cfg = typeof firebaseConfig === 'object' ? firebaseConfig : {};
  const store = { get: k => { try { return localStorage.getItem(k) } catch { return null } }, set: (k, v) => { try { localStorage.setItem(k, v) } catch {} }, del: k => { try { localStorage.removeItem(k) } catch {} } };
  const $ = s => document.querySelector(s), clean = s => String(s || '').trim().replace(/[^A-Za-z0-9_-]/g, '');

  // 邀請連結長這樣：網址#k=邀請碼。讀完就從網址列拿掉
  const m = /^#k=([\w-]+)/.exec(location.hash);
  if (m) { store.set(KEY, m[1]); history.replaceState(null, '', location.pathname) }
  let code = m ? m[1] : clean(store.get(KEY));

  const gate = (text, form) => { $('#gate').hidden = false; $('#gate p').textContent = text; $('#gform').hidden = !form };
  let F, fs;
  const at = p => F.doc(fs, 'trips', code, ...p.split('/'));
  const boot = (async () => {
    await new Promise(r => document.readyState === 'loading' ? addEventListener('DOMContentLoaded', r) : r());
    if (!cfg.projectId || !cfg.apiKey) { gate('還差一步：請先把 Firebase 設定貼進 config.js。', false); return null }
    if (!code) { gate('輸入邀請碼，一起來排行程吧！', true); return null }
    const [A, S] = await Promise.all([import(CDN + 'firebase-app.js'), import(CDN + 'firebase-firestore.js')]);
    F = S;
    const app = A.initializeApp(cfg);
    // 存一份在手機裡，沒網路時也能看、能改，連上後自動同步
    try { fs = F.initializeFirestore(app, { localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }) }) } catch { fs = F.getFirestore(app) }
    if (cfg.emulator) F.connectFirestoreEmulator(fs, '127.0.0.1', cfg.emulator);
    // 先確認邀請碼有效
    try { const s = await F.getDoc(at('meta/trip')); if (!s.metadata.fromCache) { store.set('trip-ok', code); $('#hello').hidden = s.exists() } }
    catch (e) {
      if (e.code === 'permission-denied') { store.del(KEY); gate('這個邀請碼不對，請跟朋友再確認一次。', true); return null }
      if (store.get('trip-ok') !== code) throw e;
    }
    return true;
  })();

  // 離線時 Firestore 的寫入要等連線才會回報，先放行，資料已在手機裡排隊
  const soon = p => { p.catch(() => {}); return Promise.race([p, new Promise(r => setTimeout(r, navigator.onLine ? 6000 : 300))]) };
  const snap = (d, stale) => ({ id: d.id, exists: d.exists(), data: () => d.data(), metadata: { fromCache: stale } });
  function watch(ref, shape, ok, bad) {
    let last = null, live = false;
    const t = setTimeout(() => { if (!live && last && store.get('trip-ok') === code) ok(shape(last, false)) }, 5000);
    return F.onSnapshot(ref, { includeMetadataChanges: true }, s => {
      const stale = s.metadata.fromCache; last = s;
      if (!stale) { live = true; clearTimeout(t) }
      ok(shape(s, stale && !live && navigator.onLine));
    }, e => { console.error(e); bad?.(e) });
  }
  const db = {
    doc: p => ({ set: d => soon(F.setDoc(at(p), d)), delete: () => soon(F.deleteDoc(at(p))), onSnapshot: (ok, bad) => watch(at(p), snap, s => { if (p === 'meta/trip' && s.exists) $('#hello').hidden = true; ok(s) }, bad) }),
    collection: c => ({ limit() { return this }, onSnapshot: (ok, bad) => watch(F.collection(fs, 'trips', code, c), (s, st) => ({ docs: s.docs.map(d => snap(d, st)), metadata: { fromCache: st } }), ok, bad) })
  };

  /* 照片：壓縮後存成一份文件 */
  const pics = new Map(), BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAP/EaP///yH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==';
  let redraw;
  window.photoURL = id => {
    if (!pics.has(id)) {
      pics.set(id, BLANK);
      F?.getDoc(at('photos/' + id)).then(s => { const u = s.data()?.url; if (/^data:image\/jpeg;base64,/.test(u || '')) { pics.set(id, u); clearTimeout(redraw); redraw = setTimeout(() => window.tripRender?.(), 60) } }).catch(() => pics.delete(id));
    }
    return pics.get(id);
  };
  // 匯出回憶錄前，等照片真的載入
  window.loadPhoto = async id => { if (pics.get(id) && pics.get(id) !== BLANK) return true; try { const u = (await F.getDoc(at('photos/' + id))).data()?.url; if (!/^data:image\/jpeg;base64,/.test(u || '')) return false; pics.set(id, u); return true } catch { return false } };
  const assets = {
    async upload(blob) {
      const b = await createImageBitmap(blob); let side = 1280, q = .82, url;
      do {
        const k = Math.min(1, side / Math.max(b.width, b.height)), c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(b.width * k)); c.height = Math.max(1, Math.round(b.height * k));
        c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); url = c.toDataURL('image/jpeg', q); side *= .8; q = Math.max(.6, q - .06);
      } while (url.length > 700000);
      b.close?.();
      const id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
      pics.set(id, url);
      await soon(F.setDoc(at('photos/' + id), { url }));
      return { id };
    },
    delete: id => soon(F.deleteDoc(at('photos/' + id)))
  };
  window.claude = { use: async n => (await boot) ? ({ db, assets })[n] || null : null };

  /* 票券夾：內容和檔案都在這台裝置上用密碼加密（AES-GCM），資料庫裡只有密文 */
  const te = new TextEncoder(), td = new TextDecoder();
  const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s) };
  const un = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const derive = async (pw, salt, n) => crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: n }, await crypto.subtle.importKey('raw', te.encode(pw.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const enc = async (k, u) => { const iv = crypto.getRandomValues(new Uint8Array(12)); return { iv: b64(iv), ct: b64(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, u))) } };
  const dec = async (k, o) => new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un(o.iv) }, k, un(o.ct)));
  // 「記住這台裝置」：只存不可匯出的金鑰，不存密碼
  const idb = (mode, fn) => new Promise((ok, bad) => { const r = indexedDB.open('trip-vault', 1); r.onupgradeneeded = () => r.result.createObjectStore('k'); r.onerror = () => bad(r.error); r.onsuccess = () => { const d = r.result, t = d.transaction('k', mode), q = fn(t.objectStore('k')); t.oncomplete = () => { d.close(); ok(q.result) }; t.onerror = () => { d.close(); bad(t.error) } } });
  let vk = null, salt = '';
  const keep = on => idb('readwrite', s => on ? s.put({ key: vk, salt }, code) : s.delete(code)).catch(() => {});
  window.vault = {
    async state() {
      const s = await F.getDoc(at('meta/vault')); if (!s.exists()) { vk = null; return 'none' }
      const v = s.data(); if (vk && salt === v.salt) return 'open';
      vk = null; const m = await idb('readonly', st => st.get(code)).catch(() => null);
      if (m?.salt === v.salt) { vk = m.key; salt = v.salt; return 'open' }
      return 'locked';
    },
    async create(pw, remember) {
      const s = crypto.getRandomValues(new Uint8Array(16)), n = 600000, k = await derive(pw, s, n), check = await enc(k, te.encode('ok')), v = { salt: b64(s), n, check };
      await F.runTransaction(fs, async t => { const d = await t.get(at('meta/vault')); if (d.exists()) throw Error('exists'); t.set(at('meta/vault'), v) });
      vk = k; salt = v.salt; await keep(remember);
    },
    async unlock(pw, remember) {
      const v = (await F.getDoc(at('meta/vault'))).data(), k = await derive(pw, un(v.salt), v.n);
      try { await dec(k, v.check) } catch { return false }
      vk = k; salt = v.salt; await keep(remember); return true;
    },
    lock() { vk = null; return keep(false) },
    seal: o => enc(vk, te.encode(JSON.stringify(o))),
    open: async o => JSON.parse(td.decode(await dec(vk, o))),
    async putFile(blob) { const id = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); await soon(F.setDoc(at('files/' + id), await enc(vk, new Uint8Array(await blob.arrayBuffer())))); return id },
    async getFile(id) { const s = await F.getDoc(at('files/' + id)); if (!s.exists()) throw Error('missing'); return new Blob([await dec(vk, s.data())], { type: 'image/jpeg' }) },
    delFile: id => soon(F.deleteDoc(at('files/' + id))),
    // 先把票券檔存進手機，沒網路也打得開
    warm: () => F.getDocs(F.collection(fs, 'trips', code, 'files')).catch(() => {}),
    async wipe() { for (const c of ['tickets', 'files']) { const l = []; (await F.getDocs(F.collection(fs, 'trips', code, c))).forEach(d => l.push(d.id)); for (const id of l) await F.deleteDoc(at(c + '/' + id)) } await F.deleteDoc(at('meta/vault')); vk = null; await keep(false) }
  };

  /* 邀請、匯入、備份 */
  addEventListener('DOMContentLoaded', () => {
    const say = t => { $('#smsg').textContent = t };
    $('#gform').addEventListener('submit', e => { e.preventDefault(); const raw = $('#gcode').value, c = clean((/#k=([\w-]+)/.exec(raw) || [, raw])[1]); if (!c) return; store.set(KEY, c); location.reload() });
    $('#invite').onclick = async () => { if (!await boot) return; say(''); $('#slink').value = location.origin + location.pathname + '#k=' + code; $('#share').showModal() };
    $('#sclose').onclick = () => $('#share').close();
    $('#slink').onclick = e => e.target.select();
    $('#scopy').onclick = async () => { try { await navigator.clipboard.writeText($('#slink').value); say('已複製，貼給朋友就可以囉！') } catch { $('#slink').select(); say('請長按網址複製。') } };
    document.querySelectorAll('[data-import]').forEach(b => b.onclick = () => $('#jfile').click());
    $('#jfile').addEventListener('change', async e => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      const tell = t => { say(t); $('#hello span').textContent = t };
      try {
        const j = JSON.parse(await f.text()), rows = Object.entries(j).filter(([p, d]) => { const [c, id, x] = p.split('/'); return d && typeof d === 'object' && !x && (p === 'meta/trip' || COLS.includes(c) && /^[\w-]{1,60}$/.test(id || '')) });
        if (!rows.length) throw 0;
        tell('匯入中…');
        for (let i = 0; i < rows.length; i += 400) { const w = F.writeBatch(fs); rows.slice(i, i + 400).forEach(([p, d]) => w.set(at(p), d)); await w.commit() }
        tell(`匯入完成，共 ${rows.length} 筆。`); $('#hello').hidden = true;
      } catch { tell('匯入失敗，請確認檔案和網路後再試一次。') }
    });
    $('#sbak').onclick = async () => {
      try {
        const out = {}, t = await F.getDoc(at('meta/trip')); if (t.exists()) out['meta/trip'] = t.data();
        for (const c of COLS) (await F.getDocs(F.collection(fs, 'trips', code, c))).forEach(d => out[c + '/' + d.id] = d.data());
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' })); a.download = 'trip-backup.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); say('備份已下載（不含照片和票券）。');
      } catch { say('備份失敗，請稍後再試。') }
    };
  });
})();
