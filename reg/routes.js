'use strict';
// Team registration: public form API, private thank-you link, public year-wise team list, admin APIs.
const crypto = require('crypto');
const path = require('path');
const multer = require('multer');
const V = require('./validate.js');
// Add or reorder teams only in reg/team-list.json; the form and server both use it.
const TEAM_LIST = require('./team-list.json');
const DUP_EN = 'This team has already filled the form. You cannot fill it again.';
const DUP_GU = 'આ ટીમનું ફોર્મ પહેલેથી ભરાઈ ગયું છે. તમે ફરીથી ફોર્મ ભરી શકતા નથી.';
const DUP_MSG = DUP_EN + ' ' + DUP_GU + ' For changes, please contact the organisers. / ફેરફાર માટે કૃપા કરીને આયોજકોનો સંપર્ક કરો.';
const LIST_MSG = 'Please select your team from the list. / કૃપા કરીને યાદીમાંથી તમારી ટીમ પસંદ કરો.';
const duplicateBody = () => ({ code: 'DUPLICATE_TEAM', error: DUP_MSG, errors: { teamName: DUP_MSG } });
const listBody = () => ({ error: LIST_MSG, errors: { teamName: LIST_MSG } });
const { processUpload, renderThankYou, processLogo, UploadError, MAX_INPUT_BYTES } = require('./image.js');
const { zipStore } = require('./zip.js');

const MAX_PLAYERS = 30;           // playingCount (max 20) + subsCount (max 10)
const PHOTO_MAX_BYTES = 3 * 1024 * 1024; // each player photo (phones send ~40-90 KB compressed JPEGs)

const PUB = path.join(__dirname, '..', 'public');
const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;
const newId = () => Date.now().toString(36) + crypto.randomBytes(4).toString('hex');
const newImageId = () => crypto.randomBytes(16).toString('hex');
const newToken = () => crypto.randomBytes(18).toString('base64url');

// Small in-memory sliding-window rate limiter (single server).
function limiter(max, windowMs) {
  const hits = new Map();
  setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (!v.some(t => now - t < windowMs)) hits.delete(k); }, 60000).unref();
  return (key) => {
    const now = Date.now();
    const list = (hits.get(key) || []).filter(t => now - t < windowMs);
    if (list.length >= max) { hits.set(key, list); return Math.ceil((windowMs - (now - list[0])) / 1000); }
    list.push(now); hits.set(key, list); return 0;
  };
}
function parseLimit(s, defMax, defSec) {
  const m = String(s || '').match(/^(\d+)\/(\d+)$/);
  return m ? [parseInt(m[1], 10), parseInt(m[2], 10) * 1000] : [defMax, defSec * 1000];
}

function createRegistration({ store, isAdmin, requireAdmin, env = process.env }) {
  const st = { teams: [], settings: { ...V.DEFAULT_SETTINGS }, counters: {} };
  let queue = Promise.resolve();
  const serialized = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };
  const byToken = (t) => st.teams.find(x => x.token === t);
  const byId = (id) => st.teams.find(x => x.id === id);

  const [subMax, subWin] = parseLimit(env.RPL_REG_RATE, 10, 600);       // submissions per IP
  const submitLimit = limiter(subMax, subWin);
  const globalLimit = limiter(parseInt(env.RPL_REG_GLOBAL_RATE, 10) || 300, 600000);
  const lookupLimit = limiter(120, 60000);
  const checkLimit = limiter(300, 60000);
  const teamExists = (name, cur = st.settings) => {
    if (typeof name !== 'string' || !name.trim()) return false;
    return st.teams.some(t => {
      const sameSeason = Number(t.year) === Number(cur.year) ||
        (Number(cur.year) === 2027 && String(t.season || '').trim() === 'RPL Season 7');
      if (!sameSeason) return false;
      return V.sameTeamName(t.name || t.nameKey || '', name);
    });
  };

  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_INPUT_BYTES, files: 1, fields: 10, fieldSize: 20000, parts: 12 } });
  const oneFile = (field) => (req, res, next) => upload.single(field)(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Screenshot is too big (max 8 MB)', errors: { screenshot: 'Screenshot is too big (max 8 MB)' } });
    return res.status(400).json({ error: 'Upload failed: ' + (err.code === 'LIMIT_UNEXPECTED_FILE' ? 'only one image allowed' : 'bad form data') });
  });
  // submit: payment screenshot + one photo per player (fields photo1 .. photoN, N = player number)
  const uploadSubmit = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_INPUT_BYTES, files: MAX_PLAYERS + 2, fields: 10, fieldSize: 60000, parts: MAX_PLAYERS + 13 } });
  const submitFiles = (req, res, next) => uploadSubmit.any()(req, res, (err) => {
    if (!err) {
      req.photos = {};
      for (const f of req.files || []) {
        if (f.fieldname === 'screenshot') { if (req.file) err = { code: 'LIMIT_UNEXPECTED_FILE' }; else req.file = f; continue; }
        if (f.fieldname === 'teamLogo' || f.fieldname === 'logo') { if (req.logoFile) err = { code: 'LIMIT_UNEXPECTED_FILE' }; else req.logoFile = f; continue; }
        const m = /^photo(\d{1,2})$/.exec(f.fieldname);
        if (!m || +m[1] < 1 || +m[1] > MAX_PLAYERS || req.photos[+m[1]]) { err = { code: 'LIMIT_UNEXPECTED_FILE' }; break; }
        req.photos[+m[1]] = f;
      }
      if (!err) return next();
    }
    if (err.code === 'LIMIT_FILE_SIZE') {
      if (err.field === 'teamLogo' || err.field === 'logo') return res.status(413).json({ error: 'Team logo is too big (max 5 MB)', errors: { teamLogo: 'Team logo is too big (max 5 MB). Please choose a smaller image.' } });
      const slot = /^photo(\d{1,2})$/.exec(err.field || '');
      if (slot) { const k = 'photo.' + slot[1]; return res.status(413).json({ error: 'Player ' + slot[1] + ' photo is too big', errors: { [k]: 'Photo is too big. Please choose a smaller photo.' } }); }
      return res.status(413).json({ error: 'Screenshot is too big (max 8 MB)', errors: { screenshot: 'Screenshot is too big (max 8 MB)' } });
    }
    return res.status(400).json({ error: 'Upload failed: ' + (err.code === 'LIMIT_UNEXPECTED_FILE' ? 'unexpected image field' : 'bad form data') });
  });
  const ipOf = (req) => req.ip || (req.socket && req.socket.remoteAddress) || '?';
  const rate = (lim) => (req, res, next) => {
    const wait = lim(ipOf(req)) || globalLimit('all');
    if (wait) { res.set('Retry-After', String(wait)); return res.status(429).json({ error: 'Too many tries. Please wait ' + Math.ceil(wait / 60) + ' minute(s) and try again.' }); }
    next();
  };
  const requireAdminRead = (req, res, next) => (isAdmin(req) ? next() : res.status(401).json({ error: 'Login needed' }));
  // multipart admin uploads: a custom header cannot be sent cross-site without CORS, so it works as a CSRF guard
  const requireAdminUpload = (req, res, next) => {
    if (!isAdmin(req)) return res.status(401).json({ error: 'Login needed' });
    if (req.get('X-RPL-Admin') !== '1') return res.status(403).json({ error: 'Missing header' });
    next();
  };
  const fail = (res, e) => {
    if (e instanceof UploadError) return res.status(e.status).json({ error: e.message, errors: { [e.field || 'screenshot']: e.message } });
    console.error('registration error:', e.message || e.code || String(e));
    if (!res.headersSent) res.status(503).json({ error: 'Could not save. Check your internet and try again.' });
  };
  const wrap = (fn) => (req, res) => Promise.resolve().then(() => fn(req, res)).catch(e => fail(res, e));

  // views
  // Public list: only team name, reg no and logo. Player names are shown only to the admin and to the team's own private link.
  const publicTeam = (t) => ({ regNo: t.regNo, year: t.year, season: t.season, name: t.name, logo: !!t.logoImageId });
  const ownTeam = (t) => ({ ...publicTeam(t), captain: t.captain.name, vc: t.vc.name,
    playing: t.playing, subs: t.subs, count: t.playing.length + t.subs.length });
  const privateTeam = (t) => ({ ...ownTeam(t), status: t.payment.status, statusLabel: V.STATUS_LABEL[t.payment.status], paymentDone: t.payment.done,
    hasScreenshot: !!t.payment.screenshotId, utr: t.payment.utr || '', created: t.created, fee: t.fee,
    canUploadPayment: t.payment.status !== 'verified' });
  const adminTeam = (t) => ({ ...t, statusLabel: V.STATUS_LABEL[t.payment.status], token: t.token });
  const sortTeams = (list) => list.slice().sort((a, b) => (b.year - a.year) || (a.seq - b.seq) || a.created.localeCompare(b.created));
  const years = () => {
    const m = new Map();
    for (const t of st.teams) m.set(t.year, (m.get(t.year) || 0) + 1);
    return [...m.entries()].sort((a, b) => b[0] - a[0]).map(([year, count]) => ({ year, count }));
  };
  const parseYear = (q) => { const y = parseInt(q, 10); return y >= 2015 && y <= 2100 ? y : null; };

  // thank-you card cache (team id + updated time)
  const cardCache = new Map();
  async function card(t) {
    const key = t.id + '|' + t.updated;
    if (cardCache.has(key)) return cardCache.get(key);
    const png = await renderThankYou({ season: t.season, teamName: t.name, captain: t.captain.name, vc: t.vc.name, regNo: t.regNo });
    cardCache.set(key, png);
    while (cardCache.size > 20) cardCache.delete(cardCache.keys().next().value);
    return png;
  }

  function mount(app) {
    // registration data changes (admin edits/deletes): never let a browser or proxy reuse an old API response
    app.use(['/api/reg', '/api/admin/reg'], (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
    const page = (file, extra) => (req, res) => { if (extra) extra(res); res.set('Cache-Control', 'no-cache'); res.sendFile(path.join(PUB, file)); };
    app.get('/register', page('register.html'));
    app.get('/teams', page('teams.html'));
    const privateHeaders = (res) => res.set({ 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' });
    app.get('/registration/:token', (req, res) => {
      privateHeaders(res);
      if (!TOKEN_RE.test(req.params.token)) return res.status(404).sendFile(path.join(PUB, 'registration.html'));
      res.sendFile(path.join(PUB, 'registration.html'));
    });
    app.get('/registration/:token/card.png', wrap(async (req, res) => {
      privateHeaders(res);
      const t = TOKEN_RE.test(req.params.token) && byToken(req.params.token);
      if (!t) return res.status(404).json({ error: 'Not found' });
      const png = await card(t);
      res.set('Content-Type', 'image/png');
      if (req.query.download !== undefined) {
        const fname = (t.regNo + '-' + t.name).replace(/[^A-Za-z0-9-]+/g, '-').replace(/-+/g, '-').slice(0, 60) + '.png';
        res.set('Content-Disposition', 'attachment; filename="' + fname + '"');
      }
      res.send(png);
    }));

    app.get('/api/reg/config', (req, res) => { res.set('Cache-Control', 'no-cache'); res.json(V.publicSettings(st.settings)); });
    app.get('/api/reg/qr', wrap(async (req, res) => {
      const id = st.settings.qrImageId;
      const im = id && await store.getImage(id);
      if (!im) return res.status(404).json({ error: 'No QR' });
      res.set({ 'Content-Type': im.mime, 'Cache-Control': 'public, max-age=300', ETag: '"' + id + '"' });
      res.send(im.data);
    }));
    // public: a team's logo (logos are shown on /teams). Looked up by the public year + reg number.
    app.get('/api/reg/logo/:year/:regNo', wrap(async (req, res) => {
      const y = parseYear(req.params.year), rn = String(req.params.regNo || '').toUpperCase();
      const t = y && /^[A-Z0-9]{1,12}-\d{1,5}$/.test(rn) && st.teams.find(x => x.year === y && String(x.regNo).toUpperCase() === rn);
      const im = t && t.logoImageId && await store.getImage(t.logoImageId);
      if (!im) return res.status(404).json({ error: 'No team logo' });
      res.set({ 'Content-Type': im.mime, 'Cache-Control': 'public, max-age=300', ETag: '"' + t.logoImageId + '"', 'X-Content-Type-Options': 'nosniff' });
      if (req.query.download !== undefined) res.set('Content-Disposition', 'attachment; filename="00_Team_Logo.' + (im.mime === 'image/png' ? 'png' : 'jpg') + '"');
      res.send(im.data);
    }));
    app.get('/api/reg/name-check', rate(lookupLimit), (req, res) => {
      const r = V.checkName(req.query.name, 'Team name', 40);
      if (r.error) return res.json({ available: false, error: r.error });
      const taken = teamExists(r.value);
      res.json({ available: !taken, error: taken ? DUP_MSG : null });
    });
    app.get('/api/register/check', (req, res) => {
      res.set('Cache-Control', 'no-store');
      const wait = checkLimit(ipOf(req));
      if (wait) { res.set('Retry-After', String(wait)); return res.status(429).json({ error: 'Too many tries. Please wait a minute.' }); }
      res.json({ exists: teamExists(req.query.name) });
    });
    app.get('/api/reg/team-options', (req, res) => {
      res.json({ teams: TEAM_LIST.map(name => ({ name, registered: teamExists(name) })) });
    });
    app.get('/api/reg/years', (req, res) => {
      const ys = years();
      if (!ys.some(y => y.year === st.settings.year)) ys.unshift({ year: st.settings.year, count: 0 });
      res.json({ current: st.settings.year, years: ys.sort((a, b) => b.year - a.year) });
    });
    app.get('/api/reg/teams', (req, res) => {
      const y = parseYear(req.query.year) || st.settings.year;
      const list = sortTeams(st.teams.filter(t => t.year === y)).map(publicTeam);
      res.json({ year: y, season: (list[0] && list[0].season) || (y === st.settings.year ? st.settings.season : ''), teams: list });
    });
    app.get('/api/reg/t/:token', (req, res) => {
      privateHeaders(res);
      const t = TOKEN_RE.test(req.params.token) && byToken(req.params.token);
      if (!t) return res.status(404).json({ error: 'Registration not found' });
      res.json({ team: privateTeam(t), settings: V.publicSettings(st.settings) });
    });

    // Phones remember their registrations in localStorage. The form page asks which of those still exist,
    // so a team deleted by the admin disappears from the "Already registered from this phone" banner.
    app.post('/api/reg/mine', rate(lookupLimit), (req, res) => {
      const tokens = Array.isArray(req.body && req.body.tokens) ? req.body.tokens.slice(0, 20) : null;
      if (!tokens) return res.status(400).json({ error: 'Bad request' });
      const regs = [], gone = [];
      for (const tk of tokens) {
        if (typeof tk !== 'string') continue;
        const t = TOKEN_RE.test(tk) && byToken(tk);
        if (t) regs.push({ token: tk, regNo: t.regNo, team: t.name, year: t.year }); else gone.push(tk);
      }
      res.json({ regs, gone });
    });

    // ---- public submit ----
    app.post('/api/reg/submit', rate(submitLimit), submitFiles, wrap(async (req, res) => {
      const s = st.settings;
      if (!s.open) return res.status(403).json({ error: 'Registration is closed right now.' });
      let body;
      try { body = JSON.parse(req.body && req.body.data || '{}'); } catch (e) { return res.status(400).json({ error: 'Bad form data' }); }
      const submittedName = body && typeof body === 'object' ? body.teamName : undefined;
      if (teamExists(submittedName, s)) return res.status(409).json(duplicateBody());
      if (typeof submittedName !== 'string' || !TEAM_LIST.includes(submittedName)) return res.status(400).json(listBody());
      const { value: v, errors } = V.validateTeam(body, s);
      if (v.paymentDone && !req.file && !errors.paymentDone) errors.screenshot = 'Please upload the payment screenshot';
      // every player needs Panchayat name + number and a photo (compulsory)
      const total = s.playingCount + s.subsCount;
      const pan = V.validatePanchayat(body, s, true);
      Object.assign(errors, pan.errors);
      for (let slot = 1; slot <= total; slot++) {
        const f = req.photos[slot];
        if (!f || !f.buffer || !f.buffer.length) errors['photo.' + slot] = V.playerLabel(slot, s) + ': photo is required (ખેલાડીનો ફોટો અપલોડ કરો)';
        else if (f.buffer.length > PHOTO_MAX_BYTES) errors['photo.' + slot] = V.playerLabel(slot, s) + ': photo is too big. Please choose a smaller photo.';
      }
      // team logo is compulsory
      if (!req.logoFile || !req.logoFile.buffer || !req.logoFile.buffer.length) errors.teamLogo = 'Team logo is required (ટીમનો લોગો અપલોડ કરો)';
      else if (req.logoFile.buffer.length > 5 * 1024 * 1024) errors.teamLogo = 'Team logo is too big (max 5 MB). Please choose a smaller image.';
      const fields = Object.keys(errors);
      if (fields.length) {
        const firstKey = ['teamName', 'teamLogo'].find(k => errors[k]) || fields[0];
        return res.status(400).json({ error: errors[firstKey], errors });
      }
      let logoImage = null;
      try { logoImage = { id: newImageId(), ...(await processLogo(req.logoFile.buffer)) }; }
      catch (e) {
        if (!(e instanceof UploadError)) throw e;
        return res.status(e.status === 413 ? 413 : 400).json({ error: e.message, errors: { teamLogo: e.message } });
      }
      let image = null;
      if (v.paymentDone) { const p = await processUpload(req.file.buffer); image = { id: newImageId(), ...p }; }
      const playerImages = [];
      for (let slot = 1; slot <= total; slot++) {
        let p;
        try { p = await processUpload(req.photos[slot].buffer, { max: 800 }); }
        catch (e) {
          if (!(e instanceof UploadError)) throw e;
          const msg = V.playerLabel(slot, s) + ': ' + (/HEIC/.test(e.message) ? 'HEIC photo could not be read. Please choose a JPG / PNG photo.' : 'photo could not be read. Please choose another photo (JPG / PNG).');
          return res.status(e.status === 413 ? 413 : 400).json({ error: msg, errors: { ['photo.' + slot]: msg } });
        }
        playerImages.push({ id: newImageId(), ...p });
      }
      const out = await serialized(async () => {
        const cur = st.settings;
        if (!cur.open) return { status: 403, body: { error: 'Registration is closed right now.' } };
        const year = cur.year, k = V.nameKey(v.name);
        if (teamExists(v.name, cur)) return { status: 409, body: duplicateBody() };
        if (!TEAM_LIST.includes(v.name)) return { status: 400, body: listBody() };
        const prefix = V.seasonPrefix(cur.season), ckey = year + ':' + prefix;
        const seq = (st.counters[ckey] || 0) + 1;
        const now = new Date().toISOString();
        const team = V.buildTeam(v, {
          id: newId(), token: newToken(), year, season: cur.season, seq, regNo: V.regNo(prefix, seq), fee: cur.fee,
          payment: { done: v.paymentDone, status: v.paymentDone ? 'uploaded' : 'not_paid', screenshotId: image ? image.id : null, utr: v.utr, note: '', verifiedAt: null },
          created: now, updated: now, rulesAccepted: true, rulesAcceptedAt: now,
        });
        team.nameKey = k;
        team.logoImageId = logoImage.id;
        // structured per-player details (playing / subs stay plain name lists for backward compatibility)
        team.playerInfo = pan.value.map((x, i) => ({ panchayatName: x.name, panchayatNumber: x.number, photoId: playerImages[i].id }));
        const counters = { ...st.counters, [ckey]: seq };
        await store.regCommit({ teams: [team], images: [logoImage].concat(image ? [image] : []).concat(playerImages), counters });
        st.teams.push(team); st.counters = counters;
        return { status: 200, body: { ok: true, regNo: team.regNo, token: team.token, url: '/registration/' + team.token } };
      });
      res.status(out.status).json(out.body);
    }));

    // team pays later: upload screenshot from the private link
    app.post('/api/reg/t/:token/payment', rate(submitLimit), oneFile('screenshot'), wrap(async (req, res) => {
      const t0 = TOKEN_RE.test(req.params.token) && byToken(req.params.token);
      if (!t0) return res.status(404).json({ error: 'Registration not found' });
      if (!req.file) return res.status(400).json({ error: 'Please upload the payment screenshot', errors: { screenshot: 'Please upload the payment screenshot' } });
      const utr = String(req.body && req.body.utr || '').replace(/\s+/g, '');
      if (utr && !/^[A-Za-z0-9]{6,30}$/.test(utr)) return res.status(400).json({ error: 'UTR / transaction ID: only letters and numbers (6 to 30)', errors: { utr: 'Only letters and numbers (6 to 30)' } });
      const p = await processUpload(req.file.buffer);
      const image = { id: newImageId(), ...p };
      const out = await serialized(async () => {
        const t = byToken(req.params.token);
        if (!t) return { status: 404, body: { error: 'Registration not found' } };
        if (t.payment.status === 'verified') return { status: 409, body: { error: 'Payment is already verified. No need to upload again.' } };
        const n = { ...t, payment: { ...t.payment, done: true, status: 'uploaded', screenshotId: image.id, utr: utr || t.payment.utr }, updated: new Date().toISOString() };
        await store.regCommit({ teams: [n], images: [image], deleteImageIds: t.payment.screenshotId ? [t.payment.screenshotId] : [] });
        replace(n);
        return { status: 200, body: { ok: true, team: privateTeam(n) } };
      });
      res.status(out.status).json(out.body);
    }));

    // ---- admin ----
    app.get('/api/admin/reg/teams', requireAdminRead, (req, res) => {
      const y = req.query.year === 'all' ? null : (parseYear(req.query.year) || st.settings.year);
      const list = sortTeams(y ? st.teams.filter(t => t.year === y) : st.teams).map(adminTeam);
      const ys = years(); if (!ys.some(x => x.year === st.settings.year)) ys.unshift({ year: st.settings.year, count: 0 });
      res.json({ year: y, teams: list, years: ys.sort((a, b) => b.year - a.year), settings: st.settings });
    });
    app.get('/api/admin/reg/teams/:id/screenshot', requireAdminRead, wrap(async (req, res) => {
      const t = byId(req.params.id);
      const im = t && t.payment.screenshotId && await store.getImage(t.payment.screenshotId);
      if (!im) return res.status(404).json({ error: 'No screenshot' });
      res.set({ 'Content-Type': im.mime, 'Cache-Control': 'private, no-store' });
      res.send(im.data);
    }));
    // admin: one player's photo (slot = player number 1..N)
    const photoOf = (t, slot) => {
      const list = V.teamPlayers(t);
      const p = Number.isInteger(slot) && slot >= 1 && slot <= list.length ? list[slot - 1] : null;
      return p && p.photoId ? p : null;
    };
    const photoFileName = (t, p) => String(p.slot).padStart(2, '0') + '_' + (p.name.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'Player') +
      (p.panchayatNumber ? '_Panchayat' + p.panchayatNumber.replace(/[^A-Za-z0-9]+/g, '') : '') + '.jpg';
    const teamFileBase = (t) => (t.regNo + '_' + t.name).replace(/[^A-Za-z0-9_-]+/g, '_').replace(/_+/g, '_').slice(0, 60);
    app.get('/api/admin/reg/teams/:id/photo/:slot', requireAdminRead, wrap(async (req, res) => {
      const t = byId(req.params.id);
      const p = t && photoOf(t, parseInt(req.params.slot, 10));
      const im = p && await store.getImage(p.photoId);
      if (!im) return res.status(404).json({ error: 'No photo' });
      res.set({ 'Content-Type': im.mime, 'Cache-Control': 'private, no-store' });
      if (req.query.download !== undefined) res.set('Content-Disposition', 'attachment; filename="' + photoFileName(t, p) + '"');
      res.send(im.data);
    }));
    // admin: all player photos of a team as one ZIP
    app.get('/api/admin/reg/teams/:id/photos.zip', requireAdminRead, wrap(async (req, res) => {
      const t = byId(req.params.id);
      if (!t) return res.status(404).json({ error: 'Team not found. It may be deleted.' });
      const files = [];
      const logo = t.logoImageId && await store.getImage(t.logoImageId);
      if (logo) files.push({ name: '00_Team_Logo.' + (logo.mime === 'image/png' ? 'png' : 'jpg'), data: logo.data });
      for (const p of V.teamPlayers(t)) {
        const im = p.photoId && await store.getImage(p.photoId);
        if (im) files.push({ name: photoFileName(t, p), data: im.data });
      }
      if (!files.length) return res.status(404).json({ error: 'This team has no team logo or player photos.' });
      res.set({ 'Content-Type': 'application/zip', 'Cache-Control': 'private, no-store', 'Content-Disposition': 'attachment; filename="' + teamFileBase(t) + '_player_photos.zip"' });
      res.send(zipStore(files));
    }));
    app.get('/api/admin/reg/export.csv', requireAdminRead, (req, res) => {
      const y = req.query.year === 'all' || !req.query.year ? null : parseYear(req.query.year);
      const list = sortTeams(y ? st.teams.filter(t => t.year === y) : st.teams);
      res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="rpl-teams-' + (y || 'all-years') + '.csv"', 'Cache-Control': 'no-store' });
      res.send(V.teamsCsv(list));
    });
    const adminWrite = (fn) => [requireAdmin, (req, res) => serialized(() => fn(req, res)).catch(e => fail(res, e))];
    app.post('/api/admin/reg/teams/:id/payment', ...adminWrite(async (req, res) => {
      const t = byId(req.params.id);
      if (!t) return res.status(404).json({ error: 'Team not found. It may be deleted.' });
      const action = req.body && req.body.action, note = V.cleanText(req.body && req.body.note, 200);
      const p = { ...t.payment };
      if (action === 'verify') { p.status = 'verified'; p.verifiedAt = new Date().toISOString(); if (note) p.note = note; }
      else if (action === 'reject') { p.status = 'rejected'; p.verifiedAt = null; p.note = note || p.note || ''; }
      else if (action === 'reset') { p.status = p.screenshotId ? 'uploaded' : 'not_paid'; p.verifiedAt = null; }
      else return res.status(400).json({ error: 'Bad action' });
      const n = { ...t, payment: p, updated: new Date().toISOString() };
      await store.regCommit({ teams: [n] });
      replace(n);
      res.json({ ok: true, team: adminTeam(n) });
    }));
    app.put('/api/admin/reg/teams/:id', ...adminWrite(async (req, res) => {
      const t = byId(req.params.id);
      if (!t) return res.status(404).json({ error: 'Team not found. It may be deleted.' });
      // an existing team keeps its own Playing XI / substitute counts
      const { value: v, errors } = V.validateTeam(req.body, { playingCount: t.playing.length, subsCount: t.subs.length }, { admin: true });
      const f = Object.keys(errors);
      if (f.length) return res.status(400).json({ error: errors[f[0]], errors });
      const k = V.nameKey(v.name);
      if (st.teams.some(x => x.id !== t.id && x.year === t.year && x.nameKey === k)) return res.status(409).json({ error: 'Another team already uses this name in ' + t.year, errors: { teamName: 'Name already used in ' + t.year } });
      let pan = null;
      if (req.body && req.body.panchayat !== undefined) {
        pan = V.validatePanchayat(req.body, { playingCount: t.playing.length, subsCount: t.subs.length }, false);
        const pf = Object.keys(pan.errors);
        if (pf.length) return res.status(400).json({ error: pan.errors[pf[0]], errors: pan.errors });
      }
      const n = V.buildTeam(v, { ...t, payment: { ...t.payment, utr: v.utr, note: req.body.note !== undefined ? V.cleanText(req.body.note, 200) : t.payment.note }, updated: new Date().toISOString() });
      n.nameKey = k;
      if (pan) {
        const old = Array.isArray(t.playerInfo) ? t.playerInfo : [];
        n.playerInfo = pan.value.map((x, i) => ({ panchayatName: x.name, panchayatNumber: x.number, photoId: (old[i] && old[i].photoId) || null }));
      }
      await store.regCommit({ teams: [n] });
      replace(n);
      res.json({ ok: true, team: adminTeam(n) });
    }));
    app.delete('/api/admin/reg/teams/:id', ...adminWrite(async (req, res) => {
      const t = byId(req.params.id);
      if (!t) return res.status(404).json({ error: 'Team not found. It may be already deleted.' });
      const photoIds = (Array.isArray(t.playerInfo) ? t.playerInfo : []).map(x => x && x.photoId).filter(Boolean);
      await store.regCommit({ deleteTeamIds: [t.id], deleteImageIds: (t.payment.screenshotId ? [t.payment.screenshotId] : []).concat(photoIds).concat(t.logoImageId ? [t.logoImageId] : []) });
      st.teams = st.teams.filter(x => x.id !== t.id);
      res.json({ ok: true, id: t.id });
    }));
    app.post('/api/admin/reg/teams/:id/screenshot', requireAdminUpload, oneFile('screenshot'), wrap(async (req, res) => {
      if (!byId(req.params.id)) return res.status(404).json({ error: 'Team not found' });
      if (!req.file) return res.status(400).json({ error: 'Choose an image' });
      const image = { id: newImageId(), ...(await processUpload(req.file.buffer)) };
      const out = await serialized(async () => {
        const t = byId(req.params.id);
        if (!t) return { status: 404, body: { error: 'Team not found' } };
        const n = { ...t, payment: { ...t.payment, done: true, status: t.payment.status === 'verified' ? 'verified' : 'uploaded', screenshotId: image.id }, updated: new Date().toISOString() };
        await store.regCommit({ teams: [n], images: [image], deleteImageIds: t.payment.screenshotId ? [t.payment.screenshotId] : [] });
        replace(n);
        return { status: 200, body: { ok: true, team: adminTeam(n) } };
      });
      res.status(out.status).json(out.body);
    }));
    app.get('/api/admin/reg/settings', requireAdminRead, (req, res) => res.json(st.settings));
    app.put('/api/admin/reg/settings', ...adminWrite(async (req, res) => {
      const b = { ...(req.body || {}) }; delete b.qrImageId;
      const r = V.normalizeSettings(b, st.settings);
      if (r.error) return res.status(400).json({ error: r.error });
      await store.regCommit({ settings: r.settings });
      st.settings = r.settings;
      res.json(st.settings);
    }));
    app.post('/api/admin/reg/qr', requireAdminUpload, oneFile('qr'), wrap(async (req, res) => {
      if (!req.file) return res.status(400).json({ error: 'Choose an image' });
      const image = { id: newImageId(), ...(await processUpload(req.file.buffer, { png: true, max: 1000 })) };
      const out = await serialized(async () => {
        const old = st.settings.qrImageId;
        const settings = { ...st.settings, qrImageId: image.id };
        await store.regCommit({ settings, images: [image], deleteImageIds: old ? [old] : [] });
        st.settings = settings;
        return settings;
      });
      res.json(out);
    }));
    app.delete('/api/admin/reg/qr', ...adminWrite(async (req, res) => {
      const old = st.settings.qrImageId;
      const settings = { ...st.settings, qrImageId: null };
      await store.regCommit({ settings, deleteImageIds: old ? [old] : [] });
      st.settings = settings;
      res.json(settings);
    }));
  }
  function replace(n) { st.teams = st.teams.map(x => (x.id === n.id ? n : x)); }

  async function load() {
    const r = await store.regLoad();
    st.teams = Array.isArray(r.teams) ? r.teams : [];
    st.settings = { ...V.DEFAULT_SETTINGS, ...(r.settings || {}) };
    st.counters = r.counters || {};
    await upgradeSeason7Year();
    return st;
  }

  // One-time safe upgrade: RPL Season 7 happens in January 2027, but older installs saved year 2026.
  // If the saved year is 2026 for Season 7, move it (and any Season 7 teams / reg-number counter) to 2027.
  async function upgradeSeason7Year() {
    const s = st.settings;
    if (Number(s.year) !== 2026 || String(s.season || '').trim() !== 'RPL Season 7') return;
    const old = st.teams.filter(t => Number(t.year) === 2026);
    const taken = new Set(st.teams.filter(t => Number(t.year) === 2027).map(t => t.nameKey));
    const move = old.filter(t => !taken.has(t.nameKey)).map(t => ({ ...t, year: 2027 }));
    const settings = { ...s, year: 2027 };
    const counters = { ...st.counters };
    if (counters['2026:RPL7'] !== undefined) {
      counters['2027:RPL7'] = Math.max(counters['2027:RPL7'] || 0, counters['2026:RPL7'] || 0);
      delete counters['2026:RPL7'];
    }
    await store.regCommit({ settings, counters, teams: move });
    st.settings = settings; st.counters = counters;
    const moved = new Map(move.map(t => [t.id, t]));
    st.teams = st.teams.map(t => moved.get(t.id) || t);
    console.log('Registration year upgraded 2026 -> 2027 (RPL Season 7); teams moved: ' + move.length);
  }
  return { mount, load, state: st, close: () => serialized(() => {}) };
}

module.exports = { createRegistration, limiter };
