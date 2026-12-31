const { chromium } = require('playwright-core');
let browser;
// Registration API + security + durability test (no browser). Spawns the real server.
// Uses Postgres (throw-away schema) when DATABASE_URL is set, else the JSON file.
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const assert = require('assert');
const sharp = require('sharp');
const H = require('./helpers.js');
const PORT = 8095, URL = 'http://localhost:' + PORT, PW = 'reg-api-pw';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpl-ra-'));
const schema = H.testSchema();
let srv, pass = 0, cookie = '';
const ok = (c, m) => { assert.ok(c, m); pass++; console.log('  ✓', m); };

function start(extraEnv = {}) {
  return new Promise((res, rej) => {
    srv = spawn('node', [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, RPL_ADMIN_PASSWORD: PW, RPL_DATA_DIR: dataDir, RPL_PG_SCHEMA: schema, SESSION_SECRET: 's3', RPL_REG_RATE: '100/600', ...extraEnv } });
    let out = '';
    srv.stdout.on('data', d => { out += d; if (/running/.test(out)) res(out); });
    srv.stderr.on('data', d => process.stderr.write(d));
    srv.on('exit', c => c && rej(new Error('server exit ' + c + ' ' + out)));
  });
}
const hardKill = () => new Promise(r => { srv.once('exit', r); srv.kill('SIGKILL'); });
async function req(p, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.auth !== false && cookie) headers.cookie = cookie;
  let body = opts.body;
  if (opts.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.json); }
  const r = await fetch(URL + p, { method: opts.method || (body ? 'POST' : 'GET'), headers, body });
  const sc = r.headers.get('set-cookie'); if (sc && sc.startsWith('rpl_admin=')) cookie = sc.split(';')[0];
  const buf = Buffer.from(await r.arrayBuffer());
  let j = null; try { j = JSON.parse(buf.toString('utf8')); } catch (_) {}
  return { status: r.status, body: j, buf, headers: r.headers };
}
const team = (name, extra = {}) => ({ teamName: name, captainName: name + ' Cap', captainMobile: '9820012345', vcName: name + ' Vc', vcMobile: '9876543210',
  playing: Array.from({ length: 9 }, (_, i) => name + ' P' + (i + 3)), subs: Array.from({ length: 4 }, (_, i) => name + ' S' + (i + 1)), paymentDone: 'no', rulesAccepted: true, ...extra });
let photoBuf = null, logoBuf = null; // set in main
// Adds compulsory panchayat info + player photos unless the test overrides them ({ panchayat }, { photos: {slot: buf|null} }).
function form(data, file, fname = 'shot.jpg', type = 'image/jpeg') {
  const d = { ...data };
  if (d.panchayat === undefined) d.panchayat = Array.from({ length: 15 }, (_, i) => ({ name: i % 2 ? 'Mira Road' : 'Bhayandar', number: i % 2 ? '28' : '12' }));
  const photos = d.__photos; delete d.__photos;
  const logo = '__logo' in d ? d.__logo : logoBuf; delete d.__logo;
  const fd = new FormData();
  fd.append('data', JSON.stringify(d));
  if (file) fd.append('screenshot', new Blob([file], { type }), fname);
  if (logo) fd.append('teamLogo', new Blob([logo], { type: 'image/png' }), 'logo.png');
  for (let n = 1; n <= 15; n++) {
    const b = photos && n in photos ? photos[n] : photoBuf;
    if (b) fd.append('photo' + n, new Blob([b], { type: 'image/jpeg' }), 'p' + n + '.jpg');
  }
  return fd;
}
const submit = (data, file, f, t) => req('/api/reg/submit', { body: form(data, file, f, t), auth: false });

(async () => {
  try {
    await start();
    logoBuf = await sharp({ create: { width: 300, height: 300, channels: 4, background: '#f59e0b' } }).png().toBuffer();
    photoBuf = await sharp({ create: { width: 300, height: 300, channels: 3, background: '#aa3355' } }).jpeg().toBuffer();
    const expected = require('../reg/team-list.json');
    let r = await req('/api/reg/team-options', { auth: false });
    assert.deepEqual(r.body.teams.map(t => t.name), expected);
    ok(r.body.teams.every(t => !t.registered), 'initial dropdown contains the configured teams');

    for (const name of ['', 'Unknown Team', 'solanki warriors', null, ['Zala']]) {
      r = await submit(team('Unknown Team', { teamName: name }));
      ok(r.status === 400 && /select your team from the list/.test(r.body.error) && /તમારી ટીમ/.test(r.body.error), 'unknown or unselected team rejected: ' + JSON.stringify(name));
    }

    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true });
    const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const pageErrors = [];
    p.on('pageerror', e => pageErrors.push(e.message));
    await p.goto(URL + '/register'); await p.waitForSelector('#f:not(.hide)');
    const initial = await p.$eval('#teamName', el => ({ tag: el.tagName, name: el.name, value: el.value, first: el.options[0].textContent, values: [...el.options].slice(1).map(o => o.value) }));
    ok(initial.tag === 'SELECT' && initial.name === 'teamName' && initial.value === '' && initial.first === '-- Select your team / તમારી ટીમ પસંદ કરો --', 'browser shows required team dropdown and placeholder');
    assert.deepEqual(initial.values, expected);

    const concurrent = await Promise.all([submit(team("Katpara's")), submit(team("Katpara's"))]);
    assert.deepEqual(concurrent.map(x => x.status).sort(), [200, 409]);
    ok(true, 'simultaneous submissions save only one team');

    for (const name of ["Katpara's", 'KATPARA’S', '  katparas. ', 'K.a.t.p.a.r.a.s']) {
      r = await req('/api/register/check?name=' + encodeURIComponent(name), { auth: false });
      assert.deepEqual(r.body, { exists: true });
      r = await submit(team("Katpara's", { teamName: name }));
      ok(r.status === 409 && r.body.error.includes('This team has already filled the form. You cannot fill it again.') &&
        r.body.error.includes('આ ટીમનું ફોર્મ પહેલેથી ભરાઈ ગયું છે. તમે ફરીથી ફોર્મ ભરી શકતા નથી.'), 'duplicate rejected with bilingual message: ' + name);
    }
    assert.deepEqual((await req('/api/register/check?name=Zala', { auth: false })).body, { exists: false });
    assert.deepEqual((await req('/api/register/check', { auth: false })).body, { exists: false });
    ok((await req('/api/reg/teams')).body.teams.length === 1, 'only one registration saved');

    await p.goto(URL + '/register'); await p.waitForSelector('#f:not(.hide)');
    const disabled = await p.$eval('#teamName', el => {
      const o = [...el.options].find(o => o.value === "Katpara's");
      return { disabled: o.disabled, text: o.textContent };
    });
    ok(disabled.disabled && disabled.text === "Katpara's (already registered / ફોર્મ ભરાઈ ગયું છે)", 'registered team is disabled and labelled in dropdown');
    await p.selectOption('#teamName', 'Zala');
    await p.waitForFunction(() => document.getElementById('nameOk').textContent.includes('Name available'));
    ok(!(await p.isDisabled('#submitBtn')), 'available team can be submitted');
    await p.$eval('#teamName', el => {
      el.value = "Katpara's";
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await p.waitForSelector('#duplicateName:not(.hide)');
    ok(await p.isDisabled('#submitBtn'), 'duplicate selection disables submit');
    await p.selectOption('#teamName', 'Zala');
    await p.waitForFunction(() => !document.getElementById('submitBtn').disabled && document.getElementById('duplicateName').classList.contains('hide'));
    ok(true, 'choosing another team clears duplicate warning');

    // Changing only the stored local test record verifies detection of older spellings.
    await hardKill();
    const V = require('../reg/validate.js');
    const { createStore } = require('../storage.js');
    if (H.usePg) {
      await H.pgQuery('UPDATE "' + schema + '".rpl_teams SET name_key = $1, data = jsonb_set(data, \'{name}\', to_jsonb($2::text))', ['katparas.', 'KATPARAS.']);
    } else {
      const store = createStore({ RPL_DATA_DIR: dataDir }, dataDir);
      await store.init();
      const data = await store.regLoad();
      const t = data.teams[0];
      t.name = 'KATPARAS.'; t.nameKey = V.nameKey(t.name);
      await store.regCommit({ teams: [t] });
      await store.close();
    }
    await start();
    r = await submit(team("Katpara's"));
    ok(r.status === 409, 'older stored punctuation variant blocks the dropdown team after restart');

    // Previous season does not block the current season.
    await req('/api/admin/login', { json: { password: PW } });
    await req('/api/admin/reg/settings', { method: 'PUT', json: { year: 2028, season: 'RPL Season 8' } });
    r = await submit(team("Katpara's"));
    ok(r.status === 200, 'same team can register in a different season');
    assert.deepEqual(pageErrors, []);
    console.log('REG DROPDOWN TESTS PASSED:', pass);
  } finally {
    if (browser) await browser.close();
    if (srv && srv.exitCode === null) await hardKill();
    await H.dropSchema(schema);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
})().catch(e => { console.error('FAIL:', e.stack || e.message); process.exitCode = 1; });
