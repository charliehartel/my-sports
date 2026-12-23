/* ---------- Soccer team stats ---------- */
// ESPN's site API has no soccer team or player stats, so this page uses the core API: season totals and team leaders.
const SOCCER_CORE = 'https://sports.core.api.espn.com/v2/sports/soccer/leagues';
const SOCCER_TILES = [['offensive','totalGoals','Goals'], ['defensive','goalsConceded','Goals against','goalKeeping'], ['offensive','totalShots','Shots'], ['offensive','shotsOnTarget','On target'],
  ['general','possessionPct','Possession'], ['offensive','passPct','Pass accuracy'], ['goalKeeping','cleanSheet','Clean sheets'], ['general','foulsCommitted','Fouls'],
  ['general','yellowCards','Yellow cards'], ['general','redCards','Red cards']];
const SOCCER_LEADERS = [['goals','Goals'], ['assists','Assists'], ['shotsOnTarget','Shots on target'], ['saves','Saves']];
async function loadSoccerStats(team, active){
  const year = team.statSeason || (await getJSON(`${API}/soccer/${team.league}/teams/${team.id}/statistics`)).season?.year;
  if (!year) throw new Error('season unavailable');
  const base = `${SOCCER_CORE}/${team.league}/seasons/${year}/types/1/teams/${team.id}`;
  const [st, ld] = await Promise.all([getJSON(`${base}/statistics`), getJSON(`${base}/leaders`).catch(() => null)]);
  const https = u => String(u || '').replace(/^http:/, 'https:');
  const cats = Object.fromEntries((ld?.categories || []).map(c => [c.name, (c.leaders || []).slice(0, 5)]));
  const refs = [...new Set(SOCCER_LEADERS.flatMap(([k]) => (cats[k] || []).map(l => https(l.athlete?.$ref)).filter(Boolean)))];
  const names = {};
  await runPool(refs, 6, async u => { const a = await getJSON(u); names[u] = a.shortName || a.displayName; });
  team.statCurrent ||= year;
  team.statSeason = year;
  team.soccer = {
    stats:Object.fromEntries((st.splits?.categories || []).map(c => [c.name, Object.fromEntries((c.stats || []).map(x => [x.name, x]))])),
    leaders:SOCCER_LEADERS.map(([k, label]) => ({ label, rows:(cats[k] || []).map(l => ({ name:names[https(l.athlete?.$ref)] || '', value:l.displayValue ?? l.value })).filter(r => r.name && Number(r.value) !== 0) })).filter(c => c.rows.length),
  };
}
function renderSoccerStats(team){
  const x = team.soccer;
  if (!x) return `<div class="empty">No team stats yet.</div>`;
  const val = (cat, name, alt) => x.stats[cat]?.[name] || (alt && x.stats[alt]?.[name]);
  const tiles = SOCCER_TILES.map(([cat, name, label, alt]) => {
    const s = val(cat, name, alt);
    if (!s) return '';
    const v = /pct$/i.test(name) ? `${Math.round(Number(s.value) * (Number(s.value) <= 1 ? 100 : 1))}%` : s.displayValue;
    return `<div class="tile" title="${esc(s.description || s.displayName || label)}"><div class="tv num">${esc(v)}</div><div class="tl">${esc(label)}</div></div>`;
  }).join('');
  const leaders = x.leaders.map(c => `<div><div class="grp-title">${esc(c.label)}</div><ul class="plays">${c.rows.map(r => `<li style="grid-template-columns:1fr auto"><span>${esc(r.name)}</span><span class="num">${esc(r.value)}</span></li>`).join('')}</ul></div>`).join('');
  return `<div class="toolbar">${seasonSelect(team.statCurrent, team.statSeason, team.league)}</div>
    <div class="box"><h3>Season totals <span class="sub">${esc(String(team.statSeason))} season</span></h3>${tiles ? `<div class="tiles">${tiles}</div>` : '<div class="empty">No team stats yet.</div>'}</div>
    ${leaders ? `<div class="box"><h3>Team leaders</h3><div class="two">${leaders}</div></div>` : ''}`;
}

/* ---------- Soccer game model ----------
   One shape for a soccer match's plays, built from ESPN's two feeds. Soccer features read the model, never ESPN's
   keyEvents or commentary. Plain data, no HTML.

   SoccerGame { plays:[SoccerPlay] }   in match order
   SoccerPlay {
     id, seq, period, clock, clockValue,  clock: ESPN's display ("53'", "45'+2'"); clockValue: seconds into the match
     teamId,                              the team on the play (a goal's: the team it counts for, an own goal's too)
     label, text,                         label: ESPN's play type ("Goal", "Yellow Card", "Foul", "Halftime"), for display
     scoring, ownGoal, key,               key: a moment worth a glance (goals, cards, subs, penalties, VAR, woodwork,
                                          kickoff and the halves' ends)
     scorer, assist,                      names, on goals (an own goal's scorer put it in his own net)
     wallclockMs                          when the play was logged, or null
   }

   ESPN's commentary is the full feed (shots, fouls, corners, offsides, cards, subs, goals); keyEvents has only the
   headline moments but is the authority on goals (scoringPlay, team id, scorer and assist) and adds kickoff, halftime and
   the second-half start, which the commentary leaves out. Commentary plays name their team without an id and share their
   ids with keyEvents. An id can repeat: a foul comes as "Foul by X." and "Y wins a free kick…" (joined into one row, the
   foul first), anything else as a corrected line (the later one wins). Before commentary arrives, keyEvents alone.
   Injury-delay markers are left out. */
const SOCCER_KEY = /card|substitution|penalty|\bvar\b|video|woodwork|kickoff|half|full time|end regular/i;
const soccerWall = v => { const t = Date.parse(v || ''); return Number.isFinite(t) ? t : null; };
// A goal's scorer from its text when ESPN names no participants: "Goal! … Name (Team) …", "Own Goal by Name, Team."
const soccerScorerFromText = text => (String(text).match(/^Own Goal by ([^,]+),/)?.[1] || String(text).match(/^Goal!.*?\.\s*([^(]+?)\s*\(/)?.[1] || '').trim();
function soccerFromEspn(s){
  s = s || {};
  const skip = type => /delay/i.test(type || '');
  const keyEvents = (s.keyEvents || []).filter(k => !skip(k.type?.text));
  const teams = (s.header?.competitions?.[0]?.competitors || []).map(c => c.team).filter(Boolean);
  const teamId = t => { const id = t?.id ?? teams.find(x => x.displayName === t?.displayName)?.id; return id == null ? null : String(id); };
  const play = (src, { text, clock = src.clock, key = null, seq = null }) => {
    const label = src.type?.text || '';
    const scoring = key ? !!key.scoringPlay : !!src.scoringPlay || /^goal\b|own goal/i.test(label);
    const ownGoal = /own goal/i.test(label);
    const names = ((key || src).participants || []).map(x => x.athlete?.displayName).filter(Boolean);
    return {
      id:String(src.id), seq, period:Number(src.period?.number) || null, clock:clock?.displayValue || '', clockValue:clock?.value ?? null,
      teamId:teamId(key?.team || src.team), label, text, scoring, ownGoal, key:scoring || SOCCER_KEY.test(label),
      scorer:scoring ? names[0] || soccerScorerFromText(text) || null : null, assist:scoring && !ownGoal ? names[1] || null : null,
      wallclockMs:soccerWall(src.wallclock) ?? soccerWall(key?.wallclock),
    };
  };
  const fromKey = k => play(k, { text:k.text || k.type?.text || '', key:k });
  const commentary = (s.commentary || []).filter(c => c.play && !skip(c.play.type?.text));
  if (!commentary.length) return { plays:keyEvents.map(fromKey) };
  const keyById = new Map(keyEvents.map(k => [String(k.id), k]));
  const plays = new Map();
  for (const c of commentary) {
    const p = c.play, key = keyById.get(String(p.id)), prev = plays.get(String(p.id));
    // the entry's own line: a repeated play carries one shared play.text, the entries each have theirs
    let text = c.text || p.text || p.type?.text || '';
    if (prev && /^foul$/i.test(p.type?.text || '') && prev.text !== text) text = /^foul by/i.test(text) ? `${text} ${prev.text}` : `${prev.text} ${text}`;
    const clock = { displayValue:p.clock?.displayValue || c.time?.displayValue || '', value:p.clock?.value ?? c.time?.value };
    plays.set(String(p.id), play({ ...p, wallclock:p.wallclock || key?.wallclock }, { text, clock, key, seq:c.sequence }));
  }
  // keyEvents the commentary hasn't got, by id: kickoff, halftime, second-half start, and anything commentary is behind on
  // (a second goal it hasn't caught up to). Not when commentary has the same kind of play in the same minute: that's
  // the same moment under another id.
  const minute = p => `${p.period?.number}|${String(p.clock?.displayValue || '').replace(/'.*/, '')}`;
  const seen = new Set(commentary.map(c => `${c.play.type?.text}|${minute(c.play)}`));
  for (const k of keyEvents) if (!plays.has(String(k.id)) && !seen.has(`${k.type?.text}|${minute(k)}`)) plays.set(String(k.id), fromKey(k));
  // In time order: by wall clock when both have one (stoppage time runs past the 45' mark), else period and clock
  return { plays:[...plays.values()].sort((a, b) => {
    const wa = a.wallclockMs, wb = b.wallclockMs;
    if (wa != null && wb != null && wa !== wb) return wa - wb;
    return (a.period || 0) - (b.period || 0) || (a.clockValue ?? 0) - (b.clockValue ?? 0) || (a.seq ?? 0) - (b.seq ?? 0);
  }) };
}
// The model for a game page's match, built once per summary, and again if its feeds are replaced or grow in place
const soccerModels = new WeakMap();
function soccerGame(g){
  if (!g?.s || !isSoccer(g.league)) return null;
  const s = g.s, key = [s.keyEvents, s.keyEvents?.length, s.commentary, s.commentary?.length, s.header];
  const hit = soccerModels.get(s);
  if (hit && hit.key.every((v, i) => v === key[i])) return hit.m;
  const m = soccerFromEspn(s);
  soccerModels.set(s, { key, m });
  return m;
}
const soccerClk = p => p.clock || '';
// Halftime, from the status; the last play dates its start
function soccerBreak(g, m, L){
  if (g.st.name !== 'STATUS_HALFTIME' || !L.half) return null;
  const period = g.comp.status?.period || 0, last = m?.plays.at(-1);
  return { kind:'Halftime', secs:L.half, period, playId:last?.id, wallclockMs:last?.wallclockMs ?? null,
    periodEnd:PERIOD_END_PLAY.test(last?.label || '') && (!last?.period || !period || last.period === period) };
}
// One play-by-play row: the team's logo (none for kickoff and the halves' ends), the goal light for my team's goals
function soccerPlayRow(g, p){
  const logo = isNeutralPlay(p.label, p.text, p.scoring) ? '' : teamLogoById(g, p.teamId ?? undefined);
  const gk = p.scoring ? teamGoalKind(g, p.teamId) : null;
  return playEntry(g, p.id, p.text, soccerClk(p), '', { scoring:p.scoring, logo, gk, banner:gk === 'mine' ? goalBanner(g, p.teamId) : '' });
}
// Lineups with each player's match stats, from the game rosters (soccer has no ESPN box score)
const SOCCER_COLS = [['G','G','Goals'], ['A','A','Assists'], ['SHOT','SH','Shots'], ['SOG','SOG','Shots on target'], ['FC','FC','Fouls committed'], ['FA','FS','Fouls suffered'], ['YC','YC','Yellow cards'], ['RC','RC','Red cards']];
const SOCCER_GK = [['SV','SV','Saves'], ['GA','GA','Goals against']];
function soccerBox(g){
  const rank = r => isMine(g.league, r.team?.id) ? 0 : String(r.team?.id) === String(g.away?.team?.id) ? 1 : 2; // my team first
  const rs = (g.s.rosters || []).filter(r => (r.roster || []).length).sort((a, b) => rank(a) - rank(b));
  if (!rs.length) return `<div class="empty">Lineups aren't available yet.</div>`;
  const statOf = (p, ab) => (p.stats || []).find(x => x.abbreviation === ab)?.displayValue ?? '';
  const played = p => p.starter || p.subbedIn;
  const name = p => playerLink(g.league, p.athlete?.id, esc(p.athlete?.shortName || p.athlete?.displayName));
  const table = (title, list, cols) => !list.length ? '' : `<div class="grp-title">${esc(title)}</div><div class="tablewrap"><table><thead><tr><th>Player</th>${cols.map(([, l, d]) => `<th title="${esc(d)}">${esc(l)}</th>`).join('')}</tr></thead>
    <tbody>${list.map(p => `<tr><td class="pl">${name(p)}<span class="pos">${esc(p.position?.abbreviation || '')}</span>${p.subbedIn ? '<span class="pos" title="Came on as a substitute">sub</span>' : ''}${p.subbedOut ? '<span class="pos" title="Substituted off">off</span>' : ''}</td>${cols.map(([ab]) => `<td>${esc(statOf(p, ab))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  return rs.map(r => {
    const on = (r.roster || []).filter(played), unused = (r.roster || []).filter(p => !played(p));
    const gk = on.filter(p => p.position?.abbreviation === 'G'), field = on.filter(p => p.position?.abbreviation !== 'G');
    return `<div class="box"><div class="teamhead">${teamLink(g.league, r.team, img(logoOf(r.team), 'logo', r.team?.abbreviation) + esc(r.team?.displayName))}${r.formation ? `<span class="small" style="margin-left:auto">${esc(r.formation)}</span>` : ''}</div>
      ${table('Outfield', field, SOCCER_COLS)}${table('Goalkeepers', gk, SOCCER_GK)}
      ${unused.length ? `<div class="note" style="margin:6px 0 0">Unused substitutes: ${unused.map(name).join(', ')}</div>` : ''}</div>`;
  }).join('');
}
// Team stats in a sensible order; ESPN gives pass accuracy as a 0–1 ratio
const SOCCER_TEAM = [['possessionPct','Possession','%'], ['totalShots','Shots'], ['shotsOnTarget','Shots on target'], ['wonCorners','Corners'], ['saves','Saves'],
  ['passPct','Pass accuracy','ratio'], ['accuratePasses','Accurate passes'], ['totalCrosses','Crosses'], ['effectiveTackles','Tackles won'], ['interceptions','Interceptions'],
  ['effectiveClearance','Clearances'], ['offsides','Offsides','low'], ['foulsCommitted','Fouls','low'], ['yellowCards','Yellow cards','low'], ['redCards','Red cards','low']];
function soccerTeamStats(g, a, h, vars){
  const val = (t, name, kind) => {
    const x = (t.statistics || []).find(z => z.name === name);
    if (!x) return null;
    return kind === 'ratio' ? `${Math.round(Number(x.displayValue) * 100)}%` : kind === '%' ? `${x.displayValue}%` : x.displayValue;
  };
  const rows = SOCCER_TEAM.map(([name, label, kind]) => {
    const av = val(a, name, kind), hv = val(h, name, kind);
    return av == null && hv == null ? '' : cmpRow(label, av ?? '', hv ?? '', { lowerBetter:kind === 'low' });
  }).join('');
  return rows ? `<div class="box">${cmpHead(g)}<div class="cmp" ${vars}>${rows}</div></div>` : '';
}
// The Plays tab: key events, or every commentary line
function soccerPlaysTab(g, live){
  const all = soccerGame(g)?.plays || [];
  if (!all.length) return `<div class="empty">No plays yet.</div>`;
  // Key events by default; All adds every shot, foul, corner and offside from ESPN's commentary
  const show = gameUi(g).soccerShow, shown = show === 'all' ? all : all.filter(p => p.key);
  const chips = all.some(p => !p.key) ? `<div class="pchips">${[['key', 'Key events'], ['all', 'All']].map(([k, label]) =>
    `<button class="chip" data-soccer-show="${k}" aria-pressed="${show === k}">${label}</button>`).join('')}</div>` : '';
  const list = live ? [...shown].reverse() : shown;
  return `<div class="box">${chips}${list.length ? `<ul class="plays">${list.map(p => soccerPlayRow(g, p)).join('')}</ul>`
    : '<div class="empty">No key events yet.</div>'}</div>`;
}
// Soccer, from the model: every goal, own goals included (the texts carry the score)
function soccerScoringSummary(g){
  const list = (soccerGame(g)?.plays || []).filter(p => p.scoring);
  if (!list.length) return '';
  return scoringBox(g, list.map(p => `<li class="scoring"><span class="clk">${esc(soccerClk(p))}</span>${img(teamLogoById(g, p.teamId ?? undefined), '', '')}<span class="txt">${esc(p.text)}</span><span class="scr"></span></li>`).join(''));
}
