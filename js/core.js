/* ---------- Helpers ---------- */
const $ = s => document.querySelector(s);
// ESPN's injury feeds keep cleared players around with status "Active" (football especially): they aren't injured
const injuryActive = s => /^\s*active\s*$/i.test(s || '');
const injuryStatus = i => i.status || i.type?.description || '';
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const safeUrl = u => (typeof u === 'string' && u.startsWith('https://')) ? u : '';
const img = (u, cls='logo', alt='') => safeUrl(u) ? `<img class="${cls}" src="${esc(safeUrl(u))}" alt="${esc(alt)}" loading="lazy">` : `<span class="${cls}"></span>`;
const hexColor = c => /^[0-9a-f]{6}$/i.test(c || '') ? '#' + c : null;
const store = {
  get(k, d){ try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v){ try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};
// Browser storage is optional. A blocked or stalled read falls back to the in-memory cache and ESPN.
const SPORTS_CACHE = 'my-sports-data', SPORTS_CACHE_WAIT_MS = 750;
// The shape of saved rows. A saved schedule stands in for ESPN's reply after a reload, so bump this whenever savedEvent,
// scheduleTeam or a saved final changes, or code starts reading a field they leave out: older rows are then ignored.
const SPORTS_CACHE_SHAPE = 1;
const sportsCacheLimits = { schedules:{ max:64, age:24*H }, finals:{ max:500, age:30*24*H } };
let sportsCacheConnection;
function sportsCache(){
  return sportsCacheConnection ||= new Promise(resolve => {
    let settled = false;
    const timeout = setTimeout(() => finish(null), SPORTS_CACHE_WAIT_MS);
    function finish(db){
      settled = true;
      clearTimeout(timeout);
      resolve(db);
    }
    try {
      const request = indexedDB.open(SPORTS_CACHE, 1);
      request.onupgradeneeded = () => {
        for (const name of Object.keys(sportsCacheLimits)) {
          request.result.createObjectStore(name, { keyPath:'key' }).createIndex('at', 'at');
        }
      };
      request.onerror = request.onblocked = () => finish(null);
      request.onsuccess = () => {
        const db = request.result;
        if (settled) { db.close(); return; }
        db.onversionchange = () => db.close();
        finish(db);
      };
    } catch { finish(null); }
  });
}
async function readSportsCache(name, key){
  const db = await sportsCache();
  if (!db) return null;
  return new Promise(resolve => {
    const timeout = setTimeout(() => resolve(null), SPORTS_CACHE_WAIT_MS);
    const finish = value => { clearTimeout(timeout); resolve(value); };
    try {
      const rows = db.transaction(name).objectStore(name);
      const request = key == null ? rows.getAll() : rows.get(key);
      request.onsuccess = () => finish(request.result);
      request.onerror = () => finish(null);
    } catch { finish(null); }
  });
}
function pruneSportsCache(rows, { max, age }){
  const count = rows.count();
  count.onsuccess = () => {
    let excess = count.result - max;
    const expiry = Date.now() - age;
    const oldest = rows.index('at').openKeyCursor();
    oldest.onsuccess = () => {
      const cursor = oldest.result;
      if (!cursor || (excess <= 0 && cursor.key >= expiry)) return;
      rows.delete(cursor.primaryKey);
      excess--;
      cursor.continue();
    };
  };
}
const savedSportsWrites = new Map();
function saveSportsCache(name, row, merge){
  let batch = savedSportsWrites.get(name);
  if (batch) { batch.set(row.key, row); return; }
  batch = new Map([[row.key, row]]);
  savedSportsWrites.set(name, batch);
  queueMicrotask(async () => {
    savedSportsWrites.delete(name);
    const db = await sportsCache();
    if (!db) return;
    try {
      const rows = db.transaction(name, 'readwrite').objectStore(name);
      let remaining = batch.size;
      for (const item of batch.values()) {
        const existing = rows.get(item.key);
        existing.onsuccess = () => {
          const next = merge(existing.result, item);
          if (next) rows.put(next);
          if (--remaining === 0) pruneSportsCache(rows, sportsCacheLimits[name]);
        };
      }
    } catch {} // A closed or unavailable database must not affect the current scores.
  });
}
// The fan region can follow the view or stay fixed while browsing elsewhere.
const FAN_REGION_KEY = 'fanRegion';
let fanRegion = store.get(FAN_REGION_KEY, '');
if (!Object.hasOwn(VIEWS, fanRegion)) fanRegion = '';
const fanRegionId = () => fanRegion || VIEW_KEY;
const fanView = () => VIEWS[fanRegionId()];
const localBiasKey = () => `localBias:${fanRegionId()}`;
const BAY_TV_KEY = 'showBayTV';
let showBayTV = store.get(BAY_TV_KEY, true) !== false;
let localBias = store.get(localBiasKey(), true) !== false;
function setLocalBias(on){
  localBias = !!on;
  store.set(localBiasKey(), localBias);
  const b = document.getElementById('bias');
  if (b) {
    b.checked = localBias;
    b.setAttribute('aria-label', `Local bias for ${fanView().local} teams`);
  }
}
const FETCH_MS = 15000; // a request that hangs would otherwise stop the live refresh loop, which only reschedules once a request settles
// Options object, not a plain number: getJSON is also used as a .map() callback, which passes the index as the second argument.
async function getJSON(url, { timeout = FETCH_MS, cache } = {}){
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, { signal:ctl.signal, cache });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('timed out');
    throw e;
  } finally { clearTimeout(t); }
}
// Store successful responses and share pending requests. A failed refresh leaves the last good value available.
function cachedResponse(cache, key, maxAge, load){
  let entry = cache.get(key);
  if (!entry) { entry = {}; cache.set(key, entry); }
  if (entry.pending) return entry.pending;
  if (entry.at != null && Date.now() - entry.at < maxAge) return Promise.resolve(entry.value);
  entry.pending = load().then(value => {
    entry.value = value;
    entry.at = Date.now();
    return value;
  }).finally(() => { delete entry.pending; });
  return entry.pending;
}
async function getEvents(url){
  const data = await getJSON(url);
  if (!Array.isArray(data?.events)) throw new Error('ESPN events unavailable');
  return data;
}
const fmtTime = d => d.toLocaleTimeString([], { hour:'numeric', minute:'2-digit' });
const fmtDay = d => d.toLocaleDateString([], { weekday:'short', month:'short', day:'numeric' });
const sameDay = (a, b) => a.getFullYear()===b.getFullYear() && a.getMonth()===b.getMonth() && a.getDate()===b.getDate();
const ordinal = n => { const s=['th','st','nd','rd'], v=n%100; return n + (s[(v-20)%10] || s[v] || s[0]); };
const num = v => { const n = parseFloat(String(v).replace('%','')); return isNaN(n) ? null : n; };
const pct = (v, d=1) => v == null || !isFinite(v) ? '–' : (v*100).toFixed(d) + '%';
/* ---------- The page on screen ----------
   `page` is the state of the page on screen, made from its address by openPage: kind ('home', 'changelog', 'game',
   'team', 'league' or 'player'), league, id and tab, plus what that kind of page loads and has selected (newGame,
   newTeam, newLeague, newPlayer). A different game, team, league or player starts from nothing. The last team, league
   and player pages are kept, so going back to one shows it at once while it refreshes.
   Only code that runs for whatever is on screen uses `page`: the router, the show functions, timers, click handlers and
   the checks that a page is still the one showing. Loaders and renderers are given the page they work on. */
let page = { kind:null };
const keptPages = { team:null, league:null, player:null };
const NEW_PAGE = { game:(league, id) => newGame(league, id), team:(league, id) => newTeam(league, id), league:league => newLeague(league), player:(league, id) => newPlayer(league, id) };
function openPage(kind, league, id){
  const same = p => p?.kind === kind && p.league === league && p.id === id;
  return setPage([page, keptPages[kind]].find(same) || { kind, ...NEW_PAGE[kind]?.(league, id) });
}
function setPage(next){
  if (Object.hasOwn(keptPages, next.kind)) keptPages[next.kind] = next;
  return page = next;
}
let timer = null, pageLoad = 0;
function beginPageLoad(){
  clearTimeout(timer);
  const request = ++pageLoad, hash = location.hash;
  return () => request === pageLoad && location.hash === hash;
}
function schedule(fn, ms){
  clearTimeout(timer);
  const hash = location.hash;
  timer = setTimeout(() => { if (location.hash === hash) fn(); }, ms);
}
function setUpdated(extra=''){ $('#updated').textContent = `Updated ${fmtTime(new Date())}${extra}`; }
