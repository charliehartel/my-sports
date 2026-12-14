# My Sports

A personal scores app for your teams, grouped by region: Cleveland (Cavaliers, Browns, Guardians), the Bay Area (Warriors, 49ers, Giants, Sharks, Valkyries, Stanford football), Chicago (Bulls, Bears, White Sox, Cubs, Blackhawks, Fire, Sky, Stars), NYC Cool (Mets, Giants, Knicks) and NYC Lame (Yankees, Jets, Knicks).

Open it at **https://charliehartel.github.io/my-sports/**.

- **Home:** quick links to each team, a news feed, live games, today's games, games finished in the last 36 hours, and the next 7 days.
- **Team page (tap any team logo):** the season schedule, with results and upcoming games (tap one to open it), and team stats: headline numbers, a sortable table of every player's stats, and the full team stat lists. Switch seasons, or between regular season and playoffs. A Standings tab shows division, conference/league and full-league tables with playoff cut lines.
- **Roster tab (team pages):** every player with a photo, the sport's key stats, age, birthplace, college, draft position and, where ESPN lists one, the current contract.
- **Game page:** full box scores and team stats for both teams, play-by-play, win probability, and a live Gamecast (field position for football, shot chart for basketball, count, bases and strike zone for baseball).

It's a static page that reads ESPN's public scoreboard data in the browser. No server, build step or API key. `index.html` loads `css/app.css` and the scripts in `js/` in order: `config.js` (regions and teams), `core.js` (helpers and the data layer), then one file per area (`home.js`, `game.js`, `nhl-live.js`, `team-overview.js`, …). `hockey.js` turns a hockey game into the app's own model (`hockeyGame(g)`): plays, box score lines, stars, whatever the source (ESPN for the NHL, the PWHL's Game Center for its plays). Hockey features read the model, never a provider's reply, with `router.js` last to start the app. They're classic scripts sharing one global scope, so the order matters; issue #90 has the plan for where the architecture goes next. Hosted with GitHub Pages; add it to your phone's home screen from Safari's Share menu.

For NFL and college football, `football.js` maps ESPN summaries to the common model used by Gamecast, play-by-play and the scoring summary. Scoreboard possession and timeout counts are combined with the game's drives and plays in that model.

`basketball.js` gives the NBA and WNBA a shared model for plays, scores, game clocks and shot locations. The Gamecast shot chart reads that model.

The Bay Area view has the Sharks and Sea Lions. NHL pages include the wild-card race and live shot charts. PWHL pages use ESPN for schedules, scores and the clock. For games matched in `data/pwhl-games.json`, the league's Game Center fills in missing box scores, team stats and plays. The map covers the 2026–27 regular season. Run `node scripts/pwhl-games.mjs` to rebuild it from the published schedules.

**Regions:** pick Cleveland, Bay Area, Chicago, NYC Cool or NYC Lame from the picker next to "My Sports" in the header. Cleveland is the default; the others open `?view=bayarea`, `?view=chicago`, `?view=nyccool` and `?view=nyclame` (shortcuts: [`bayarea/`](https://charliehartel.github.io/my-sports/bayarea/), [`chicago/`](https://charliehartel.github.io/my-sports/chicago/)). Each region remembers its own team filter and shows news for its own teams.

**News:** a scheduled GitHub Actions job (`.github/workflows/news.yml`, `scripts/news.mjs`) collects team news every 20 minutes from a fixed list of trusted outlets (ESPN, The Athletic, cleveland.com, NBC Sports Bay Area, team sites, local TV and more) into the `news-data` branch, which the app reads.

**Tests:** browser tests (`npm test`, Playwright) run on every push and pull request. Some run on recorded ESPN games in `tests/fixtures/`; `node scripts/record-fixture.mjs <league> <eventId> <name>` records another (it needs network access to ESPN).

To change teams, edit the `VIEWS` list in `js/config.js`: each region has a name and its `teams`. For news, add the same team keys to `TEAMS` in `scripts/news.mjs`. Supported leagues: `nba`, `wnba`, `nfl`, `college-football`, `mlb`, hockey's `nhl` and `pwhl`, and soccer's `usa.1` (MLS) and `usa.nwsl` (NWSL).

**Change log:** ☰ → Change log (`#/changelog`) lists what changed and why, newest first, from `CHANGELOG` in `js/changelog.js`. When you ship something people will notice, add an entry at the top: the date, a title, who opened the PR, why, and a short list of what changed (with the PR numbers).
