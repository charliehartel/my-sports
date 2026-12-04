# My Sports

A personal scores app for your teams, grouped by region: Cleveland (Cavaliers, Browns, Guardians), the Bay Area (Warriors, 49ers, Giants, Sharks, Valkyries, Stanford football), Chicago (Bulls, Bears, White Sox, Cubs, Blackhawks, Fire, Sky, Stars), NYC Cool (Mets, Giants, Knicks) and NYC Lame (Yankees, Jets, Knicks).

Open it at **https://charliehartel.github.io/my-sports/**.

- **Home:** quick links to each team, a news feed, live games, today's games, games finished in the last 36 hours, and the next 7 days.
- **Team page (tap any team logo):** the season schedule, with results and upcoming games (tap one to open it), and team stats: headline numbers, a sortable table of every player's stats, and the full team stat lists. Switch seasons, or between regular season and playoffs. A Standings tab shows division, conference/league and full-league tables with playoff cut lines.
- **Roster tab (team pages):** every player with a photo, the sport's key stats, age, birthplace, college, draft position and, where ESPN lists one, the current contract.
- **Game page:** full box scores and team stats for both teams, play-by-play, win probability, and a live Gamecast (field position for football, shot chart for basketball, count, bases and strike zone for baseball).

It's a static page that reads ESPN's public scoreboard data in the browser. No server, build step or API key. `index.html` loads `css/app.css` and the scripts in `js/` in order: `config.js` (regions and teams), `core.js` (helpers and the data layer), then one file per area (`home.js`, `game.js`, `nhl-live.js`, `team-overview.js`, …), with `router.js` last to start the app. They're classic scripts sharing one global scope, so the order matters; issue #90 has the plan for where the architecture goes next. Hosted with GitHub Pages; add it to your phone's home screen from Safari's Share menu.

Hockey is supported too: the Bay Area view has the Sharks, and team and game pages work for any NHL team (for example `#/t/nhl/18`). Hockey pages have standings with a wild-card view, a W-L-OTL record, period and OT/shootout line scores, and a shot chart during live games.

**Regions:** pick Cleveland, Bay Area, Chicago, NYC Cool or NYC Lame from the picker next to "My Sports" in the header. Cleveland is the default; the others open `?view=bayarea`, `?view=chicago`, `?view=nyccool` and `?view=nyclame` (shortcuts: [`bayarea/`](https://charliehartel.github.io/my-sports/bayarea/), [`chicago/`](https://charliehartel.github.io/my-sports/chicago/)). Each region remembers its own team filter and shows news for its own teams.

**News:** a scheduled GitHub Actions job (`.github/workflows/news.yml`, `scripts/news.mjs`) collects team news every 20 minutes from a fixed list of trusted outlets (ESPN, The Athletic, cleveland.com, NBC Sports Bay Area, team sites, local TV and more) into the `news-data` branch, which the app reads.

**Tests:** browser tests (`npm test`, Playwright) run on every push and pull request.

To change teams, edit the `VIEWS` list in `js/config.js`: each region has a name and its `teams`. For news, add the same team keys to `TEAMS` in `scripts/news.mjs`. Supported leagues: `nba`, `wnba`, `nfl`, `college-football`, `mlb`, `nhl` (with `sport:'hockey'`), and soccer's `usa.1` (MLS) and `usa.nwsl` (NWSL), both with `sport:'soccer'`.
