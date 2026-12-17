/* ---------- Sport adapters ----------
   What differs by sport, in one place. Each sport family has one adapter: its game model and the game-page features built on
   it. Pages look the sport up with sportOf(league) instead of checking the league. Families: football (NFL, college),
   basketball (NBA, WNBA), hockey (NHL, PWHL), soccer (MLS, NWSL), baseball (MLB).

   Adapter = {
     key,                 'football' | 'basketball' | 'hockey' | 'soccer' | 'baseball'
     game(g),             the sport's model for a game page's game
     playsTab(g, live),   the Plays tab
     scoringSummary(g),   the scoring summary box ('' when nothing has scored)
     lastPlays(g, n),     the latest n plays worth listing, newest first
     playRow(g, p),       one play for a list
     playIds(s, league),  every play id in a summary: new plays are the ids not seen before
     breakStop(g, L),     a break in play from the status and plays, for trackGameBreak; L is BREAK_SECS for the league
     playPeriod(p),       optional: a model play's period, for win probability's shading
   }
   Methods call the sport files' functions when they run, so this file can load in any order. */

// Play ids straight from ESPN's summary: the sports whose models keep ESPN's play ids and order
const espnPlayIds = s => (s.plays || []).map(p => String(p.id));

const SPORT_ADAPTERS = {
  football: {
    key:'football',
    game:g => footballGame(g),
    playsTab:(g, live) => footballPlaysTab(g, live),
    scoringSummary:g => footballScoringSummary(g),
    lastPlays:(g, n) => footballGame(g).plays.slice(-n).reverse(),
    playRow:(g, p) => footballPlayRow(g, p),
    playIds:(s, league) => footballGame({ s, league }).plays.map(p => p.id).filter(id => id != null),
    breakStop:(g, L) => footballBreak(footballGame(g), g.league, L),
    playPeriod:p => p.period,
  },
  basketball: {
    key:'basketball',
    game:g => basketballGame(g),
    playsTab:(g, live) => basketballPlaysTab(g, live),
    scoringSummary:() => '',
    lastPlays:(g, n) => (basketballGame(g)?.plays || []).slice(-n).reverse(),
    playRow:(g, p) => basketballPlayRow(g, p),
    playIds:espnPlayIds,
    breakStop:(g, L) => basketballBreak(g, basketballGame(g), L),
  },
  hockey: {
    key:'hockey',
    game:g => hockeyGame(g),
    playsTab:(g, live) => hockeyPlaysTab(g, live),
    scoringSummary:g => hockeyScoringSummary(g),
    lastPlays:(g, n) => (hockeyGame(g)?.plays || []).filter(p => !NHL_SKIP.test(p.label) && p.text).slice(-n).reverse(),
    playRow:(g, p) => hockeyPlayRow(g, p),
    playIds:espnPlayIds,
    breakStop:(g, L) => hockeyBreak(g, L),
  },
  soccer: {
    key:'soccer',
    game:g => soccerGame(g),
    playsTab:(g, live) => soccerPlaysTab(g, live),
    scoringSummary:g => soccerScoringSummary(g),
    lastPlays:(g, n) => (soccerGame(g)?.plays || []).slice(-n).reverse(),
    playRow:(g, p) => soccerPlayRow(g, p),
    playIds:(s, league) => soccerGame({ s, league }).plays.map(p => p.id),
    breakStop:(g, L) => soccerBreak(g, soccerGame(g), L),
  },
  baseball: {
    key:'baseball',
    game:g => baseballGame(g),
    playsTab:(g, live) => baseballPlaysTab(g, live),
    scoringSummary:g => baseballScoringSummary(g),
    lastPlays:(g, n) => (baseballGame(g)?.plays || []).filter(baseballListed).slice(-n).reverse(),
    playRow:(g, p) => baseballPlayRow(g, p),
    playIds:(s, league) => baseballGame({ s, league }).plays.map(p => p.id),
    breakStop:(g, L) => baseballBreak(g, baseballGame(g), L),
    playPeriod:p => p.inning,
  },
};
// The adapter for a league (SPORT in config.js names each league's family), or null for a league without one
const sportOf = league => SPORT_ADAPTERS[SPORT[league]] || null;
