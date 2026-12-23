/* ---------- Baseball game model ----------
   What the game page knows about an MLB game, built from ESPN's summary once per reply. Feature code (play-by-play, the
   scoring summary, Gamecast's latest plays and diamond, the break clock, win probability's innings) reads this, not ESPN's
   plays. Plain data, no HTML.

   BaseballGame = { plays:[BaseballPlay] }   in ESPN's order: inning markers, at-bat starts and ends, pitches, results
   BaseballPlay = {
     id, kind,                 'pitch' | 'result' (an at-bat's outcome) | 'event' (a steal, a wild pitch…) | 'marker' (an
                               at-bat's or half-inning's start or end)
     label, type,              ESPN's type text ("Ground Out", "Play Result") and slug ("play-result")
     text, teamId, scoring,    teamId as ESPN gives it; scoring: runs scored on the play
     inning, half,             1, 2, …; 'top' | 'bottom' | 'mid' | 'end' (a half-inning's end markers)
     score:{ away, home },     the running score, as ESPN gives it (null when missing)
     outs, atBatId,
     pitch:{ result, pitchType, mph, x, y, balls, strikes } | null   pitches only; x, y in ESPN's strike-zone coordinates
     wallclockMs,
   }
   Pitches belong to their at-bat by atBatId; the result is the at-bat's 'result' play. */

const MLB_MARKER = /batterpitcher|inning/;
// One ESPN play
function baseballPlay(p){
  const type = p.type?.type || '', pitch = p.summaryType === 'P';
  const kind = pitch ? 'pitch' : type === 'play-result' ? 'result' : MLB_MARKER.test(type) ? 'marker' : 'event';
  const half = String(p.period?.type || '').toLowerCase();
  return {
    id:String(p.id), kind, label:p.type?.text || '', type, text:p.text || '', teamId:p.team?.id != null ? String(p.team.id) : null,
    scoring:!!p.scoringPlay, inning:periodNumber(p.period?.number) ?? null, half:half === 'bottom' ? 'bottom' : half === 'top' ? 'top' : half || null,
    score:{ away:p.awayScore ?? null, home:p.homeScore ?? null }, outs:p.outs ?? null, atBatId:p.atBatId != null ? String(p.atBatId) : null,
    pitch:pitch ? { result:p.type?.text || '', resultType:type, pitchType:p.pitchType?.text || '', mph:p.pitchVelocity ?? null,
      x:p.pitchCoordinate?.x ?? null, y:p.pitchCoordinate?.y ?? null, balls:p.resultCount?.balls ?? null, strikes:p.resultCount?.strikes ?? null } : null,
    wallclockMs:p.wallclock ? Date.parse(p.wallclock) : null,
  };
}
function baseballFromEspn(s){
  return { plays:(s?.plays || []).map(baseballPlay) };
}
// The model for a game page's game, built once per summary, and again if its plays are replaced or grow in place
const baseballModels = new WeakMap();
function baseballGame(g){
  if (!g?.s || g.league !== 'mlb') return null;
  const s = g.s, key = [s.plays, s.plays?.length];
  const hit = baseballModels.get(s);
  if (hit && hit.key.every((v, i) => v === key[i])) return hit.m;
  const m = baseballFromEspn(s);
  baseballModels.set(s, { key, m });
  return m;
}

// What a play-by-play list shows: results and events with text (pitches sit under their at-bat; markers are left out)
const baseballListed = p => (p.kind === 'result' || p.kind === 'event') && !!p.text;
// Runs: the at-bat's result, or a play between pitches (a steal of home, a wild pitch)
const baseballScoringPlays = m => (m?.plays || []).filter(p => p.scoring && p.kind !== 'pitch');
// "Top 3rd", "Bot 10th"; short: "T3", "B10"
const baseballHalf = (p, short) => short ? `${p.half === 'bottom' ? 'B' : 'T'}${p.inning ?? ''}` : `${p.half === 'bottom' ? 'Bot' : 'Top'} ${ordinal(p.inning || 0)}`;
const baseballPlayScore = p => `${esc(p.score.away ?? '')}–${esc(p.score.home ?? '')}`;
// A pitch for a list: "Ball · Sinker 95 mph"
const baseballPitchText = pi => `${esc(pi.result)}${pi.pitchType ? ` · ${esc(pi.pitchType)}` : ''}${pi.mph ? ` ${esc(pi.mph)} mph` : ''}`;
// A play row: Gamecast's latest plays
function baseballPlayRow(g, p, clk = baseballHalf(p, true)){
  const logo = isNeutralPlay(p.label, p.text, p.scoring) ? '' : teamLogoById(g, p.teamId ?? undefined);
  return playEntry(g, p.id, p.text, clk, baseballPlayScore(p), { scoring:p.scoring, logo, gk:null, banner:'' });
}
// The at-bat in progress: its pitches, the count and outs, and the last result. The scoreboard's situation, when there is
// one, has the count, outs, runners and matchup; the plays fill in the rest.
function baseballSituation(m, sit = {}){
  const plays = m?.plays || [], pitches = plays.filter(p => p.kind === 'pitch'), lastPitch = pitches.at(-1);
  const abId = sit.lastPlay?.atBatId != null ? String(sit.lastPlay.atBatId) : lastPitch?.atBatId;
  const startAB = plays.findLast(p => p.type === 'start-batterpitcher');
  const batter = sit.batter?.athlete?.displayName, pitcher = sit.pitcher?.athlete?.displayName;
  return {
    balls:sit.balls ?? lastPitch?.pitch.balls ?? 0, strikes:sit.strikes ?? lastPitch?.pitch.strikes ?? 0, outs:sit.outs ?? plays.at(-1)?.outs ?? 0,
    bases:[sit.onFirst, sit.onSecond, sit.onThird].map(Boolean),
    matchup:batter && pitcher ? `${batter} vs. ${pitcher}` : (startAB?.text || ''),
    pitches:pitches.filter(p => p.atBatId === abId).map(p => p.pitch),
    lastResult:plays.findLast(p => p.kind === 'result') || null,
  };
}
// Between innings, from the status ("Mid 3rd", "End 7th"); the last play dates its start
function baseballBreak(g, m, L){
  if (!L.inning || endOfPeriod(g) || !/^(mid|middle|end)\b/i.test(g.st.shortDetail || '')) return null;
  const period = g.comp.status?.period || 0, last = m?.plays.at(-1);
  return { kind:'Between innings', secs:L.inning, period, playId:last?.id, wallclockMs:last?.wallclockMs ?? null,
    periodEnd:PERIOD_END_PLAY.test(last?.label || '') && (!last?.inning || !period || last.inning === Number(period)) };
}
// The Plays tab, from the model: grouped by half-inning, each at-bat expandable to its pitches
function baseballPlaysTab(g, live){
  const all = baseballGame(g)?.plays || [];
  if (!all.length) return `<div class="empty">No plays yet.</div>`;
  const pitchesByAB = {};
  all.forEach(p => { if (p.kind === 'pitch' && p.atBatId) (pitchesByAB[p.atBatId] ||= []).push(p.pitch); });
  const halves = [];
  all.filter(baseballListed).forEach(p => {
    const key = `${p.half}-${p.inning}`;
    let h = halves[halves.length - 1];
    if (!h || h.key !== key) halves.push(h = { key, label:`${p.half === 'bottom' ? 'Bottom' : 'Top'} ${ordinal(p.inning || 0)}`, items:[] });
    h.items.push(p);
  });
  if (live) { halves.reverse(); halves.forEach(h => h.items.reverse()); }
  const used = new Set();
  return `<div class="box">${halves.map(h => `<div class="half">${esc(h.label)}</div><ul class="plays">${h.items.map(p => {
    const pitches = p.kind === 'result' && p.atBatId && !used.has(p.atBatId) ? (used.add(p.atBatId), pitchesByAB[p.atBatId] || []) : [];
    const id = 'ab' + p.id;
    const body = pitches.length
      ? `<details class="ab" data-id="${esc(id)}" ${gameUi(g).open.has(id) ? 'open' : ''}><summary>${esc(p.text)} <span class="small">· ${pitches.length} pitch${pitches.length === 1 ? '' : 'es'}</span></summary>
         <ol class="pitchlist">${pitches.map(pi => `<li>${baseballPitchText(pi)}</li>`).join('')}</ol></details>`
      : esc(p.text);
    const logo = isNeutralPlay(p.label, p.text, p.scoring) ? '' : teamLogoById(g, p.teamId ?? undefined);
    return `<li class="${p.scoring ? 'scoring' : ''}"><span class="clk">${esc(p.outs != null ? p.outs + ' out' : '')}</span>${img(logo, '', '')}<span class="txt">${body}</span><span class="scr">${baseballPlayScore(p)}</span></li>`;
  }).join('')}</ul>`).join('')}</div>`;
}
// Baseball, from the model: each play that scored a run, once
function baseballScoringSummary(g){
  const seen = new Set(), list = baseballScoringPlays(baseballGame(g)).filter(p => !seen.has(p.id) && seen.add(p.id));
  if (!list.length) return '';
  return scoringBox(g, list.map(p => `<li class="scoring"><span class="clk">${esc(baseballHalf(p))}</span>${img(teamLogoById(g, p.teamId ?? undefined), '', '')}<span class="txt">${esc(p.text)}</span><span class="scr">${baseballPlayScore(p)}</span></li>`).join(''));
}
