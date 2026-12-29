// Starts a session (drill, puzzles or game), then shows the result and records path progress.
import { SessionShell } from './shell.ts';
import { runExercise } from './exercise.ts';
import { runPuzzles } from './puzzle.ts';
import { lastGameRecordId, runGame } from './game.ts';
import { runLadder } from './ladder.ts';
import { runLesson } from './lesson.ts';
import { EXERCISES } from '../../training/exercises.ts';
import { CORE_STEPS, STEPS, isUnlocked, recordStepAttempt } from '../../training/path.ts';
import type { Step } from '../../training/path.ts';
import { lessonDue } from '../../training/lessons.ts';
import type { Launch, SessionResult } from '../../training/types.ts';
import { isAbort, voice } from '../../voice/speech.ts';
import { h } from '../dom.ts';
import type { Child } from '../dom.ts';
import { botLevel } from '../../chess/bot.ts';
import { POSITION_LEVELS, GAME_LEVELS } from '../../training/puzzlegen.ts';
import { recommendations } from '../../training/weakness.ts';
import { recordActivity } from '../../training/activity.ts';
import { data, flush, save } from '../../store.ts';
import { icon } from '../icons.ts';
import type { IconName } from '../icons.ts';
import { stat } from '../kit.ts';
import { activeInfo, dropActive } from '../model.ts';

let active: SessionShell | null = null;
let onDone: (() => void) | null = null;

export function setSessionDoneHandler(fn: () => void): void {
  onDone = fn;
}

export function sessionActive(): boolean {
  return !!active;
}

export function launchTitle(l: Launch): string {
  if (l.type === 'ladder') return 'Memory ladder';
  if (l.type === 'exercise') return l.sprintSec ? `${EXERCISES[l.exercise].title} · ${l.sprintSec}s sprint` : EXERCISES[l.exercise].title;
  if (l.type === 'puzzles') {
    if (l.source === 'mistakes') return 'Your mistakes';
    if (l.source === 'missed') return 'Missed puzzles';
    const names = l.levels.map((lv) => (l.source === 'game' ? GAME_LEVELS[lv]?.label : POSITION_LEVELS[lv]?.label)).filter(Boolean);
    return `${l.source === 'game' ? 'Game puzzles' : 'Blindfold puzzles'}${names.length === 1 ? ` · ${names[0]}` : ''}`;
  }
  const g = l.resume && data.active ? data.active.launch : l;
  if (g.typed) return `Plane mode${g.boards > 1 ? ` · ${g.boards} boards` : ''} vs ${botLevel(g.level).label}`;
  return g.boards > 1 ? `${g.boards}-board simul vs ${botLevel(g.level).label}` : `Blindfold game vs ${botLevel(g.level).label}`;
}

const pct = (a: number, b: number): number => (b ? Math.round((a / b) * 100) : 0);

function resultStats(res: SessionResult): HTMLElement {
  const tiles: HTMLElement[] = [];
  if (res.type === 'exercise') {
    if (res.sprint) tiles.push(stat('Correct', res.correct), stat('Previous best', res.sprint.best || '–'), stat('Accuracy', `${pct(res.correct, res.total)}%`));
    else tiles.push(stat('Correct', `${res.correct}/${res.total}`), stat('Accuracy', `${pct(res.correct, res.total)}%`), stat('Avg time', `${(res.avgMs / 1000).toFixed(1)}s`));
  } else if (res.type === 'puzzles') {
    tiles.push(stat('Solved first try', `${res.solved}/${res.total}`), stat('Accuracy', `${pct(res.solved, res.total)}%`));
  } else if (res.type === 'ladder') {
    tiles.push(stat('Most pieces', res.best || '–'), stat('Previous best', res.prevBest || '–'), stat('Right', `${res.right}/${res.tries}`));
  } else {
    const n = (r: string): number => res.boards.filter((b) => b.result === r).length;
    tiles.push(stat('Points', `${res.points}/${res.boards.length}`), stat('Won · Drawn · Lost', `${n('win')} · ${n('draw')} · ${n('loss')}`), stat('Peeks', res.peeks), stat('Assists', res.assists));
  }
  return h('div', { class: 'stats' }, ...tiles);
}

function headline(res: SessionResult): string {
  if (res.type === 'exercise') {
    if (res.sprint) return res.sprint.isBest ? 'New personal best' : 'Sprint finished';
    const p = pct(res.correct, res.total);
    return p === 100 ? 'Flawless' : p >= 85 ? 'Strong set' : p >= 60 ? 'Set complete' : 'Tough set';
  }
  if (res.type === 'puzzles') return res.total && res.solved === res.total ? 'Clean sweep' : 'Puzzles complete';
  if (res.type === 'ladder') return res.best > res.prevBest ? 'New personal best' : res.best ? `${res.best} piece${res.best === 1 ? '' : 's'} remembered` : 'Not this time';
  if (res.boards.length > 1) return res.boards.every((b) => b.result === 'win') ? 'Simul swept' : 'Simul finished';
  const r = res.boards[0]?.result;
  return r === 'win' ? 'You won' : r === 'loss' ? 'You lost' : r === 'draw' ? 'Draw' : 'Game over';
}

function spokenSummary(res: SessionResult): string {
  if (res.type === 'exercise') return res.sprint ? `${res.correct} correct in ${res.sprint.seconds} seconds.${res.sprint.isBest ? ' A new personal best!' : ''}` : `${res.correct} out of ${res.total} right.`;
  if (res.type === 'puzzles') return `${res.solved} out of ${res.total} solved on the first try.`;
  return '';
}

function hero(ic: IconName, kind: 'pass' | 'fail' | 'neutral', eyebrow: string, title: string, text?: Child): HTMLElement {
  return h('div', { class: 'result-hero' }, h('div', { class: `result-badge ${kind}` }, icon(ic, 30)), h('div', { class: 'eyebrow' }, eyebrow), h('h2', {}, title), text ? h('p', { class: 'result-text' }, text) : null);
}

export async function startSession(launch: Launch, stepId?: string): Promise<void> {
  if (active) return;
  voice.unlock();
  const step: Step | undefined = stepId ? STEPS.find((s) => s.id === stepId) : undefined;
  const title = step ? step.title : launchTitle(launch);
  const shell = new SessionShell(title, { typed: launch.type === 'game' && launch.typed, visual: launch.type === 'ladder' });
  active = shell;
  const prevRecord = lastGameRecordId();
  let res: SessionResult | null = null;
  let aborted = false;
  let failure = '';
  let lessonDone = false;
  try {
    if (launch.type === 'exercise') {
      if (!launch.sprintSec && (launch.lesson || lessonDue(launch.exercise))) {
        await runLesson(shell, launch.exercise);
        lessonDone = true;
      }
      res = await runExercise(shell, launch);
    }
    else if (launch.type === 'puzzles') res = await runPuzzles(shell, launch);
    else if (launch.type === 'ladder') res = await runLadder(shell, launch);
    else res = await runGame(shell, launch, stepId);
  } catch (e) {
    if (!isAbort(e)) {
      console.error(e);
      failure = (e as Error)?.message || 'Unknown error';
    }
    aborted = true;
  }
  voice.abort();
  recordActivity(shell.activeMs());
  if (res?.type === 'game' && res.aborted) aborted = true;

  const passedNow = step && res && !aborted ? recordStepAttempt(step.id, res) : false;
  const passed = step && res && !aborted ? step.pass(res) : false;
  save();
  flush();

  let closed = false;
  const close = (opts: { navigateTo?: string; keepHistory?: boolean } = {}): void => {
    if (closed) return;
    closed = true;
    shell.close(opts);
    active = null;
    onDone?.();
  };
  const again = (): void => {
    close({ keepHistory: true });
    // The ladder goes on where it stopped.
    void startSession(launch.type === 'game' ? { ...launch, resume: false } : launch.type === 'ladder' ? { ...launch, start: data.ladder.next } : launch.type === 'exercise' ? { ...launch, lesson: launch.lesson && !lessonDone } : launch, stepId);
  };
  const newRecord = launch.type === 'game' && lastGameRecordId() !== prevRecord ? lastGameRecordId() : '';
  const review = newRecord ? (): void => close({ navigateTo: `#/review/${newRecord}` }) : null;
  // Bonus steps open together after the final, so nothing is "unlocked next" there.
  const isFinal = !!step && !step.bonus && CORE_STEPS[CORE_STEPS.length - 1] === step;
  const nextStep = passed && step && !step.bonus && !isFinal ? STEPS[STEPS.indexOf(step) + 1] : undefined;
  const goNext =
    nextStep && isUnlocked(nextStep.id)
      ? (): void => {
          close({ keepHistory: true });
          void startSession(nextStep.launch, nextStep.id);
        }
      : null;
  const saved = aborted && launch.type === 'game' ? activeInfo() : null;
  const resume = saved
    ? (): void => {
        close({ keepHistory: true });
        void startSession({ ...data.active!.launch, resume: true }, data.active!.stepId);
      }
    : null;

  const content = h('div', { class: 'result' });
  const speak: string[] = [];
  if (aborted) {
    if (failure) content.append(hero('alert', 'fail', title, 'Something went wrong', `The session stopped unexpectedly (${failure}). Your earlier progress is safe.`));
    else if (saved) content.append(hero('pause', 'neutral', title, 'Game saved', 'Pick it up again whenever you like from the home screen; nothing is lost.'));
    else content.append(hero('flag', 'neutral', title, launch.type === 'game' ? 'Game stopped' : 'Session stopped', step ? 'Unfinished attempts do not count towards the step.' : 'What you did so far is saved in your stats.'));
  } else if (res) {
    if (step) {
      content.append(
        hero(
          passed ? (passedNow ? 'trophy' : 'check') : 'target',
          passed ? 'pass' : 'fail',
          step.title,
          passed ? (passedNow ? 'Step complete' : 'Goal met again') : 'Not yet',
          passedNow ? (nextStep ? `Unlocked: ${nextStep.title}` : isFinal ? 'You won a three-board blindfold simul. That was the whole path. Bonus challenges are now open on the home screen.' : 'Bonus challenge cleared.') : passed ? 'You already cleared this step; this run met the goal too.' : 'Close. Look at the numbers below and go again when you are ready.',
        ),
      );
      if (passedNow) speak.push(nextStep ? `Step complete! Next up: ${nextStep.title}.` : isFinal ? 'You completed the final step. Congratulations! You can play a blindfold simul.' : 'Bonus challenge complete. Well played.');
      else if (!passed) speak.push(`${spokenSummary(res)} Not quite there yet.`.trim());
      else speak.push(spokenSummary(res));
    } else if (res.type === 'puzzles' && res.total === 0) {
      content.append(hero('check', 'neutral', title, 'Nothing to do here', launch.type === 'puzzles' && launch.source === 'missed' ? 'No missed puzzle is due right now. They come back after 1, 3, 7 and 21 days.' : 'There are no puzzles of this kind at the moment.'));
    } else {
      content.append(hero((res.type === 'exercise' && res.sprint?.isBest) || (res.type === 'ladder' && res.best > res.prevBest) ? 'trophy' : 'check', 'pass', title, headline(res)));
      speak.push(spokenSummary(res));
    }
    if (!(res.type === 'puzzles' && res.total === 0)) content.append(resultStats(res));
    if (step) content.append(h('p', { class: 'result-goal' }, h('span', { class: `pill ${passed ? 'good' : ''}` }, passed ? 'Goal met' : 'Goal'), ' ', step.goal));
    if (res.type === 'game' && res.debrief?.length) {
      content.append(h('div', { class: 'card flat result-debrief' }, h('h3', {}, 'Debrief'), h('ul', { class: 'plain' }, ...res.debrief.map((d) => h('li', {}, d)))));
      speak.push(...res.debrief);
    }
    const recs = recommendations(2);
    if (recs.length)
      content.append(
        h(
          'div',
          { class: 'card flat' },
          h('h3', {}, 'Worth training next'),
          h('ul', { class: 'plain' }, ...recs.map((r) => h('li', {}, h('strong', {}, r.area.name), h('span', { class: 'pill', style: 'margin-left:8px' }, String(r.score.score)), h('div', { class: 'small muted' }, r.area.tip)))),
        ),
      );
  }

  const actions = h('div', { class: 'result-actions' });
  const btn = (label: string, fn: () => void, primary = false, ic?: IconName): HTMLElement => h('button', { class: `btn ${primary ? 'primary' : ''}`, type: 'button', onclick: fn }, ic ? icon(ic, 18) : null, label);
  if (resume) {
    actions.append(
      btn(
        'Discard game',
        () => {
          dropActive();
          save();
          close();
        },
        false,
        'trash',
      ),
      btn('Done', () => close()),
      btn('Resume now', resume, true, 'play'),
    );
  } else {
    actions.append(btn(aborted && launch.type === 'game' ? 'New game' : launch.type === 'ladder' ? `Go on with ${data.ladder.next}` : 'Again', again, false, 'repeat'));
    if (review) actions.append(btn(res && res.type === 'game' && res.boards.length > 1 ? 'Review the games' : 'Review the game', review, false, 'list'));
    if (goNext) actions.append(btn('Done', () => close()), btn('Next step', goNext, true, 'chevronRight'));
    else actions.append(btn('Done', () => close(), true));
  }
  content.append(actions);
  const voiceOk = launch.type !== 'ladder' && !(launch.type === 'game' && launch.typed) && data.settings.voiceEnabled && voice.sttSupported && !voice.sttBlocked && data.settings.handsFree;
  if (voiceOk && !failure) content.append(h('p', { class: 'small faint result-voice' }, icon('mic', 14), ` Say "again"${review ? ', "review"' : ''}${goNext ? ', "next"' : ''} or "done".`));

  shell.showResult(content);
  shell.onExit = () => close();
  (content.querySelector('.btn.primary') as HTMLElement | null)?.focus({ preventScroll: true });

  // Spoken summary, then the result screen can be driven by voice too.
  void (async () => {
    try {
      if (passedNow) voice.beep('done');
      const text = speak.map((s) => s.trim()).filter(Boolean);
      if (text.length) await voice.speak(text);
      if (!voiceOk || failure) return;
      for (;;) {
        const heard = (await voice.waitInput()).join(' | ').toLowerCase();
        if (closed) return;
        if (resume && /\b(resume|continue|go on|play)\b/.test(heard)) return resume();
        if (goNext && /\b(next|continue|go on)\b/.test(heard)) return goNext();
        if (review && /\b(review|analy[sz]e|look)\b/.test(heard)) return review();
        if (!resume && /\b(again|retry|restart|once more|one more|rematch|new game)\b/.test(heard)) return again();
        if (/\b(done|finish|finished|close|exit|stop|home|quit|back|no)\b/.test(heard)) return close();
      }
    } catch {
      /* the result screen was closed */
    }
  })();
}
