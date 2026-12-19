/* Shared helpers for registration pages */
/* Player name from a stored entry: plain string (normal) or {name} object (safe for any record shape). */
window.RPLPN = (x) => (x && typeof x === 'object' ? String(x.name || '') : String(x == null ? '' : x));
window.RC = (function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (id) => document.getElementById(id);
  const rupees = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');
  function toast(msg) {
    let t = document.getElementById('toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = msg; t.style.display = 'block'; clearTimeout(t._h); t._h = setTimeout(() => t.style.display = 'none', 3500);
  }
  async function getJSON(url) {
    const r = await fetch(url, { cache: 'no-store' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || 'Error ' + r.status); e.status = r.status; e.body = j; throw e; }
    return j;
  }
  async function postForm(url, fd, headers) {
    const r = await fetch(url, { method: 'POST', body: fd, headers: headers || {} });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || (r.status === 413 ? 'File too big' : 'Error ' + r.status)); e.status = r.status; e.body = j; throw e; }
    return j;
  }
  // Make phone photos/screenshots small before upload (max 1600px JPEG). Works on Android Chrome and
  // iPhone Safari (Safari also turns HEIC photos into JPEG here). Falls back to the original file.
  function shrinkImage(file, max) {
    max = max || 1600;
    return new Promise((resolve) => {
      if (!file || !/^image\//.test(file.type || 'image/')) return resolve(file);
      const url = URL.createObjectURL(file);
      const img = new Image();
      const done = (f) => { URL.revokeObjectURL(url); resolve(f); };
      img.onload = () => {
        try {
          const sc = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
          const w = Math.max(1, Math.round(img.naturalWidth * sc)), h = Math.max(1, Math.round(img.naturalHeight * sc));
          const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
          const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
          cv.toBlob((b) => {
            if (!b || (b.size > file.size && /jpe?g|png/.test(file.type))) return done(file);
            done(new File([b], 'screenshot.jpg', { type: 'image/jpeg' }));
          }, 'image/jpeg', 0.85);
        } catch (e) { done(file); }
      };
      img.onerror = () => done(file);
      img.src = url;
    });
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast('Copied!'); return; } catch (e) { /* fall back */ }
    const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
    try { document.execCommand('copy'); toast('Copied!'); } catch (_) { prompt('Copy this:', text); }
    ta.remove();
  }
  // remember registrations on this phone so the team can open them again
  function remember(entry) {
    try {
      const list = JSON.parse(localStorage.getItem('rpl_regs') || '[]').filter(x => x.token !== entry.token);
      list.unshift(entry); localStorage.setItem('rpl_regs', JSON.stringify(list.slice(0, 10)));
    } catch (e) { /* private mode */ }
  }
  function remembered() { try { const l = JSON.parse(localStorage.getItem('rpl_regs') || '[]'); return Array.isArray(l) ? l.filter(x => x && typeof x.token === 'string') : []; } catch (e) { return []; } }
  function saveRemembered(list) { try { if (list.length) localStorage.setItem('rpl_regs', JSON.stringify(list.slice(0, 10))); else localStorage.removeItem('rpl_regs'); } catch (e) { /* private mode */ } }
  function forget(token) { saveRemembered(remembered().filter(x => x.token !== token)); }
  // Ask the server which remembered registrations still exist; drop the deleted ones from this phone.
  // On a network error the saved list is returned unchanged (never drop on a failed check).
  async function verifiedRemembered() {
    const mine = remembered();
    if (!mine.length) return mine;
    let r;
    try {
      const res = await fetch('/api/reg/mine', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tokens: mine.map(m => m.token) }) });
      if (!res.ok) return mine;
      r = await res.json();
    } catch (e) { return mine; }
    if (!r || !Array.isArray(r.regs)) return mine;
    const live = new Map(r.regs.map(x => [x.token, x]));
    const next = mine.filter(m => live.has(m.token)).map(m => ({ ...m, regNo: live.get(m.token).regNo, team: live.get(m.token).team }));
    saveRemembered(next);
    return next;
  }
  return { esc, $, rupees, toast, getJSON, postForm, shrinkImage, copy, remember, remembered, forget, verifiedRemembered };
})();
