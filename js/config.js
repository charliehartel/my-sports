/* ---------- Config: your teams ---------- */
// Each view is a set of teams. Cleveland is the default; open ?view=bayarea, ?view=chicago and so on (or the bayarea/ and chicago/ folders) for the others.
// news:true shows the news feed collected by scripts/news.mjs (its TEAMS list must include the view's team keys).
const VIEWS = {
  cleveland: { name:'Cleveland', local:'Cleveland-area', news:true, teams:[
    { key:'cavs',      label:'Cavaliers', league:'nba', sport:'basketball', abbr:'cle', id:'5', color:'var(--cavs)' },
    { key:'browns',    label:'Browns',    league:'nfl', sport:'football',   abbr:'cle', id:'5', color:'var(--browns)' },
    { key:'guardians', label:'Guardians', league:'mlb', sport:'baseball',   abbr:'cle', id:'5', color:'var(--guardians)' },
  ]},
  bayarea: { name:'Bay Area', local:'Bay Area', news:true, teams:[
    { key:'warriors',  label:'Warriors',  league:'nba', sport:'basketball', abbr:'gs',  id:'9',  color:'var(--warriors)' },
    { key:'niners',    label:'49ers',     league:'nfl', sport:'football',   abbr:'sf',  id:'25', color:'var(--niners)' },
    { key:'giants',    label:'Giants',    league:'mlb', sport:'baseball',   abbr:'sf',  id:'26', color:'var(--giants)' },
    { key:'sharks',    label:'Sharks',    league:'nhl', sport:'hockey',     abbr:'sj',  id:'18', color:'var(--sharks)' },
    { key:'sealions',  label:'Sea Lions', league:'pwhl', sport:'hockey',    abbr:'sj',  id:'135286', color:'var(--sealions)' },
    { key:'valkyries', label:'Valkyries', league:'wnba', sport:'basketball', abbr:'gs',  id:'129689', color:'var(--valkyries)' },
    { key:'stanford',  label:'Stanford',  league:'college-football', sport:'football', abbr:'stan', id:'24', color:'var(--stanford)' },
    { key:'earthquakes', label:'Earthquakes', league:'usa.1', sport:'soccer', abbr:'sj', id:'191', color:'var(--earthquakes)' },
  ]},
  chicago: { name:'Chicago', local:'Chicago', news:true, teams:[
    { key:'bulls',     label:'Bulls',     league:'nba', sport:'basketball', abbr:'chi', id:'4',  color:'var(--bulls)' },
    { key:'bears',     label:'Bears',     league:'nfl', sport:'football',   abbr:'chi', id:'3',  color:'var(--bears)' },
    { key:'whitesox',  label:'White Sox', league:'mlb', sport:'baseball',   abbr:'chw', id:'4',  color:'var(--whitesox)' },
    { key:'cubs',      label:'Cubs',      league:'mlb', sport:'baseball',   abbr:'chc', id:'16', color:'var(--cubs)' },
    { key:'blackhawks', label:'Blackhawks', league:'nhl', sport:'hockey',   abbr:'chi', id:'4',  color:'var(--blackhawks)' },
    { key:'fire',      label:'Fire',      league:'usa.1', sport:'soccer',   abbr:'chi', id:'182', color:'var(--fire)' },
    { key:'sky',       label:'Sky',       league:'wnba', sport:'basketball', abbr:'chi', id:'19', color:'var(--sky)' },
    { key:'stars',     label:'Stars',     league:'usa.nwsl', sport:'soccer', abbr:'chi', id:'15360', color:'var(--stars)' },
  ]},
  nyccool: { name:'NYC Cool', local:'New York', news:true, teams:[
    { key:'mets',      label:'Mets',      league:'mlb', sport:'baseball',   abbr:'nym', id:'21', color:'var(--mets)' },
    { key:'nygiants',  label:'Giants',    league:'nfl', sport:'football',   abbr:'nyg', id:'19', color:'var(--nygiants)' },
    { key:'knicks',    label:'Knicks',    league:'nba', sport:'basketball', abbr:'ny',  id:'18', color:'var(--knicks)' },
  ]},
  nyclame: { name:'NYC Lame', local:'New York', news:true, teams:[
    { key:'yankees',   label:'Yankees',   league:'mlb', sport:'baseball',   abbr:'nyy', id:'10', color:'var(--yankees)' },
    { key:'jets',      label:'Jets',      league:'nfl', sport:'football',   abbr:'nyj', id:'20', color:'var(--jets)' },
    { key:'knicks',    label:'Knicks',    league:'nba', sport:'basketball', abbr:'ny',  id:'18', color:'var(--knicks)' },
  ]},
};
const VIEW_KEY = Object.hasOwn(VIEWS, new URLSearchParams(location.search).get('view')) ? new URLSearchParams(location.search).get('view') : 'cleveland';
const VIEW = VIEWS[VIEW_KEY];
const TEAMS = VIEW.teams;
const TEAM_REGIONS = new Map();
for (const { local, teams } of Object.values(VIEWS)) for (const team of teams) {
  const key = `${team.league}:${team.id}`;
  if (!TEAM_REGIONS.has(key)) TEAM_REGIONS.set(key, new Set());
  TEAM_REGIONS.get(key).add(local);
}
function regionMatchup(league, awayId, homeId){
  const away = TEAM_REGIONS.get(`${league}:${awayId}`), home = TEAM_REGIONS.get(`${league}:${homeId}`);
  if (!away || !home || [...away].some(region => home.has(region))) return '';
  return `<span class="region-matchup">${esc([...away].join(' / '))} vs ${esc([...home].join(' / '))}</span>`;
}
const APP_NAME = 'My Sports';
// The page title names the region; the app name and home-screen icon are the same for every region.
document.title = `${APP_NAME} · ${VIEW.name}`;
// Header title is a selector; choosing another view reloads the page with ?view=… (Cleveland is the plain address).
(() => {
  const sel = document.getElementById('view');
  sel.innerHTML = Object.entries(VIEWS).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join('');
  sel.value = VIEW_KEY;
  sel.onchange = () => { location.href = `${location.pathname}${sel.value === 'cleveland' ? '' : `?view=${sel.value}`}#/`; };
})();
document.querySelector('.brand .dot').style.background = `linear-gradient(135deg,${TEAMS.map(t => t.color).join(',')})`;
const API = 'https://site.api.espn.com/apis/site/v2/sports';
const SPORT = { nba:'basketball', wnba:'basketball', nfl:'football', 'college-football':'football', mlb:'baseball', nhl:'hockey', pwhl:'hockey', 'usa.1':'soccer', 'usa.nwsl':'soccer' };
// Game and team pages treat the WNBA like the NBA and college football like the NFL (same data shapes)
const FAMILY = { wnba:'nba', 'college-football':'nfl' };
const fam = league => FAMILY[league] || league;
const LEAGUE_LABEL = { 'college-football':'NCAAF', 'usa.1':'MLS', 'usa.nwsl':'NWSL' };
const isSoccer = league => SPORT[league] === 'soccer';
const isHockey = league => SPORT[league] === 'hockey';
const usesNumericTeamId = league => league === 'college-football' || league === 'pwhl' || isSoccer(league);
const teamPathId = t => usesNumericTeamId(t.league) ? t.id : t.abbr;
// Team schedule addresses: regular season, then playoffs. ESPN's soccer schedule takes no season type and holds both.
function scheduleUrls(league, teamBase, extra = ''){
  if (isSoccer(league)) return [`${teamBase}/schedule${extra ? '?' + extra : ''}`];
  return [2, 3].map(st => `${teamBase}/schedule?seasontype=${st}${extra ? '&' + extra : ''}`);
}
const leagueLabel = league => (LEAGUE_LABEL[league] || league).toUpperCase();
const H = 3600e3;
