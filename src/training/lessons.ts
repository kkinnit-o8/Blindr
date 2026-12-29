// Short lessons that come before a drill: how to work the answer out, shown on a board.
import { fileOf, isLightSquare, parseSq, rankOf, sqName } from '../chess/board.ts';
import { data } from '../store.ts';
import type { ExerciseId } from './exercises.ts';

export interface LessonCard {
  text: string;
  /** Squares outlined on the board. */
  marks: string[];
}

export interface Lesson {
  cards: LessonCard[];
}

export const LESSONS: Partial<Record<ExerciseId, Lesson>> = {
  colors: {
    cards: [
      { text: 'First, a trick you can use without a board. Every square is light or dark. The bottom left corner, a1, is dark.', marks: ['a1'] },
      { text: 'Go up one square and the colour changes. So on the a-file, odd numbers are dark and even numbers are light.', marks: ['a1', 'a3', 'a5', 'a7'] },
      { text: 'The b-file is the other way round: even numbers are dark and odd numbers are light.', marks: ['b2', 'b4', 'b6', 'b8'] },
      { text: 'The files take turns like that. On a, c, e and g, odd is dark. On b, d, f and h, even is dark.', marks: ['a1', 'c1', 'e1', 'g1', 'b2', 'd2', 'f2', 'h2'] },
      { text: 'Example: e4. On the e-file, odd is dark. 4 is even, so e4 is light.', marks: ['e4'] },
    ],
  },
};

/** Why a square is light or dark, by the rule of the lesson. */
export function colourReason(s: number): string {
  const name = sqName(s);
  const rank = rankOf(s) + 1;
  return `On the ${name[0]}-file, ${fileOf(s) % 2 ? 'even' : 'odd'} is dark. ${rank} is ${rank % 2 ? 'odd' : 'even'}, so ${name} is ${isLightSquare(s) ? 'light' : 'dark'}.`;
}

export const markedSquares = (card: LessonCard): number[] => card.marks.map(parseSq);

/** Lessons come by themselves until they were seen, unless the matching step is already done. */
export function lessonDue(id: ExerciseId): boolean {
  return !!LESSONS[id] && !data.lessons[id] && !data.path[id]?.completedAt;
}
