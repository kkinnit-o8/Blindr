import { describe, expect, it } from 'vitest';
import { Game } from '../src/chess/game.ts';
import { lastMovesSentences, moveListSentences, setNato, speechify } from '../src/voice/say.ts';

describe('speechify', () => {
  it('spells squares and lone file letters so TTS does not read them as words', () => {
    expect(speechify('a4')).toBe('A 4');
    expect(speechify('Is a4 a light square?')).toBe('Is A 4 a light square?');
    expect(speechify('e takes d5 en passant')).toBe('E takes D 5 en passant');
    expect(speechify('Rook b takes c6')).toBe('Rook B takes C 6');
    expect(speechify('Illegal: you have no rook on the a file.')).toBe('Illegal: you have no rook on the A file.');
    expect(speechify('there is nothing on d3 for a pawn to capture')).toBe('there is nothing on D 3 for a pawn to capture');
    expect(speechify('1... e5.')).toBe('1. E 5.');
  });
  it('reads raw notation as words', () => {
    expect(speechify('O-O')).toBe('castles king side');
    expect(speechify('Best was O-O-O.')).toBe('Best was castles queen side.');
    expect(speechify('0-0+')).toBe('castles king side, check');
    expect(speechify('Nf3')).toBe('Knight F 3');
    expect(speechify('Qxh7#')).toBe('Queen takes H 7, checkmate');
    expect(speechify('Nbd7')).toBe('Knight B D 7');
    expect(speechify('Rd1xd5')).toBe('Rook from D 1 takes on D 5');
    expect(speechify('exd5')).toBe('E takes D 5');
    expect(speechify('e8=Q+')).toBe('E 8, promotes to queen, check');
    expect(speechify('Castles kingside')).toBe('Castles king side');
  });
  it('uses NATO words when asked', () => {
    setNato(true);
    try {
      expect(speechify('Knight f3')).toBe('Knight Foxtrot 3');
      expect(speechify('e takes d5')).toBe('Echo takes Delta 5');
      expect(speechify('the a file')).toBe('the Alpha file');
    } finally {
      setNato(false);
    }
  });
});

describe('lastMovesSentences', () => {
  const g = Game.fromSans(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Bxc6']);
  it('reads only the last full moves, with their numbers', () => {
    expect(lastMovesSentences(g.history)).toEqual(['3. Bishop b5, a6.', '4. Bishop takes c6.']);
    expect(lastMovesSentences(g.history, 1)).toEqual(['4. Bishop takes c6.']);
    expect(lastMovesSentences(g.history.slice(0, 6), 1)).toEqual(['3. Bishop b5, a6.']);
    expect(lastMovesSentences(g.history, 99)).toEqual(moveListSentences(g.history));
    expect(lastMovesSentences([])).toEqual(['No moves have been played yet.']);
  });
  it('keeps the real move numbers in a game that starts from a position with Black to move', () => {
    const b = Game.fromSans(['Kd7', 'Kd2', 'Kc6'], '4k3/8/8/8/8/8/8/4K3 b - - 0 31');
    expect(lastMovesSentences(b.history, 5)).toEqual(['31... King d7.', '32. King d2, King c6.']);
    expect(lastMovesSentences(b.history, 1)).toEqual(['32. King d2, King c6.']);
  });
});
