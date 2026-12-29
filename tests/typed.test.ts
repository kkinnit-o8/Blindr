import { describe, expect, it } from 'vitest';
import { Position } from '../src/chess/board.ts';
import { Game } from '../src/chess/game.ts';
import { isNotation, parseCommand, parseTypedMove } from '../src/voice/parse.ts';
import { movesNotation, numberedSan, typedWords } from '../src/ui/session/gamestate.ts';
import { normalize } from '../src/store.ts';

const at = (fen: string): Position => Position.fromFEN(fen);
const played = (p: Position, text: string): string => {
  const r = parseTypedMove(p, text);
  return r.type === 'move' ? p.san(r.move) : `${r.type}: ${'message' in r ? r.message : ''}`;
};

describe('typed notation', () => {
  it('reads the notation of every legal move in many positions back to exactly that move', () => {
    let seed = 7;
    const rnd = (n: number): number => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const starts = [undefined, 'r3k2r/pPppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', '8/PPP4k/8/8/8/8/4Kppp/8 w - - 0 1', '4k3/1b6/8/1N1N4/2p5/1N1P3b/1P4P1/R2QK2R w KQ - 0 1'];
    let checked = 0;
    for (let g = 0; g < 24; g++) {
      const p = starts[g % 4] ? at(starts[g % 4]!) : new Game().pos;
      for (let ply = 0; ply < 60; ply++) {
        const legal = p.legalMoves();
        if (!legal.length) break;
        for (const m of legal) {
          const san = p.san(m);
          for (const t of [san, san.replace(/[+#]/g, ''), `${ply + 1}. ${san}`, san.replace(/O/g, '0'), san.replace('=', '')]) {
            const r = parseTypedMove(p, t);
            if (r.type !== 'move' || p.san(r.move) !== san) throw new Error(`${t} in ${p.toFEN()} gave ${JSON.stringify(r)}`);
            if (!isNotation(t)) throw new Error(`${t} is not seen as notation`);
          }
          checked++;
        }
        p.makeMove(legal[rnd(legal.length)]);
      }
    }
    expect(checked).toBeGreaterThan(10000);
  }, 30000); // tens of thousands of parses: slow machines need more than the default 5 s

  it('takes the case of B and b literally', () => {
    const both = at('4k3/8/8/8/8/2n5/1P6/B3K3 w - - 0 1'); // bxc3 is legal, the bishop is behind the pawn
    expect(played(both, 'bxc3')).toBe('bxc3');
    expect(played(both, 'Bxc3')).toMatch(/^illegal: .*bishop/);
    const two = at('4k3/8/8/8/8/2n5/1P1B4/4K3 w - - 0 1');
    expect(played(two, 'bxc3')).toBe('bxc3');
    expect(played(two, 'Bxc3')).toBe('Bxc3');
    expect(played(two, 'bc3')).toBe('ambiguous: Which one: bxc3 or Bxc3?');
  });

  it('accepts lower case where it is clear', () => {
    const p = new Game().pos;
    expect(played(p, 'nf3')).toBe('Nf3');
    expect(played(p, 'g1f3')).toBe('Nf3');
    expect(played(p, 'b1c3')).toBe('Nc3');
    expect(played(p, 'knight f3')).toBe('Nf3');
    expect(played(at('4k3/8/8/8/8/8/8/4KB2 w - - 0 1'), 'bc4')).toBe('Bc4');
    expect(played(at('4k3/8/8/8/8/8/8/4K2R w K - 0 1'), 'o-o')).toBe('O-O');
  });

  it('does not turn a push into a capture', () => {
    const p = at('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1');
    expect(played(p, 'd5')).toBe('ambiguous: To capture there, type exd5.');
    expect(played(p, 'D5')).toBe('ambiguous: To capture there, type exd5.');
    expect(played(at('4k3/8/8/3Pp3/8/8/8/4K3 w - e6 0 1'), 'e6')).toBe('ambiguous: To capture there, type dxe6.');
    expect(played(p, 'exd5')).toBe('exd5');
    expect(played(p, 'ed5')).toBe('exd5');
  });

  it('ignores punctuation, "check" and Caps Lock', () => {
    const p = at('4k3/8/8/8/8/2n5/1P1B4/4K3 w - - 0 1');
    for (const t of ['Bxc3.', 'Bxc3,', 'Bxc3 ', 'Bxc3!?', 'BXC3']) expect(played(p, t), t).toBe('Bxc3');
    const q = at('4k3/8/8/8/1P6/8/8/4KB2 w - - 0 1');
    for (const t of ['Bb5.', 'Bb5+', 'Bb5+.', 'Bb5 check', 'BB5', 'bb5']) expect(played(q, t), t).toBe('Bb5+');
    expect(played(new Game().pos, 'NF3')).toBe('Nf3');
    expect(played(new Game().pos, 'E4')).toBe('e4');
    expect(played(new Game().pos, 'B4')).toBe('b4');
  });

  it('never plays something else instead of an impossible move', () => {
    const p = new Game().pos;
    expect(played(p, 'bb4')).toMatch(/^illegal: .*bishop/);
    const b5 = at('4k3/8/8/1P6/8/8/6B1/4K3 w - - 0 1');
    expect(played(b5, 'bxc6')).toMatch(/^illegal: .*nothing on c6/);
    expect(played(b5, 'bc6')).toBe('Bc6+');
    const cap = at('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1');
    for (const t of ['take back my move', 'take back my last move', 'takes', 'banana']) expect(played(cap, t), t).toMatch(/^none/);
    expect(parseCommand('take back my last move')?.cmd).toBe('undo');
    expect(played(at('4k3/8/8/8/8/8/8/3QK3 w - - 0 1'), 'Rd1d4')).toBe('illegal: Illegal: the piece on d1 is a queen, not a rook.');
  });

  it('asks which piece when two can go, in notation', () => {
    const p = at('4k3/8/8/8/8/8/8/1N2KN2 w - - 0 1');
    expect(played(p, 'Nd2')).toMatch(/^ambiguous: Which one: (Nbd2 or Nfd2|Nfd2 or Nbd2)\?$/);
    expect(played(p, 'Nbd2')).toBe('Nbd2');
  });

  it('leaves commands alone', () => {
    for (const c of ['repeat', 'moves', 'resign', 'draw', 'help', 'yes', 'no', 'board', 'pause', 'undo']) expect(isNotation(c)).toBe(false);
  });
});

describe('plane mode text', () => {
  it('numbers moves', () => {
    expect(numberedSan('e4', 0)).toBe('1. e4');
    expect(numberedSan('Nf6', 23)).toBe('12… Nf6');
    expect(movesNotation(['e4', 'e5', 'Nf3'])).toBe('1. e4 e5 2. Nf3');
    expect(movesNotation(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'], 2)).toBe('2. Nf3 Nc6 3. Bb5 a6');
    expect(movesNotation(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'], 2)).toBe('1. e4 e5 2. Nf3 Nc6 3. Bb5');
  });

  it('says type instead of say', () => {
    expect(typedWords('Say yes to confirm, or say done.')).toBe('Type yes to confirm, or type done.');
  });
});

describe('plane mode storage', () => {
  it('keeps the typed flag of a saved game and fills in the preferences', () => {
    const board = { rec: { userColor: 0, sans: ['e4'], result: 'unfinished' }, done: false, losingStreak: 0 };
    const active = (typed?: boolean): unknown => ({ launch: { type: 'game', boards: 1, level: 'b600', color: 'white', strict: 'free', typed }, boards: [board], turn: 0 });
    expect(normalize({ active: active(true) }).active?.launch.typed).toBe(true);
    expect(normalize({ active: active() }).active?.launch.typed).toBeUndefined();
    expect(normalize({}).settings.practice.plane).toEqual({ boards: 1, level: 'b600', color: 'white', sound: true });
  });
});
