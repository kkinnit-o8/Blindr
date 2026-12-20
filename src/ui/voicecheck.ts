// A small self-contained "does voice work here?" widget used by the welcome card and Settings.
import { voice } from '../voice/speech.ts';
import { parseMove } from '../voice/parse.ts';
import { Position, START_FEN } from '../chess/board.ts';
import { h } from './dom.ts';
import { icon } from './icons.ts';

let running = false;

export function voiceCheckWidget(label = 'Test voice and mic'): HTMLElement {
  const out = h('div', { class: 'voice-check-out small', role: 'status', 'aria-live': 'polite' });
  const btn = h('button', { class: 'btn', type: 'button' }, icon('mic', 18), label);
  const show = (text: string, kind: '' | 'good' | 'bad' = ''): void => {
    out.textContent = text;
    out.className = `voice-check-out small ${kind}`;
  };
  btn.addEventListener('click', () => {
    if (running) return;
    running = true;
    btn.disabled = true;
    void run(show).finally(() => {
      running = false;
      btn.disabled = false;
    });
  });
  return h('div', { class: 'voice-check' }, btn, out);
}

async function run(show: (text: string, kind?: '' | 'good' | 'bad') => void): Promise<void> {
  voice.unlock();
  show('Speaking… you should hear a voice now.');
  try {
    await voice.speak('Voice check. After the beep, say: knight f3.');
  } catch {
    return;
  }
  if (!voice.sttSupported) {
    show('If you heard the voice, speech output works. This browser has no speech recognition, so you will type or tap your answers. Chrome, Edge and Safari can listen.');
    return;
  }
  show('Listening… say "knight f3".');
  const wasOn = voice.micOn;
  voice.setMic(true);
  const timeout = new Promise<null>((r) => setTimeout(() => r(null), 9000));
  const waiting = voice.waitInput();
  waiting.catch(() => undefined);
  let heard: string[] | null = null;
  try {
    heard = await Promise.race([waiting, timeout]);
  } catch {
    heard = null;
  }
  voice.setMic(wasOn);
  if (!heard) {
    voice.abort();
    show(voice.sttError || 'Nothing was heard. Check that the microphone is allowed for this site, then try again.', 'bad');
    return;
  }
  const ok = parseMove(Position.fromFEN(START_FEN), heard[0]).type === 'move' || heard.some((a) => parseMove(Position.fromFEN(START_FEN), a).type === 'move');
  show(ok ? `Heard "${heard[0]}" and understood it as Nf3. Voice works.` : `Heard "${heard[0]}", which is not a move. Try a little slower, or use the NATO alphabet: "knight foxtrot 3".`, ok ? 'good' : 'bad');
  try {
    await voice.speak(ok ? 'Got it. Knight f3.' : 'I did not understand that as a move.');
  } catch {
    /* ignore */
  }
}
