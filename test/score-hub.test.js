'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const PORT = 18099;
const URL = 'http://127.0.0.1:' + PORT;
const PW = 'test-hub-pass-99';
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpl-hub-test-'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log('  ✓', m); };

function startServer() {
  return new Promise((resolve, reject) => {
    const p = spawn('node', ['server.js'], {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, PORT: String(PORT), RPL_ADMIN_PASSWORD: PW, RPL_DATA_DIR: tmpDir, DATABASE_URL: '' },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let out = '';
    const onData = d => { out += d; if (out.includes('RPL running on')) resolve(p); };
    p.stdout.on('data', onData);
    p.stderr.on('data', d => { out += d; });
    p.on('exit', c => reject(new Error('Server exited early ' + c + ': ' + out)));
  });
}

async function req(p, opts = {}) {
  const r = await fetch(URL + p, opts);
  const j = await r.json().catch(() => ({}));
  return { status: r.status, body: j, headers: r.headers };
}

(async () => {
  let srv = await startServer();
  try {
    // 1. Public hub works without login
    const pub0 = await req('/api/score/hub');
    ok(pub0.status === 200, 'GET /api/score/hub works without login');
    ok(pub0.body.tournament.season === 'Season 7', 'default tournament is Season 7');
    ok(pub0.body.officialTeams.length === 18, 'official 18 teams available');

    // 2. Unauthorized write rejected
    const unauth = await req('/api/admin/score/fixtures', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    ok(unauth.status === 401, 'unauthorized fixture create rejected (401)');

    // 3. Admin login
    const lg = await req('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }) });
    ok(lg.status === 200, 'admin login ok');
    const cookie = lg.headers.get('set-cookie').split(';')[0];
    const H = { 'Content-Type': 'application/json', Cookie: cookie };

    // 4. Import 18 official teams + add fixture + announcement + sponsor + video
    const imp = await req('/api/admin/score/teams/import-official', { method: 'POST', headers: H, body: '{}' });
    ok(imp.status === 200 && imp.body.added === 18, 'imported 18 official teams');

    const fx = await req('/api/admin/score/fixtures', {
      method: 'POST', headers: H,
      body: JSON.stringify({ teamA: 'Solanki Warriors', teamB: 'Super Sapariya', date: '9 Jan 2027', time: '8:30 AM', group: 'Group A', round: 'League', overs: 1, youtubeUrl: 'https://youtu.be/dQw4w9WgXcQ' })
    });
    ok(fx.status === 200 && fx.body.fixture.id, 'created fixture');
    const fxId = fx.body.fixture.id;

    await req('/api/admin/score/announcements', { method: 'POST', headers: H, body: JSON.stringify({ title: 'Reporting Time', body: 'All teams by 8:00 AM', pinned: true }) });
    await req('/api/admin/score/sponsors', { method: 'POST', headers: H, body: JSON.stringify({ name: 'RPL Gold Partner', category: 'Title Sponsor' }) });
    await req('/api/admin/score/media', { method: 'POST', headers: H, body: JSON.stringify({ title: 'Opening Ceremony', url: 'https://youtu.be/dQw4w9WgXcQ' }) });

    // 5. Start 1-over match linked to fixture with allowSixes: false
    const mk = await req('/api/admin/match', {
      method: 'POST', headers: H,
      body: JSON.stringify({
        setup: {
          teamA: 'Solanki Warriors', teamB: 'Super Sapariya',
          playersA: ['Dipesh', 'Amit', 'Raj'], playersB: ['Harry', 'Pravin', 'Kiran'],
          overs: 1, tossWinner: 'A', tossChoice: 'bat', allowSixes: false,
          group: 'Group A', round: 'League', fixtureId: fxId, youtubeUrl: 'https://youtu.be/dQw4w9WgXcQ'
        }
      })
    });
    ok(mk.status === 200 && mk.body.youtubeId === 'dQw4w9WgXcQ', 'match created with YouTube ID');
    const mid = mk.body.id;

    const ev = (event) => req('/api/admin/event', { method: 'POST', headers: H, body: JSON.stringify({ event }) });
    await ev({ t: 'openers', striker: 'Dipesh', nonStriker: 'Amit', bowler: 'Harry' });

    // 6. Verify allowSixes=false blocks 6
    const bad6 = await ev({ t: 'ball', kind: 'run', runs: 6 });
    ok(bad6.status === 400 && /Sixes/.test(bad6.body.error), 'allowSixes=false blocks 6s server-side');

    // Swap strike test
    const sw = await ev({ t: 'swap' });
    ok(sw.status === 200 && sw.body.innings[0].striker === 'Amit', 'swap strike works');
    await ev({ t: 'swap' }); // back to Dipesh

    // Score 1st innings (1 over: 4, 2, W(caught), 1, 0, 4 => 11/1)
    await ev({ t: 'ball', kind: 'run', runs: 4 });
    await ev({ t: 'ball', kind: 'run', runs: 2 });
    await ev({ t: 'ball', kind: 'wicket', runs: 0, wkt: { how: 'caught', out: 'striker', fielder: 'Pravin' } });
    await ev({ t: 'batsman', name: 'Raj' });
    await ev({ t: 'ball', kind: 'run', runs: 1 });
    await ev({ t: 'ball', kind: 'run', runs: 0 });
    const end1 = await ev({ t: 'ball', kind: 'run', runs: 4 });
    ok(end1.body.matchPhase === 'innings_break' && end1.body.innings[1].target === 12, '1st innings ends -> innings_break, target 12');
    ok(end1.body.innings[0].commentary.length === 6, '6 commentary entries generated');
    ok(end1.body.innings[0].partnerships.length === 2, '2 partnerships tracked');
    ok(end1.body.innings[0].overChart.length === 1 && end1.body.innings[0].overChart[0].runs === 11, 'overChart tracked for Manhattan/Worm');

    // Test pause & resume meta
    const paused = await req('/api/admin/matches/' + mid + '/meta', { method: 'PATCH', headers: H, body: JSON.stringify({ phase: 'paused', reason: 'Short break' }) });
    ok(paused.status === 200 && paused.body.matchPhase === 'paused', 'match pause status works');
    await req('/api/admin/matches/' + mid + '/meta', { method: 'PATCH', headers: H, body: JSON.stringify({ phase: '', reason: 'Resumed' }) });

    // 2nd innings: Super Sapariya chases 12 in 3 balls (4, 4, 4)
    await ev({ t: 'openers', striker: 'Harry', nonStriker: 'Pravin', bowler: 'Dipesh' });
    await ev({ t: 'ball', kind: 'run', runs: 4 });
    await ev({ t: 'ball', kind: 'run', runs: 4 });
    const fin = await ev({ t: 'ball', kind: 'run', runs: 4 });
    ok(fin.body.result && fin.body.result.winner === 'B', 'Super Sapariya won chase');

    // Confirm MoM
    const momKey = fin.body.momSuggest[0].key;
    await req('/api/admin/mom', { method: 'POST', headers: H, body: JSON.stringify({ key: momKey }) });

    // 7. Check public hub analytics (Points Table, NRR, Orange/Purple Cap, MVP, Announcements, Sponsors)
    const hub = (await req('/api/score/hub')).body;
    const grpA = hub.pointsTable['Group A'];
    ok(Array.isArray(grpA) && grpA.length === 2, 'Group A points table has 2 teams');
    ok(grpA[0].team === 'Super Sapariya' && grpA[0].pts === 2 && grpA[0].nrr > 0, 'Super Sapariya tops Group A with 2 pts & positive NRR (' + grpA[0].nrrText + ')');
    ok(hub.leaderboards.orangeCap[0].name === 'Harry' && hub.leaderboards.orangeCap[0].runs === 12, 'Orange Cap: Harry 12 runs');
    ok(hub.leaderboards.purpleCap[0].name === 'Harry' && hub.leaderboards.purpleCap[0].wkts === 1, 'Purple Cap: Harry 1 wicket');
    ok(hub.announcements.length === 1 && hub.sponsors.length === 1 && hub.media.length === 1, 'announcements, sponsors, media live in hub');
    ok(!JSON.stringify(hub).includes('mobile'), 'no private mobile fields exposed in public hub');

    // 8. Check audit log
    const admHub = (await req('/api/admin/score/hub', { method: 'POST', headers: H, body: '{}' })).body;
    ok(admHub.audit.length >= 5, 'audit log recorded ' + admHub.audit.length + ' entries');

    // 9. Restart server and verify scoreHub survives restart
    srv.kill('SIGTERM');
    await new Promise(r => srv.once('exit', r));
    srv = await startServer();
    const after = (await req('/api/score/hub')).body;
    ok(after.announcements.length === 1 && after.sponsors.length === 1 && after.fixtures.length === 1, 'scoreHub survives server restart');

    console.log('SCORE HUB TESTS PASSED:', pass);
  } finally {
    if (srv && !srv.killed) srv.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
