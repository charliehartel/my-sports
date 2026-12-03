// Shared test setup: every test fails if the page throws, or if an ESPN request fails
// (for example because ESPN doesn't allow the request from a web page).
const { test: base, expect } = require('@playwright/test');

// ESPN data is fetched by the test runner (Node), which identifies itself honestly as this
// project's test tool, and handed to the browser. (ESPN rejects the headless browser itself on CI
// networks.) Browsers don't apply cross-origin checks to responses handed over this way, so the
// relay checks ESPN's header itself: any ESPN endpoint the app calls that web pages aren't allowed
// to read is reported as a problem, which fails the test, just as a phone's browser would block it.
const ESPN_API = /(site|site\.web|sports\.core)\.api\.espn\.com/;
const DEPLOYED_ORIGIN = 'https://charliehartel.github.io';
const UA = 'my-sports-tests/1.0 (+https://github.com/charliehartel/my-sports)';
async function relay(page, problems = []) {
  // ESPN's main API plus the two the hockey preview uses (core: rosters and league ranks; site.web: player game logs)
  await page.route(ESPN_API, async route => {
    try {
      const r = await fetch(route.request().url(), { headers: { 'user-agent': UA, origin: DEPLOYED_ORIGIN }, signal: AbortSignal.timeout(25000) });
      const headers = {};
      const acao = r.headers.get('access-control-allow-origin');
      if (acao === '*' || acao === DEPLOYED_ORIGIN) headers['access-control-allow-origin'] = '*';
      else problems.push(`ESPN doesn't allow web pages to read ${route.request().url()} (no Access-Control-Allow-Origin header)`);
      await route.fulfill({ status: r.status, contentType: r.headers.get('content-type') || 'application/json', headers, body: Buffer.from(await r.arrayBuffer()) });
    } catch { await route.abort(); }
  });
  // team logos and photos aren't needed for the tests
  await page.route(/a\.espncdn\.com/, r => r.abort());
}

const test = base.extend({
  page: async ({ page }, use) => {
    const problems = [];
    page.on('pageerror', e => problems.push(`Page error: ${e.message}`));
    page.on('console', m => {
      if (m.type() === 'error' && /CORS|Access-Control-Allow-Origin/i.test(m.text())) problems.push(`Blocked request: ${m.text()}`);
    });
    page.on('requestfailed', r => {
      const err = r.failure()?.errorText || '';
      if (ESPN_API.test(r.url()) && !/ERR_ABORTED/.test(err)) problems.push(`ESPN request failed: ${r.url()} (${err})`);
    });
    await relay(page, problems);
    await use(page);
    expect(problems, 'browser errors during the test').toEqual([]);
  },
});

// Wait until the app has replaced its "Loading…" placeholder.
async function ready(page, selector) {
  await page.waitForSelector(selector, { timeout: 45_000 });
}

// No real view follows two teams in one league any more, but the app still supports it (one card for a game between them,
// one shared scoreboard request). This serves the page with an extra test-only view, ?view=pair: the Giants and the Athletics.
async function withPairView(page) {
  // the regions live in js/config.js
  await page.route(/^http:\/\/127\.0\.0\.1:4173\/js\/config\.js(\?[^#]*)?$/, async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace('const VIEWS = {', `const VIEWS = {
  pair: { name:'Pair', local:'Bay Area', news:false, teams:[
    { key:'giants',    label:'Giants',    league:'mlb', sport:'baseball', abbr:'sf',  id:'26', color:'#e3521b' },
    { key:'athletics', label:'Athletics', league:'mlb', sport:'baseball', abbr:'ath', id:'11', color:'#0f5a3c' },
  ]},`);
    await route.fulfill({ response, body });
  });
}

module.exports = { test, expect, ready, relay, withPairView };
