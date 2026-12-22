/* ---------- Router ---------- */
function currentRoute(){
  let m = location.hash.match(/^#\/g\/([^/]+)\/(\d+)/);
  if (m && Object.hasOwn(SPORT, m[1])) return { name:'game', league:m[1], id:m[2] };
  m = location.hash.match(/^#\/t\/([^/]+)\/(\d+)(?:\/(schedule|roster|stats|standings|news))?/);
  if (m && Object.hasOwn(SPORT, m[1])) return { name:'team', league:m[1], id:m[2], tab:m[3] || (isLocal(m[1], m[2]) ? 'overview' : 'schedule') };
  m = location.hash.match(/^#\/l\/([^/?]+)(?:\/(schedule|standings|teams|players))?/);
  if (m && Object.hasOwn(SPORT, m[1])) return { name:'league', league:m[1], tab:m[2] || 'schedule' };
  m = location.hash.match(/^#\/p\/([^/]+)\/(\d+)/);
  if (m && Object.hasOwn(SPORT, m[1])) return { name:'player', league:m[1], id:m[2] };
  if (/^#\/changelog\b/.test(location.hash)) return { name:'changelog' };
  return { name:'home' };
}
// Back links: each game, team and player page returns to the page it was opened from (a league schedule, a team,
// a game…), not always to All games. Going back to that page and on again keeps it, e.g. league → game → player → game.
// page ("#/g/nba/123", "#/t/nba/5", "#/p/nba/9") → the hash it was opened from. Kept for the browser tab's session, so
// the links survive a pull-to-refresh or the phone reloading the app after it was in the background.
const PAGE_FROM_KEY = 'myteams-page-from';
const pageFrom = new Map((() => { try { return JSON.parse(sessionStorage.getItem(PAGE_FROM_KEY)) || []; } catch { return []; } })());
const pageKey = hash => hash.match(/^#\/[gtp]\/[^/]+\/[^/?]+/)?.[0] || null;
function notePageFrom(from, to){
  const k = pageKey(to), fromKey = pageKey(from);
  if (!k || k === fromKey) return; // not a detail page, or a tab change on the same page
  if (fromKey && pageKey(pageFrom.get(fromKey) || '') === k) return; // back to the page that opened this one
  pageFrom.delete(k); pageFrom.set(k, from);
  while (pageFrom.size > 50) pageFrom.delete(pageFrom.keys().next().value);
  try { sessionStorage.setItem(PAGE_FROM_KEY, JSON.stringify([...pageFrom])); } catch {}
}
// The back link for the current page: where it was opened from, else the fallback. names: team id → name for labels.
function backLink(fallback = ['#/', 'All games'], names = {}){
  const from = pageFrom.get(pageKey(location.hash) || '');
  const m = from?.match(/^#\/([gtlp])\/([^/]+)\/?([^/?]*)\/?([^/?]*)/);
  const LEAGUE_TAB = { players:'player stats', teams:'team stats', standings:'standings', schedule:'schedule' };
  const [href, label] = m ? [from, m[1] === 'g' ? 'Game' : m[1] === 'p' ? 'Player'
      : m[1] === 'l' ? `${leagueName(m[2])} ${LEAGUE_TAB[m[3]] || 'schedule'}`
      : `${names[m[3]] || 'Team'}${m[4] && m[4] !== 'overview' ? ` ${m[4]}` : ''}`]
    : from != null ? ['#/', 'All games'] : fallback;
  return `<a class="back" href="${esc(href)}">← ${esc(label)}</a>`;
}
function route(e){
  clearTimeout(timer);
  const r = currentRoute();
  if (e?.oldURL) notePageFrom(new URL(e.oldURL).hash, new URL(e.newURL).hash); // this change's own URLs: a quick Back can queue two changes
  window.scrollTo(0, 0);
  if (r.name === 'game') showGame(r.league, r.id);
  else if (r.name === 'team') showTeam(r.league, r.id, r.tab);
  else if (r.name === 'player') showPlayer(r.league, r.id);
  else if (r.name === 'league') showLeague(r.league, r.tab);
  else if (r.name === 'changelog') { openPage('changelog'); showChangelog(); }
  else { openPage('home'); showHome(); }
}
window.addEventListener('hashchange', route);
setLocalBias(localBias);
setupLeagueMenu();
// Redraw from the data already loaded, so the change shows at once even when ESPN is slow or unreachable
function refreshFanBias(){
  const r = currentRoute();
  if (page.kind !== r.name) return; // the address just changed: route() draws the new page
  if (r.name === 'game' && page.s) {
    renderGame(page);
    loadGameRooting(page, gameCtx(page));
  }
  else if (r.name === 'team') {
    if (r.tab === 'overview' && isMine(r.league, r.id) && !page.overview?.loading) showTeam(r.league, r.id, r.tab);
    else if (page.info) renderTeam(page);
  }
  else if (r.name === 'home') renderHome();
}
$('#bias').onchange = e => {
  setLocalBias(e.target.checked);
  refreshFanBias();
};
const settingsMenu = $('#settings'), settingsButton = settingsMenu.querySelector('summary'), fanSelect = $('#fan-region');
fanSelect.innerHTML = '<option value="">Follow browsing region</option>' +
  Object.entries(VIEWS).map(([key, region]) => `<option value="${key}">${esc(region.name)}</option>`).join('');
fanSelect.value = fanRegion;
fanSelect.onchange = () => {
  fanRegion = fanSelect.value;
  store.set(FAN_REGION_KEY, fanRegion);
  setLocalBias(store.get(localBiasKey(), true) !== false);
  refreshFanBias();
};
const bayTVToggle = $('#bay-tv');
bayTVToggle.checked = showBayTV;
bayTVToggle.onchange = () => {
  showBayTV = bayTVToggle.checked;
  store.set(BAY_TV_KEY, showBayTV);
  const r = currentRoute();
  if (page.kind !== r.name) return;
  if (r.name === 'game' && page.s) {
    if (showBayTV) loadGameBay(page, gameCtx(page));
    renderGame(page);
  } else if (r.name === 'team' && page.info) {
    const team = page, hash = location.hash;
    renderTeam(team);
    if (showBayTV) refineTeamBay(r.tab === 'overview' ? team.overview : team).then(changed => {
      if (changed && page === team && location.hash === hash) renderTeam(team);
    });
  } else if (r.name === 'home') {
    renderHome();
    if (showBayTV) refineHomeBay([...homeLeagues.values()].flatMap(l => l.result?.games || []));
  }
};
settingsMenu.onkeydown = e => {
  if (e.key === 'Escape') { settingsMenu.open = false; settingsButton.focus(); }
};
document.addEventListener('click', e => { if (settingsMenu.open && !settingsMenu.contains(e.target)) settingsMenu.open = false; });
$('#refresh').onclick = () => {
  const r = currentRoute(); clearTimeout(timer);
  if (page.kind !== r.name) return route();
  if (r.name === 'game') showGame(r.league, r.id);
  else if (r.name === 'player') showPlayer(r.league, r.id);
  else if (r.name === 'league') { page.stats = null; showLeague(r.league, r.tab, true); }
  else if (r.name === 'changelog') showChangelog();
  else if (r.name === 'team') { Object.assign(page, { sched:null, stats:null, stand:null }); newsState.checkedAt = null; showTeam(r.league, r.id, r.tab, true); }
  else { newsState.checkedAt = null; showHome(true); }
};
document.addEventListener('visibilitychange', () => {
  const r = currentRoute();
  if (r.name === 'home') {
    if (document.hidden) clearTimeout(timer);
    else showHome();
  } else if (r.name === 'team' && r.tab === 'overview') {
    if (document.hidden) clearTimeout(timer);
    else showTeam(r.league, r.id, r.tab);
  } else if (!document.hidden) $('#refresh').click();
});
route();
