/* ---------- Football game model ----------
   One plain-data shape for NFL and college football summaries.

   FootballGame {
     teams:[{ id, side, abbr, name, score }],   away first, numeric scores or null
     status:{ state, period, overtime, clock, label, breakKind },
     plays:[FootballPlay],                    in game order, unique by ID where available
     drives:[{ id, teamId, current, scored, result, label, description, yards, playCount, duration, start, end, plays, playIds }],
     scoringPlays:[FootballPlay],             scoring ledger in provider order, or scores from the play log
     situation:BallState|null,                live only, when the feed gives a usable position
     timeouts:{ away, home }, lastPlayText
   }
   FootballPlay {
     id, sequence, driveId, period, clock, label, text, yards, penalty, wallclockMs,
     stoppage:{ kind:'timeout'|'warning'|'period-end', callerAbbr, seconds }|null,
     start:BallState|null, end:BallState|null, possessionTeamId,
     scoring, scoringKind, scoringLabel, scoringTeamId, score:{ away, home }
   }
   BallState {
     teamId, spot, yardsToGoal, down, distance, downDistanceText, shortDownDistanceText
   }
   Drive start/end are { period, clock, spot }. A drive's yard line uses different coordinates
   from a play's yardsToGoal, so the drive only supplies the display spot here.
*/

function footballInteger(value, min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER){
  const n = typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value;
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : null;
}
const footballId = value => value == null || value === '' ? null : String(value);
const footballClock = value => typeof value === 'string' && /^\d+:[0-5]\d$/.test(value) ? value : null;
const footballScore = value => footballInteger(scoreOf(value), 0);

function footballStoppage(type, text){
  const label = type?.text || '';
  if (String(type?.id) === '75' || /^two[- ]minute (?:warning|timeout)$/i.test(label))
    return { kind:'warning', callerAbbr:null, seconds:null };
  if (PERIOD_END_PLAY.test(label)) return { kind:'period-end', callerAbbr:null, seconds:null };
  // A review's description can mention a charged timeout without being a timeout play.
  if (!/\btimeout\b/i.test(label) || /^end of\b/i.test(label)) return null;
  const neutral = /\b(?:official|referee|tv|media|commercial|injury)\b/i.test(`${label} ${text}`);
  const callerAbbr = neutral ? null : text.match(/\btimeout #\d+ by (\w+)\b/i)?.[1]?.toUpperCase() ?? null;
  const short = /\b30[\s-]*(?:seconds?|secs?)\b/i.test(label) || /\b30[\s-]*(?:seconds?|secs?)\s+timeout\b/i.test(text);
  return { kind:'timeout', callerAbbr, seconds:short ? 30 : null };
}

function footballBallState(raw, teamId = footballId(raw?.team?.id), yardsToGoal = raw?.yardsToEndzone){
  if (!raw) return null;
  const downDistanceText = raw.downDistanceText || '';
  return {
    teamId,
    spot:downDistanceText.match(/\s+at\s+(.+)$/i)?.[1] || raw.possessionText || '',
    yardsToGoal:footballInteger(yardsToGoal, 0, 100),
    down:footballInteger(raw.down, 1, 4), distance:footballInteger(raw.distance, 0, 100),
    downDistanceText, shortDownDistanceText:raw.shortDownDistanceText || '',
  };
}

function footballPlay(raw = {}, drive, scoringSummary){
  const start = footballBallState(raw.start), end = footballBallState(raw.end);
  const possessionTeamId = start?.teamId ?? footballId(drive?.team?.id ?? (!scoringSummary && !raw.scoringPlay ? raw.team?.id : null));
  const scoring = !!(raw.scoringPlay || scoringSummary);
  const scoringType = scoringSummary?.scoringType ?? raw.scoringType;
  const text = raw.text || '', wallclockMs = Date.parse(raw.wallclock);
  return {
    id:footballId(raw.id), sequence:footballInteger(raw.sequenceNumber, 0), driveId:footballId(drive?.id),
    period:periodNumber(raw.period?.number), clock:footballClock(raw.clock?.displayValue),
    label:raw.type?.text || '', text, yards:footballInteger(raw.statYardage),
    penalty:!!raw.isPenalty,
    stoppage:footballStoppage(raw.type, text), wallclockMs:Number.isFinite(wallclockMs) ? wallclockMs : null,
    start, end, possessionTeamId, scoring,
    scoringKind:scoring ? scoringType?.name || null : null,
    scoringLabel:scoring ? scoringType?.abbreviation || scoringType?.displayName || '' : '',
    // The scoring summary can name the defense even when the play was logged as a penalty or turnover.
    scoringTeamId:scoring ? footballId(scoringSummary?.team?.id ?? raw.team?.id) ?? end?.teamId ?? null : null,
    score:{ away:footballScore(raw.awayScore ?? scoringSummary?.awayScore), home:footballScore(raw.homeScore ?? scoringSummary?.homeScore) },
  };
}

const footballDriveSpot = raw => raw ? {
  period:periodNumber(raw.period?.number), clock:footballClock(raw.clock?.displayValue), spot:raw.text || '',
} : null;

const footballTimeout = p => p?.stoppage?.kind === 'timeout' || p?.stoppage?.kind === 'warning';

function footballTimeoutPosition(start, end){
  if (!start || (start.teamId && end?.teamId && start.teamId !== end.teamId)) return end;
  if (!end) return start;
  const sameDown = end.down == null || end.down === start.down;
  const distance = end.down == null ? start.distance ?? end.distance : end.distance;
  return {
    teamId:end.teamId ?? start.teamId, spot:end.spot || start.spot, yardsToGoal:end.yardsToGoal ?? start.yardsToGoal,
    down:end.down ?? start.down, distance:distance ?? (sameDown ? start.distance : null),
    downDistanceText:end.downDistanceText || (sameDown ? start.downDistanceText : ''),
    shortDownDistanceText:end.shortDownDistanceText || (sameDown ? start.shortDownDistanceText : ''),
  };
}

function footballLiveSituation(state, plays, board){
  if (state !== 'in') return null;
  const last = plays.at(-1);
  // An official timeout or quarter break can follow a touchdown before the next kickoff.
  const action = plays.findLast(p => p.scoring || (!footballTimeout(p) && !/^End Period$/i.test(p.label)));
  const label = action?.label || '';
  if (action?.scoring || /^(?:End of (?:Half|Regulation|Game)|Coin Toss)$/i.test(label)
      || /extra point|two-point|conversion|^PAT\b/i.test(label)) return null;
  // The timeout's end can have the correct yard line while only its start names the upcoming down.
  const end = footballTimeout(last) ? footballTimeoutPosition(last.start, last.end) : last?.end;
  const boardTeam = footballId(board?.possession), boardPlayId = footballId(board?.lastPlay?.id);
  const from = action?.possessionTeamId, to = action?.end?.teamId;
  const afterChange = from && to && from !== to;
  // The scoreboard can trail the summary, especially after a change of possession at the same score.
  const boardBall = boardTeam && (!boardPlayId || !last?.id || boardPlayId === last.id) && (!afterChange || boardTeam === to)
    ? footballBallState(board, boardTeam, board.yardLine) : null;
  const usable = ball => ball?.teamId && (ball.spot || ball.yardsToGoal != null);
  if (usable(boardBall)) {
    // A partial scoreboard can borrow the down from the summary when both describe the same ball spot.
    const sameSpot = boardBall.spot && end?.spot ? boardBall.spot === end.spot
      : boardBall.yardsToGoal != null && boardBall.yardsToGoal === end?.yardsToGoal;
    return boardBall.teamId === end?.teamId && sameSpot ? footballTimeoutPosition(end, boardBall) : boardBall;
  }
  return usable(end) ? end : null;
}

function footballLiveData(state, plays, board){
  return {
    situation:footballLiveSituation(state, plays, board),
    timeouts:{ away:footballInteger(board?.awayTimeouts, 0), home:footballInteger(board?.homeTimeouts, 0) },
    lastPlayText:plays.at(-1)?.text || board?.lastPlay?.text || '',
  };
}

// Board situation is optional. Callers with a scoreboard response should pass the situation only
// after checking the game's period and score, as the two feeds can advance independently.
function footballFromEspn(summary, boardSituation){
  const comp = summary?.header?.competitions?.[0];
  const status = comp?.status;
  const teams = ['away', 'home'].flatMap(side => {
    const c = comp?.competitors?.find(x => x.homeAway === side);
    const id = footballId(c?.team?.id ?? c?.id);
    return id == null ? [] : [{ id, side, abbr:c.team?.abbreviation || '', name:c.team?.displayName || '', score:footballScore(c.score) }];
  });

  const scoresById = new Map(), scoringFeed = [];
  for (const p of summary?.scoringPlays || []) {
    const id = footballId(p.id);
    if (id != null) {
      if (scoresById.has(id)) continue;
      scoresById.set(id, p);
    }
    scoringFeed.push(p);
  }
  const rawDrives = [...(summary?.drives?.previous || [])];
  const current = summary?.drives?.current;
  let currentIndex = -1;
  if (current) {
    // ESPN can send the active drive in both lists, with more plays in the current snapshot.
    const id = footballId(current.id);
    const i = id == null ? -1 : rawDrives.findIndex(d => footballId(d.id) === id);
    currentIndex = i < 0 ? rawDrives.length : i;
    if (i < 0) rawDrives.push(current);
    else {
      const previous = rawDrives[i];
      const plays = new Map();
      for (const p of [...(previous.plays || []), ...(current.plays || [])]) {
        const key = footballId(p.id) ?? p;
        plays.set(key, { ...plays.get(key), ...p });
      }
      const merged = [...plays.values()];
      // A correction can insert a play between two already in the previous snapshot.
      if (merged.every(p => footballInteger(p.sequenceNumber, 0) != null)) {
        merged.sort((a, b) => Number(a.sequenceNumber) - Number(b.sequenceNumber));
      }
      rawDrives[i] = { ...previous, ...current, plays:merged };
    }
  }

  const plays = [], playsById = new Map();
  function addPlay(raw, drive){
    const id = footballId(raw.id), seen = playsById.get(id);
    if (seen) return null;
    const p = footballPlay(raw, drive, scoresById.get(id));
    plays.push(p);
    if (id != null) playsById.set(id, p);
    return p;
  }
  const drives = rawDrives.map((d, i) => {
    const drivePlays = (d.plays || []).map(p => addPlay(p, d)).filter(Boolean);
    return {
      id:footballId(d.id), teamId:footballId(d.team?.id), current:i === currentIndex,
      result:d.result || null, label:d.displayResult || d.shortDisplayResult || '', yards:footballInteger(d.yards),
      scored:!!d.isScore || drivePlays.some(p => p.scoring), description:d.description || '',
      playCount:footballInteger(d.offensivePlays, 0), duration:footballClock(d.timeElapsed?.displayValue),
      start:footballDriveSpot(d.start), end:footballDriveSpot(d.end), plays:drivePlays, playIds:drivePlays.map(p => p.id).filter(id => id != null),
    };
  });
  if (!plays.length) for (const p of summary?.plays || []) addPlay(p);
  // ESPN's scoring ledger can carry corrected running scores and scores absent from the drive log.
  const scoringPlays = scoringFeed.length ? scoringFeed.map(raw => {
    const listed = footballPlay(raw, null, raw), logged = playsById.get(listed.id);
    return logged ? { ...logged, text:listed.text || logged.text, period:listed.period ?? logged.period, clock:listed.clock ?? logged.clock,
      score:{ away:listed.score.away ?? logged.score.away, home:listed.score.home ?? logged.score.home } } : listed;
  }) : plays.filter(p => p.scoring);
  const period = periodNumber(status?.period) ?? plays.findLast(p => p.period != null)?.period ?? null;
  const regulationPeriods = periodNumber(summary?.format?.regulation?.periods) ?? 4;
  const state = status?.type?.state ?? null;
  const breakKind = status?.type?.name === 'STATUS_HALFTIME' ? 'halftime' : endedNumberedPeriod(status?.type) ? 'period-end' : null;
  return {
    teams,
    status:{ state, period, overtime:period == null ? null : Math.max(0, period - regulationPeriods),
      clock:footballClock(status?.displayClock), label:status?.type?.shortDetail || status?.type?.detail || '', breakKind },
    drives, plays, scoringPlays,
    ...footballLiveData(state, plays, boardSituation ?? comp?.situation),
  };
}

// A second charged NFL timeout by the other team during the same dead ball is 30 seconds.
function footballConsecutiveTimeout(last, previous){
  return last.label === 'Timeout' && previous?.label === 'Timeout'
    && last.id != null && previous.id != null && last.id !== previous.id
    && last.period != null && last.period === previous.period && last.clock && last.clock === previous.clock
    && last.stoppage.callerAbbr && previous.stoppage?.callerAbbr && last.stoppage.callerAbbr !== previous.stoppage.callerAbbr;
}

function footballBreak(model, league, lengths){
  const { status, plays, teams } = model;
  const last = plays.at(-1), period = status.period;
  const currentPeriod = last?.period == null || period == null || last.period === period;
  const stop = { period, playId:last?.id, wallclockMs:currentPeriod ? last?.wallclockMs : null,
    periodEnd:currentPeriod && last?.stoppage?.kind === 'period-end' };
  if (status.breakKind === 'halftime') return { ...stop, kind:'Halftime', secs:lengths.half };
  if (status.breakKind === 'period-end') return { ...stop, kind:'Break', secs:lengths.period };
  if (!last || !currentPeriod) return null;

  if (last.stoppage?.kind === 'warning') return { ...stop, kind:'Two-minute warning', secs:lengths.twoMin };
  // While the warning is missing from the feed, the preceding snap can imply it. Its timestamp is too early.
  if ((period === 2 || period === 4) && last.period === period && status.clock === '2:00' && last.clock) {
    const [minutes, seconds] = last.clock.split(':').map(Number);
    if (minutes * 60 + seconds > 120) return { ...stop, wallclockMs:null, kind:'Two-minute warning', secs:lengths.twoMin };
  }

  if (last.stoppage?.kind !== 'timeout') return null;
  const caller = teams.find(t => t.abbr.toUpperCase() === last.stoppage.callerAbbr);
  const short = league === 'nfl' && footballConsecutiveTimeout(last, plays.at(-2));
  return { ...stop, kind:caller ? `${caller.abbr} timeout` : 'Timeout', secs:last.stoppage.seconds ?? (short ? 30 : lengths.timeout) };
}

// Reuse the parsed play log across the tabs and scoreboard refreshes for this summary.
const footballModels = new WeakMap();
function footballGame(g){
  if (!g.s || fam(g.league) !== 'nfl') return null;
  let model = footballModels.get(g.s);
  if (!model) {
    model = footballFromEspn(g.s);
    footballModels.set(g.s, model);
  }
  const state = g.state ?? model.status.state;
  return g.sit || state !== model.status.state ? { ...model, ...footballLiveData(state, model.plays, g.sit) } : model;
}
// The Plays tab: drives, each with its plays (live: newest first, the current drive open)
function footballPlaysTab(g, live){
  const m = footballGame(g), drives = live ? [...m.drives].reverse() : m.drives;
  if (!drives.some(d => d.plays.length) && m.plays.length) {
    const plays = live ? [...m.plays].reverse() : m.plays;
    return `<div class="box"><ul class="plays">${plays.map(p => footballPlayRow(g, p)).join('')}</ul></div>`;
  }
  if (!drives.length) return `<div class="empty">No plays yet.</div>`;
  const opened = gameUi(g).open;
  return `<div>${drives.map((dr, i) => {
    const id = dr.id == null ? `d-index-${live ? drives.length - 1 - i : i}` : 'd' + dr.id;
    const open = opened.has(id) || (live && i === 0 && !opened.has('closed-' + id));
    const plays = live ? [...dr.plays].reverse() : dr.plays, team = g.byId(dr.teamId)?.team;
    // A drive that ended in my defense's takeaway: its header takes my team's color
    const pick = dr.scored ? null : plays.map(p => localTakeaway(g, p)).find(Boolean);
    return `<details class="drive ${dr.scored ? 'score' : ''}${pick ? ' pick-mine' : ''}" data-id="${esc(id)}" ${open ? 'open' : ''}${pick ? ` style="--pc:${teamTint(g, pick)}"` : ''}>
      <summary>${img(logoOf(team), 'logo', team?.abbreviation)}<div><div class="res">${esc(fbDriveResult(g, dr) || dr.label || dr.result || (dr.current ? 'In progress' : ''))}</div>
      <div class="ds">${esc([dr.description, dr.start?.spot && 'from ' + dr.start.spot].filter(Boolean).join(' · '))}</div></div><span class="small">${esc(footballQuarter(dr.plays[0]?.period ?? dr.start?.period))}</span></summary>
      <ul class="plays">${plays.map(p => footballPlayRow(g, p)).join('')}</ul></details>`;
  }).join('')}</div>`;
}
function footballScoringSummary(g){
  const { scoringPlays } = footballGame(g);
  if (!scoringPlays.length) return '';
  return scoringBox(g, scoringPlays.map(p => {
    const label = FB_SCORE[p.scoringKind] || p.scoringLabel;
    const tag = label ? `<span class="gstr">${esc(label)}</span>` : '';
    return `<li class="scoring"><span class="clk">${esc(footballPlayClock(p))}</span>${img(teamLogoById(g, p.scoringTeamId), '', '')}<span class="txt">${tag}${esc(p.text)}</span><span class="scr">${footballPlayScore(p)}</span></li>`;
  }).join(''));
}
