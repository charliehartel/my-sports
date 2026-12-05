/* ---------- Router ---------- */
function currentRoute(){
  let m = location.hash.match(/^#\/g\/(nba|wnba|nfl|college-football|mlb|nhl|usa\.1|usa\.nwsl)\/(\d+)/);
  if (m) return { name:'game', league:m[1], id:m[2] };
  m = location.hash.match(/^#\/t\/(nba|wnba|nfl|college-football|mlb|nhl|usa\.1|usa\.nwsl)\/(\d+)(?:\/(schedule|roster|stats|standings|news))?/);
  if (m) return { name:'team', league:m[1], id:m[2], tab:m[3] || (isLocal(m[1], m[2]) ? 'overview' : 'schedule') };
  m = location.hash.match(/^#\/l\/(nba|wnba|nfl|college-football|mlb|nhl|usa\.1|usa\.nwsl)(?:\/(schedule|standings|teams|players))?/);
  if (m) return { name:'league', league:m[1], tab:m[2] || 'schedule' };
  m = location.hash.match(/^#\/p\/(nba|wnba|nfl|college-football|mlb|nhl|usa\.1|usa\.nwsl)\/(\d+)/);
  if (m) return { name:'player', league:m[1], id:m[2] };
  return { name:'home' };
}
function route(e){
  clearTimeout(timer);
  const r = currentRoute();
  // a player page's back link returns to the page the player was tapped on, also after visiting a game from it
  if (e?.oldURL) {
    const from = new URL(e.oldURL).hash;
    if (/^#\/p\//.test(from)) leftPlayer = { hash:from, from:playerFrom };
    if (r.name === 'player') playerFrom = leftPlayer?.hash === location.hash ? leftPlayer.from : /^#\/p\//.test(from) ? playerFrom : from;
  }
  window.scrollTo(0, 0);
  if (r.name === 'game') showGame(r.league, r.id);
  else if (r.name === 'team') { view = {}; showTeam(r.league, r.id, r.tab); }
  else if (r.name === 'player') { view = {}; showPlayer(r.league, r.id); }
  else if (r.name === 'league') { view = {}; showLeague(r.league, r.tab); }
  else { view = {}; showHome(); }
}
window.addEventListener('hashchange', route);
setLocalBias(localBias);
setupLeagueMenu();
// Redraw from the data already loaded, so the change shows at once even when ESPN is slow or unreachable
function refreshFanBias(){
  const r = currentRoute();
  if (r.name === 'game' && view.s) {
    renderGame();
    loadGameRooting(view, gameCtx());
  }
  else if (r.name === 'team') {
    if (r.tab === 'overview' && isMine(r.league, r.id) && !tview.overview?.loading) showTeam(r.league, r.id, r.tab);
    else if (tview.info) renderTeam();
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
  if (r.name === 'game' && view.s) {
    if (showBayTV) loadGameBay(view, gameCtx());
    renderGame();
  } else if (r.name === 'team' && tview.info) {
    const team = tview, hash = location.hash;
    renderTeam();
    if (showBayTV) refineTeamBay(r.tab === 'overview' ? team.overview : team).then(changed => {
      if (changed && tview === team && location.hash === hash) renderTeam();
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
  if (r.name === 'game') showGame(r.league, r.id);
  else if (r.name === 'player') showPlayer(r.league, r.id);
  else if (r.name === 'league') { lview.stats = null; showLeague(r.league, r.tab, true); }
  else if (r.name === 'team') { tview.sched = null; tview.stats = null; tview.stand = null; newsState.checkedAt = null; showTeam(r.league, r.id, r.tab, true); }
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
