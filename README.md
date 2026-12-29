# Blindr – blindfold chess trainer

A web app (installable as a PWA on iPhone, Android and laptop) that trains you step by
step toward one goal: **winning a 3-board blindfold simul against ~600-rated players.**

Everything runs in the browser: the chess engine, the bots, the puzzle checker and the
weakness analysis. There is no server and no account, and progress is stored on the device.

## How it works

### The path
You follow 17 steps. A step unlocks once you've hit the goal of the one before it, and you
can repeat any step you've finished. Four bonus steps open after the final.

| Stage | Steps |
|---|---|
| See the board | Square colours · Diagonals · Knight jumps · Is it check? |
| Hold a position | Position memory · Blindfold mate in 1 |
| Follow a game | Follow the moves · Blindfold tactics |
| First games | First blindfold game (~400) · Listen and strike · Beat a 600 blindfold |
| Bigger boards | Busy positions |
| Two boards | Two-board tracking · 2-board blindfold simul |
| Three boards | Longer games, then strike · 3-board simul (qualifier: 2 of 3 points) |
| The goal | **FINAL: win a 3-board blindfold simul**: win all three games, no peeking, no assists |
| Beyond the goal | Win as Black · 3 boards, alternating colours · 3-board simul vs ~800 · 4-board simul |

### The home screen
- **Next step** with its goal, and a **resume** banner if you left a game or simul
  unfinished. Games are saved after every move, so closing the app loses nothing.
- **Today**: a daily-goal ring, your streak and an activity calendar.
- **Simul readiness**: one score for how close you are to the final, built from your
  results in the ten skill areas.
- **Review queue**: puzzles you missed come back after 1, 3, 7 and 21 days, and blunders
  from your own games are turned into puzzles ("mistake trainer").
- **Weak spots**, each with a button that starts the drill for it.

### Puzzles by voice
The puzzles are never shown. The app reads out where every piece is ("White: King g1,
Rook e1, pawns f2, g2, h2. Black: …"). In game puzzles it reads the move list from the
start of the game instead. You say your move. You can ask "where is my queen", "what is
on e4", "repeat" or "hint". In practice mode you can also say "peek", but a puzzle you
peeked at doesn't count as solved. There are 700 built-in puzzles; pick them by
difficulty, by theme, from a whole game, or from your own mistakes.

### Simul by voice
The simul works like a real one. The opponent announces their move ("Board 2. Knight
takes e5.") and you answer with your move ("bishop b5"). The app repeats your move back
and moves on to the next board. If a move is illegal or unclear, the app tells you why,
for example "no knight of yours can reach d5", "the way to f4 is blocked" or "that knight
is pinned". In practice games an optional **blunder guard** asks "are you sure?" before a
move that hangs a piece. After the game you hear a short debrief, and the result screen
can be driven by voice ("again", "review", "done").

### Lesson before the first step
Square colours starts with a lesson: the rule on a board (on a, c, e and g, odd is dark; on b, d, f
and h, even is dark), then practice with an explanation after every answer, until four in a row are
right. None of it counts. It comes by itself once; **Repeat the lesson** on the path and **Lesson** at
the drill bring it back.

### Memory ladder
**Practice → Memory ladder** tells you a position in notation (`Kg1`, `Nf3`, `e4` for a pawn),
written and read aloud, without showing it. Then you place the pieces on an empty board by tapping. It starts with one piece; each time everything is right the next position has one more.
After a mistake you see what was missed and get a new position with the same number. Your best and
the number you reached are saved.

### Plane mode
**Practice → Plane mode** is for playing without internet and without talking. Type your
moves in notation (`Nf3`, `exd5`, `O-O`, `e8=Q`); the reply is spoken and shown in
notation. **Show board** opens the board and keeps it open until you hide it; each position
you look at counts as one peek. The speaker button turns the sound off, and the microphone
is never used. Capital letters are taken literally (`Bxc3` is the bishop,
`bxc3` the pawn), and lower case works where it is clear (`nf3`).

The card says **"Saved on this device"** once the app can be opened offline. On iPhone, the
Home Screen app keeps its own copy, so open it once while online before you fly.

### Drills
Square colours · Diagonals · Knight jumps · Is it check? · Position memory · Follow the
moves · Two-board tracking · Line of sight · Crossing lines · Knight neighbours.

Each drill has levels, and a **60-second sprint** mode with a personal best.

### Session controls
- **Pause** with the pause button, the `P` key or by saying "pause". The app also pauses
  by itself when it goes to the background and recaps where you were when you come back.
- **Eyes closed mode** (Settings → Training) turns the screen black during a session:
  tap anywhere to talk, hold to pause. It needs the voice turned on.
- "slower" and "faster" change the speaking speed on the spot.

### Weakness tracking
Every answer, puzzle and game move is logged. Each move in your games is analysed for
hung pieces, missed captures, missed mates, mates you allowed, missed winning tactics and
illegal-move attempts (grouped by cause).

The app scores you in 10 areas: geometry, knight moves, memory, tracking, checks, hanging
pieces, tactics, mates, multi-board play and speed. The **Progress** tab shows the trend
of each area, your weakest areas with a drill for each, puzzle results by theme and your
game history. You can replay any game move by move in **Review**: step with the arrow
keys, jump to the next mistake, autoplay, and copy or share the PGN.

## Voice commands

| Say | Does |
|---|---|
| `knight f3` · `e4` · `e takes d5` | Make a move (pawns need no piece name) |
| `rook a d1` · `knight b d7` | Pick which piece when two can reach the square |
| `castles kingside` / `queenside` | Castle ("short castle", "long castle" also work) |
| `e8 queen` | Promote |
| `repeat` | Repeat the last announcement |
| `last moves` · `moves` | Hear the last two moves, or the whole game |
| `position` · `white pieces` · `black pieces` | Read the position (an assist) |
| `where is my queen` · `what is on e4` | Ask about one piece or square (an assist) |
| `take back` | Undo a misheard move |
| `offer draw` · `resign` | Offer a draw or resign this board |
| `hint` · `solution` · `next` | In puzzles |
| `peek` | Show the board for 5 seconds (practice only) |
| `pause` · `resume` | Pause the session |
| `slower` · `faster` | Change the speaking speed |
| `again` · `review` · `done` | On the result screen |

You can also type moves (`Nf3`, `nf3`, `g1f3`) or use the on-screen keypad. With
hands-free mode on (the default), the mic reopens by itself after the app finishes
speaking. The full list is in **Settings → What you can say**.

## Keyboard (laptop)

| Key | Does |
|---|---|
| `1` `2` `3` `4` | Path · Practice · Progress · Settings |
| `?` | Show the keyboard shortcuts |
| `Space` | Push-to-talk in a session |
| `P` | Pause / resume a session |
| `Esc` | Leave a session (the browser Back button does the same) |
| `←` `→` `Home` `End` `M` | In Review: step, jump to start/end, next mistake |

## Installing

- **iPhone / iPad**: open the site in Safari, tap **Share → Add to Home Screen**. The app
  then opens full screen with its own launch screen and works offline.
- **Android / Chrome / Edge**: use the **Install** button on the home screen or in
  Settings.
- **Mac (Safari)**: **File → Add to Dock**.

When a new version is available the app shows an "Update" notice instead of reloading
under you, and never in the middle of a session.

## Browser support

- **Speech output** works in every modern browser.
- **Speech recognition** needs Chrome or Edge (desktop or Android) or Safari (macOS or
  iOS). Firefox has no speech recognition, so you type or tap moves there instead.
  Recognition is provided by the browser, and some browsers (Chrome, for one) send the
  audio to their own servers for it, so it usually needs an internet connection.
  Everything else works offline, and Blindr itself sends nothing anywhere.
- **iPhone**: in installed (Home Screen) mode iOS sometimes blocks the microphone. If
  the mic doesn't work there, the app says so; open it in Safari itself, or type and tap
  your moves.
- Using a headset makes recognition more reliable and stops the mic from picking up the
  app's own voice.

## Your data

Progress lives in the browser's storage on this device. **Settings → App and data** lets
you export a backup (on iPhone through the share sheet), import one, ask the browser to
protect the storage from being cleared, and reset everything. The app reminds you to
back up now and then.

## What's in this version, and what isn't

Added in the "Nocturne" overhaul:

- A new look: dark "Nocturne" and light "Daybook" themes (or follow the system), four
  board themes, a drawn piece set and icon set, bundled fonts, and a laptop layout with a
  sidebar and two columns.
- Resume an interrupted game or simul.
- Today card (daily goal, streak, activity calendar) and the simul-readiness score.
- Mistake trainer and the missed-puzzle retry queue.
- 60-second sprints with personal bests, and three new drills (Line of sight, Crossing
  lines, Knight neighbours).
- Eyes closed mode, pause/resume with a spoken recap, and auto-pause in the background.
- New voice commands: pause, resume, slower, faster, last moves; again, review, done.
- Blunder guard in practice games, a spoken debrief, and a voice-driven result screen.
- Review upgrades: PGN copy/share, keyboard navigation, next mistake, autoplay.
- Four bonus steps after the final, and 150 more puzzles (700 in total).
- PWA work: update notice instead of a forced reload, install help per platform, iPhone
  launch screens, app shortcuts, protected storage, share-sheet backups, keyboard
  shortcuts.
- Many fixes to the spoken-move parser and to speech handling on iOS.

Added since: **Plane mode**, typed games that work offline. **Memory ladder**, placing a position given in notation, with one more piece each time.

Considered and left out:

- **Not planned**: accounts, cloud sync and leaderboards; online play against people;
  push reminders; other languages; a bundled offline speech model; lock-screen or
  background play; an opening trainer, analysis board or sighted play; XP and coins.
- **Maybe later**: a one-tap "today's session" playlist; a puzzle pack from real games;
  tapping moves on a blank board; an interactive voice tutorial; playing on from a puzzle
  position and an endgame trainer; moving the engine into a Web Worker; teaching the app
  your own speech corrections; adaptive difficulty; famous miniatures to follow; a move
  clock; mastery stars per step.

## Development

```bash
npm install
npm run dev        # dev server at http://localhost:5173
npm test           # unit tests (rules/perft, parser, training logic)
npm run build      # type-check + production build into dist/
npm run preview    # serve the build at http://localhost:4173
npm run e2e        # browser tests against the running preview server (see below)
npm run puzzles    # regenerate src/data/puzzles.json (seeded, takes a few minutes)
npm run icons      # re-render the icons and iPhone launch screens (needs Playwright)
```

`npm run e2e` and `npm run icons` need Playwright with Chromium, which is not a
dependency of this project: install it yourself (`npm i -D playwright && npx playwright
install chromium`) before running them. For the e2e tests, run `npm run build` and
`npm run preview` first.

Code layout:
- `src/chess`: board, rules, SAN, engine search, evaluation, opening book, human-like
  bots, move analysis
- `src/voice`: speech output, recognition, and a lenient parser for spoken moves and
  commands
- `src/training`: the path, drills, puzzle generation and selection, weakness scoring,
  activity, the retry queue and the mistake trainer
- `src/ui`: the app frame, screens, and the full-screen session views for drills, puzzles
  and simuls
- `src/styles`: design tokens and component styles

## Deploying (GitHub Pages)

`.github/workflows/deploy.yml` runs the tests and the build on every push. On `main` it
also deploys to GitHub Pages (**Settings → Pages → Source: GitHub Actions**).

The build uses relative paths, so any static host works too: upload the `dist/` folder.

## Notes

- The bot levels (400–1400) are tuned to behave like human players of that rating. They
  play book openings, sometimes miss threats and sometimes make random moves. The levels
  are correctly ordered relative to each other, but their match to human ratings is
  approximate. The bonus step against the ~800 bots gives you a safety margin.
