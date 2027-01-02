/* Shared rendering for RPL public score app + scorer admin pages */
window.RPLPN = (x) => (x && typeof x === 'object' ? String(x.name || '') : String(x == null ? '' : x));
window.UI = (function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function chip(l) {
    let c = '';
    if (/^W(?!d)/.test(l)) c = 'cw';
    else if (l === '4') c = 'c4';
    else if (l === '6') c = 'c6';
    else if (/^(Wd|Nb)|b$|lb$/.test(l)) c = 'cx';
    else if (l === '0') c = 'c0';
    return '<span class="chip ' + c + '">' + esc(l) + '</span>';
  }

  function phasePill(st) {
    if (st.result) return '<span class="pill grn">FINISHED</span>';
    if (st.abandoned) return '<span class="pill">STOPPED</span>';
    if (st.matchPhase === 'paused') return '<span class="pill brk">PAUSED</span>';
    if (st.matchPhase === 'delayed') return '<span class="pill brk">DELAYED</span>';
    if (st.matchPhase === 'innings_break') return '<span class="pill brk">INNINGS BREAK</span>';
    if (st.status === 'live') return '<span class="pill live">● LIVE</span>';
    return '<span class="pill">NOT STARTED</span>';
  }

  function youtubeEmbed(st) {
    if (!st || !st.youtubeId) return '';
    return '<div class="ytbox"><iframe src="https://www.youtube.com/embed/' + esc(st.youtubeId) + '?rel=0" title="RPL Live Stream" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen loading="lazy"></iframe></div>' +
      '<div style="margin-top:6px;text-align:right"><a class="pill pnk" href="' + esc(st.youtubeUrl) + '" target="_blank" rel="noopener">▶ Watch on YouTube</a></div>';
  }

  function commentaryHtml(inn, limit) {
    if (!inn || !inn.commentary || !inn.commentary.length) return '';
    const rev = inn.commentary.slice().reverse();
    const list = limit ? rev.slice(0, limit) : rev;
    return '<div class="comm-list">' + list.map(c =>
      '<div class="comm-item"><span class="comm-ov">' + esc(c.over) + '</span>' + chip(c.label) +
      '<div class="comm-txt">' + esc(c.text) + ' <span class="mut">(' + esc(c.score) + ')</span></div></div>'
    ).join('') + '</div>';
  }

  function live(st, opts) {
    opts = opts || {};
    if (!st) return '<div class="card" id="noLive"><h2>No live match</h2><div class="mut">Score will show here when the next match starts. Old matches are in the Matches tab.</div></div>';
    const s = st.setup, inn = st.innings[st.cur];
    const metaTags = [s.matchNo, s.group, s.round, s.overs + ' overs'].filter(Boolean).join(' · ');
    let h = '<div class="card">';
    h += '<div class="row"><div class="mut">' + esc(s.teamA) + ' vs ' + esc(s.teamB) + ' · ' + esc(metaTags) + '</div>' + phasePill(st) + '</div>';
    if (s.venue) h += '<div class="mut" style="font-size:12px;margin-top:2px">📍 ' + esc(s.venue) + '</div>';
    if (st.result) {
      h += '<div class="result" style="margin-top:8px">🏆 ' + esc(st.result.text) + '</div>';
      if (st.mom) h += '<div class="mom">⭐ Man of the Match: ' + esc(st.mom.name) + ' (' + esc(st.mom.teamName) + ')</div>';
      st.innings.forEach(x => { h += '<div class="row" style="margin-top:8px"><b>' + esc(x.batTeam) + '</b><b>' + x.runs + '/' + x.wkts + ' <span class="mut">(' + x.oversText + ')</span></b></div>'; });
      if (!opts.compact) h += youtubeEmbed(st);
      return h + '</div>';
    }
    h += '<div class="team" style="margin-top:8px">' + esc(inn.batTeam) + ' batting' + (st.cur === 1 ? ' (2nd innings)' : '') + ' <span class="mut" style="font-weight:500">vs ' + esc(inn.bowlTeam) + '</span></div>';
    h += '<div class="row"><div class="score">' + inn.runs + '/' + inn.wkts + ' <small>(' + inn.oversText + '/' + s.overs + ')</small></div><div style="text-align:right"><div class="mut">CRR</div><b style="font-size:18px">' + inn.crr + '</b></div></div>';
    if (st.cur === 1) {
      const i1 = st.innings[0];
      h += '<div class="mut">' + esc(i1.batTeam) + ': ' + i1.runs + '/' + i1.wkts + ' (' + i1.oversText + ')</div>';
      if (st.chase) h += '<div class="chase">Target ' + st.chase.target + ' · Need ' + st.chase.need + ' runs in ' + st.chase.ballsLeft + ' balls · Req. RR ' + st.chase.rrr + '</div>';
    }
    if (inn.started) {
      h += '<table style="margin-top:8px"><tr><th>Batsman</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr>';
      [inn.striker, inn.nonStriker].forEach((n, i) => {
        if (!n) { h += '<tr><td class="mut">(new batsman)</td><td></td><td></td><td></td><td></td><td></td></tr>'; return; }
        const b = inn.batters[n];
        h += '<tr><td' + (i === 0 ? ' class="strk"' : '') + '>' + esc(n) + (i === 0 ? ' 🏏' : '') + '</td><td><b>' + b.r + '</b></td><td>' + b.b + '</td><td>' + b.f4 + '</td><td>' + b.s6 + '</td><td>' + b.sr + '</td></tr>';
      });
      h += '</table>';
      const bn = inn.bowler || (inn.overLog.length ? inn.lastOverBowler : null);
      if (bn && inn.bowlers[bn]) {
        const b = inn.bowlers[bn];
        h += '<table><tr><th>Bowler' + (inn.bowler ? '' : ' (last over)') + '</th><th>O</th><th>M</th><th>R</th><th>W</th><th>Econ</th></tr><tr><td>' + esc(bn) + '</td><td>' + b.oversText + '</td><td>' + b.m + '</td><td>' + b.r + '</td><td><b>' + b.w + '</b></td><td>' + b.econ + '</td></tr></table>';
      }
      const recentBalls = inn.thisOver.length ? inn.thisOver : (inn.overLog.length ? inn.overLog[inn.overLog.length - 1].balls : []);
      h += '<div class="row" style="margin-top:8px"><span class="mut">' + (inn.thisOver.length ? 'This over' : 'Last over') + '</span><span class="mut">Partnership: <b style="color:var(--txt)">' + inn.part.runs + ' (' + inn.part.balls + ')</b></span></div>';
      h += '<div class="chips">' + (recentBalls.length ? recentBalls.map(chip).join('') : '<span class="mut">Waiting for first ball...</span>') + '</div>';
      if (!opts.compact && inn.commentary && inn.commentary.length) {
        h += '<h3>Live Commentary</h3>' + commentaryHtml(inn, 6);
      }
    } else if (st.cur === 1) {
      h += '<div class="mut" style="margin-top:6px">Innings break. 2nd innings starting soon.</div>';
    }
    if (!opts.compact) h += youtubeEmbed(st);
    return h + '</div>';
  }

  function chartsHtml(st) {
    const c1 = (st.innings[0] && st.innings[0].overChart) || [];
    const c2 = (st.innings[1] && st.innings[1].overChart) || [];
    if (!c1.length && !c2.length) return '';
    const maxOv = Math.max(c1.length, c2.length, 1);
    const maxRuns = Math.max(10, ...c1.map(x => x.runs), ...c2.map(x => x.runs));
    const maxCum = Math.max(10, ...c1.map(x => x.cumRuns), ...c2.map(x => x.cumRuns));
    const W = 420, H = 150, padL = 28, padB = 22, padT = 12, padR = 10;
    const pw = W - padL - padR, ph = H - padT - padB;

    // Manhattan Bar Chart
    const gw = pw / maxOv;
    const bw = Math.max(6, Math.min(18, gw * 0.36));
    let mBars = '';
    for (let i = 0; i < maxOv; i++) {
      const gx = padL + i * gw + gw / 2;
      if (c1[i]) {
        const bh = (c1[i].runs / maxRuns) * ph;
        mBars += '<rect x="' + (gx - bw - 1).toFixed(1) + '" y="' + (padT + ph - bh).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + bh.toFixed(1) + '" rx="2" fill="#3b82f6"/>';
      }
      if (c2[i]) {
        const bh = (c2[i].runs / maxRuns) * ph;
        mBars += '<rect x="' + (gx + 1).toFixed(1) + '" y="' + (padT + ph - bh).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + bh.toFixed(1) + '" rx="2" fill="#ec4899"/>';
      }
      mBars += '<text x="' + gx.toFixed(1) + '" y="' + (H - 5) + '" fill="#94a3b8" font-size="10" text-anchor="middle">' + (i + 1) + '</text>';
    }
    const manhattan = '<svg viewBox="0 0 ' + W + ' ' + H + '">' +
      '<line x1="' + padL + '" y1="' + (padT + ph) + '" x2="' + (W - padR) + '" y2="' + (padT + ph) + '" stroke="#334155"/>' +
      '<text x="4" y="' + (padT + 8) + '" fill="#94a3b8" font-size="10">' + maxRuns + '</text>' +
      '<text x="4" y="' + (padT + ph) + '" fill="#94a3b8" font-size="10">0</text>' + mBars + '</svg>';

    // Worm Line Chart
    const linePts = (arr) => {
      if (!arr.length) return '';
      const pts = ['0,0'];
      arr.forEach((d, idx) => pts.push((idx + 1) + ',' + d.cumRuns));
      return pts.map(p => {
        const [ov, r] = p.split(',').map(Number);
        const x = padL + (ov / maxOv) * pw;
        const y = padT + ph - (r / maxCum) * ph;
        return x.toFixed(1) + ',' + y.toFixed(1);
      }).join(' ');
    };
    const worm = '<svg viewBox="0 0 ' + W + ' ' + H + '">' +
      '<line x1="' + padL + '" y1="' + (padT + ph) + '" x2="' + (W - padR) + '" y2="' + (padT + ph) + '" stroke="#334155"/>' +
      '<text x="4" y="' + (padT + 8) + '" fill="#94a3b8" font-size="10">' + maxCum + '</text>' +
      '<text x="4" y="' + (padT + ph) + '" fill="#94a3b8" font-size="10">0</text>' +
      (c1.length ? '<polyline fill="none" stroke="#3b82f6" stroke-width="2.5" points="' + linePts(c1) + '"/>' : '') +
      (c2.length ? '<polyline fill="none" stroke="#ec4899" stroke-width="2.5" points="' + linePts(c2) + '"/>' : '') +
      '</svg>';

    return '<div class="card"><h3>📊 Match Charts (Manhattan &amp; Worm)</h3>' +
      '<div class="mut" style="margin-bottom:6px"><span style="color:#3b82f6">■</span> ' + esc(st.innings[0].batTeam) +
      (c2.length ? ' &nbsp; <span style="color:#ec4899">■</span> ' + esc(st.innings[1].batTeam) : '') + '</div>' +
      '<div class="mut" style="font-size:11px">Runs per Over (Manhattan)</div><div class="chart-wrap">' + manhattan + '</div>' +
      '<div class="mut" style="font-size:11px;margin-top:8px">Cumulative Score (Worm)</div><div class="chart-wrap">' + worm + '</div></div>';
  }

  function inningsCard(inn, idx) {
    if (!inn.started) return '';
    let h = '<div class="card"><div class="row"><h2>' + (idx + 1) + '. ' + esc(inn.batTeam) + '</h2><h2>' + inn.runs + '/' + inn.wkts + ' <span class="mut">(' + inn.oversText + ' ov)</span></h2></div>';
    h += '<table><tr><th>Batting</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr>';
    for (const n of inn.batOrder) {
      const b = inn.batters[n];
      const how = b.out ? b.how : ((n === inn.striker || n === inn.nonStriker) && !inn.done ? 'batting' : 'not out');
      h += '<tr><td><span class="clickable" data-player="' + esc(n) + '" data-pteam="' + esc(inn.batTeam) + '">' + esc(n) + '</span>' + (b.out ? '' : '*') + '<span class="how">' + esc(how) + '</span></td><td><b>' + b.r + '</b></td><td>' + b.b + '</td><td>' + b.f4 + '</td><td>' + b.s6 + '</td><td>' + b.sr + '</td></tr>';
    }
    const dnb = inn.players.filter(p => !inn.batters[p]);
    h += '</table><div class="mut" style="margin-top:6px">Extras: <b>' + inn.extrasTotal + '</b> (wd ' + inn.extras.wd + ', nb ' + inn.extras.nb + ', b ' + inn.extras.b + ', lb ' + inn.extras.lb + ')</div>';
    h += '<div class="mut">Total: <b>' + inn.runs + '/' + inn.wkts + '</b> in ' + inn.oversText + ' overs (RR ' + inn.crr + ')</div>';
    if (dnb.length) h += '<div class="mut">Yet to bat: ' + dnb.map(esc).join(', ') + '</div>';
    if (inn.partnerships && inn.partnerships.length) {
      const maxP = Math.max(1, ...inn.partnerships.map(p => p.runs));
      h += '<h3>Partnerships</h3>' + inn.partnerships.map(p =>
        '<div class="part-row"><div class="row"><span>' + p.wicketNo + 'w: <b>' + esc(p.bat1) + ' &amp; ' + esc(p.bat2) + '</b></span><span><b>' + p.runs + '</b> (' + p.balls + 'b)' + (p.unbroken ? '*' : '') + '</span></div>' +
        '<div class="part-bar"><div class="part-fill" style="width:' + Math.max(4, Math.round(p.runs * 100 / maxP)) + '%"></div></div></div>'
      ).join('');
    }
    if (inn.fow.length) h += '<h3>Fall of wickets</h3><div class="mut">' + inn.fow.map(f => f.score + '-' + f.n + ' (' + esc(f.name) + ', ' + f.over + ' ov)').join(', ') + '</div>';
    h += '<h3>Bowling</h3><table><tr><th>Bowler</th><th>O</th><th>M</th><th>R</th><th>W</th><th>Econ</th></tr>';
    for (const n of inn.bowlOrder) { const b = inn.bowlers[n]; h += '<tr><td><span class="clickable" data-player="' + esc(n) + '" data-pteam="' + esc(inn.bowlTeam) + '">' + esc(n) + '</span><span class="how">wd ' + b.wd + ', nb ' + b.nb + '</span></td><td>' + b.oversText + '</td><td>' + b.m + '</td><td>' + b.r + '</td><td><b>' + b.w + '</b></td><td>' + b.econ + '</td></tr>'; }
    h += '</table>';
    if (inn.overLog.length) h += '<h3>Over by over</h3>' + inn.overLog.map((o, i) => '<div class="mut" style="margin:4px 0">Ov ' + (i + 1) + ' (' + esc(o.bowler) + ', ' + o.runs + ' r): ' + o.balls.map(esc).join(' ') + '</div>').join('');
    if (inn.commentary && inn.commentary.length) {
      h += '<details style="margin-top:10px"><summary style="cursor:pointer;color:#60a5fa;font-weight:700;font-size:13px">🎙️ Ball-by-Ball Commentary (' + inn.commentary.length + ' balls)</summary>' + commentaryHtml(inn, 0) + '</details>';
    }
    return h + '</div>';
  }

  function scorecard(st) {
    if (!st) return '<div class="card mut">No scorecard yet.</div>';
    const s = st.setup;
    const tags = [s.matchNo, s.group, s.round, s.overs + ' overs'].filter(Boolean).join(' · ');
    let h = '<div class="card"><b>' + esc(s.teamA) + ' vs ' + esc(s.teamB) + '</b><div class="mut">' + esc(tags) + ' · Toss: ' + esc(s['team' + s.tossWinner]) + ' chose to ' + s.tossChoice + (s.venue ? ' · ' + esc(s.venue) : '') + ' · ' + new Date(st.created).toLocaleString('en-IN') + '</div>';
    if (s.umpires || s.scorer) h += '<div class="mut" style="font-size:12px">' + (s.umpires ? 'Umpires: ' + esc(s.umpires) : '') + (s.umpires && s.scorer ? ' · ' : '') + (s.scorer ? 'Scorer: ' + esc(s.scorer) : '') + '</div>';
    if (st.result) h += '<div class="result" style="margin-top:8px">' + esc(st.result.text) + '</div>';
    if (st.mom) h += '<div class="mom">⭐ Man of the Match: ' + esc(st.mom.name) + ' (' + esc(st.mom.teamName) + ')</div>';
    h += youtubeEmbed(st);
    h += '</div>' + st.innings.map(inningsCard).join('') + chartsHtml(st);
    if (st.mom && st.momSuggest) { const p = st.momSuggest.find(x => x.key === st.mom.key); if (p) h += '<div class="card"><h3>MoM points: ' + esc(p.name) + ' = ' + p.pts + '</h3><div class="mut">' + p.parts.map(esc).join('<br>') + '</div></div>'; }
    return h;
  }

  const when = (iso) => new Date(iso).toLocaleString('en-IN');

  function matchList(list, opts) {
    const admin = !!(opts && opts.admin);
    if (!list.length) return '<div class="card mut">No matches yet.</div>';
    return list.map(m => '<div class="card match" data-mid="' + esc(m.id) + '"><div class="row"><b>' + esc(m.teamA) + ' vs ' + esc(m.teamB) + '</b><span class="pill' + (m.status === 'live' ? ' live' : m.status === 'done' ? ' grn' : '') + '">' + esc(m.status.toUpperCase()) + '</span></div>' +
      '<div class="mut">' + [m.matchNo, m.group, m.round, when(m.created)].filter(Boolean).join(' · ') + (m.current ? ' · current match' : '') + '</div>' +
      m.scores.map(s => '<div>' + esc(s) + '</div>').join('') +
      (m.result ? '<div style="margin-top:4px;color:#86efac"><b>🏆 ' + esc(m.result) + '</b></div>' : '') +
      (m.mom ? '<div class="mut">⭐ MoM: ' + esc(m.mom) + '</div>' : '') +
      '<div class="mut" style="margin-top:4px">Tap for full scorecard</div>' +
      (admin ? '<button class="big del" data-del="' + esc(m.id) + '">🗑️ Delete match</button>' : '') + '</div>').join('');
  }

  function fixturesList(fixtures) {
    const upcoming = (fixtures || []).filter(f => !f.matchId && f.status === 'scheduled');
    if (!upcoming.length) return '';
    return '<h3>📅 Upcoming Fixtures</h3>' + upcoming.map(f =>
      '<div class="card"><div class="row"><b>' + esc(f.teamA) + ' vs ' + esc(f.teamB) + '</b><span class="pill blu">' + esc(f.round || 'League') + '</span></div>' +
      '<div class="mut">' + [f.matchNo, f.group, f.date, f.time, f.overs ? f.overs + ' ov' : ''].filter(Boolean).join(' · ') + '</div>' +
      (f.venue ? '<div class="mut" style="font-size:12px">📍 ' + esc(f.venue) + '</div>' : '') +
      (f.youtubeUrl ? '<div style="margin-top:6px"><a class="pill pnk" href="' + esc(f.youtubeUrl) + '" target="_blank" rel="noopener">▶ YouTube Stream</a></div>' : '') +
      '</div>'
    ).join('');
  }

  function pointsTable(hub) {
    const pt = (hub && hub.pointsTable) || {};
    const groups = Object.keys(pt);
    if (!groups.length) return '<div class="card"><h2>Points Table</h2><div class="mut">Points table will update automatically as matches finish.</div></div>';
    let h = '';
    for (const g of groups) {
      const rows = pt[g];
      h += '<div class="card"><h2>' + esc(g === 'Overall' ? 'Points Table' : g) + '</h2>' +
        '<table><tr><th>#</th><th>Team</th><th>P</th><th>W</th><th>L</th><th>T/NR</th><th>Pts</th><th>NRR</th><th>Form</th></tr>' +
        rows.map((r, i) => '<tr><td>' + (i + 1) + '</td><td><b class="clickable" data-team="' + esc(r.team) + '">' + esc(r.team) + '</b></td><td>' + r.p + '</td><td>' + r.w + '</td><td>' + r.l + '</td><td>' + (r.t + r.nr) + '</td><td><b>' + r.pts + '</b></td><td>' + esc(r.nrrText) + '</td><td>' + r.form.map(x => '<span class="fm ' + esc(x) + '">' + esc(x) + '</span>').join('') + '</td></tr>').join('') +
        '</table></div>';
    }
    if (hub.knockouts && hub.knockouts.length) {
      h += '<div class="card"><h2>🏆 Knockout Stage</h2>' + hub.knockouts.map(k =>
        '<div class="sponsor-card"' + (k.matchId ? ' data-mid="' + esc(k.matchId) + '" style="cursor:pointer"' : '') + '>' +
        '<div class="row"><span class="pill pnk">' + esc(k.round) + '</span><span class="mut">' + esc([k.date, k.time].filter(Boolean).join(' · ')) + '</span></div>' +
        '<div style="font-weight:800;margin-top:4px">' + esc(k.teamA) + ' vs ' + esc(k.teamB) + '</div>' +
        (k.scores || []).map(s => '<div class="mut">' + esc(s) + '</div>').join('') +
        (k.result ? '<div style="color:#86efac;font-weight:700">' + esc(k.result) + '</div>' : '') +
        '</div>'
      ).join('') + '</div>';
    }
    const t = hub.tournament || {};
    h += '<div class="card mut" style="font-size:12px"><b>Formula:</b> Win = ' + (t.winPts ?? 2) + ' pts, Tie/NR = ' + (t.tiePts ?? 1) + ' pt. NRR = (Runs Scored / Overs Faced) − (Runs Conceded / Overs Bowled). If all out, full quota of overs is counted.</div>';
    return h;
  }

  function teamsGrid(hub, query) {
    const q = String(query || '').trim().toLowerCase();
    const list = ((hub && hub.teams) || []).filter(t => !q || t.name.toLowerCase().includes(q) || (t.group || '').toLowerCase().includes(q));
    if (!list.length) return '<div class="card mut">No teams found.</div>';
    return '<div class="team-grid">' + list.map(t =>
      '<div class="tcard" data-team="' + esc(t.name) + '">' +
      '<div class="row"><div class="tn">' + esc(t.name) + '</div>' + (t.group ? '<span class="pill blu">' + esc(t.group) + '</span>' : '') + '</div>' +
      '<div class="tm">P: ' + t.p + ' · W: ' + t.w + ' · L: ' + t.l + ' · Pts: <b>' + t.pts + '</b> · NRR ' + esc(t.nrrText) + '</div>' +
      (t.captain ? '<div class="tm">Cap: ' + esc(t.captain) + '</div>' : '') +
      (t.form && t.form.length ? '<div style="margin-top:5px">' + t.form.map(x => '<span class="fm ' + esc(x) + '">' + esc(x) + '</span>').join('') + '</div>' : '') +
      '</div>'
    ).join('') + '</div>';
  }

  function teamDetail(teamName, hub, allMatches) {
    const tm = ((hub && hub.teams) || []).find(t => t.name.toLowerCase() === String(teamName).toLowerCase()) || { name: teamName, p: 0, w: 0, l: 0, pts: 0, nrrText: '0.000', squad: [], form: [] };
    const tPlayers = ((hub && hub.players) || []).filter(p => p.team.toLowerCase() === tm.name.toLowerCase());
    const tMatches = (allMatches || []).filter(m => m.teamA.toLowerCase() === tm.name.toLowerCase() || m.teamB.toLowerCase() === tm.name.toLowerCase());
    let h = '<button class="big sec" id="backTeams" style="margin-bottom:10px">← Back to Teams</button>';
    h += '<div class="card"><div class="row"><h2>' + esc(tm.name) + '</h2>' + (tm.group ? '<span class="pill blu">' + esc(tm.group) + '</span>' : '') + '</div>';
    if (tm.captain || tm.manager || tm.area) h += '<div class="mut">' + [tm.captain ? 'Captain: ' + tm.captain : '', tm.manager ? 'Manager: ' + tm.manager : '', tm.area].filter(Boolean).join(' · ') + '</div>';
    h += '<div class="stat-boxes"><div class="sbox"><b>' + tm.p + '</b><span>Played</span></div><div class="sbox"><b>' + tm.w + '</b><span>Won</span></div><div class="sbox"><b>' + tm.pts + '</b><span>Points</span></div><div class="sbox"><b>' + esc(tm.nrrText) + '</b><span>NRR</span></div></div>';
    const squadNames = Array.from(new Set([...(tm.squad || []), ...tPlayers.map(p => p.name)]));
    h += '<h3>Squad (' + squadNames.length + ')</h3>';
    if (squadNames.length) {
      h += '<table><tr><th>Player</th><th>Runs</th><th>Wkts</th><th>MVP</th></tr>' + squadNames.map(n => {
        const ps = tPlayers.find(x => x.name.toLowerCase() === n.toLowerCase());
        return '<tr><td><span class="clickable" data-player="' + esc(n) + '" data-pteam="' + esc(tm.name) + '">' + esc(n) + '</span></td><td>' + (ps ? ps.runs : '-') + '</td><td>' + (ps ? ps.wkts : '-') + '</td><td>' + (ps ? ps.mvpPts : '-') + '</td></tr>';
      }).join('') + '</table>';
    } else {
      h += '<div class="mut">Squad will appear once added by admin or after first match.</div>';
    }
    h += '</div>';
    if (tMatches.length) h += '<h3>Matches</h3>' + matchList(tMatches);
    return h;
  }

  function leaderboards(hub, boardKey, query) {
    const lb = (hub && hub.leaderboards) || {};
    const q = String(query || '').trim().toLowerCase();
    if (q) {
      const hits = ((hub && hub.players) || []).filter(p => p.name.toLowerCase().includes(q) || p.team.toLowerCase().includes(q));
      if (!hits.length) return '<div class="card mut">No matching player found.</div>';
      return '<div class="card"><h2>Player Search (' + hits.length + ')</h2><table><tr><th>Player</th><th>M</th><th>Runs</th><th>Wkts</th><th>MVP</th></tr>' +
        hits.slice(0, 30).map(p => '<tr><td><b class="clickable" data-player="' + esc(p.name) + '" data-pteam="' + esc(p.team) + '">' + esc(p.name) + '</b><span class="how">' + esc(p.team) + '</span></td><td>' + p.matches + '</td><td>' + p.runs + '</td><td>' + p.wkts + '</td><td><b>' + p.mvpPts + '</b></td></tr>').join('') +
        '</table></div>';
    }
    const defs = {
      orangeCap: { title: '🧡 Orange Cap — Most Runs', cls: 'cap-orange', cols: ['Runs', 'Inn', 'HS', 'SR'], row: p => [p.runs, p.batInn, p.hsText, p.sr] },
      purpleCap: { title: '💜 Purple Cap — Most Wickets', cls: 'cap-purple', cols: ['Wkts', 'Ov', 'Best', 'Econ'], row: p => [p.wkts, p.oversText, p.bestBowl, p.econ] },
      mvp: { title: '⭐ MVP Leaderboard', cls: 'cap-mvp', cols: ['Pts', 'Runs', 'Wkts', 'MoM'], row: p => [p.mvpPts, p.runs, p.wkts, p.momCount] },
      boundaries: { title: '💥 Most Boundaries (4s & 6s)', cls: '', cols: ['Total', '4s', '6s', 'Runs'], row: p => [p.boundaries, p.f4, p.s6, p.runs] },
      bestSR: { title: '⚡ Best Strike Rate', cls: '', cols: ['SR', 'Runs', 'Balls', '4s/6s'], row: p => [p.sr, p.runs, p.balls, p.f4 + '/' + p.s6] },
      bestEcon: { title: '🎯 Best Economy', cls: '', cols: ['Econ', 'Ov', 'Wkts', 'Runs'], row: p => [p.econ, p.oversText, p.wkts, p.bowlRuns] },
      momAwards: { title: '🏆 Most Player of the Match', cls: '', cols: ['MoM', 'MVP', 'Runs', 'Wkts'], row: p => [p.momCount, p.mvpPts, p.runs, p.wkts] }
    };
    const d = defs[boardKey] || defs.orangeCap;
    const rows = lb[boardKey] || [];
    if (!rows.length) return '<div class="card ' + d.cls + '"><h2>' + d.title + '</h2><div class="mut">Stats will appear here once matches are scored.</div></div>';
    return '<div class="card ' + d.cls + '"><h2>' + d.title + '</h2><table><tr><th>#</th><th>Player</th>' + d.cols.map(c => '<th>' + c + '</th>').join('') + '</tr>' +
      rows.map((p, i) => '<tr><td>' + (i + 1) + '</td><td><b class="clickable" data-player="' + esc(p.name) + '" data-pteam="' + esc(p.team) + '">' + esc(p.name) + '</b><span class="how">' + esc(p.team) + '</span></td>' + d.row(p).map((v, j) => '<td>' + (j === 0 ? '<b>' + esc(v) + '</b>' : esc(v)) + '</td>').join('') + '</tr>').join('') +
      '</table></div>';
  }

  function playerDetail(name, team, hub) {
    const p = ((hub && hub.players) || []).find(x => x.name.toLowerCase() === String(name).toLowerCase() && (!team || x.team.toLowerCase() === String(team).toLowerCase()));
    if (!p) return '<button class="big sec" id="backStats">← Back</button><div class="card mut">No match stats recorded for ' + esc(name) + ' yet.</div>';
    let h = '<button class="big sec" id="backStats" style="margin-bottom:10px">← Back</button>';
    h += '<div class="card"><div class="row"><h2>' + esc(p.name) + '</h2><span class="pill blu">' + esc(p.team) + '</span></div>';
    h += '<div class="stat-boxes"><div class="sbox"><b>' + p.matches + '</b><span>Matches</span></div><div class="sbox"><b>' + p.runs + '</b><span>Runs</span></div><div class="sbox"><b>' + p.wkts + '</b><span>Wickets</span></div><div class="sbox"><b>' + p.mvpPts + '</b><span>MVP Pts</span></div></div>';
    h += '<h3>Batting</h3><table><tr><th>Inn</th><th>Runs</th><th>HS</th><th>Avg</th><th>SR</th><th>4s/6s</th></tr><tr><td>' + p.batInn + '</td><td><b>' + p.runs + '</b></td><td>' + esc(p.hsText) + '</td><td>' + esc(p.avg) + '</td><td>' + esc(p.sr) + '</td><td>' + p.f4 + '/' + p.s6 + '</td></tr></table>';
    h += '<h3>Bowling</h3><table><tr><th>Inn</th><th>Ov</th><th>Wkts</th><th>Best</th><th>Econ</th><th>Avg</th></tr><tr><td>' + p.bowlInn + '</td><td>' + esc(p.oversText) + '</td><td><b>' + p.wkts + '</b></td><td>' + esc(p.bestBowl) + '</td><td>' + esc(p.econ) + '</td><td>' + esc(p.bowlAvg) + '</td></tr></table>';
    h += '<h3>Fielding &amp; Awards</h3><div class="mut">Catches: <b>' + p.catches + '</b> · Run Outs: <b>' + p.runOuts + '</b> · Stumpings: <b>' + p.stumpings + '</b> · ⭐ Man of the Match: <b>' + p.momCount + '</b></div>';
    if (p.history && p.history.length) {
      h += '<h3>Match History</h3><table><tr><th>Opponent</th><th>Bat</th><th>Bowl</th><th>MVP</th></tr>' +
        p.history.slice().reverse().map(m => '<tr data-mid="' + esc(m.matchId) + '" style="cursor:pointer"><td>' + esc(m.vs) + (m.mom ? ' ⭐' : '') + '</td><td>' + esc(m.bat || '-') + '</td><td>' + esc(m.bowl || '-') + '</td><td>' + m.pts + '</td></tr>').join('') + '</table>';
    }
    return h + '</div>';
  }

  function moreInfo(hub) {
    const t = (hub && hub.tournament) || {};
    let h = '<div class="hero"><div class="ht">🏏 ' + esc(t.name || 'Rohidas Premier League') + ' · ' + esc(t.season || 'Season 7') + '</div>' +
      '<div class="hs">📅 ' + esc(t.dates || '') + '</div>' +
      '<div class="hs">📍 ' + esc(t.venue || '') + '</div>' +
      (t.intro ? '<div class="hs" style="margin-top:6px">' + esc(t.intro) + '</div>' : '') + '</div>';

    if (hub && hub.announcements && hub.announcements.length) {
      h += '<div class="card"><h2>📢 Official Announcements</h2>' + hub.announcements.map(a =>
        '<div class="notice"><b>' + (a.pinned ? '📌 ' : '') + esc(a.title) + '</b><div>' + esc(a.body) + '</div><div class="mut" style="font-size:11px;margin-top:3px">' + when(a.created) + '</div></div>'
      ).join('') + '</div>';
    }
    if (hub && hub.sponsors && hub.sponsors.length) {
      h += '<div class="card"><h2>🤝 Tournament Sponsors</h2>' + hub.sponsors.map(s =>
        '<div class="sponsor-card"><div class="row"><b>' + esc(s.name) + '</b><span class="pill pnk">' + esc(s.category) + '</span></div>' +
        (s.description ? '<div class="mut" style="margin-top:3px">' + esc(s.description) + '</div>' : '') +
        (s.url ? '<div style="margin-top:4px"><a href="' + esc(s.url) + '" target="_blank" rel="noopener" style="color:#60a5fa;font-size:12px">Visit link →</a></div>' : '') + '</div>'
      ).join('') + '</div>';
    }
    if (hub && hub.media && hub.media.length) {
      h += '<div class="card"><h2>🎬 Videos &amp; Highlights</h2>' + hub.media.map(m =>
        '<div class="sponsor-card"><b>' + esc(m.title) + '</b>' +
        (m.youtubeId ? '<div class="ytbox"><iframe src="https://www.youtube.com/embed/' + esc(m.youtubeId) + '?rel=0" allowfullscreen loading="lazy"></iframe></div>' :
          '<div style="margin-top:4px"><a href="' + esc(m.url) + '" target="_blank" rel="noopener" style="color:#60a5fa;font-size:13px">Open link →</a></div>') + '</div>'
      ).join('') + '</div>';
    }
    h += '<div class="card"><h2>📜 RPL Playing Rules</h2><pre class="rules-pre">' + esc((hub && hub.rules) || '') + '</pre></div>';
    return h;
  }

  function toast(msg) {
    let t = document.getElementById('toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; document.body.appendChild(t); }
    t.textContent = msg; t.style.display = 'block'; clearTimeout(t._h); t._h = setTimeout(() => t.style.display = 'none', 2500);
  }

  async function share(st) {
    if (!st) return;
    const text = RPLEngine.summaryText(st) + '\n\nLive Score: ' + location.origin + '/score?match=' + encodeURIComponent(st.id);
    try { if (navigator.share) { await navigator.share({ title: 'RPL Score', text }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(text); toast('Copied! Paste in WhatsApp'); }
    catch (e) { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); toast('Copied! Paste in WhatsApp'); } catch (_) { prompt('Copy this:', text); } ta.remove(); }
  }

  function connect(onState, onStatus, onDeleted, onHub) {
    let es;
    function open() {
      es = new EventSource('/api/stream');
      es.addEventListener('update', e => onState(JSON.parse(e.data)));
      es.addEventListener('deleted', e => { if (onDeleted) onDeleted(JSON.parse(e.data).id); });
      es.addEventListener('hub', () => { if (onHub) onHub(); });
      es.onopen = () => onStatus && onStatus(true);
      es.onerror = () => onStatus && onStatus(false);
    }
    open();
    return () => es && es.close();
  }

  return {
    esc, when, live, scorecard, matchList, fixturesList, pointsTable,
    teamsGrid, teamDetail, leaderboards, playerDetail, moreInfo,
    toast, share, connect
  };
})();
