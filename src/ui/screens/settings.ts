import { data, save, exportData, importData, readBackup, resetData, BOARD_THEMES, THEME_MODES } from '../../store.ts';
import type { BoardTheme, Settings, ThemeMode } from '../../store.ts';
import { voice } from '../../voice/speech.ts';
import { setNato } from '../../voice/say.ts';
import { h, clear } from '../dom.ts';
import type { Child } from '../dom.ts';
import { onScreenLeave, rerender } from '../nav.ts';
import { installMode, isIOS, isPersisted, promptInstall, requestPersistence } from '../install.ts';
import { applyAppearance } from '../appearance.ts';
import { boardSvg } from '../boardview.ts';
import { icon } from '../icons.ts';
import type { IconName } from '../icons.ts';
import { button, confirmDialog, dialog, fmtAgo, pill, segmented, switchInput, toast } from '../kit.ts';
import { voiceCheckWidget } from '../voicecheck.ts';
import { installSteps } from './path.ts';

type BoolKey = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];

function row(label: string, help: string | null, control: HTMLElement, tag: 'label' | 'div' = 'div'): HTMLElement {
  return h(tag, { class: 'setting' }, h('span', { class: 'setting-text' }, h('span', { class: 'setting-label' }, label), help ? h('span', { class: 'setting-help' }, help) : null), control);
}

function toggle(key: BoolKey, label: string, help?: string, after?: () => void): HTMLElement {
  return row(
    label,
    help ?? null,
    switchInput(data.settings[key], (v) => {
      data.settings[key] = v;
      if (key === 'nato') setNato(v);
      if (key === 'handsFree') voice.setMic(v);
      save();
      after?.();
    }),
    'label',
  );
}

function range(key: 'rate' | 'pitch', label: string, min: number, max: number, step: number): HTMLElement {
  const out = h('span', { class: 'num muted' }, `${data.settings[key].toFixed(2)}×`);
  const input = h('input', {
    type: 'range',
    min,
    max,
    step,
    value: data.settings[key],
    'aria-label': label,
    oninput: (e: Event) => {
      data.settings[key] = Number((e.target as HTMLInputElement).value);
      out.textContent = `${data.settings[key].toFixed(2)}×`;
      save();
    },
  });
  return h('div', { class: 'setting col' }, h('span', { class: 'setting-text row' }, h('span', { class: 'setting-label grow' }, label), out), input);
}

function section(title: string, ic: IconName, ...children: Child[]): HTMLElement {
  return h('section', { class: 'card settings-card' }, h('div', { class: 'card-head' }, h('h2', {}, title), icon(ic, 22)), ...children);
}

const BOARD_NAMES: Record<BoardTheme, string> = { walnut: 'Walnut', slate: 'Slate', forest: 'Forest', rose: 'Rose' };
const THEME_NAMES: Record<ThemeMode, string> = { auto: 'Auto', dark: 'Dark', light: 'Light' };
const THEME_ICONS: Record<ThemeMode, IconName> = { auto: 'auto', dark: 'moon', light: 'sun' };

export function settingsScreen(): HTMLElement {
  const root = h('div', { class: 'screen settings' });
  root.append(h('div', { class: 'page-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'Make it yours'), h('h1', {}, 'Settings'))));
  const left = h('div', {});
  const right = h('div', {});
  root.append(h('div', { class: 'cols even' }, left, right));

  // ----- appearance -----
  const preview = h('div', { class: 'board-preview' }, boardSvg('r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4', {}));
  left.append(
    section(
      'Appearance',
      'sun',
      h(
        'div',
        { class: 'setting col' },
        h('span', { class: 'setting-label' }, 'Theme'),
        segmented<ThemeMode>(
          'Theme',
          THEME_MODES.map((t) => ({ value: t, label: THEME_NAMES[t], icon: THEME_ICONS[t] })),
          data.settings.theme,
          (v) => {
            data.settings.theme = v;
            save();
            applyAppearance();
          },
          true,
        ),
        h('span', { class: 'setting-help' }, 'Auto follows your device. Dark is easiest on the eyes for long sessions.'),
      ),
      h(
        'div',
        { class: 'setting col' },
        h('span', { class: 'setting-label' }, 'Board'),
        segmented<BoardTheme>(
          'Board colours',
          BOARD_THEMES.map((t) => ({ value: t, label: BOARD_NAMES[t] })),
          data.settings.boardTheme,
          (v) => {
            data.settings.boardTheme = v;
            save();
            applyAppearance();
          },
          true,
        ),
        preview,
      ),
    ),
  );

  // ----- voice -----
  const voiceSel = h('select', {
    id: 'set-voice',
    onchange: (e: Event) => {
      data.settings.voiceURI = (e.target as HTMLSelectElement).value;
      save();
      void voice.speak('Knight f3. Bishop takes c6, check.');
    },
  });
  const fillVoices = (): void => {
    const voices = voice.voices();
    clear(voiceSel);
    voiceSel.append(h('option', { value: '' }, 'Automatic'), ...voices.map((v) => h('option', { value: v.voiceURI, selected: v.voiceURI === data.settings.voiceURI }, `${v.name} (${v.lang})`)));
  };
  fillVoices();
  // Voices load late in some browsers: refresh just the list, not the whole screen.
  if (voice.ttsSupported) {
    speechSynthesis.addEventListener?.('voiceschanged', fillVoices);
    onScreenLeave(() => speechSynthesis.removeEventListener?.('voiceschanged', fillVoices));
  }
  const langSel = h(
    'select',
    {
      id: 'set-lang',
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

  left.append(
    section(
      'Voice',
      'volume',
      voice.ttsSupported ? null : h('p', { class: 'bad small' }, 'This browser cannot speak. Blindr shows everything as text instead.'),
      toggle('voiceEnabled', 'Speak out loud', 'Turn off to read the text instead.'),
      h('div', { class: 'setting col' }, h('label', { class: 'setting-label', for: 'set-voice' }, 'Voice'), voiceSel),
      range('rate', 'Speed', 0.6, 1.6, 0.05),
      range('pitch', 'Pitch', 0.6, 1.4, 0.05),
      toggle('nato', 'Say files as NATO letters', 'Alpha, Bravo, Charlie. Clearer than "a, b, c" with some voices.'),
      toggle('readBackMoves', 'Read back my moves', 'Blindr repeats your move so you know it was understood. Say "take back" if it was misheard.'),
      toggle('sounds', 'Sound effects', 'Short tones for listening, right and wrong.'),
      h('div', { class: 'row wrap' }, button('Play a sample', () => (voice.unlock(), void voice.speak('Board two. Knight f6. Bishop takes c6, check. Castles kingside.')), { icon: 'play', size: 'small' })),
    ),
    section(
      'Listening',
      'mic',
      voice.sttSupported ? null : h('p', { class: 'bad small' }, 'Speech recognition is not available in this browser. Chrome, Edge and Safari support it. You can always type or tap your answers.'),
      h('div', { class: 'setting col' }, h('label', { class: 'setting-label', for: 'set-lang' }, 'Recognition language'), langSel),
      toggle('handsFree', 'Hands-free', 'The mic switches on by itself whenever it is your turn. Otherwise tap the mic or press Space.'),
      toggle('listenWhileSpeaking', 'Listen while speaking', 'Lets you interrupt the announcer. Headphones only, or the app hears itself.'),
      toggle('confirmMoves', 'Confirm each move', 'Blindr repeats your move and waits for "yes" before playing it.'),
      voiceCheckWidget('Test voice and mic'),
    ),
  );

  // ----- training -----
  right.append(
    section(
      'Training',
      'target',
      h(
        'div',
        { class: 'setting col' },
        h('span', { class: 'setting-label' }, 'Daily goal'),
        segmented(
          'Daily goal in minutes',
          [5, 10, 15, 20, 30].map((n) => ({ value: String(n), label: `${n} min` })),
          String(data.settings.dailyGoalMin),
          (v) => {
            data.settings.dailyGoalMin = Number(v);
            save();
          },
          true,
        ),
      ),
      toggle('eyesClosed', 'Start with eyes closed', 'Sessions open on a black screen: tap anywhere to talk, double tap to repeat, hold to pause.'),
      toggle('showText', 'Show spoken text', 'Turn off for pure audio training: nothing is written while you play.'),
      toggle('autoPause', 'Pause when I leave the app', 'A session pauses when Blindr goes to the background and recaps when you return.'),
      toggle('blunderGuard', 'Blunder guard in practice games', 'When peeking is allowed, Blindr warns once before a move that hangs a piece or allows mate.'),
      toggle('showBoardAfterPuzzle', 'Show the board after each puzzle', 'Check your mental picture against the real position.'),
      toggle('botDelay', 'Opponent thinking pause', 'A short, human-like pause before the opponent moves in single games.'),
      toggle('botResigns', 'Opponents resign hopeless games', 'Otherwise you have to deliver mate every time, which is good practice too.'),
    ),
    section('What you can say', 'help', commandHelp()),
    appCard(),
  );
  return root;
}

function appCard(): HTMLElement {
  const mode = installMode();
  const installRow =
    mode === 'installed'
      ? row('Installed', 'Blindr runs as an app on this device and works offline.', pill('Installed', 'good', 'check'))
      : mode === 'prompt'
        ? row('Install Blindr', 'Full screen, instant start, works offline.', button('Install', () => void promptInstall(), { icon: 'install', kind: 'primary', size: 'small' }))
        : row(
            'Install Blindr',
            mode === 'ios' ? 'On iPhone and iPad: Share, then "Add to Home Screen".' : mode === 'mac-safari' ? 'In Safari: File, then "Add to Dock".' : 'Use your browser\'s "Install" or "Add to Home screen" option.',
            button('Show steps', () => void dialog(mode === 'ios' ? 'Add Blindr to your Home Screen' : 'Install Blindr', installSteps(mode), [{ label: 'Got it', value: '', kind: 'primary' }]), { icon: 'install', size: 'small' }),
          );

  const storageHelp = h('span', { class: 'setting-help' }, 'Everything is stored on this device only.');
  const protectBtn = button(
    'Protect',
    async () => {
      const ok = await requestPersistence();
      toast(ok ? 'This browser will keep your Blindr data.' : 'The browser did not grant protected storage. Installing the app or exporting a backup keeps your data safe.');
      rerender();
    },
    { icon: 'shield', size: 'small' },
  );
  protectBtn.classList.add('hidden');
  void isPersisted().then((p) => {
    if (p === true) storageHelp.textContent = 'Stored on this device only, and protected from automatic clean-up.';
    else if (p === false) {
      storageHelp.textContent = isIOS() && mode !== 'installed' ? 'Stored on this device only. Safari may clear data of sites you have not visited for a while: install the app or keep a backup.' : 'Stored on this device only. The browser may clear it when space runs low.';
      protectBtn.classList.remove('hidden');
    }
  });

  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', class: 'visually-hidden', tabindex: '-1', 'aria-hidden': 'true' });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (!f) return;
    try {
      const text = await f.text();
      const { summary } = readBackup(text);
      const ok = await confirmDialog(
        'Replace your data with this backup?',
        [
          h('p', {}, `The backup holds ${summary.steps} completed path ${summary.steps === 1 ? 'step' : 'steps'}, ${summary.games} ${summary.games === 1 ? 'game' : 'games'} and ${summary.puzzles} puzzle results.`),
          h('p', {}, 'Everything currently on this device is replaced. A copy of the current data is kept in case you need to undo this.'),
        ],
        'Import backup',
      );
      if (!ok) return;
      importData(text);
      applyAppearance();
      setNato(data.settings.nato);
      toast('Backup imported.');
      rerender();
    } catch (err) {
      void dialog('That file could not be imported', h('p', {}, (err as Error).message || 'It does not look like a Blindr backup.'), [{ label: 'OK', value: '', kind: 'primary' }]);
    }
  });

  const exportBackup = async (): Promise<void> => {
    const name = `blindr-backup-${new Date().toISOString().slice(0, 10)}.json`;
    const json = exportData();
    const done = (): void => {
      data.lastBackupAt = Date.now();
      save();
      rerender();
    };
    // Installed iOS apps cannot download files: hand the backup to the share sheet instead.
    try {
      const file = new File([json], name, { type: 'application/json' });
      if (navigator.canShare?.({ files: [file] }) && (isIOS() || installMode() === 'installed')) {
        await navigator.share({ files: [file], title: 'Blindr backup' });
        return done();
      }
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return; // the user closed the share sheet
    }
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = h('a', { href: url, download: name });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    done();
  };

  return section(
    'App and data',
    'shield',
    installRow,
    h('div', { class: 'setting' }, h('span', { class: 'setting-text' }, h('span', { class: 'setting-label' }, 'Your data'), storageHelp), protectBtn),
    row('Backup', data.lastBackupAt ? `Last backup ${fmtAgo(data.lastBackupAt)}.` : 'No backup yet. Export one to move your progress to another device.', h('div', { class: 'row wrap' }, button('Export', () => void exportBackup(), { icon: 'download', size: 'small' }), button('Import', () => fileInput.click(), { icon: 'upload', size: 'small' }), fileInput)),
    row(
      'Reset progress',
      'Deletes path progress, stats and games. Settings are kept.',
      button(
        'Reset',
        async () => {
          if (!(await confirmDialog('Delete all progress?', 'Your path, skill scores, puzzle history and saved games are removed from this device. This cannot be undone, so export a backup first if you might want them back.', 'Delete everything', true))) return;
          resetData(true);
          toast('Progress reset.');
          rerender();
        },
        { kind: 'danger', size: 'small', icon: 'trash' },
      ),
    ),
    h('p', { class: 'small faint about' }, 'Blindr has no server: your games and progress never leave this device. Speech recognition is provided by your browser, and some browsers (Chrome, for one) process the audio online.'),
  );
}

export function commandHelp(): HTMLElement {
  const rows: [string, string][] = [
    ['knight f3 · e4 · e takes d5', 'Make a move. Name the piece; pawns need no name.'],
    ['rook a d1 · knight b d7', 'Which piece, when two can reach the same square.'],
    ['castles kingside / queenside', 'Castle. "Short castle" and "long castle" work too.'],
    ['e8 queen', 'Promote.'],
    ['repeat', 'Hear the last announcement again.'],
    ['last moves · moves', 'Hear the last two moves, or the whole game from move one.'],
    ['position · white pieces · black pieces', 'Hear the position (counts as an assist).'],
    ['where is my queen · what is on e4', 'Ask about one piece or square (an assist).'],
    ['take back', 'Undo your last move if it was misheard.'],
    ['offer draw · resign', 'Offer a draw or resign this board.'],
    ['hint · solution · next', 'In puzzles.'],
    ['peek', 'Look at the board for five seconds (practice only).'],
    ['pause · resume', 'Pause the session; tap Resume to continue.'],
    ['slower · faster', 'Change how fast Blindr speaks.'],
    ['light / dark · yes / no · numbers · squares', 'Answers in drills.'],
    ['again · review · done', 'On the result screen.'],
  ];
  return h('dl', { class: 'commands' }, ...rows.map(([a, b]) => h('div', {}, h('dt', { class: 'mono' }, a), h('dd', {}, b))));
}
