'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const E = require('./public/engine.js');

const DEFAULT_TOURNAMENT = {
  name: 'Rohidas Premier League',
  shortName: 'RPL',
  season: 'Season 7',
  dates: '9 & 10 January 2027 · 8:00 AM IST',
  venue: 'Gyanshree Swami Vivekanand School, Parekh Nagar, Kandivali (West)',
  intro: 'Official underarm tennis-ball box cricket tournament of Rohidas Premier League (RPL).',
  defaultOvers: 4,
  allowSixes: true,
  wideRuns: 1,
  nbRuns: 1,
  maxOversPerBowler: 0,
  winPts: 2,
  tiePts: 1,
  nrPts: 1,
  minBallsBat: 6,
  minBallsBowl: 6
};

const DEFAULT_RULES = [
  '1. Official Format: Underarm tennis-ball box cricket (RPL Season 7).',
  '2. Reporting: All teams must report at the venue by 8:00 AM IST on 9 & 10 January 2027.',
  '3. Overs & Bowlers: Overs per innings and max overs per bowler are configured per match by the RPL committee.',
  '4. Points Table: Win = 2 pts, Tie / No Result = 1 pt, Loss = 0 pts. Tie-breaker: Net Run Rate (NRR).',
  '5. Umpire & Committee Decision: The umpire and RPL organizing committee decisions are final.'
].join('\n');

function emptyHub() {
  return {
    tournament: { ...DEFAULT_TOURNAMENT },
    teams: [],
    fixtures: [],
    sponsors: [],
    announcements: [],
    media: [],
    rules: DEFAULT_RULES,
    audit: []
  };
}

function normalizeHub(raw) {
  const base = emptyHub();
  if (!raw || typeof raw !== 'object') return base;
  return {
    tournament: { ...DEFAULT_TOURNAMENT, ...(raw.tournament || {}) },
    teams: Array.isArray(raw.teams) ? raw.teams : [],
    fixtures: Array.isArray(raw.fixtures) ? raw.fixtures : [],
    sponsors: Array.isArray(raw.sponsors) ? raw.sponsors : [],
    announcements: Array.isArray(raw.announcements) ? raw.announcements : [],
    media: Array.isArray(raw.media) ? raw.media : [],
    rules: typeof raw.rules === 'string' ? raw.rules : DEFAULT_RULES,
    audit: Array.isArray(raw.audit) ? raw.audit.slice(0, 200) : []
  };
}

function readOfficialTeams() {
  try {
    const raw = fs.readFileSync(path.join(__dirname, 'reg', 'team-list.json'), 'utf8');
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter(x => typeof x === 'string' && x.trim()) : [];
  } catch (_) { return []; }
}

const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max || 160);
const uid = () => Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
const num = (v, def, min, max) => {
  const n = parseInt(v, 10);
  if (isNaN(n)) return def;
  return Math.max(min, Math.min(max, n));
};

function createScoreHub({ store, getMatches, getCurrentId, requireAdmin, adminRoute, broadcastHub }) {
  let hub = emptyHub();

  async function load() {
    if (typeof store.scoreMetaLoad === 'function') {
      const loaded = await store.scoreMetaLoad();
      hub = normalizeHub(loaded);
    }
    return hub;
  }

  async function save(nextHub, auditAction, auditDetail, reason) {
    if (auditAction) {
      const entry = {
        at: new Date().toISOString(),
        action: str(auditAction, 60),
        detail: str(auditDetail, 200),
        reason: str(reason, 200)
      };
      nextHub.audit = [entry, ...(nextHub.audit || [])].slice(0, 200);
    }
    if (typeof store.scoreMetaSave === 'function') {
      await store.scoreMetaSave(nextHub);
    }
    hub = nextHub;
    if (broadcastHub) broadcastHub();
  }

  function cloneHub() { return JSON.parse(JSON.stringify(hub)); }

  function recordAudit(action, detail, reason) {
    const next = cloneHub();
    return save(next, action, detail, reason);
  }

  function linkFixtureToMatch(fixtureId, matchId) {
    if (!fixtureId) return null;
    const next = cloneHub();
    const fx = next.fixtures.find(f => f.id === fixtureId);
    if (!fx) return null;
    fx.matchId = matchId;
    fx.status = 'live';
    return save(next, 'fixture_started', fx.teamA + ' vs ' + fx.teamB, '');
  }

  function publicPayload() {
    const matches = getMatches() || [];
    const currentId = getCurrentId();
    const computed = matches.map(m => E.compute(m));
    const t = hub.tournament;

    // Auto-sync fixture statuses with linked matches
    const matchById = new Map(computed.map(st => [st.id, st]));
    const fixtures = hub.fixtures.map(fx => {
      const linked = fx.matchId ? matchById.get(fx.matchId) : null;
      let status = fx.status || 'scheduled';
      let result = null;
      let scores = [];
      if (linked) {
        status = linked.result ? 'completed' : linked.abandoned ? 'abandoned' : (linked.id === currentId && linked.status === 'live' ? 'live' : linked.status);
        result = linked.result ? linked.result.text : null;
        scores = linked.innings.filter(i => i.started).map(i => i.batTeam + ' ' + i.runs + '/' + i.wkts + ' (' + i.oversText + ')');
      }
      return { ...fx, status, result, scores };
    });

    const pointsTable = E.computePointsTable(computed, {
      winPts: t.winPts, tiePts: t.tiePts, nrPts: t.nrPts, teams: hub.teams
    });
    const stats = E.computePlayerStats(computed, {
      minBallsBat: t.minBallsBat, minBallsBowl: t.minBallsBowl
    });

    // Build public team profiles (never expose phone numbers!)
    const officialTeams = readOfficialTeams();
    const teamMap = new Map();
    const addTeam = (name, extra) => {
      const k = name.toLowerCase();
      if (!teamMap.has(k)) {
        teamMap.set(k, {
          id: extra.id || null,
          name,
          group: extra.group || '',
          captain: extra.captain || '',
          manager: extra.manager || '',
          area: extra.area || '',
          squad: Array.isArray(extra.squad) ? extra.squad.slice() : [],
          archived: !!extra.archived,
          p: 0, w: 0, l: 0, t: 0, nr: 0, pts: 0, nrrText: '0.000', form: []
        });
      } else {
        const cur = teamMap.get(k);
        if (extra.id && !cur.id) cur.id = extra.id;
        if (extra.group && !cur.group) cur.group = extra.group;
        if (extra.captain && !cur.captain) cur.captain = extra.captain;
        if (extra.manager && !cur.manager) cur.manager = extra.manager;
        if (extra.area && !cur.area) cur.area = extra.area;
        if (extra.squad && extra.squad.length && !cur.squad.length) cur.squad = extra.squad.slice();
      }
    };
    for (const tm of hub.teams) { if (tm && tm.name && !tm.archived) addTeam(tm.name, tm); }
    for (const st of computed) {
      addTeam(st.setup.teamA, { group: st.setup.group, squad: st.setup.playersA });
      addTeam(st.setup.teamB, { group: st.setup.group, squad: st.setup.playersB });
    }
    // Include official 18 team names as well so public Teams tab is immediately useful
    for (const name of officialTeams) addTeam(name, {});

    // Merge points table stats into team profiles
    for (const grpRows of Object.values(pointsTable)) {
      for (const r of grpRows) {
        const tm = teamMap.get(r.team.toLowerCase());
        if (tm) {
          tm.p = r.p; tm.w = r.w; tm.l = r.l; tm.t = r.t; tm.nr = r.nr;
          tm.pts = r.pts; tm.nrrText = r.nrrText; tm.form = r.form;
          if (!tm.group && r.group !== 'Overall') tm.group = r.group;
        }
      }
    }

    // Knockout matches / fixtures
    const isKO = (r) => /^(quarter|semi|final|eliminator|qualifier|knockout)/i.test(String(r || ''));
    const knockouts = [
      ...fixtures.filter(f => isKO(f.round)).map(f => ({
        round: f.round, teamA: f.teamA, teamB: f.teamB, date: f.date, time: f.time,
        status: f.status, result: f.result, scores: f.scores, matchId: f.matchId || null
      })),
      ...computed.filter(st => isKO(st.setup.round) && !fixtures.some(f => f.matchId === st.id)).map(st => ({
        round: st.setup.round, teamA: st.setup.teamA, teamB: st.setup.teamB, date: st.created, time: '',
        status: st.result ? 'completed' : st.status,
        result: st.result ? st.result.text : null,
        scores: st.innings.filter(i => i.started).map(i => i.batTeam + ' ' + i.runs + '/' + i.wkts + ' (' + i.oversText + ')'),
        matchId: st.id
      }))
    ];

    return {
      tournament: t,
      officialTeams,
      teams: Array.from(teamMap.values()).sort((a, b) => b.pts - a.pts || a.name.localeCompare(b.name)),
      adminTeams: hub.teams,
      fixtures,
      knockouts,
      sponsors: hub.sponsors.filter(s => s.active !== false),
      announcements: hub.announcements.slice().sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || String(b.created).localeCompare(String(a.created))),
      media: hub.media.slice().reverse(),
      rules: hub.rules,
      pointsTable,
      leaderboards: stats.leaderboards,
      players: stats.players
    };
  }

  function mount(app) {
    // Public read-only hub
    app.get('/api/score/hub', (req, res) => {
      const p = publicPayload();
      delete p.adminTeams; // keep public payload clean
      res.json(p);
    });

    // Admin read full hub (including archived teams, inactive sponsors, audit log)
    app.get('/api/admin/score/hub', (req, res) => {
      if (!req.headers.cookie) return res.status(401).json({ error: 'Login needed' });
      // rely on requireAdmin? GET doesn't have application/json body, so check via admin helper
      return res.status(405).json({ error: 'Use POST /api/admin/score/hub' });
    });
    app.post('/api/admin/score/hub', requireAdmin, (req, res) => {
      res.json({ ...hub, officialTeams: readOfficialTeams() });
    });

    // Update tournament settings
    app.put('/api/admin/score/tournament', requireAdmin, adminRoute(async (req, res) => {
      const b = req.body || {};
      const next = cloneHub();
      next.tournament = {
        name: str(b.name, 100) || DEFAULT_TOURNAMENT.name,
        shortName: str(b.shortName, 20) || DEFAULT_TOURNAMENT.shortName,
        season: str(b.season, 50) || DEFAULT_TOURNAMENT.season,
        dates: str(b.dates, 120),
        venue: str(b.venue, 180),
        intro: str(b.intro, 400),
        defaultOvers: num(b.defaultOvers, 4, 1, 50),
        allowSixes: b.allowSixes === false || b.allowSixes === 'false' ? false : true,
        wideRuns: num(b.wideRuns, 1, 0, 5),
        nbRuns: num(b.nbRuns, 1, 0, 5),
        maxOversPerBowler: num(b.maxOversPerBowler, 0, 0, 20),
        winPts: num(b.winPts, 2, 1, 10),
        tiePts: num(b.tiePts, 1, 0, 10),
        nrPts: num(b.nrPts, 1, 0, 10),
        minBallsBat: num(b.minBallsBat, 6, 1, 100),
        minBallsBowl: num(b.minBallsBowl, 6, 1, 100)
      };
      await save(next, 'tournament_updated', next.tournament.name + ' ' + next.tournament.season, b.reason);
      res.json({ ok: true, tournament: next.tournament });
    }));

    // Update rules
    app.put('/api/admin/score/rules', requireAdmin, adminRoute(async (req, res) => {
      const next = cloneHub();
      next.rules = String((req.body && req.body.rules) || '').slice(0, 8000);
      await save(next, 'rules_updated', 'Playing rules updated', req.body && req.body.reason);
      res.json({ ok: true, rules: next.rules });
    }));

    // Teams CRUD + 1-click import official 18 teams
    app.post('/api/admin/score/teams/import-official', requireAdmin, adminRoute(async (req, res) => {
      const official = readOfficialTeams();
      const next = cloneHub();
      let added = 0;
      for (const name of official) {
        if (!next.teams.some(t => t.name.toLowerCase() === name.toLowerCase())) {
          next.teams.push({ id: uid(), name, group: '', captain: '', manager: '', area: '', squad: [], archived: false });
          added++;
        }
      }
      await save(next, 'teams_imported', 'Imported ' + added + ' official teams', '');
      res.json({ ok: true, added, teams: next.teams });
    }));

    app.post('/api/admin/score/teams', requireAdmin, adminRoute(async (req, res) => {
      const b = req.body || {};
      const name = str(b.name, 80);
      if (!name) return res.status(400).json({ error: 'Team name required' });
      const next = cloneHub();
      const squad = Array.isArray(b.squad) ? b.squad.map(x => str(x, 60)).filter(Boolean) :
        String(b.squad || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean).slice(0, 30);
      const item = {
        id: uid(), name, group: str(b.group, 40), captain: str(b.captain, 60),
        manager: str(b.manager, 60), area: str(b.area, 80), squad, archived: false
      };
      next.teams.push(item);
      await save(next, 'team_added', name, '');
      res.json({ ok: true, team: item, teams: next.teams });
    }));

    app.put('/api/admin/score/teams/:id', requireAdmin, adminRoute(async (req, res) => {
      const b = req.body || {};
      const next = cloneHub();
      const tm = next.teams.find(t => t.id === req.params.id);
      if (!tm) return res.status(404).json({ error: 'Team not found' });
      if (b.name !== undefined) { const n = str(b.name, 80); if (!n) return res.status(400).json({ error: 'Team name required' }); tm.name = n; }
      if (b.group !== undefined) tm.group = str(b.group, 40);
      if (b.captain !== undefined) tm.captain = str(b.captain, 60);
      if (b.manager !== undefined) tm.manager = str(b.manager, 60);
      if (b.area !== undefined) tm.area = str(b.area, 80);
      if (b.archived !== undefined) tm.archived = !!b.archived;
      if (b.squad !== undefined) {
        tm.squad = Array.isArray(b.squad) ? b.squad.map(x => str(x, 60)).filter(Boolean) :
          String(b.squad || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean).slice(0, 30);
      }
      await save(next, 'team_updated', tm.name, b.reason);
      res.json({ ok: true, team: tm, teams: next.teams });
    }));

    app.delete('/api/admin/score/teams/:id', requireAdmin, adminRoute(async (req, res) => {
      const next = cloneHub();
      const idx = next.teams.findIndex(t => t.id === req.params.id);
      if (idx < 0) return res.status(404).json({ error: 'Team not found' });
      const removed = next.teams.splice(idx, 1)[0];
      await save(next, 'team_deleted', removed.name, req.body && req.body.reason);
      res.json({ ok: true, teams: next.teams });
    }));

    // Fixtures CRUD
    app.post('/api/admin/score/fixtures', requireAdmin, adminRoute(async (req, res) => {
      const b = req.body || {};
      const teamA = str(b.teamA, 80), teamB = str(b.teamB, 80);
      if (!teamA || !teamB) return res.status(400).json({ error: 'Both teams required' });
      if (teamA.toLowerCase() === teamB.toLowerCase()) return res.status(400).json({ error: 'Teams must be different' });
      const next = cloneHub();
      const item = {
        id: uid(),
        matchNo: str(b.matchNo, 30) || ('Match ' + (next.fixtures.length + 1)),
        teamA, teamB,
        date: str(b.date, 30),
        time: str(b.time, 30),
        group: str(b.group, 40),
        round: str(b.round, 40) || 'League',
        venue: str(b.venue, 140) || next.tournament.venue,
        overs: num(b.overs, next.tournament.defaultOvers || 4, 1, 50),
        umpires: str(b.umpires, 120),
        scorer: str(b.scorer, 80),
        youtubeUrl: str(b.youtubeUrl, 300),
        status: 'scheduled',
        matchId: null
      };
      next.fixtures.push(item);
      await save(next, 'fixture_added', item.matchNo + ': ' + teamA + ' vs ' + teamB, '');
      res.json({ ok: true, fixture: item, fixtures: next.fixtures });
    }));

    app.put('/api/admin/score/fixtures/:id', requireAdmin, adminRoute(async (req, res) => {
      const b = req.body || {};
      const next = cloneHub();
      const fx = next.fixtures.find(f => f.id === req.params.id);
      if (!fx) return res.status(404).json({ error: 'Fixture not found' });
      for (const [k, max] of [['matchNo', 30], ['teamA', 80], ['teamB', 80], ['date', 30], ['time', 30], ['group', 40], ['round', 40], ['venue', 140], ['umpires', 120], ['scorer', 80], ['youtubeUrl', 300], ['status', 30]]) {
        if (b[k] !== undefined) fx[k] = str(b[k], max);
      }
      if (b.overs !== undefined) fx.overs = num(b.overs, fx.overs || 4, 1, 50);
      await save(next, 'fixture_updated', fx.matchNo + ': ' + fx.teamA + ' vs ' + fx.teamB, b.reason);
      res.json({ ok: true, fixture: fx, fixtures: next.fixtures });
    }));

    app.delete('/api/admin/score/fixtures/:id', requireAdmin, adminRoute(async (req, res) => {
      const next = cloneHub();
      const idx = next.fixtures.findIndex(f => f.id === req.params.id);
      if (idx < 0) return res.status(404).json({ error: 'Fixture not found' });
      const removed = next.fixtures.splice(idx, 1)[0];
      await save(next, 'fixture_deleted', removed.teamA + ' vs ' + removed.teamB, req.body && req.body.reason);
      res.json({ ok: true, fixtures: next.fixtures });
    }));

    // Announcements CRUD
    app.post('/api/admin/score/announcements', requireAdmin, adminRoute(async (req, res) => {
      const b = req.body || {};
      const title = str(b.title, 120), body = str(b.body, 800);
      if (!title && !body) return res.status(400).json({ error: 'Title or message required' });
      const next = cloneHub();
      const item = { id: uid(), title: title || 'Notice', body, pinned: !!b.pinned, created: new Date().toISOString() };
      next.announcements.unshift(item);
      await save(next, 'announcement_added', item.title, '');
      res.json({ ok: true, announcement: item, announcements: next.announcements });
    }));

    app.delete('/api/admin/score/announcements/:id', requireAdmin, adminRoute(async (req, res) => {
      const next = cloneHub();
      const idx = next.announcements.findIndex(a => a.id === req.params.id);
      if (idx < 0) return res.status(404).json({ error: 'Announcement not found' });
      const removed = next.announcements.splice(idx, 1)[0];
      await save(next, 'announcement_deleted', removed.title, '');
      res.json({ ok: true, announcements: next.announcements });
    }));

    // Sponsors CRUD
    app.post('/api/admin/score/sponsors', requireAdmin, adminRoute(async (req, res) => {
      const b = req.body || {};
      const name = str(b.name, 100);
      if (!name) return res.status(400).json({ error: 'Sponsor name required' });
      const next = cloneHub();
      const item = {
        id: uid(), name, category: str(b.category, 50) || 'Partner',
        description: str(b.description, 240), url: str(b.url, 300), active: b.active !== false
      };
      next.sponsors.push(item);
      await save(next, 'sponsor_added', name, '');
      res.json({ ok: true, sponsor: item, sponsors: next.sponsors });
    }));

    app.delete('/api/admin/score/sponsors/:id', requireAdmin, adminRoute(async (req, res) => {
      const next = cloneHub();
      const idx = next.sponsors.findIndex(s => s.id === req.params.id);
      if (idx < 0) return res.status(404).json({ error: 'Sponsor not found' });
      const removed = next.sponsors.splice(idx, 1)[0];
      await save(next, 'sponsor_deleted', removed.name, '');
      res.json({ ok: true, sponsors: next.sponsors });
    }));

    // Media / Videos CRUD
    app.post('/api/admin/score/media', requireAdmin, adminRoute(async (req, res) => {
      const b = req.body || {};
      const title = str(b.title, 120), url = str(b.url, 300);
      if (!title || !url) return res.status(400).json({ error: 'Title and URL required' });
      const next = cloneHub();
      const item = {
        id: uid(), title, url, kind: str(b.kind, 30) || 'video',
        youtubeId: E.extractYouTubeId(url), created: new Date().toISOString()
      };
      next.media.push(item);
      await save(next, 'media_added', title, '');
      res.json({ ok: true, mediaItem: item, media: next.media });
    }));

    app.delete('/api/admin/score/media/:id', requireAdmin, adminRoute(async (req, res) => {
      const next = cloneHub();
      const idx = next.media.findIndex(m => m.id === req.params.id);
      if (idx < 0) return res.status(404).json({ error: 'Media not found' });
      const removed = next.media.splice(idx, 1)[0];
      await save(next, 'media_deleted', removed.title, '');
      res.json({ ok: true, media: next.media });
    }));
  }

  return { load, mount, recordAudit, linkFixtureToMatch, getHub: () => hub };
}

module.exports = { createScoreHub };
