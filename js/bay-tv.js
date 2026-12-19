/* ---------- Bay Area TV ---------- */
// Broadcasts with their market ("national" / "home" / "away"), from schedule, scoreboard or summary shapes.
function bcList(c){
  const out = [];
  for (const b of c.broadcasts || []) {
    const market = String((typeof b.market === 'string' ? b.market : b.market?.type) || '').toLowerCase();
    const names = b.media?.shortName ? [b.media.shortName] : (Array.isArray(b.names) ? b.names : []);
    for (const n of names) if (n) out.push({ name:String(n).trim(), market });
  }
  return out;
}
const BAY = {
  ota: { ABC:'KGO 7', CBS:'KPIX 5', NBC:'KNTV 11', FOX:'KTVU 2' },
  // Bay Area teams: when one is the opponent, its own broadcast airs here.
  teams: { nba:{ GS:'NBC Sports Bay Area' }, mlb:{ SF:'NBC Sports Bay Area', ATH:'NBC Sports California', OAK:'NBC Sports California' }, nfl:{ SF:'' }, wnba:{ GS:'KPIX+' }, 'college-football':{ STAN:'' }, nhl:{ SJ:'NBC Sports Bay Area' }, 'usa.1':{ SJ:'Apple TV' }, 'usa.nwsl':{ BAY:'' } },
  cable: /^(ESPN|ESPN2|ESPNU|ESPNEWS|ABC\/ESPN|TNT|TBS|truTV|FS1|FS2|NFL Net(work)?|NFLN|NBA TV|ACC Network|ACCN|SEC Network|SECN|Big Ten Network|BTN|CBS Sports Network|CBSSN|ESPNU|CNBC|E!|SYFY|ION|MLB Net(work)?|MLBN|NHL Net(work)?|NHLN|NBCSN|USA Net(work)?)$/i,
  stream: /prime|peacock|netflix|apple tv|espn\+|espn unl|youtube|^max$|paramount|nbc sports app|amazon|nwsl\+|victory\+|roku/i,
  packages: /mlb\.tv|league pass|sunday ticket|nfl\+/i,      // out-of-market packages, not Bay Area TV
  alias: { 'NBC Sports BA':'NBC Sports Bay Area', 'NBCS-BA':'NBC Sports Bay Area', 'NBCS-CA':'NBC Sports California' }, // ESPN's short names
  outOfMarket: { nba:'NBA League Pass', wnba:'WNBA League Pass', mlb:'MLB.TV', nfl:'NFL Sunday Ticket', 'college-football':'ESPN+', nhl:'ESPN+', 'usa.1':'Apple TV', 'usa.nwsl':'NWSL+' },
  /* Each league's TV rules:
     package:  more of its out-of-market package (NHL games listed nationally on ESPN+ are blacked out in the home
               teams' markets, not national TV)
     skip:     channels that aren't in the US (the PWHL's Canadian broadcasters)
     allNational: every game is on a national channel or stream, whatever market ESPN lists (NWSL)
     nationalStreams: these stream every game nationally, whatever market ESPN lists (MLS on Apple TV)
     regional(network, et): an over-the-air network's game may be regional (the NFL's Sunday-afternoon CBS and FOX, MLB on FOX)
     sameSlot: { team, path } the Bay Area's own team on the same network at the same time takes the slot (the 49ers)
     localTv:  the Bay Area team's local broadcast when ESPN lists none ("Local TV": NFL preseason and local games)
     listings: what to say when ESPN lists nothing (the PWHL) */
  rules: {
    nhl:{ package:/^espn\s?\+$/i },
    pwhl:{ skip:/^(?:cbc|tsn|rds|sportsnet)\b|(?:\(ca\)|canada)$/i, listings:'Check PWHL listings' },
    'usa.1':{ nationalStreams:/apple tv/i },
    'usa.nwsl':{ allNational:true, nationalStreams:/apple tv/i },
    nfl:{ regional:(key, et) => (key === 'CBS' || key === 'FOX') && et.weekday === 'Sun' && Number(et.hour) < 19, sameSlot:{ team:'SF', path:'football/nfl' }, localTv:'Local TV' },
    mlb:{ regional:key => key === 'FOX' },
  },
};
const bayRules = league => BAY.rules[league] || {};
const isPackage = (league, name) => BAY.packages.test(name) || !!bayRules(league).package?.test(name);
function etParts(d){
  const parts = new Intl.DateTimeFormat('en-US', { timeZone:'America/New_York', weekday:'short', hour:'numeric', hourCycle:'h23', year:'numeric', month:'2-digit', day:'2-digit' }).formatToParts(d);
  return Object.fromEntries(parts.map(p => [p.type, p.value]));
}
function bayArea(league, date, bcs, home, away){
  const teams = BAY.teams[league] || {};
  const baySide = home && home.abbr in teams ? 'home' : away && away.abbr in teams ? 'away' : null;
  const bayTeam = baySide === 'home' ? home : baySide === 'away' ? away : null;
  const opts = [], R = bayRules(league);
  for (const b of bcs) {
    if (isPackage(league, b.name)) continue;
    if (R.skip?.test(b.name)) continue;
    const key = b.name.toUpperCase();
    // Every MLS match streams on Apple TV, whatever market ESPN lists. Every NWSL match is on a national channel or stream, and ESPN often lists no market.
    if (b.market === 'national' || R.allNational || R.nationalStreams?.test(b.name)) {
      if (BAY.ota[key]) {
        const et = etParts(date);
        const regional = !!R.regional?.(key, et);
        if (regional && !baySide) opts.push({ lvl:1, label:`Maybe · ${key} regional`, net:key, regional:true,
          why:`${key}'s Sunday-afternoon games are regional. ${BAY.ota[key]} airs it only if the Bay Area is in this game's coverage map.` });
        else opts.push({ lvl:2, label:`${BAY.ota[key]} · ${key}`, why:'Free over-the-air TV in the Bay Area.' });
      } else if (BAY.stream.test(b.name)) opts.push({ lvl:2, label:b.name, why:'Streams nationally, including the Bay Area.' });
      else if (BAY.cable.test(b.name)) opts.push({ lvl:2, label:b.name, why:'National cable channel, available in the Bay Area.' });
      else opts.push({ lvl:1, label:`Maybe · ${b.name}`, why:`Listed nationally on ${b.name}, which I don't recognize as a Bay Area channel.` });
    } else if (baySide && b.market === baySide) {
      opts.push({ lvl:2, label:BAY.alias[b.name] || b.name, why:`The ${bayTeam.short} broadcast airs in the Bay Area.` });
    }
  }
  if (baySide && !opts.some(o => o.lvl === 2)) {
    const ch = teams[bayTeam.abbr] || R.localTv || '';
    if (ch) opts.push({ lvl:2, label:ch, why:`The ${bayTeam.short} broadcast airs in the Bay Area.` });
  }
  if (opts.length) return opts.sort((a, b) => b.lvl - a.lvl)[0];
  if (R.listings) return { lvl:1, label:R.listings };
  if (!bcs.some(b => !isPackage(league, b.name))) return null; // TV not announced yet
  return { lvl:0, label:'Not on Bay Area TV', sub:BAY.outOfMarket[league],
    why:`Only on ${[home, away].some(x => x && TEAMS.some(t => t.league === league && t.abbr.toUpperCase() === String(x.abbr || '').toUpperCase())) ? VIEW.local : 'the teams\' local'} channels. Out of market, you can stream it on ${BAY.outOfMarket[league]}.` };
}
// For a regional NFL game: if the 49ers are on the same network at the same time, Bay Area TV shows the 49ers.
const sfCache = {};
async function refineBay(games){
  if (!showBayTV) return false;
  let changed = false;
  const jobs = games.filter(g => g.bay?.regional && bayRules(g.league).sameSlot).map(async g => {
    const { team, path } = bayRules(g.league).sameSlot, et = etParts(g.date), ymd = `${et.year}${et.month}${et.day}`;
    const scoreboard = sfCache[ymd] ||= getJSON(`${API}/${path}/scoreboard?dates=${ymd}`);
    try {
      const sb = await scoreboard;
      const sf = (sb.events || []).find(e => (e.competitions?.[0]?.competitors || []).some(x => x.team?.abbreviation === team));
      if (!sf || sf.id === g.id) return;
      const sameTime = new Date(sf.date).getTime() === g.date.getTime();
      const sameNet = bcList(sf.competitions[0]).some(b => b.name.toUpperCase() === g.bay.net);
      if (sameTime && sameNet) {
        g.bay = { lvl:0, label:'Not on Bay Area TV', sub:`${BAY.ota[g.bay.net]} has the 49ers`,
          why:`${BAY.ota[g.bay.net]} is showing the 49ers in the same time slot. Stream it on NFL Sunday Ticket.` };
        changed = true;
      }
    } catch { if (sfCache[ymd] === scoreboard) delete sfCache[ymd]; }
  });
  await Promise.all(jobs);
  return changed;
}
const TV_ICON = `<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="3.5" width="13" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5.5 14.5h5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;
const TV_OFF = `<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="3.5" width="13" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M2 2l12 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;
function bayPill(bay){
  if (!showBayTV) return '';
  if (!bay) return `<span class="bay none">${TV_ICON}Bay Area TV: not announced</span>`;
  const cls = ['no', 'maybe', 'yes'][bay.lvl];
  const text = bay.lvl === 2 ? `Bay Area TV: ${bay.label}` : bay.lvl === 1 ? `Bay Area TV: ${bay.label}` : `${bay.label}${bay.sub ? ' · ' + bay.sub : ''}`;
  return `<span class="bay ${cls}" title="${esc(bay.why || '')}">${bay.lvl ? TV_ICON : TV_OFF}${esc(text)}</span>`;
}
