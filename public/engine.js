/* RPL Scorer engine - pure functions, shared by server (Node) and browser.
   A match = { id, setup, events:[], mom, meta }. All state is derived by replaying events. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RPLEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function oversStr(balls) { return Math.floor(balls / 6) + '.' + (balls % 6); }
  function rate(runs, balls) { return balls > 0 ? (runs * 6 / balls) : 0; }
  function fix2(n) { return (Math.round(n * 100) / 100).toFixed(2); }
  function fix3(n) { return (Math.round(n * 1000) / 1000).toFixed(3); }

  function extractYouTubeId(url) {
    if (!url) return null;
    const s = String(url).trim();
    const m = s.match(/(?:youtube\.com\/(?:watch\?v=|live\/|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
    return m ? m[1] : null;
  }

  function normalizeSetup(s) {
    s = s || {};
    const clean = (arr) => (Array.isArray(arr) ? arr : []).map(x => String(x || '').trim()).filter(Boolean);
    const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max || 120);
    const out = {
      teamA: str(s.teamA, 80) || 'Team A',
      teamB: str(s.teamB, 80) || 'Team B',
      playersA: clean(s.playersA),
      playersB: clean(s.playersB),
      overs: parseInt(s.overs, 10) || 4,
      tossWinner: s.tossWinner === 'B' ? 'B' : 'A',
      tossChoice: s.tossChoice === 'bowl' ? 'bowl' : 'bat',
      wideRuns: s.wideRuns === undefined || s.wideRuns === '' ? 1 : Math.max(0, parseInt(s.wideRuns, 10) || 0),
      nbRuns: s.nbRuns === undefined || s.nbRuns === '' ? 1 : Math.max(0, parseInt(s.nbRuns, 10) || 0),
      maxOversPerBowler: Math.max(0, parseInt(s.maxOversPerBowler, 10) || 0),
      allowSixes: s.allowSixes === false || s.allowSixes === 'false' ? false : true,
      venue: str(s.venue, 140),
      group: str(s.group, 40),
      round: str(s.round, 40),
      matchNo: str(s.matchNo, 30),
      fixtureId: str(s.fixtureId, 60),
      youtubeUrl: str(s.youtubeUrl, 300),
      umpires: str(s.umpires, 120),
      scorer: str(s.scorer, 80),
      category: str(s.category, 40)
    };
    return out;
  }

  function validateSetup(s) {
    if (s.teamA.toLowerCase() === s.teamB.toLowerCase()) return 'Team names must be different';
    for (const [t, list] of [[s.teamA, s.playersA], [s.teamB, s.playersB]]) {
      if (list.length < 2) return t + ': need at least 2 players';
      const low = list.map(x => x.toLowerCase());
      if (new Set(low).size !== low.length) return t + ': player names must be unique';
    }
    if (s.overs < 1 || s.overs > 50) return 'Overs must be 1 to 50';
    return null;
  }

  function newInnings(setup, batKey) {
    const bowlKey = batKey === 'A' ? 'B' : 'A';
    return {
      batKey, bowlKey,
      batTeam: setup['team' + batKey], bowlTeam: setup['team' + bowlKey],
      players: setup['players' + batKey].slice(), bowlPlayers: setup['players' + bowlKey].slice(),
      started: false, done: false,
      runs: 0, wkts: 0, legal: 0,
      extras: { wd: 0, nb: 0, b: 0, lb: 0 },
      batters: {}, batOrder: [], bowlers: {}, bowlOrder: [],
      striker: null, nonStriker: null, bowler: null, lastOverBowler: null,
      thisOver: [], overLog: [], overConceded: 0, overWkts: 0, overChart: [],
      commentary: [],
      fow: [], partnerships: [], part: { runs: 0, balls: 0, bat1: null, bat2: null }, target: null, balls: 0
    };
  }

  function addBatter(inn, name) {
    if (!inn.batters[name]) { inn.batters[name] = { name, r: 0, b: 0, f4: 0, s6: 0, out: false, how: 'not out' }; inn.batOrder.push(name); }
  }
  function addBowler(inn, name) {
    if (!inn.bowlers[name]) { inn.bowlers[name] = { name, balls: 0, r: 0, w: 0, m: 0, wd: 0, nb: 0 }; inn.bowlOrder.push(name); }
  }

  function needOf(st) {
    if (st.result) return 'done';
    const inn = st.innings[st.cur];
    if (!inn.started) return 'openers';
    if (!inn.striker || !inn.nonStriker) return 'batsman';
    if (!inn.bowler) return 'bowler';
    return 'ball';
  }

  function availableBatters(inn) {
    return inn.players.filter(p => !inn.batters[p]);
  }
  function availableBowlers(st, inn) {
    const max = st.setup.maxOversPerBowler;
    return inn.bowlPlayers.filter(p => {
      if (p === inn.lastOverBowler) return false;
      if (max && inn.bowlers[p] && inn.bowlers[p].balls >= max * 6) return false;
      return true;
    });
  }

  function dismissalText(how, bowler, fielder) {
    const f = fielder ? String(fielder).trim() : '';
    switch (how) {
      case 'bowled': return 'b ' + bowler;
      case 'caught': return f ? (f === bowler ? 'c & b ' + bowler : 'c ' + f + ' b ' + bowler) : 'c ? b ' + bowler;
      case 'lbw': return 'lbw b ' + bowler;
      case 'stumped': return 'st ' + (f || '?') + ' b ' + bowler;
      case 'hitwicket': return 'hit wicket b ' + bowler;
      case 'runout': return 'run out' + (f ? ' (' + f + ')' : '');
      default: return 'out';
    }
  }
  const WKT_TYPES = ['bowled', 'caught', 'lbw', 'runout', 'stumped', 'hitwicket'];

  function commentaryText(bowler, batter, kind, runs, total, w, outName, dism) {
    const pair = bowler + ' to ' + batter + ': ';
    if (kind === 'wicket') {
      return pair + 'OUT! ' + outName + ' (' + dism + ')' + (runs ? ' + ' + runs + ' run' + (runs > 1 ? 's' : '') : '') + '.';
    }
    if (kind === 'wide') return pair + 'WIDE' + (runs ? ' + ' + runs + ' run' + (runs > 1 ? 's' : '') : '') + ' (' + total + ' extra' + (total > 1 ? 's' : '') + ').';
    if (kind === 'nb') return pair + 'NO BALL' + (runs ? ' + ' + runs + ' run' + (runs > 1 ? 's' : '') : '') + (runs === 4 ? ' — FOUR!' : runs === 6 ? ' — SIX!' : '') + '.';
    if (kind === 'bye') return pair + runs + ' bye' + (runs === 1 ? '' : 's') + '.';
    if (kind === 'lb') return pair + runs + ' leg bye' + (runs === 1 ? '' : 's') + '.';
    if (runs === 0) return pair + 'dot ball, no run.';
    if (runs === 4) return pair + 'FOUR! Crisp boundary.';
    if (runs === 6) return pair + 'SIX! Maximum!';
    return pair + runs + ' run' + (runs === 1 ? '' : 's') + '.';
  }

  function finishInningsIfNeeded(st) {
    const inn = st.innings[st.cur];
    const s = st.setup;
    const allOut = inn.wkts >= inn.players.length - 1;
    const oversDone = inn.legal >= s.overs * 6;
    const chased = st.cur === 1 && inn.runs >= inn.target;
    if (!(allOut || oversDone || chased)) return;
    inn.done = true;
    if (inn.thisOver.length) {
      inn.overLog.push({ bowler: inn.bowler, balls: inn.thisOver.slice(), runs: inn.overConceded, wkts: inn.overWkts });
      inn.overChart.push({ over: inn.overLog.length, runs: inn.overConceded, cumRuns: inn.runs, wkts: inn.overWkts });
    }
    if (inn.part && (inn.part.balls > 0 || inn.part.runs > 0) && inn.part.bat1 && inn.part.bat2) {
      inn.partnerships.push({ wicketNo: inn.wkts + 1, bat1: inn.part.bat1, bat2: inn.part.bat2, runs: inn.part.runs, balls: inn.part.balls, unbroken: true });
    }
    inn.endReason = chased ? 'target reached' : allOut ? 'all out' : 'overs complete';
    if (st.cur === 0) {
      st.cur = 1;
      st.innings[1].target = inn.runs + 1;
    } else {
      const i1 = st.innings[0], i2 = inn;
      const maxW = i2.players.length - 1;
      if (i2.runs >= i2.target) st.result = { winner: i2.batKey, text: i2.batTeam + ' won by ' + (maxW - i2.wkts) + ' wicket' + (maxW - i2.wkts === 1 ? '' : 's'), type: 'wickets', margin: maxW - i2.wkts };
      else if (i2.runs === i1.runs) st.result = { winner: null, text: 'Match tied', type: 'tie', margin: 0 };
      else st.result = { winner: i1.batKey, text: i1.batTeam + ' won by ' + (i1.runs - i2.runs) + ' run' + (i1.runs - i2.runs === 1 ? '' : 's'), type: 'runs', margin: i1.runs - i2.runs };
    }
  }

  // Apply one event to state. Returns error string or null. Mutates st.
  function apply(st, ev) {
    const need = needOf(st);
    if (!ev || typeof ev !== 'object') return 'Bad event';
    const inn = st.innings[st.cur];
    const s = st.setup;
    if (ev.t === 'openers') {
      if (need !== 'openers') return 'Openers already set';
      const { striker, nonStriker, bowler } = ev;
      if (!inn.players.includes(striker) || !inn.players.includes(nonStriker)) return 'Pick 2 batsmen from ' + inn.batTeam;
      if (striker === nonStriker) return 'Striker and non-striker must be different';
      if (!inn.bowlPlayers.includes(bowler)) return 'Pick bowler from ' + inn.bowlTeam;
      inn.started = true;
      addBatter(inn, striker); addBatter(inn, nonStriker); addBowler(inn, bowler);
      inn.striker = striker; inn.nonStriker = nonStriker; inn.bowler = bowler;
      inn.part = { runs: 0, balls: 0, bat1: striker, bat2: nonStriker };
      return null;
    }
    if (ev.t === 'batsman') {
      if (need !== 'batsman') return 'No new batsman needed now';
      if (!availableBatters(inn).includes(ev.name)) return 'This player cannot bat now';
      addBatter(inn, ev.name);
      if (!inn.striker) inn.striker = ev.name; else inn.nonStriker = ev.name;
      inn.part = { runs: 0, balls: 0, bat1: inn.striker, bat2: inn.nonStriker };
      return null;
    }
    if (ev.t === 'bowler') {
      if (need !== 'bowler') return 'No new bowler needed now';
      if (!inn.bowlPlayers.includes(ev.name)) return 'Pick bowler from ' + inn.bowlTeam;
      if (ev.name === inn.lastOverBowler) return ev.name + ' bowled the last over. Pick another bowler';
      if (!availableBowlers(st, inn).includes(ev.name)) return ev.name + ' has finished his overs';
      addBowler(inn, ev.name);
      inn.bowler = ev.name;
      return null;
    }
    if (ev.t === 'swap') {
      if (need !== 'ball' && need !== 'bowler') return 'Cannot swap strike now';
      if (!inn.striker || !inn.nonStriker) return 'Need two batsmen to swap strike';
      const tmp = inn.striker; inn.striker = inn.nonStriker; inn.nonStriker = tmp;
      return null;
    }
    if (ev.t !== 'ball') return 'Unknown event';
    if (need !== 'ball') return need === 'done' ? 'Match is over' : 'Select ' + need + ' first';
    const kind = ev.kind;
    if (!['run', 'wide', 'nb', 'bye', 'lb', 'wicket'].includes(kind)) return 'Bad ball type';
    const runs = parseInt(ev.runs, 10) || 0;
    if (runs < 0 || runs > 7) return 'Bad runs';
    if (s.allowSixes === false && runs === 6 && (kind === 'run' || kind === 'nb')) return 'Sixes are disabled by match rules';
    let w = null;
    if (kind === 'wicket') {
      w = ev.wkt || {};
      if (!WKT_TYPES.includes(w.how)) return 'Pick wicket type';
      if (w.how !== 'runout' && runs) return 'Runs only allowed with run out';
      if (w.how === 'runout' && !['striker', 'nonStriker'].includes(w.out)) return 'Who is run out?';
    }
    const batName = inn.striker;
    const bowlName = inn.bowler;
    const bat = inn.batters[batName];
    const bowl = inn.bowlers[bowlName];
    const legal = !(kind === 'wide' || kind === 'nb');
    let total = 0, conceded = 0, label = '';
    if (kind === 'run') {
      total = conceded = runs; bat.r += runs; bat.b++;
      if (runs === 4) bat.f4++; if (runs === 6) bat.s6++;
      label = String(runs);
    } else if (kind === 'wide') {
      total = conceded = s.wideRuns + runs; inn.extras.wd += total; bowl.wd++;
      label = 'Wd' + (runs ? '+' + runs : '');
    } else if (kind === 'nb') {
      total = conceded = s.nbRuns + runs; inn.extras.nb += s.nbRuns; bat.r += runs; bat.b++; bowl.nb++;
      if (runs === 4) bat.f4++; if (runs === 6) bat.s6++;
      label = 'Nb' + (runs ? '+' + runs : '');
    } else if (kind === 'bye' || kind === 'lb') {
      total = runs; inn.extras[kind === 'bye' ? 'b' : 'lb'] += runs; bat.b++;
      label = runs + (kind === 'bye' ? 'b' : 'lb');
    } else if (kind === 'wicket') {
      total = conceded = runs; bat.r += runs; bat.b++;
      label = 'W' + (runs ? '+' + runs : '');
    }
    inn.runs += total; bowl.r += conceded; inn.overConceded += conceded;
    if (!inn.part.bat1) { inn.part.bat1 = inn.striker; inn.part.bat2 = inn.nonStriker; }
    inn.part.runs += total; if (legal) inn.part.balls++;
    if (legal) { inn.legal++; bowl.balls++; }
    inn.balls++;
    const overBall = legal ? oversStr(inn.legal) : (Math.floor(inn.legal / 6) + '.' + ((inn.legal % 6) + 1));
    // who is out (identity before crossing)
    let outName = null, dism = '';
    if (w) {
      outName = (w.how === 'runout' && w.out === 'nonStriker') ? inn.nonStriker : inn.striker;
      dism = dismissalText(w.how, bowlName, w.fielder);
    }
    if (runs % 2 === 1) { const t = inn.striker; inn.striker = inn.nonStriker; inn.nonStriker = t; }
    if (w) {
      inn.wkts++; inn.overWkts++;
      const ob = inn.batters[outName];
      ob.out = true; ob.how = dism;
      if (w.how !== 'runout') bowl.w++;
      inn.fow.push({ n: inn.wkts, score: inn.runs, name: outName, over: oversStr(inn.legal) });
      inn.partnerships.push({ wicketNo: inn.wkts, bat1: inn.part.bat1, bat2: inn.part.bat2, runs: inn.part.runs, balls: inn.part.balls, unbroken: false });
      inn.part = { runs: 0, balls: 0, bat1: null, bat2: null };
      if (inn.striker === outName) inn.striker = null; else inn.nonStriker = null;
    }
    inn.commentary.push({
      over: overBall, bowler: bowlName, batter: batName, kind, runs: total, label,
      score: inn.runs + '/' + inn.wkts,
      text: commentaryText(bowlName, batName, kind, runs, total, w, outName, dism)
    });
    inn.thisOver.push(label);
    if (legal && inn.legal % 6 === 0) {
      if (inn.overConceded === 0) bowl.m++;
      inn.overLog.push({ bowler: inn.bowler, balls: inn.thisOver.slice(), runs: inn.overConceded, wkts: inn.overWkts });
      inn.overChart.push({ over: inn.overLog.length, runs: inn.overConceded, cumRuns: inn.runs, wkts: inn.overWkts });
      inn.thisOver = []; inn.overConceded = 0; inn.overWkts = 0;
      const t = inn.striker; inn.striker = inn.nonStriker; inn.nonStriker = t;
      inn.lastOverBowler = inn.bowler; inn.bowler = null;
    }
    finishInningsIfNeeded(st);
    return null;
  }

  function compute(match, opts) {
    const setup = normalizeSetup(match.setup);
    const first = setup.tossChoice === 'bat' ? setup.tossWinner : (setup.tossWinner === 'A' ? 'B' : 'A');
    const second = first === 'A' ? 'B' : 'A';
    const st = { id: match.id, created: match.created, setup, first, cur: 0, result: null, errors: [],
      innings: [newInnings(setup, first), newInnings(setup, second)] };
    const events = match.events || [];
    for (let i = 0; i < events.length; i++) {
      const err = apply(st, events[i]);
      if (err) { st.errors.push({ i, err }); if (opts && opts.strict) throw new Error(err); }
    }
    st.need = needOf(st);
    st.eventCount = events.length;
    const inn = st.innings[st.cur];
    st.availBatters = availableBatters(inn);
    st.availBowlers = availableBowlers(st, inn);
    for (const x of st.innings) {
      x.oversText = oversStr(x.legal);
      x.crr = fix2(rate(x.runs, x.legal));
      x.extrasTotal = x.extras.wd + x.extras.nb + x.extras.b + x.extras.lb;
      for (const n of x.batOrder) { const b = x.batters[n]; b.sr = b.b ? fix2(b.r * 100 / b.b) : '0.00'; }
      for (const n of x.bowlOrder) { const b = x.bowlers[n]; b.oversText = oversStr(b.balls); b.econ = fix2(rate(b.r, b.balls)); }
    }
    const i2 = st.innings[1];
    if (st.cur === 1 && !st.result) {
      st.chase = { target: i2.target, need: i2.target - i2.runs, ballsLeft: setup.overs * 6 - i2.legal };
      st.chase.rrr = st.chase.ballsLeft > 0 ? fix2(st.chase.need * 6 / st.chase.ballsLeft) : '-';
    }
    st.status = st.result ? 'done' : (events.length ? 'live' : 'new');
    st.meta = match.meta || {};
    st.youtubeUrl = (st.meta && st.meta.youtubeUrl) || setup.youtubeUrl || '';
    st.youtubeId = extractYouTubeId(st.youtubeUrl);
    if (st.result) st.matchPhase = 'done';
    else if (match.abandoned) st.matchPhase = 'abandoned';
    else if (st.meta && (st.meta.phase === 'paused' || st.meta.phase === 'delayed')) st.matchPhase = st.meta.phase;
    else if (st.cur === 1 && !st.innings[1].started) st.matchPhase = 'innings_break';
    else if (events.length) st.matchPhase = 'live';
    else st.matchPhase = 'scheduled';
    if (st.result) st.momSuggest = momPoints(st);
    st.mom = match.mom || null;
    st.abandoned = !!match.abandoned;
    return st;
  }

  // Man of the Match / MVP points formula
  function momPoints(st) {
    const P = {};
    const get = (team, teamName, name) => {
      const k = team + ':' + name;
      if (!P[k]) P[k] = { key: k, team, teamName, name, pts: 0, parts: [], r: 0, b: 0, w: 0 };
      return P[k];
    };
    const add = (p, n, why) => { if (n) { p.pts += n; p.parts.push((n > 0 ? '+' : '') + n + ' ' + why); } };
    for (const inn of st.innings) {
      for (const n of inn.batOrder) {
        const b = inn.batters[n], p = get(inn.batKey, inn.batTeam, n);
        p.r += b.r; p.b += b.b;
        add(p, b.r, 'runs (' + b.r + ')');
        add(p, b.f4, 'for ' + b.f4 + ' four(s)');
        add(p, b.s6 * 2, 'for ' + b.s6 + ' six(es)');
        if (b.b >= 5) {
          const sr = b.r * 100 / b.b;
          if (sr >= 200) add(p, 10, 'SR ' + sr.toFixed(0) + ' (200+)');
          else if (sr >= 150) add(p, 5, 'SR ' + sr.toFixed(0) + ' (150+)');
        }
        if (b.r >= 50) add(p, 10, 'fifty bonus'); else if (b.r >= 30) add(p, 5, '30+ bonus');
      }
      for (const n of inn.bowlOrder) {
        const b = inn.bowlers[n], p = get(inn.bowlKey, inn.bowlTeam, n);
        p.w += b.w;
        add(p, b.w * 20, 'for ' + b.w + ' wicket(s)');
        if (b.w >= 3) add(p, 10, '3+ wickets bonus');
        add(p, b.m * 10, 'for ' + b.m + ' maiden(s)');
        if (b.balls >= 6) {
          const ec = b.r * 6 / b.balls;
          if (ec <= 4) add(p, 10, 'economy ' + ec.toFixed(2) + ' (<=4)');
          else if (ec <= 6) add(p, 5, 'economy ' + ec.toFixed(2) + ' (<=6)');
          else if (ec >= 12) add(p, -5, 'economy ' + ec.toFixed(2) + ' (12+)');
        }
      }
    }
    for (const inn of st.innings) {
      for (const n of inn.batOrder) {
        const h = inn.batters[n].how;
        let f = null, why = '', m;
        if ((m = /^c & b (.+)$/.exec(h))) { f = m[1]; why = 'catch'; }
        else if ((m = /^c (.+) b .+$/.exec(h)) && m[1] !== '?') { f = m[1]; why = 'catch'; }
        else if ((m = /^st (.+) b .+$/.exec(h)) && m[1] !== '?') { f = m[1]; why = 'stumping'; }
        else if ((m = /^run out \((.+)\)$/.exec(h))) { f = m[1]; why = 'run out'; }
        if (f && inn.bowlPlayers.includes(f)) add(get(inn.bowlKey, inn.bowlTeam, f), 5, why);
      }
    }
    if (st.result && st.result.winner) {
      for (const k in P) if (P[k].team === st.result.winner) add(P[k], 10, 'winning team');
    }
    return Object.values(P).sort((a, b) => b.pts - a.pts || b.r - a.r || b.w - a.w);
  }

  // ---------- Tournament Analytics (Points Table + NRR + Player/Team Stats) ----------
  function computePointsTable(matches, opts) {
    opts = opts || {};
    const winPts = opts.winPts != null ? Number(opts.winPts) : 2;
    const tiePts = opts.tiePts != null ? Number(opts.tiePts) : 1;
    const nrPts = opts.nrPts != null ? Number(opts.nrPts) : 1;
    const hubTeams = Array.isArray(opts.teams) ? opts.teams : [];
    const groupByTeam = {};
    const rows = {};

    const ensure = (name, group) => {
      const k = name.toLowerCase();
      if (!rows[k]) {
        rows[k] = {
          team: name, group: group || groupByTeam[k] || 'Overall',
          p: 0, w: 0, l: 0, t: 0, nr: 0, pts: 0,
          rf: 0, bf: 0, ra: 0, ba: 0, nrr: 0, nrrText: '0.000', form: []
        };
      } else if (group && rows[k].group === 'Overall') {
        rows[k].group = group;
      }
      return rows[k];
    };

    for (const t of hubTeams) {
      if (!t || !t.name || t.archived) continue;
      groupByTeam[t.name.toLowerCase()] = t.group || 'Overall';
      ensure(t.name, t.group || 'Overall');
    }

    for (const m of matches || []) {
      const st = m.innings ? m : compute(m);
      if (!st.result && !st.abandoned) continue;
      // Skip knockout rounds from league points table if explicitly marked
      const rd = (st.setup.round || '').toLowerCase();
      if (/^(quarter|semi|final|eliminator|qualifier|knockout)/.test(rd)) continue;
      const grp = st.setup.group || '';
      const rA = ensure(st.setup.teamA, grp);
      const rB = ensure(st.setup.teamB, grp);
      rA.p++; rB.p++;
      if (st.abandoned && !st.result) {
        rA.nr++; rB.nr++; rA.pts += nrPts; rB.pts += nrPts;
        rA.form.push('NR'); rB.form.push('NR');
        continue;
      }
      if (st.result.type === 'tie') {
        rA.t++; rB.t++; rA.pts += tiePts; rB.pts += tiePts;
        rA.form.push('T'); rB.form.push('T');
      } else if (st.result.winner === 'A') {
        rA.w++; rB.l++; rA.pts += winPts;
        rA.form.push('W'); rB.form.push('L');
      } else if (st.result.winner === 'B') {
        rB.w++; rA.l++; rB.pts += winPts;
        rB.form.push('W'); rA.form.push('L');
      }
      // NRR: if a team is bowled all out, full quota of overs counts as balls faced!
      const quota = st.setup.overs * 6;
      for (const inn of st.innings) {
        if (!inn.started) continue;
        const allOut = inn.wkts >= inn.players.length - 1;
        const effBalls = allOut ? quota : inn.legal;
        const batRow = inn.batKey === 'A' ? rA : rB;
        const bowlRow = inn.bowlKey === 'A' ? rA : rB;
        batRow.rf += inn.runs; batRow.bf += effBalls;
        bowlRow.ra += inn.runs; bowlRow.ba += effBalls;
      }
    }

    const groups = {};
    for (const r of Object.values(rows)) {
      const forRate = r.bf > 0 ? (r.rf * 6 / r.bf) : 0;
      const agRate = r.ba > 0 ? (r.ra * 6 / r.ba) : 0;
      r.nrr = forRate - agRate;
      r.nrrText = (r.nrr >= 0 ? '+' : '') + fix3(r.nrr);
      r.forText = r.rf + '/' + oversStr(r.bf);
      r.againstText = r.ra + '/' + oversStr(r.ba);
      r.form = r.form.slice(-5);
      if (!groups[r.group]) groups[r.group] = [];
      groups[r.group].push(r);
    }
    for (const g of Object.keys(groups)) {
      groups[g].sort((a, b) => b.pts - a.pts || b.nrr - a.nrr || b.w - a.w || a.team.localeCompare(b.team));
    }
    return groups;
  }

  function computePlayerStats(matches, opts) {
    opts = opts || {};
    const minBallsBat = opts.minBallsBat != null ? opts.minBallsBat : 6;
    const minBallsBowl = opts.minBallsBowl != null ? opts.minBallsBowl : 6;
    const players = {};

    const getP = (name, team) => {
      const k = name.toLowerCase() + '::' + team.toLowerCase();
      if (!players[k]) {
        players[k] = {
          key: k, name, team, matches: 0, _matchIds: {},
          batInn: 0, runs: 0, balls: 0, f4: 0, s6: 0, outs: 0, notOuts: 0, hs: 0, hsNotOut: false,
          bowlInn: 0, bowlBalls: 0, maidens: 0, bowlRuns: 0, wkts: 0, bestW: 0, bestR: 9999,
          catches: 0, runOuts: 0, stumpings: 0, momCount: 0, mvpPts: 0, history: []
        };
      }
      return players[k];
    };

    for (const m of matches || []) {
      const st = m.innings ? m : compute(m);
      if (!st.innings[0].started && !st.innings[1].started) continue;
      const momList = st.result ? (st.momSuggest || momPoints(st)) : momPoints(st);
      const ptsMap = {};
      for (const x of momList) ptsMap[x.teamName.toLowerCase() + '::' + x.name.toLowerCase()] = x.pts;

      // Register all players in both squads who appeared in this match
      const matchPlayers = {};
      for (const inn of st.innings) {
        if (!inn.started) continue;
        for (const n of inn.batOrder) {
          const p = getP(n, inn.batTeam);
          const b = inn.batters[n];
          p.batInn++; p.runs += b.r; p.balls += b.b; p.f4 += b.f4; p.s6 += b.s6;
          if (b.out) p.outs++; else p.notOuts++;
          if (b.r > p.hs || (b.r === p.hs && !b.out && !p.hsNotOut)) { p.hs = b.r; p.hsNotOut = !b.out; }
          matchPlayers[p.key] = matchPlayers[p.key] || { p, bat: null, bowl: null };
          matchPlayers[p.key].bat = b.r + (b.out ? '' : '*') + ' (' + b.b + ')';
        }
        for (const n of inn.bowlOrder) {
          const p = getP(n, inn.bowlTeam);
          const b = inn.bowlers[n];
          p.bowlInn++; p.bowlBalls += b.balls; p.maidens += b.m; p.bowlRuns += b.r; p.wkts += b.w;
          if (b.w > p.bestW || (b.w === p.bestW && b.r < p.bestR)) { p.bestW = b.w; p.bestR = b.r; }
          matchPlayers[p.key] = matchPlayers[p.key] || { p, bat: null, bowl: null };
          matchPlayers[p.key].bowl = b.w + '/' + b.r + ' (' + b.oversText + ')';
        }
        // Fielding
        for (const n of inn.batOrder) {
          const h = inn.batters[n].how;
          let f = null, kind = '', mm;
          if ((mm = /^c & b (.+)$/.exec(h))) { f = mm[1]; kind = 'catches'; }
          else if ((mm = /^c (.+) b .+$/.exec(h)) && mm[1] !== '?') { f = mm[1]; kind = 'catches'; }
          else if ((mm = /^st (.+) b .+$/.exec(h)) && mm[1] !== '?') { f = mm[1]; kind = 'stumpings'; }
          else if ((mm = /^run out \((.+)\)$/.exec(h))) { f = mm[1]; kind = 'runOuts'; }
          if (f && inn.bowlPlayers.includes(f)) {
            const fp = getP(f, inn.bowlTeam);
            fp[kind]++;
            matchPlayers[fp.key] = matchPlayers[fp.key] || { p: fp, bat: null, bowl: null };
          }
        }
      }
      for (const entry of Object.values(matchPlayers)) {
        const p = entry.p;
        if (!p._matchIds[st.id]) { p._matchIds[st.id] = true; p.matches++; }
        const pts = ptsMap[p.team.toLowerCase() + '::' + p.name.toLowerCase()] || 0;
        p.mvpPts += pts;
        const isMom = st.mom && st.mom.name === p.name && st.mom.teamName === p.team;
        if (isMom) p.momCount++;
        p.history.push({
          matchId: st.id, created: st.created,
          vs: p.team === st.setup.teamA ? st.setup.teamB : st.setup.teamA,
          bat: entry.bat, bowl: entry.bowl, pts, mom: !!isMom,
          result: st.result ? st.result.text : (st.status === 'live' ? 'Live' : '')
        });
      }
    }

    const list = Object.values(players).map(p => {
      delete p._matchIds;
      p.avg = p.outs > 0 ? fix2(p.runs / p.outs) : (p.runs > 0 ? p.runs.toFixed(2) : '0.00');
      p.sr = p.balls > 0 ? fix2(p.runs * 100 / p.balls) : '0.00';
      p.hsText = p.batInn ? (p.hs + (p.hsNotOut ? '*' : '')) : '-';
      p.oversText = oversStr(p.bowlBalls);
      p.econ = p.bowlBalls > 0 ? fix2(p.bowlRuns * 6 / p.bowlBalls) : '-';
      p.bowlAvg = p.wkts > 0 ? fix2(p.bowlRuns / p.wkts) : '-';
      p.bestBowl = p.bowlInn ? (p.bestW + '/' + (p.bestR === 9999 ? 0 : p.bestR)) : '-';
      p.boundaries = p.f4 + p.s6;
      p.fielding = p.catches + p.runOuts + p.stumpings;
      return p;
    });

    const leaderboards = {
      orangeCap: list.filter(p => p.runs > 0).slice().sort((a, b) => b.runs - a.runs || parseFloat(b.sr) - parseFloat(a.sr)).slice(0, 15),
      purpleCap: list.filter(p => p.wkts > 0).slice().sort((a, b) => b.wkts - a.wkts || parseFloat(a.econ) - parseFloat(b.econ)).slice(0, 15),
      mvp: list.filter(p => p.mvpPts > 0).slice().sort((a, b) => b.mvpPts - a.mvpPts || b.runs - a.runs).slice(0, 15),
      bestSR: list.filter(p => p.balls >= minBallsBat).slice().sort((a, b) => parseFloat(b.sr) - parseFloat(a.sr) || b.runs - a.runs).slice(0, 10),
      bestEcon: list.filter(p => p.bowlBalls >= minBallsBowl).slice().sort((a, b) => parseFloat(a.econ) - parseFloat(b.econ) || b.wkts - a.wkts).slice(0, 10),
      boundaries: list.filter(p => p.boundaries > 0).slice().sort((a, b) => b.boundaries - a.boundaries || b.s6 - a.s6 || b.f4 - a.f4).slice(0, 10),
      momAwards: list.filter(p => p.momCount > 0).slice().sort((a, b) => b.momCount - a.momCount || b.mvpPts - a.mvpPts).slice(0, 10)
    };

    return { players: list.sort((a, b) => b.mvpPts - a.mvpPts || b.runs - a.runs || a.name.localeCompare(b.name)), leaderboards };
  }

  function summaryText(st) {
    const s = st.setup, L = [];
    L.push('🏏 RPL - Rohidas Premier League');
    L.push(s.teamA + ' vs ' + s.teamB + ' (' + s.overs + ' overs)' + (s.venue ? ' @ ' + s.venue : ''));
    L.push('Toss: ' + s['team' + s.tossWinner] + ', chose to ' + s.tossChoice);
    st.innings.forEach((inn, i) => {
      if (!inn.started) return;
      L.push('');
      L.push((i + 1) + ') ' + inn.batTeam + ': ' + inn.runs + '/' + inn.wkts + ' (' + inn.oversText + ' ov)');
      for (const n of inn.batOrder) { const b = inn.batters[n]; L.push('  ' + n + ' ' + b.r + '(' + b.b + ')' + (b.out ? ' - ' + b.how : '*')); }
      L.push('  Extras ' + inn.extrasTotal + ' (wd ' + inn.extras.wd + ', nb ' + inn.extras.nb + ', b ' + inn.extras.b + ', lb ' + inn.extras.lb + ')');
      L.push('  Bowling:');
      for (const n of inn.bowlOrder) { const b = inn.bowlers[n]; L.push('  ' + n + ' ' + b.oversText + '-' + b.m + '-' + b.r + '-' + b.w); }
    });
    L.push('');
    if (st.result) L.push('Result: ' + st.result.text);
    else if (st.chase) L.push(st.innings[1].batTeam + ' need ' + st.chase.need + ' runs in ' + st.chase.ballsLeft + ' balls');
    if (st.mom) L.push('Man of the Match: ' + st.mom.name + ' (' + st.mom.teamName + ')');
    return L.join('\n');
  }

  return {
    compute, apply, normalizeSetup, validateSetup, momPoints, summaryText,
    oversStr, WKT_TYPES, extractYouTubeId, computePointsTable, computePlayerStats
  };
});
