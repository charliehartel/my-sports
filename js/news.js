/* ---------- News ---------- */
// Collected every 20 minutes by .github/workflows/news.yml from a fixed list of trusted sources.
function githubDataUrl(branch, file){
  const owner = location.hostname.endsWith('.github.io') ? location.hostname.split('.')[0] : 'charliehartel';
  const repo = location.hostname.endsWith('.github.io') ? (location.pathname.split('/')[1] || 'my-sports') : 'my-sports';
  return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${file}`;
}
const NEWS_URL = githubDataUrl('news-data', 'news.json');
const ROOKIE_URL = githubDataUrl('nhl-rookie-data', 'rookies.json');
const newsState = { data:null, loading:null, error:null, missing:false, source:'all', checkedAt:null };
let homeNewsLimit = 8;
function myTeamKey({ league, id }){ return VIEW.news && TEAMS.find(t => t.league === league && String(t.id) === String(id))?.key || null; } // News covers only views with a feed
function loadNews(){
  if (newsState.checkedAt != null && Date.now() - newsState.checkedAt < 5*60e3) return Promise.resolve();
  newsState.loading ||= (async () => {
    try {
      const data = await getJSON(NEWS_URL, { cache:'no-cache' });
      if (!Array.isArray(data?.items)) throw new Error('News data unavailable');
      Object.assign(newsState, { data, missing:false, error:null });
    } catch (e) {
      newsState.missing = e.message === 'HTTP 404' && !newsState.data;
      newsState.error = e.message;
    }
    finally {
      newsState.checkedAt = Date.now();
      newsState.loading = null;
      const el = currentRoute().name === 'home' && $('#home-news');
      if (el) {
        const filter = homeTeamFilter();
        el.innerHTML = newsBlock({ team:filter === 'all' ? null : filter, limit:homeNewsLimit, home:true });
        wireNews('home', renderHome);
      }
    }
  })();
  return newsState.loading;
}
// Mix sources: newest first, but avoid three stories in a row from the same outlet when another is close behind.
function diversify(items){
  const pool = [...items].sort((a, b) => b.published.localeCompare(a.published));
  const out = [];
  while (pool.length) {
    const last2 = out.slice(-2).map(i => i.source);
    let k = 0;
    if (last2.length === 2 && last2[0] === last2[1]) {
      const alt = pool.slice(0, 6).findIndex(i => i.source !== last2[0]);
      if (alt > 0) k = alt;
    }
    out.push(pool.splice(k, 1)[0]);
  }
  return out;
}
function timeAgo(iso){
  const m = Math.round((Date.now() - Date.parse(iso)) / 60e3);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  if (m < 24*60) return `${Math.round(m / 60)}h ago`;
  return fmtDay(new Date(iso));
}
const staleNewsBadge = i => i.stale ? '<span class="npay">From previous update</span>' : '';
const TEAM_LABEL = Object.fromEntries(TEAMS.map(t => [t.key, t.label]));
function newsItem(i, showTeam){
  const team = TEAMS.find(t => t.key === i.team);
  return `<a class="news" href="${esc(safeUrl(i.url))}" target="_blank" rel="noopener" style="--tc:${team?.color || 'var(--accent)'}">
    ${safeUrl(i.image) ? `<img class="nthumb" src="${esc(safeUrl(i.image))}" alt="" loading="lazy">` : `<span class="nthumb ph"><span>${esc(i.sourceName)}</span></span>`}
    <div class="nbody">
      <div class="nmeta"><span class="nsrc src-${esc(i.source)}">${esc(i.sourceName)}</span>${showTeam && team ? `<span class="nteam" style="--tc:${team.color}">${esc(team.label)}</span>` : ''}<span>${esc(timeAgo(i.published))}</span>${i.paywall ? '<span class="npay">Subscriber</span>' : ''}${staleNewsBadge(i)}</div>
      <div class="ntitle">${esc(i.title)}</div>
      ${i.summary ? `<div class="nsum">${esc(i.summary)}</div>` : ''}
    </div></a>`;
}
function newsBlock({ team, limit, home }){
  const head = `<h2 class="sec">${home ? 'Latest news' : 'News'}${newsState.data ? ` <span class="count">updated ${esc(timeAgo(newsState.data.updated))}</span>` : ''}</h2>`;
  if (!newsState.data) {
    const msg = newsState.loading || (!newsState.error && !newsState.missing) ? 'Loading news…'
      : newsState.missing ? 'News will appear here after the first collection run.' : `Couldn't load news (${newsState.error}).`;
    return head + `<div class="empty">${esc(msg)}</div>`;
  }
  let items = (newsState.data.items || []).filter(i => TEAMS.some(t => t.key === i.team));
  if (team) items = items.filter(i => i.team === team);
  const srcs = [...new Map(items.map(i => [i.source, i.sourceName])).entries()];
  if (!srcs.some(([id]) => id === newsState.source)) newsState.source = 'all';
  if (newsState.source !== 'all') items = items.filter(i => i.source === newsState.source);
  // Home with no filters: lead with each team's newest story, then the mixed feed without those.
  let latest = '';
  if (home && !team && newsState.source === 'all') {
    const tops = TEAMS.map(t => ({ t, i:items.filter(x => x.team === t.key).sort((a, b) => b.published.localeCompare(a.published))[0] })).filter(x => x.i);
    if (tops.length) {
      latest = `<div class="box latest"><h3>Latest from each team</h3>${tops.map(({ t, i }) => `<a class="lrow" style="--tc:${t.color}" href="${esc(safeUrl(i.url))}" target="_blank" rel="noopener">
          <img class="llogo" src="${logoSrc(t, false)}" alt="">
          <div class="lbody"><div class="nmeta"><span class="nteam">${esc(t.label)}</span><span class="nsrc">${esc(i.sourceName)}</span><span>${esc(timeAgo(i.published))}</span>${i.paywall ? '<span class="npay">Subscriber</span>' : ''}${staleNewsBadge(i)}</div>
          <div class="ltitle">${esc(i.title)}</div></div></a>`).join('')}</div>`;
      const used = new Set(tops.map(x => x.i.url));
      items = items.filter(x => !used.has(x.url));
    }
  }
  items = diversify(items);
  const shown = items.slice(0, limit);
  const chips = srcs.length > 1 ? `<div class="pchips">${[['all', 'All sources'], ...srcs].map(([id, name]) =>
    `<button class="chip" data-nsrc="${esc(id)}" aria-pressed="${newsState.source === id}">${esc(name)}</button>`).join('')}</div>` : '';
  const inView = x => TEAMS.some(t => t.key === x.team) && (!team || x.team === team);
  const failed = (newsState.data.sources || []).filter(x => !x.ok && inView(x));
  const sourceNames = [...new Set((newsState.data.sources || []).filter(x => ((x.ok && x.count) || x.staleCount) && inView(x)).map(x => x.name))];
  const refreshNote = newsState.error ? '<div class="note">News refresh failed. Showing the previous update.</div>' : '';
  return head + refreshNote + chips + latest + (shown.length ? `<div class="newslist">${shown.map(i => newsItem(i, !team)).join('')}</div>` : `<div class="empty">No recent stories${newsState.source !== 'all' ? ' from this source' : ''}.</div>`)
    + (items.length > shown.length && home ? `<button class="iconbtn more" data-nmore>Show more news</button>` : '')
    + `<div class="note">From ${esc(sourceNames.join(', ') || 'no sources yet')}.${failed.length ? ` Not reachable right now: ${esc([...new Set(failed.map(x => x.name))].join(', '))}.` : ''}</div>`;
}
// kind, redraw: the page the news is on ('home' or 'team') and how to draw it again, unless another is already loading
function wireNews(kind, redraw){
  document.querySelectorAll('[data-nsrc]').forEach(b => b.onclick = () => {
    newsState.source = b.dataset.nsrc;
    if (page.kind === kind) redraw();
  });
  document.querySelectorAll('[data-nmore]').forEach(b => b.onclick = () => { homeNewsLimit += 12; renderHome(); });
}
