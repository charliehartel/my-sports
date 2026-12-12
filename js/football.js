/* ---------- Football game model ----------
   One plain-data shape for NFL and college football summaries.

   FootballGame {
     teams:[{ id, side, abbr, name, score }],   away first, numeric scores or null
     status:{ state, period, overtime, clock, label },
     plays:[FootballPlay],                    in game order, unique by ID where available
     drives:[{ id, teamId, current, result, label, yards, playCount, duration, start, end, playIds }],
     scoringPlays:[FootballPlay],             also includes scores listed only in the scoring summary
     situation:BallState|null                 live only, when the feed gives a usable position
   }
   FootballPlay {
     id, sequence, driveId, period, clock, label, text, yards, penalty,
     start:BallState|null, end:BallState|null, possessionTeamId,
     scoring, scoringKind, scoringTeamId, score:{ away, home }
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

function footballBallState(raw, teamId = footballId(raw?.team?.id), yardsToGoal = raw?.yardsToEndzone){
  if (!raw) return null;
  const downDistanceText = raw.downDistanceText || '';
  return {
    teamId,
    spot:raw.possessionText || downDistanceText.match(/\s+at\s+(.+)$/i)?.[1] || '',
    yardsToGoal:footballInteger(yardsToGoal, 0, 100),
    down:footballInteger(raw.down, 1, 4), distance:footballInteger(raw.distance, 0, 100),
    downDistanceText, shortDownDistanceText:raw.shortDownDistanceText || '',
  };
}

function footballPlay(raw, drive, scoringSummary){
  const start = footballBallState(raw.start), end = footballBallState(raw.end);
  const possessionTeamId = start?.teamId ?? footballId(drive?.team?.id);
  const scoring = !!(raw.scoringPlay || scoringSummary);
  return {
    id:footballId(raw.id), sequence:footballInteger(raw.sequenceNumber, 0), driveId:footballId(drive?.id),
    period:periodNumber(raw.period?.number), clock:footballClock(raw.clock?.displayValue),
    label:raw.type?.text || '', text:raw.text || '', yards:footballInteger(raw.statYardage),
    penalty:!!raw.isPenalty,
    start, end, possessionTeamId, scoring,
    scoringKind:scoring ? raw.scoringType?.name || scoringSummary?.scoringType?.name || null : null,
    // The scoring summary can name the defense even when the play was logged as a penalty or turnover.
    scoringTeamId:scoring ? footballId(scoringSummary?.team?.id ?? raw.team?.id) ?? end?.teamId ?? null : null,
    score:{ away:footballScore(raw.awayScore ?? scoringSummary?.awayScore), home:footballScore(raw.homeScore ?? scoringSummary?.homeScore) },
  };
}

const footballDriveSpot = raw => raw ? {
  period:periodNumber(raw.period?.number), clock:footballClock(raw.clock?.displayValue), spot:raw.text || '',
} : null;

const footballTimeout = p => /timeout|two[- ]minute warning/i.test(p?.label || '');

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
  if (usable(boardBall)) return boardBall;
  return usable(end) ? end : null;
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

  const scoresById = new Map();
  for (const p of summary?.scoringPlays || []) if (footballId(p.id) != null) scoresById.set(String(p.id), p);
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
    if (seen) return seen;
    const p = footballPlay(raw, drive, scoresById.get(id));
    plays.push(p);
    if (id != null) playsById.set(id, p);
    return p;
  }
  const drives = rawDrives.map((d, i) => {
    const playIds = (d.plays || []).map(p => addPlay(p, d).id);
    return {
      id:footballId(d.id), teamId:footballId(d.team?.id), current:i === currentIndex,
      result:d.result || null, label:d.displayResult || d.shortDisplayResult || '', yards:footballInteger(d.yards),
      playCount:footballInteger(d.offensivePlays, 0), duration:footballClock(d.timeElapsed?.displayValue),
      start:footballDriveSpot(d.start), end:footballDriveSpot(d.end), playIds:[...new Set(playIds.filter(id => id != null))],
    };
  });
  if (!plays.length) for (const p of summary?.plays || []) addPlay(p);
  const scoringPlays = plays.filter(p => p.scoring);
  for (const [id, p] of scoresById) if (!playsById.has(id)) scoringPlays.push(footballPlay(p, null, p));
  const period = periodNumber(status?.period) ?? plays.findLast(p => p.period != null)?.period ?? null;
  const regulationPeriods = periodNumber(summary?.format?.regulation?.periods) ?? 4;
  const state = status?.type?.state ?? null;
  return {
    teams,
    status:{ state, period, overtime:period == null ? null : Math.max(0, period - regulationPeriods),
      clock:footballClock(status?.displayClock), label:status?.type?.shortDetail || status?.type?.detail || '' },
    drives, plays, scoringPlays,
    situation:footballLiveSituation(state, plays, boardSituation ?? comp?.situation),
  };
}
