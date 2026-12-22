# My Sports

A personal scores app for your teams, grouped by region: Cleveland (Cavaliers, Browns, Guardians), the Bay Area (Warriors, 49ers, Giants, Sharks, Valkyries, Stanford football), Chicago (Bulls, Bears, White Sox, Cubs, Blackhawks, Fire, Sky, Stars), NYC Cool (Mets, Giants, Knicks) and NYC Lame (Yankees, Jets, Knicks).

Open it at **https://charliehartel.github.io/my-sports/**.

- **Home:** quick links to each team, a news feed, live games, today's games, games finished in the last 36 hours, and the next 7 days.
- **Team page (tap any team logo):** the season schedule, with results and upcoming games (tap one to open it), and team stats: headline numbers, a sortable table of every player's stats, and the full team stat lists. Switch seasons, or between regular season and playoffs. A Standings tab shows division, conference/league and full-league tables with playoff cut lines.
- **Roster tab (team pages):** every player with a photo, the sport's key stats, age, birthplace, college, draft position and, where ESPN lists one, the current contract.
- **Game page:** full box scores and team stats for both teams, play-by-play, win probability, and a live Gamecast (field position for football, shot chart for basketball, count, bases and strike zone for baseball).

It's a static page that reads ESPN's public scoreboard data in the browser. No server, build step or API key. `index.html` loads `css/app.css` and the scripts in `js/` in order: `config.js` (regions and teams), `core.js` (helpers and the data layer), then one file per area (`home.js`, `game.js`, `nhl-live.js`, `team-overview.js`, …), with `router.js` last to start the app. They're classic scripts sharing one global scope, so the order matters; issue #90 has the plan for where the architecture goes next. Hosted with GitHub Pages; add it to your phone's home screen from Safari's Share menu.

Game pages read each sport's own model of a game rather than ESPN's reply, so a change in ESPN's format is handled in one place:

- `hockey.js` (`hockeyGame(g)`): plays, box score lines, three stars and who's on the ice, whatever the source (ESPN for the NHL, the PWHL's Game Center for its plays).
- `football.js` (`footballGame(g)`): NFL and college football plays, drives, scoring and the ball's situation, with the scoreboard's possession and timeouts.
- `basketball.js` (`basketballGame(g)`): NBA and WNBA plays, scores, game clocks and shot locations. Play-by-play, latest plays, the last play, runs and droughts, the break clock, timeouts left and the shot chart read it.
- `soccer.js` (`soccerGame(g)`): MLS and NWSL plays, ESPN's commentary and key events merged into one list, with goals, own goals, scorers and assists. Play-by-play, the scoring summary, latest plays, the last play, the halftime clock and the brace insight read it.
- `baseball.js` (`baseballGame(g)`): MLB plays by kind (pitches, at-bat results, events like steals, inning markers), with half-innings, outs, running scores and each pitch's type, speed and location. Play-by-play, the scoring summary, latest plays, the diamond, the break between innings and win probability's innings read it.

Tests keep every sport's feature code off ESPN's raw plays. The box score and team stats tables every sport shares still read ESPN's reply directly (issue #90, step 3).

`sports.js` holds one adapter per sport family (`sportOf(league)`): its model and the game-page features built on it (Plays tab, scoring summary, latest plays, play ids, break clock), which sections the Gamecast and Summary tabs show, in order, its Pregame tab, and which extra data a game page loads for it. Sports leave out what they don't have; `SPORT_DEFAULTS` fills in. Shared code asks the adapter instead of checking the league, so adding something for one sport means adding it to that sport's adapter and file. Issue #90 step 3 moves the rest of the per-sport checks there.

`LEAGUES` in `config.js` holds what differs by league rather than by sport: standings order, points or records, the playoff format (division spots, wild cards, cut lines), standings columns, how results and records read (draws, overtime losses, overtime wins), which sections the team overview has, the player page's league rules (contracts, leaderboard ranks, MLB's qualified rate stats), and the rest of the site's (season labels, logos, ESPN's group filters, which leagues have season stats and league ranks). The standings page, the playoff race, the team overview and the schedule tab read it; per-sport parts of the overview and player page (leaders, which players get streak checks, a player's box score line and game-log streaks) are on the sport adapters.

When two of your team's rivals play each other in the NFL, `tiebreakers.js` plays out both results with the league's tiebreakers to pick the one that leaves your team with the better conference seed. Leagues without `tiebreakers` in `LEAGUES` show no pick for those games.

The Bay Area view has the Sharks and Sea Lions. NHL pages include the wild-card race and live shot charts. PWHL pages use ESPN for schedules, scores and the clock. For games matched in `data/pwhl-games.json`, the league's Game Center fills in missing box scores, team stats and plays. The map covers the 2026–27 regular season. Run `node scripts/pwhl-games.mjs` to rebuild it from the published schedules.

**Regions:** pick Cleveland, Bay Area, Chicago, NYC Cool or NYC Lame from the picker next to "My Sports" in the header. Cleveland is the default; the others open `?view=bayarea`, `?view=chicago`, `?view=nyccool` and `?view=nyclame` (shortcuts: [`bayarea/`](https://charliehartel.github.io/my-sports/bayarea/), [`chicago/`](https://charliehartel.github.io/my-sports/chicago/)). Each region remembers its own team filter and shows news for its own teams.

**News:** a scheduled GitHub Actions job (`.github/workflows/news.yml`, `scripts/news.mjs`) collects team news every 20 minutes from a fixed list of trusted outlets (ESPN, The Athletic, cleveland.com, NBC Sports Bay Area, team sites, local TV and more) into the `news-data` branch, which the app reads.

**Tests:** browser tests (`npm test`, Playwright) run on every push and pull request. Some run on recorded ESPN games in `tests/fixtures/`; `node scripts/record-fixture.mjs <league> <eventId> <name>` records another (it needs network access to ESPN).

To change teams, edit the `VIEWS` list in `js/config.js`: each region has a name and its `teams`. For news, add the same team keys to `TEAMS` in `scripts/news.mjs`. Supported leagues: `nba`, `wnba`, `nfl`, `college-football`, `mlb`, hockey's `nhl` and `pwhl`, and soccer's `usa.1` (MLS) and `usa.nwsl` (NWSL).

**Change log:** ☰ → Change log (`#/changelog`) lists what changed and why, newest first, from `CHANGELOG` in `js/changelog.js`. When you ship something people will notice, add an entry at the top: the date, a title, who opened the PR, why, and a short list of what changed (with the PR numbers).
