# Blindr – blindfold chess trainer

A web app (installable as a PWA on phone and desktop) that trains you step by step
toward one goal: **winning a 3-board blindfold simul against ~600-rated players.**

Everything runs in the browser: the chess engine, the bots, the puzzle checker and the
weakness analysis. There's no server and no account, and progress is stored on the device.

## How it works

### The path
You follow 17 steps. A step unlocks once you've hit the goal of the one before it, and you
can repeat any step you've finished.

| Stage | Steps |
|---|---|
| Board vision | Square colours · Diagonals · Knight jumps · Is it check? |
| Memory | Position memory · Blindfold mate in 1 · Follow the moves |
| First games | Blindfold tactics · First blindfold game (~400) · Listen and strike · Beat a 600 blindfold |
| Two boards | Busy positions · Two-board tracking · 2-board blindfold simul |
| Three boards | Longer games, then strike · 3-board simul (qualifier: 2 of 3 points) |
| The goal | **FINAL: win a 3-board blindfold simul**: win all three games, no peeking, no assists |

### Puzzles by voice
The puzzles are never shown. The app reads out where every piece is ("White: King g1,
Rook e1, pawns f2, g2, h2. Black: …"). In game puzzles it reads the move list from the
start of the game instead. You say your move. You can ask "where is my queen", "what is
on e4", "repeat" or "hint". In practice mode you can also say "peek", but a puzzle you
peeked at doesn't count as solved.

### Simul by voice
The simul works like a real one. The opponent announces their move ("Board 2. Knight
takes e5.") and you answer with your move ("bishop b5"). The app repeats your move back
and moves on to the next board. If a move is illegal or unclear, the app tells you why,
for example "no knight of yours can reach d5", "the way to f4 is blocked" or "that knight
is pinned".

### Exercises
- Square colours
- Diagonals
- Knight paths
- Is it check?
- Position memory
- Following a game's moves
- Two-board tracking

### Weakness tracking
Every answer, puzzle and game move is logged. Each move in your games is analysed for
these errors:
- hung pieces
- missed captures
- missed mates
- mates you allowed
- missed winning tactics
- illegal-move attempts, grouped by cause

The app scores you in 10 areas: geometry, knight moves, memory, tracking, checks, hanging
pieces, tactics, mates, multi-board play and speed. The **Progress** tab shows your
weakest areas with a drill for each. The puzzle picker gives you more puzzles of the
themes you miss, such as forks, pins, skewers and back-rank mates. You can replay any
game move by move in **Review**.

## Voice commands

| Say | Does |
|---|---|
| `knight f3` · `e4` · `e takes d5` | Make a move (pawns need no piece name) |
| `rook a d1` · `knight b d7` | Pick which piece when two can reach the square |
| `castles kingside` / `queenside` | Castle ("short castle", "long castle" also work) |
| `e8 queen` | Promote |
| `repeat` | Repeat the last announcement |
| `moves` | Read this board's move list |
| `position` · `white pieces` · `black pieces` | Read the position (an assist) |
| `where is my queen` · `what is on e4` | Ask about one piece or square (an assist) |
| `take back` | Undo a misheard move |
| `offer draw` · `resign` | Offer a draw or resign this board |
| `hint` · `solution` · `next` | In puzzles |
| `peek` | Show the board for 5 seconds (practice only) |

You can also type moves (`Nf3`, `nf3`, `g1f3`) or use the on-screen keypad. Press
**Space** for push-to-talk and **Esc** to leave a session. With hands-free mode on (the
default), the mic reopens by itself after the app finishes speaking.

## Browser support

- **Speech output** works in every modern browser.
- **Speech recognition** needs Chrome or Edge (desktop or Android) or Safari (macOS or
  iOS). Firefox has no speech recognition, so you type or tap moves there instead.
  Chrome sends speech audio to Google's servers for recognition, so recognition usually
  needs an internet connection. Everything else works offline.
- **iPhone**: install with Share → Add to Home Screen. In installed (standalone) mode iOS
  sometimes blocks the microphone. If the mic doesn't work there, open the app in Safari
  itself.
- Using a headset makes recognition more reliable and stops the mic from picking up the
  app's own voice.

## Development

```bash
npm install
npm run dev        # dev server at http://localhost:5173
npm test           # unit tests (rules/perft, parser, training logic)
npm run build      # type-check + production build into dist/
npm run preview    # serve the build at http://localhost:4173
npm run e2e        # browser tests (Playwright) against the running preview server
npm run puzzles    # regenerate src/data/puzzles.json (seeded, takes a few minutes)
npm run icons      # re-render the PNG icons (needs Playwright)
```

Code layout:
- `src/chess`: board, rules, SAN, engine search, evaluation, opening book, human-like
  bots, move analysis
- `src/voice`: speech output, recognition, and a lenient parser for spoken moves and
  commands
- `src/training`: the path, exercises, puzzle generation and selection, weakness scoring
- `src/ui`: screens and the full-screen session views for drills, puzzles and simuls

## Deploying (GitHub Pages)

`.github/workflows/deploy.yml` runs the tests and the build on every push. On `main` it
also deploys to GitHub Pages. To turn deploying on:
1. Merge into `main`.
2. In the repo, open **Settings → Pages → Build and deployment** and set **Source** to
   **GitHub Actions**.

The app will then be at `https://<user>.github.io/Blindr/`. The build uses relative
paths, so any static host works too: upload the `dist/` folder.

## Notes

- The bot levels (400–1400) are tuned to behave like human players of that rating. They
  play book openings, sometimes miss threats and sometimes make random moves. The levels
  are correctly ordered relative to each other, but their match to human ratings is
  approximate. Once you pass the final step, try a simul against the 800 bots for a
  safety margin.
- Back up your progress from **Settings → Export backup**. Progress is stored in the
  browser and is lost if you clear site data.
