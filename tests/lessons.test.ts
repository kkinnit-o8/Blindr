import { beforeEach, describe, expect, it } from 'vitest';
import { ALL_SQUARES, isLightSquare, parseSq, sqName } from '../src/chess/board.ts';
import { LESSONS, colourReason, lessonDue, markedSquares } from '../src/training/lessons.ts';
import { data, normalize } from '../src/store.ts';

describe('square colours lesson', () => {
  beforeEach(() => {
    data.lessons = {};
    data.path = {};
  });

  it('gives the right reason for every square', () => {
    for (const s of ALL_SQUARES) {
      const m = /^On the (.)-file, (odd|even) is dark\. (\d) is (odd|even), so (..) is (light|dark)\.$/.exec(colourReason(s))!;
      expect(m[5]).toBe(sqName(s));
      expect(m[1] + m[3]).toBe(sqName(s));
      expect(m[4]).toBe(Number(m[3]) % 2 ? 'odd' : 'even');
      expect(m[6]).toBe(m[2] === m[4] ? 'dark' : 'light'); // the reason leads to the answer
      expect(m[6]).toBe(isLightSquare(s) ? 'light' : 'dark'); // and the answer is true
    }
    expect(colourReason(parseSq('e4'))).toBe('On the e-file, odd is dark. 4 is even, so e4 is light.');
  });

  it('marks dark squares in the cards about dark squares, and e4 (light) in the example', () => {
    const cards = LESSONS.colors!.cards;
    for (const c of cards.slice(0, -1)) for (const s of markedSquares(c)) expect(isLightSquare(s), sqName(s)).toBe(false);
    expect(isLightSquare(markedSquares(cards.at(-1)!)[0])).toBe(true);
  });

  it('comes by itself until it was seen or the step is done', () => {
    expect(lessonDue('colors')).toBe(true);
    expect(lessonDue('memory')).toBe(false);
    data.path = { colors: { attempts: 3 } };
    expect(lessonDue('colors')).toBe(true); // tried without a lesson: it still helps
    data.path = { colors: { attempts: 3, completedAt: 1 } };
    expect(lessonDue('colors')).toBe(false);
    data.path = {};
    data.lessons = { colors: 1 };
    expect(lessonDue('colors')).toBe(false);
  });

  it('is stored, and old data without it loads', () => {
    expect(normalize({ version: 2 }).lessons).toEqual({});
    expect(normalize({ version: 2, lessons: { colors: 5, x: 'no' } }).lessons).toEqual({ colors: 5 });
    expect(normalize({ version: 2 }).ladder).toEqual({ best: 0, next: 1, tries: 0 });
    expect(normalize({ version: 2, ladder: { best: 99, next: -3, tries: 'x' } }).ladder).toEqual({ best: 32, next: 1, tries: 0 });
  });
});
