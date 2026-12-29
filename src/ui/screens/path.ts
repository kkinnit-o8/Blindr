// Home: what to do next, today's training, readiness and the whole path.
import { STEPS, coreComplete, currentStepIndex, isCompleted, isUnlocked } from '../../training/path.ts';
import type { Step } from '../../training/path.ts';
import { LESSONS, lessonDue } from '../../training/lessons.ts';
import { recommendations, trainFor } from '../../training/weakness.ts';
import { data, save } from '../../store.ts';
import { h } from '../dom.ts';
import { startSession } from '../session/run.ts';
import { rerender } from '../nav.ts';
import { icon } from '../icons.ts';
import { banner, button, confirmDialog, dialog, pill, ring } from '../kit.ts';
import { activeInfo, bonusSteps, coreSteps, dropActive, missedInfo, mistakesOpen, readinessInfo } from '../model.ts';
import { calendar, streak, todayMs } from '../../training/activity.ts';
import { installMode, promptInstall } from '../install.ts';
import { voiceCheckWidget } from '../voicecheck.ts';

export function pathScreen(): HTMLElement {
  const core = coreSteps();
  const bonus = bonusSteps();
  const cur = currentStepIndex();
  const done = core.filter((s) => isCompleted(s.id)).length;
  const root = h('div', { class: 'screen home' });

  root.append(
    h(
      'div',
      { class: 'page-head' },
      h('div', {}, h('div', { class: 'eyebrow' }, 'Blindfold chess trainer'), h('h1', {}, 'Your path'), h('p', {}, 'From naming square colours to winning a three-board simul without seeing a board.')),
      h('div', { class: 'path-meter', role: 'img', 'aria-label': `${done} of ${core.length} steps complete` }, h('div', { class: 'path-meter-num' }, h('strong', {}, String(done)), ` / ${core.length} steps`), h('div', { class: 'bar' }, h('div', { class: 'bar-fill', style: `width:${(done / core.length) * 100}%` }))),
    ),
  );

  if (!data.onboarded) root.append(welcomeCard());

  const act = activeInfo();
  if (act)
    root.append(
      banner(
        'play',
        `Unfinished: ${act.title}`,
        `${act.detail}. Carry on where you stopped.`,
        [
          button(
            'Discard',
            async () => {
              if (!(await confirmDialog('Discard this game?', 'It can no longer be resumed. The moves so far stay in your game history as an unfinished game.', 'Discard', true))) return;
              dropActive();
              save();
              rerender();
            },
            { kind: 'ghost', size: 'small' },
          ),
          button('Resume', () => void startSession({ ...data.active!.launch, resume: true }, data.active!.stepId), { kind: 'primary', size: 'small', icon: 'play' }),
        ],
        'info',
      ),
    );

  // A nudge to back up once there is real progress to lose.
  const since = Date.now() - (data.lastBackupAt || data.createdAt);
  const snoozed = Date.now() - (data.dismissed.backup ?? 0) < 30 * 86_400_000;
  if (data.onboarded && !act && !snoozed && since > 30 * 86_400_000 && (done >= 4 || data.games.length >= 5))
    root.append(
      banner('shield', 'Back up your progress', 'Everything lives on this device only. An exported backup protects it if the browser clears its data.', [
        button(
          'Later',
          () => {
            data.dismissed.backup = Date.now();
            save();
            rerender();
          },
          { kind: 'ghost', size: 'small' },
        ),
        h('a', { class: 'btn small', href: '#/settings' }, 'Open settings'),
      ]),
    );

  const left = h('div', {});
  const right = h('div', { class: 'sticky' });
  root.append(h('div', { class: 'cols' }, left, right));

  // ----- next step -----
  if (cur >= 0) {
    const s = STEPS[cur];
    const prog = data.path[s.id];
    const isBonus = bonus.includes(s);
    const drill = s.launch.type === 'exercise' ? s.launch : null;
    const teaches = !!drill && lessonDue(drill.exercise);
    left.append(
      h(
        'section',
        { class: 'card feature next-card' },
        h('div', { class: 'eyebrow' }, isBonus ? `Path complete · bonus challenge ${bonus.indexOf(s) + 1} of ${bonus.length}` : `Step ${cur + 1} of ${core.length} · ${s.stage}`),
        h('h2', {}, s.title),
        h('p', { class: 'next-why' }, s.why),
        h('div', { class: 'next-goal' }, icon('target', 18), h('div', {}, h('span', { class: 'faint small' }, 'Goal'), h('div', {}, s.goal))),
        h(
          'div',
          { class: 'next-actions' },
          h('button', { class: 'btn primary big', type: 'button', onclick: () => void startSession(s.launch, s.id) }, icon('play', 18), teaches ? 'Learn it, then try' : prog?.attempts ? 'Try again' : 'Start'),
          drill && !teaches && LESSONS[drill.exercise] ? h('button', { class: 'btn', type: 'button', onclick: () => void startSession({ ...drill, lesson: true }, s.id) }, 'Repeat the lesson') : null,
          prog?.attempts ? h('span', { class: 'small muted' }, `${prog.attempts} ${prog.attempts === 1 ? 'attempt' : 'attempts'} · last: ${prog.lastResult ?? '–'}`) : h('span', { class: 'small muted' }, teaches ? 'A short lesson with a board, then the test.' : 'Eyes closed, sound on.'),
        ),
      ),
    );
  } else {
    left.append(
      h(
        'section',
        { class: 'card feature next-card' },
        h('div', { class: 'eyebrow' }, 'Path complete'),
        h('h2', {}, 'You can play a blindfold simul'),
        h('p', { class: 'next-why' }, 'Every step is done. Stay sharp in Practice: bigger simuls, stronger opponents, sprints and your own mistakes.'),
        h('div', { class: 'next-actions' }, h('a', { class: 'btn primary big', href: '#/practice' }, icon('practice', 18), 'Go to practice')),
      ),
    );
  }

  // ----- the path -----
  left.append(h('section', { class: 'card path-card' }, h('div', { class: 'card-head' }, h('h3', {}, 'The path'), pill(`${done}/${core.length}`, done === core.length ? 'good' : '')), stepList(core, cur, 0)));
  if (bonus.length)
    left.append(
      h(
        'section',
        { class: 'card path-card' },
        h('div', { class: 'card-head' }, h('h3', {}, 'Beyond the path'), pill('Bonus', 'accent')),
        h('p', { class: 'small muted' }, coreComplete() ? 'Harder challenges for after the final simul. Take them in any order.' : 'These open once the path is complete.'),
        stepList(bonus, cur, core.length),
      ),
    );

  // ----- side column -----
  right.append(todayCard(), readinessCard());

  const queue = queueCard();
  if (queue) right.append(queue);

  const recs = recommendations(3);
  if (recs.length)
    right.append(
      h(
        'section',
        { class: 'card' },
        h('h3', {}, 'Weak spots'),
        h(
          'div',
          { class: 'recs' },
          ...recs.map((r) =>
            h(
              'div',
              { class: 'rec' },
              h('div', { class: 'row' }, h('strong', { class: 'grow' }, r.area.name), pill(String(r.score.score), r.score.score < 50 ? 'bad' : '')),
              h('div', { class: 'small muted' }, r.reason),
              h('div', { class: 'rec-actions' }, ...trainFor(r.area.id).slice(0, 2).map((t) => h('button', { class: 'btn small', type: 'button', onclick: () => void startSession(t.launch) }, t.label))),
            ),
          ),
        ),
      ),
    );

  const inst = installCard();
  if (inst) right.append(inst);
  return root;
}

function stepList(steps: Step[], cur: number, offset: number): HTMLElement {
  let stage = '';
  const list = h('ol', { class: 'steps' });
  steps.forEach((s, i) => {
    if (s.stage !== stage) {
      stage = s.stage;
      list.append(h('li', { class: 'stage' }, stage));
    }
    const idx = STEPS.indexOf(s);
    const completed = isCompleted(s.id);
    const unlocked = isUnlocked(s.id);
    const state = completed ? 'done' : idx === cur ? 'current' : unlocked ? 'open' : 'locked';
    const prog = data.path[s.id];
    const marker = h('span', { class: 'step-icon', 'aria-hidden': 'true' }, completed ? icon('check', 16) : state === 'locked' ? icon('lock', 14) : String(offset + i + 1));
    const body = h(
      'div',
      { class: 'step-body' },
      h('div', { class: 'step-title' }, s.title, h('span', { class: 'visually-hidden' }, completed ? ' (completed)' : state === 'locked' ? ' (locked)' : state === 'current' ? ' (current step)' : '')),
      h('div', { class: 'step-goal' }, s.goal),
      completed && prog?.best ? h('div', { class: 'step-best' }, `Passed with ${prog.best}`) : null,
    );
    list.append(
      h(
        'li',
        { class: `step ${state}`, 'aria-current': state === 'current' ? 'step' : null },
        marker,
        body,
        unlocked ? h('button', { class: `btn small ${state === 'current' ? 'primary' : 'ghost'}`, type: 'button', 'aria-label': `${completed ? 'Replay' : 'Start'}: ${s.title}`, onclick: () => void startSession(s.launch, s.id) }, completed ? 'Replay' : 'Start') : null,
      ),
    );
  });
  return list;
}

function todayCard(): HTMLElement {
  const goalMin = data.settings.dailyGoalMin;
  const min = Math.floor(todayMs() / 60_000);
  const s = streak();
  const week = calendar(1)[0];
  const todayKey = week.find((d) => !d.future && week[week.indexOf(d) + 1]?.future)?.key ?? week[6].key;
  const left = Math.max(0, goalMin - min);
  return h(
    'section',
    { class: 'card today-card' },
    h('div', { class: 'card-head' }, h('h3', {}, 'Today'), h('span', { class: `pill ${s.today ? 'accent' : ''}` }, icon('flame', 13), s.current === 1 ? '1 day' : `${s.current} days`)),
    h(
      'div',
      { class: 'today-main' },
      ring(min / goalMin, 96, 9, [h('div', { class: 'ring-num' }, String(min)), h('div', { class: 'ring-unit' }, `of ${goalMin} min`)]),
      h(
        'div',
        { class: 'today-text' },
        h('strong', {}, min >= goalMin ? 'Daily goal reached' : min ? `${left} min to go` : 'Not trained yet today'),
        h('div', { class: 'small muted' }, s.current ? (s.today ? `Streak safe. Best: ${s.best} ${s.best === 1 ? 'day' : 'days'}.` : `Train today to keep your ${s.current}-day streak.`) : 'A few minutes a day beats one long session.'),
        h(
          'div',
          { class: 'week', role: 'img', 'aria-label': `This week: ${week.filter((d) => d.ms >= 60_000).length} days trained` },
          ...week.map((d, i) => h('div', { class: `week-day ${d.ms >= 60_000 ? 'on' : ''} ${d.key === todayKey ? 'today' : ''} ${d.future ? 'future' : ''}` }, h('span', { class: 'week-dot' }), h('span', { class: 'week-letter' }, 'MTWTFSS'[i]))),
        ),
      ),
    ),
  );
}

function readinessCard(): HTMLElement {
  const r = readinessInfo();
  const label = r.score >= 90 ? 'Simul ready' : r.score >= 65 ? 'Nearly there' : r.score >= 35 ? 'Building' : 'Getting started';
  return h(
    'section',
    { class: 'card readiness-card' },
    h('div', { class: 'card-head' }, h('h3', {}, 'Simul readiness'), h('a', { class: 'small', href: '#/progress' }, 'Details')),
    h(
      'div',
      { class: 'today-main' },
      ring(r.score / 100, 96, 9, [h('div', { class: 'ring-num' }, String(r.score)), h('div', { class: 'ring-unit' }, 'of 100')], r.score >= 65 ? 'good' : ''),
      h('div', { class: 'today-text' }, h('strong', {}, label), h('div', { class: 'small muted' }, r.measured ? `From your path progress and ${r.measured} measured ${r.measured === 1 ? 'skill' : 'skills'}.` : 'Based on your path so far. It sharpens as Blindr measures your skills.')),
    ),
  );
}

function queueCard(): HTMLElement | null {
  const missed = missedInfo();
  const mistakes = mistakesOpen();
  if (!missed.due && !mistakes) return null;
  const rows: HTMLElement[] = [];
  if (missed.due)
    rows.push(
      h(
        'div',
        { class: 'rec' },
        h('div', { class: 'row' }, h('strong', { class: 'grow' }, 'Missed puzzles'), pill(`${missed.due} due`, 'accent')),
        h('div', { class: 'small muted' }, 'Puzzles you got wrong come back after 1, 3, 7 and 21 days.'),
        h('div', { class: 'rec-actions' }, h('button', { class: 'btn small', type: 'button', onclick: () => void startSession({ type: 'puzzles', source: 'missed', levels: [], count: Math.min(10, missed.due) }) }, 'Retry them')),
      ),
    );
  if (mistakes)
    rows.push(
      h(
        'div',
        { class: 'rec' },
        h('div', { class: 'row' }, h('strong', { class: 'grow' }, 'Your mistakes'), pill(String(mistakes), '')),
        h('div', { class: 'small muted' }, 'Blunders from your own games, replayed as puzzles until you find the better move.'),
        h('div', { class: 'rec-actions' }, h('button', { class: 'btn small', type: 'button', onclick: () => void startSession({ type: 'puzzles', source: 'mistakes', levels: [], count: Math.min(8, mistakes) }) }, 'Fix them')),
      ),
    );
  return h('section', { class: 'card' }, h('h3', {}, 'Review queue'), h('div', { class: 'recs' }, ...rows));
}

export function installSteps(mode: 'ios' | 'mac-safari' | 'manual'): HTMLElement {
  const steps =
    mode === 'ios'
      ? ['Open Blindr in Safari.', 'Tap the Share button (the square with an arrow).', 'Choose "Add to Home Screen", then "Add".', 'Open Blindr from the home screen: it runs full screen and works offline.']
      : mode === 'mac-safari'
        ? ['In Safari, open the File menu (or the Share button).', 'Choose "Add to Dock".', 'Open Blindr from the Dock or Launchpad.']
        : ['In Chrome or Edge, click the install icon at the right of the address bar.', 'Or open the browser menu and choose "Install Blindr" / "Add to Home screen".'];
  return h('ol', { class: 'install-steps' }, ...steps.map((s) => h('li', {}, s)));
}

function installCard(): HTMLElement | null {
  const mode = installMode();
  if (mode === 'installed' || data.dismissed.install || !data.onboarded) return null;
  const dismiss = (): void => {
    data.dismissed.install = Date.now();
    save();
    rerender();
  };
  return h(
    'section',
    { class: 'card install-card' },
    h('div', { class: 'card-head' }, h('h3', {}, 'Install Blindr'), h('button', { class: 'link small', type: 'button', onclick: dismiss }, 'Not now')),
    h('p', { class: 'small muted' }, 'Runs full screen, starts instantly and works without a connection.'),
    mode === 'prompt'
      ? button('Install app', () => void promptInstall(), { icon: 'install', kind: 'primary', size: 'small' })
      : button('How to install', () => void dialog(mode === 'ios' ? 'Add Blindr to your Home Screen' : 'Install Blindr', installSteps(mode), [{ label: 'Got it', value: '', kind: 'primary' }]), { icon: 'install', size: 'small' }),
  );
}

function welcomeCard(): HTMLElement {
  const item = (ic: Parameters<typeof icon>[0], title: string, text: string): HTMLElement => h('li', {}, icon(ic, 20), h('div', {}, h('strong', {}, title), h('div', { class: 'small muted' }, text)));
  return h(
    'section',
    { class: 'card feature welcome' },
    h('div', { class: 'eyebrow' }, 'Welcome'),
    h('h2', {}, 'Learn to play chess without a board'),
    h('p', { class: 'muted' }, 'Blindr takes you there one step at a time, ending with a three-board blindfold simul.'),
    h(
      'ul',
      { class: 'plain welcome-list' },
      item('eyeOff', 'Close your eyes', 'Everything is spoken: positions, moves and questions.'),
      item('mic', 'Answer out loud', 'Say "knight f3", "e takes d5" or "castles kingside". Typing (Nf3) and buttons work too.'),
      item('target', 'One goal per step', 'Meet it to unlock the next step.'),
      item('progress', 'Blindr finds your weak spots', 'Hung pieces, illegal moves, lost pieces and missed tactics turn into training advice.'),
    ),
    h('p', { class: 'small muted' }, 'Headphones give the best speech recognition. Chrome, Edge and Safari can listen; every browser lets you type.'),
    h(
      'div',
      { class: 'welcome-actions' },
      voiceCheckWidget(),
      h(
        'button',
        {
          class: 'btn primary',
          type: 'button',
          onclick: () => {
            data.onboarded = true;
            save();
            rerender();
          },
        },
        "Got it, let's start",
      ),
    ),
  );
}
