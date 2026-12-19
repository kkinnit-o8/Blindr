import { STEPS, currentStepIndex, isCompleted, isUnlocked } from '../../training/path.ts';
import { recommendations } from '../../training/weakness.ts';
import { data, save } from '../../store.ts';
import { h } from '../dom.ts';
import { startSession } from '../session/run.ts';
import { voiceCheck } from './settings.ts';
import { rerender } from '../nav.ts';

export function pathScreen(): HTMLElement {
  const cur = currentStepIndex();
  const done = STEPS.filter((s) => isCompleted(s.id)).length;
  const root = h('div', { class: 'screen' });

  if (!data.onboarded) root.append(welcomeCard(rerender));

  root.append(
    h(
      'section',
      { class: 'hero' },
      h('div', { class: 'hero-goal' }, 'Goal: win a 3-board blindfold simul against ~600 players'),
      h('div', { class: 'progress-bar', role: 'progressbar', 'aria-valuenow': done, 'aria-valuemax': STEPS.length }, h('div', { class: 'progress-fill', style: `width:${(done / STEPS.length) * 100}%` })),
      h('div', { class: 'muted' }, `${done} of ${STEPS.length} steps complete`),
    ),
  );

  if (cur >= 0) {
    const s = STEPS[cur];
    const prog = data.path[s.id];
    root.append(
      h(
        'section',
        { class: 'card next-card' },
        h('div', { class: 'eyebrow' }, `Step ${cur + 1} · ${s.stage}`),
        h('h2', {}, s.title),
        h('p', {}, s.why),
        h('p', { class: 'goal' }, h('strong', {}, 'Goal: '), s.goal),
        prog?.attempts ? h('p', { class: 'muted' }, `Attempts: ${prog.attempts}. Last: ${prog.lastResult ?? '–'}`) : null,
        h('button', { class: 'btn primary big', type: 'button', onclick: () => void startSession(s.launch, s.id) }, prog?.attempts ? 'Try again' : 'Start'),
      ),
    );
  } else {
    root.append(
      h(
        'section',
        { class: 'card next-card' },
        h('h2', {}, '🏆 Path complete'),
        h('p', {}, 'You have won a 3-board blindfold simul. Keep sharp with practice: bigger simuls, stronger opponents, longer game puzzles.'),
      ),
    );
  }

  const recs = recommendations(2);
  if (recs.length) {
    root.append(
      h(
        'section',
        { class: 'card' },
        h('h3', {}, 'Work on your weak spots'),
        ...recs.map((r) =>
          h(
            'div',
            { class: 'rec' },
            h('div', {}, h('strong', {}, r.area.name), h('span', { class: 'score-pill' }, String(r.score.score))),
            h('div', { class: 'muted small' }, r.reason),
            h('div', { class: 'rec-actions' }, ...r.area.train.map((t) => h('button', { class: 'btn small', type: 'button', onclick: () => void startSession(t.launch) }, t.label))),
          ),
        ),
      ),
    );
  }

  let stage = '';
  const list = h('ol', { class: 'steps' });
  STEPS.forEach((s, i) => {
    if (s.stage !== stage) {
      stage = s.stage;
      list.append(h('li', { class: 'stage' }, stage));
    }
    const completed = isCompleted(s.id);
    const unlocked = isUnlocked(s.id);
    const state = completed ? 'done' : i === cur ? 'current' : unlocked ? 'open' : 'locked';
    const prog = data.path[s.id];
    list.append(
      h(
        'li',
        { class: `step ${state}` },
        h('span', { class: 'step-icon', 'aria-hidden': 'true' }, completed ? '✓' : state === 'locked' ? '🔒' : String(i + 1)),
        h(
          'div',
          { class: 'step-body' },
          h('div', { class: 'step-title' }, s.title),
          h('div', { class: 'step-goal' }, s.goal),
          completed && prog?.best ? h('div', { class: 'step-best' }, `Passed: ${prog.best}`) : null,
        ),
        unlocked ? h('button', { class: `btn small ${state === 'current' ? 'primary' : ''}`, type: 'button', onclick: () => void startSession(s.launch, s.id) }, completed ? 'Replay' : 'Start') : null,
      ),
    );
  });
  root.append(h('section', { class: 'card' }, h('h3', {}, 'The path'), list));
  return root;
}

function welcomeCard(onDone: () => void): HTMLElement {
  return h(
    'section',
    { class: 'card welcome' },
    h('h2', {}, 'Welcome to Blindr'),
    h('p', {}, 'Blindr trains you, step by step, to play chess without seeing the board, ending with a 3-board blindfold simul.'),
    h(
      'ul',
      {},
      h('li', {}, 'Close your eyes or wear a blindfold. Everything is spoken: positions, moves, questions.'),
      h('li', {}, 'Answer by voice. Say moves like "knight f3", "e takes d5", "castles kingside". You can also type (Nf3) or use the buttons.'),
      h('li', {}, 'Each step has a goal. Meet it to unlock the next one.'),
      h('li', {}, 'Blindr tracks your mistakes (hung pieces, illegal moves, missed tactics, lost track of pieces) and tells you what to train.'),
      h('li', {}, 'Use headphones for the best speech recognition. Chrome, Edge and Safari support voice input.'),
    ),
    h(
      'div',
      { class: 'row' },
      h('button', { class: 'btn', type: 'button', onclick: () => void voiceCheck() }, '🎤 Test voice & mic'),
      h(
        'button',
        {
          class: 'btn primary',
          type: 'button',
          onclick: () => {
            data.onboarded = true;
            save();
            onDone();
          },
        },
        "Got it, let's start",
      ),
    ),
  );
}
