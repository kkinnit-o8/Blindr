import { data, save, exportData, importData, resetData } from '../../store.ts';
import type { Settings } from '../../store.ts';
import { voice } from '../../voice/speech.ts';
import { setNato } from '../../voice/say.ts';
import { parseMove } from '../../voice/parse.ts';
import { Position, START_FEN } from '../../chess/board.ts';
import { h } from '../dom.ts';
import { rerender } from '../nav.ts';
import { installPrompt, promptInstall } from '../install.ts';

function toggle(key: keyof Settings, label: string, help?: string): HTMLElement {
  const input = h('input', {
    type: 'checkbox',
    checked: !!data.settings[key],
    onchange: (e: Event) => {
      (data.settings as unknown as Record<string, unknown>)[key] = (e.target as HTMLInputElement).checked;
      if (key === 'nato') setNato(data.settings.nato);
      if (key === 'handsFree') voice.setMic(data.settings.handsFree);
      save();
    },
  });
  return h('label', { class: 'setting' }, input, h('span', {}, h('span', { class: 'setting-label' }, label), help ? h('span', { class: 'setting-help' }, help) : null));
}

function range(key: 'rate' | 'pitch', label: string, min: number, max: number, step: number): HTMLElement {
  const out = h('span', { class: 'muted' }, data.settings[key].toFixed(2));
  return h(
    'label',
    { class: 'setting col' },
    h('span', { class: 'setting-label' }, label, ' ', out),
    h('input', {
      type: 'range',
      min,
      max,
      step,
      value: data.settings[key],
      oninput: (e: Event) => {
        data.settings[key] = Number((e.target as HTMLInputElement).value);
        out.textContent = data.settings[key].toFixed(2);
        save();
      },
    }),
  );
}

export async function voiceCheck(): Promise<void> {
  voice.unlock();
  const out = document.getElementById('voice-check-out');
  const show = (t: string) => {
    if (out) out.textContent = t;
  };
  await voice.speak('Voice check. After the beep, say: knight f3.');
  if (!voice.sttSupported) {
    show('Speech output works if you heard that. Speech recognition is not supported in this browser: use Chrome, Edge or Safari, or type your moves.');
    return;
  }
  show('Listening… say "knight f3"');
  const wasOn = voice.micOn;
  voice.setMic(true);
  const timeout = new Promise<null>((r) => setTimeout(() => r(null), 9000));
  const waiting = voice.waitInput();
  waiting.catch(() => undefined);
  const heard = await Promise.race([waiting, timeout]);
  voice.setMic(wasOn);
  if (!heard) {
    voice.abort();
    show(voice.sttError || 'Did not hear anything. Check the microphone permission (the icon in the address bar) and try again.');
    return;
  }
  const r = parseMove(Position.fromFEN(START_FEN), heard[0]);
  const ok = r.type === 'move';
  show(`Heard: "${heard.join('" / "')}" → ${ok ? 'understood as Nf3 ✓' : 'not understood as a move. Try speaking a little slower, or use NATO letters (foxtrot 3).'}`);
  await voice.speak(ok ? 'Got it. Knight f3.' : 'I did not understand that as a move.');
}

export function settingsScreen(): HTMLElement {
  const root = h('div', { class: 'screen' });
  const voices = voice.voices();
  const voiceSel = h(
    'select',
    {
      onchange: (e: Event) => {
        data.settings.voiceURI = (e.target as HTMLSelectElement).value;
        save();
        void voice.speak('Knight f3. Bishop takes c6, check.');
      },
    },
    h('option', { value: '' }, 'Automatic'),
    ...voices.map((v) => h('option', { value: v.voiceURI, selected: v.voiceURI === data.settings.voiceURI }, `${v.name} (${v.lang})`)),
  );
  const langSel = h(
    'select',
    {
      onchange: (e: Event) => {
        data.settings.lang = (e.target as HTMLSelectElement).value;
        save();
      },
    },
    ...[
      ['en-US', 'English (US)'],
      ['en-GB', 'English (UK)'],
      ['en-AU', 'English (Australia)'],
      ['en-IN', 'English (India)'],
      ['en-CA', 'English (Canada)'],
    ].map(([v, l]) => h('option', { value: v, selected: v === data.settings.lang }, l)),
  );

  root.append(
    h(
      'section',
      { class: 'card' },
      h('h2', {}, 'Voice'),
      voice.ttsSupported ? null : h('p', { class: 'bad' }, 'Speech output is not supported in this browser.'),
      toggle('voiceEnabled', 'Speak out loud', 'Turn off to read the text instead.'),
      h('label', { class: 'setting col' }, h('span', { class: 'setting-label' }, 'Voice'), voiceSel),
      range('rate', 'Speed', 0.6, 1.6, 0.05),
      range('pitch', 'Pitch', 0.6, 1.4, 0.05),
      toggle('nato', 'Say files as NATO letters', 'Alpha, Bravo, Charlie… clearer than "a, b, c" for some voices.'),
      h('button', { class: 'btn small', type: 'button', onclick: () => void voice.speak('Board two. Knight f6. Bishop takes c6, check. Castles kingside.') }, '▶ Test voice'),
    ),
    h(
      'section',
      { class: 'card' },
      h('h2', {}, 'Listening'),
      voice.sttSupported ? null : h('p', { class: 'bad' }, 'Speech recognition is not available in this browser. Chrome, Edge (desktop and Android) and Safari support it. You can still type moves.'),
      h('label', { class: 'setting col' }, h('span', { class: 'setting-label' }, 'Recognition language'), langSel),
      toggle('handsFree', 'Hands-free', 'The mic switches on automatically whenever it is your turn. Otherwise press the mic button or Space.'),
      toggle('listenWhileSpeaking', 'Listen while speaking (headphones only)', 'Lets you interrupt the announcer. Without headphones the app may hear itself.'),
      toggle('confirmMoves', 'Confirm each move', 'The app repeats your move and waits for "yes" before playing it.'),
      toggle('readBackMoves', 'Read back my moves', 'Say your move back so you know it was understood. Say "take back" if it was misheard.'),
      toggle('sounds', 'Sound effects', 'Short beeps for listening, right and wrong.'),
      h('button', { class: 'btn small', type: 'button', onclick: () => void voiceCheck() }, '🎤 Voice & mic check'),
      h('div', { id: 'voice-check-out', class: 'small muted' }),
    ),
    h(
      'section',
      { class: 'card' },
      h('h2', {}, 'Training'),
      toggle('showText', 'Show spoken text on screen', 'Turn off for pure audio training (nothing is shown while you play).'),
      toggle('showBoardAfterPuzzle', 'Show the board after each puzzle', 'Check your mental picture against the real position.'),
      toggle('botDelay', 'Opponent thinking pause', 'A short, human-like pause before the opponent moves in single games.'),
      toggle('botResigns', 'Opponents resign hopeless games', 'Otherwise you have to deliver mate every time (good practice too).'),
    ),
    h('section', { class: 'card' }, h('h2', {}, 'Voice commands'), commandHelp()),
    h(
      'section',
      { class: 'card' },
      h('h2', {}, 'App & data'),
      installPrompt()
        ? h('button', { class: 'btn', type: 'button', onclick: () => void promptInstall() }, '⬇ Install Blindr')
        : h('p', { class: 'small muted' }, 'To install: in Chrome/Edge use the install icon in the address bar; on iPhone use Share → Add to Home Screen; on Android use the menu → Install app.'),
      h('p', { class: 'small muted' }, 'All progress is stored on this device only. Export a backup to move it to another device.'),
      h(
        'div',
        { class: 'row' },
        h(
          'button',
          {
            class: 'btn small',
            type: 'button',
            onclick: () => {
              const blob = new Blob([exportData()], { type: 'application/json' });
              const a = h('a', { href: URL.createObjectURL(blob), download: `blindr-backup-${new Date().toISOString().slice(0, 10)}.json` });
              a.click();
              setTimeout(() => URL.revokeObjectURL(a.href), 2000);
            },
          },
          'Export backup',
        ),
        h(
          'label',
          { class: 'btn small file' },
          'Import backup',
          h('input', {
            type: 'file',
            accept: 'application/json,.json',
            onchange: async (e: Event) => {
              const f = (e.target as HTMLInputElement).files?.[0];
              if (!f) return;
              try {
                importData(await f.text());
                alert('Backup imported.');
                rerender();
              } catch (err) {
                alert(`Import failed: ${(err as Error).message}`);
              }
            },
          }),
        ),
        h(
          'button',
          {
            class: 'btn small danger',
            type: 'button',
            onclick: () => {
              if (confirm('Delete all progress, stats and games? Settings are kept.')) {
                resetData(true);
                rerender();
              }
            },
          },
          'Reset progress',
        ),
      ),
    ),
  );
  return root;
}

export function commandHelp(): HTMLElement {
  const rows: [string, string][] = [
    ['knight f3 · e4 · e takes d5', 'Make a move. Name the piece; pawns need no name.'],
    ['rook a d1 · knight b d7', 'Which piece, when two can go to the same square.'],
    ['castles kingside / queenside', 'Castle (also "short castle", "long castle").'],
    ['e8 queen', 'Promote.'],
    ['repeat', "Repeat the last announcement (the opponent's move or the question)."],
    ['moves', "Read the board's move list from the start."],
    ['position · white pieces · black pieces', 'Read the position (an assist).'],
    ['where is my queen · what is on e4', 'Ask about one piece or square (an assist).'],
    ['take back', 'Undo your last move if it was misheard.'],
    ['offer draw · resign', 'Offer a draw or resign this board.'],
    ['hint · solution · next', 'In puzzles.'],
    ['peek', 'Look at the board for 5 seconds (practice only).'],
    ['light / dark · yes / no · numbers · squares', 'Answers in drills.'],
  ];
  return h('table', { class: 'tbl' }, h('tbody', {}, ...rows.map(([a, b]) => h('tr', {}, h('td', { class: 'mono' }, a), h('td', {}, b)))));
}
