// Inline SVG icons: one stroke style, coloured by `currentColor`, identical on every platform
// (no emoji, no icon font).
const P: Record<string, string> = {
  path: '<path d="M5 20c0-4 3-5 7-5s7-1 7-5-3-5-7-5"/><circle cx="5" cy="20" r="1.6"/><circle cx="12" cy="5" r="1.6"/>',
  practice: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="0.8" fill="currentColor"/>',
  progress: '<path d="M4 19.5h16"/><path d="M7 16v-4"/><path d="M12 16V7"/><path d="M17 16v-7"/>',
  settings: '<path d="M4 7h9"/><path d="M17 7h3"/><circle cx="15" cy="7" r="2"/><path d="M4 17h3"/><path d="M11 17h9"/><circle cx="9" cy="17" r="2"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0"/><path d="M12 18v3"/>',
  micOff: '<path d="M9 9.5V6a3 3 0 0 1 5.6-1.5"/><path d="M15 10.5V11a3 3 0 0 1-4.6 2.6"/><path d="M5.5 11.5a6.5 6.5 0 0 0 10.6 5"/><path d="M12 18v3"/><path d="M4 4l16 16"/>',
  play: '<path d="M8 5.5v13l10-6.5z" fill="currentColor"/>',
  pause: '<path d="M8.5 5.5v13"/><path d="M15.5 5.5v13"/>',
  close: '<path d="M6 6l12 12"/><path d="M18 6L6 18"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  lock: '<rect x="5.5" y="11" width="13" height="9" rx="2.5"/><path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3"/>',
  flame: '<path d="M12 21c-3.6 0-6-2.5-6-5.7 0-2.4 1.4-3.8 2.6-5.3C9.800 8.500 10.500 6.800 10.300 4c2.900 1.300 5 3.800 5.200 6.600.900-.500 1.400-1.400 1.600-2.300 1 1.500 1.900 3.300 1.900 5.300C19 18.200 15.800 21 12 21z"/>',
  chevronRight: '<path d="M9.500 6l6 6-6 6"/>',
  chevronLeft: '<path d="M14.500 6l-6 6 6 6"/>',
  first: '<path d="M17 6l-7 6 7 6"/><path d="M7 6v12"/>',
  last: '<path d="M7 6l7 6-7 6"/><path d="M17 6v12"/>',
  eye: '<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="2.800"/>',
  eyeOff: '<path d="M4 4l16 16"/><path d="M9.900 5.800A8.700 8.700 0 0 1 12 5.500c6 0 9.500 6.500 9.500 6.500a15 15 0 0 1-2.700 3.500"/><path d="M6.300 7.800A15 15 0 0 0 2.500 12S6 18.500 12 18.500a8.600 8.600 0 0 0 3.800-.9"/><path d="M10 10.100a2.800 2.800 0 0 0 3.900 3.900"/>',
  keyboard: '<rect x="3" y="6.500" width="18" height="11" rx="2.500"/><path d="M7 10.500h.01M10.300 10.500h.01M13.700 10.500h.01M17 10.500h.01M8 14h8"/>',
  download: '<path d="M12 4v11"/><path d="M7.500 11l4.500 4.500 4.500-4.500"/><path d="M5 19.500h14"/>',
  upload: '<path d="M12 15.500V4.500"/><path d="M7.500 9L12 4.500 16.500 9"/><path d="M5 19.500h14"/>',
  share: '<path d="M12 14.500V3.500"/><path d="M8 7l4-3.500L16 7"/><path d="M7 11H6a1.500 1.500 0 0 0-1.500 1.500v6A1.500 1.500 0 0 0 6 20h12a1.500 1.500 0 0 0 1.500-1.500v-6A1.500 1.500 0 0 0 18 11h-1"/>',
  trash: '<path d="M5 7h14"/><path d="M9.500 7V5h5v2"/><path d="M7 7l.8 12h8.400L17 7"/>',
  info: '<circle cx="12" cy="12" r="8.500"/><path d="M12 11v5.500"/><path d="M12 7.800h.01"/>',
  alert: '<path d="M12 4l9 15.500H3z"/><path d="M12 10v4.500"/><path d="M12 17h.01"/>',
  sun: '<circle cx="12" cy="12" r="3.800"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.600 5.600l1.400 1.400M17 17l1.400 1.400M18.400 5.600L17 7M7 17l-1.400 1.400"/>',
  moon: '<path d="M19.500 14.500A8 8 0 0 1 9.500 4.500a8 8 0 1 0 10 10z"/>',
  auto: '<circle cx="12" cy="12" r="8.500"/><path d="M12 3.500v17" /><path d="M12 3.500a8.500 8.500 0 0 1 0 17z" fill="currentColor" stroke="none"/>',
  repeat: '<path d="M4.500 12a7.500 7.500 0 0 1 13-5.100L19.500 9"/><path d="M19.500 4.500V9H15"/><path d="M19.500 12a7.500 7.500 0 0 1-13 5.100L4.500 15"/><path d="M4.500 19.500V15H9"/>',
  help: '<circle cx="12" cy="12" r="8.500"/><path d="M9.500 9.500a2.500 2.500 0 1 1 3.700 2.200c-.8.500-1.200 1-1.200 2"/><path d="M12 16.800h.01"/>',
  clock: '<circle cx="12" cy="12" r="8.500"/><path d="M12 7.500V12l3 2"/>',
  trophy: '<path d="M8 4.500h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H5.500a2.500 2.500 0 0 0 2.700 3.500"/><path d="M16 6h2.500a2.500 2.500 0 0 1-2.700 3.500"/><path d="M12 13.500V17"/><path d="M8.500 19.500h7"/><path d="M10 17h4"/>',
  bolt: '<path d="M13 3L5.500 13.500H11L10 21l8-11h-5.500z"/>',
  copy: '<rect x="8.500" y="8.500" width="11" height="11" rx="2.200"/><path d="M15.500 5.500v-.300A1.700 1.700 0 0 0 13.800 3.500H6.200A1.700 1.700 0 0 0 4.500 5.200v7.600a1.700 1.700 0 0 0 1.700 1.700h.300"/>',
  volume: '<path d="M4.500 9.500v5h3l4.500 4V5.500l-4.500 4z"/><path d="M15.500 9a4 4 0 0 1 0 6"/><path d="M17.800 6.500a7.500 7.500 0 0 1 0 11"/>',
  plane: '<path d="M21 15.500v-2l-7.500-4.700V4a1.500 1.500 0 0 0-3 0v4.800L3 13.500v2l7.500-2.300v4.600L8.500 19.300V21l3.500-1 3.500 1v-1.700l-2-1.500v-4.600z"/>',
  volumeOff: '<path d="M4.500 9.500v5h3l4.500 4V5.500l-4.500 4z"/><path d="M16 9.500l5 5M21 9.500l-5 5"/>',
  undo: '<path d="M8 5L4 9l4 4"/><path d="M4 9h10a5.500 5.500 0 0 1 0 11H9"/>',
  flag: '<path d="M6 21V4"/><path d="M6 5h11l-2 3.500 2 3.500H6"/>',
  board: '<rect x="4" y="4" width="16" height="16" rx="2.500"/><path d="M4 12h16M12 4v16"/><path d="M4 4h8v8H4zM12 12h8v8h-8z" fill="currentColor" stroke="none" opacity=".28"/>',
  puzzle: '<path d="M9.500 4.500h5v3a1.800 1.800 0 1 0 3.500 0h1.500v5h-1.500a1.800 1.800 0 1 0 0 3.500h1.500v3.500h-5V18a1.800 1.800 0 1 0-3.500 0v1.500h-5V16h1a1.800 1.800 0 1 0 0-3.500h-1v-5h3.500z"/>',
  install: '<rect x="4.500" y="4.500" width="15" height="15" rx="3.500"/><path d="M12 8.500v7M8.500 12h7"/>',
  wifiOff: '<path d="M4 4l16 16"/><path d="M8.500 15.500a5 5 0 0 1 5.300-1"/><path d="M5.500 12.200a9 9 0 0 1 4-2.300"/><path d="M13.500 9.700a9 9 0 0 1 5 2.500"/><path d="M12 19h.01"/>',
  shield: '<path d="M12 3.500l7 2.500v5.500c0 4.300-2.900 7.400-7 9-4.100-1.600-7-4.700-7-9V6z"/><path d="M9 12l2.200 2.200L15 10.500"/>',
  swords: '<path d="M5 4l9.500 9.500"/><path d="M5 4v3M5 4h3"/><path d="M19 4l-9.500 9.500"/><path d="M19 4v3M19 4h-3"/><path d="M6.500 14.500l3 3M5 19l2.500-2.500"/><path d="M17.500 14.500l-3 3M19 19l-2.500-2.500"/>',
  list: '<path d="M8.500 7h11M8.500 12h11M8.500 17h11"/><path d="M4.500 7h.01M4.500 12h.01M4.500 17h.01"/>',
  calendar: '<rect x="4" y="5.500" width="16" height="14.500" rx="2.500"/><path d="M4 10h16M8.500 3.500v3.500M15.500 3.500v3.500"/>',
  target: '<circle cx="12" cy="12" r="8.500"/><path d="M12 3.500v4M12 16.500v4M3.500 12h4M16.500 12h4"/>',
  external: '<path d="M13 5h6v6"/><path d="M19 5l-8 8"/><path d="M17 14v3.500A1.500 1.500 0 0 1 15.500 19h-9A1.500 1.500 0 0 1 5 17.500v-9A1.500 1.500 0 0 1 6.500 7H10"/>',
};

export type IconName =
  | 'path' | 'practice' | 'progress' | 'settings' | 'mic' | 'micOff' | 'play' | 'pause' | 'close' | 'check' | 'lock' | 'flame'
  | 'chevronRight' | 'chevronLeft' | 'first' | 'last' | 'eye' | 'eyeOff' | 'keyboard' | 'download' | 'upload' | 'share' | 'trash'
  | 'info' | 'alert' | 'sun' | 'moon' | 'auto' | 'repeat' | 'help' | 'clock' | 'trophy' | 'bolt' | 'copy' | 'volume' | 'volumeOff' | 'plane' | 'undo' | 'flag'
  | 'board' | 'puzzle' | 'install' | 'wifiOff' | 'shield' | 'swords' | 'list' | 'calendar' | 'target' | 'external';

const NS = 'http://www.w3.org/2000/svg';

/** An icon as an <svg> element. Decorative by default (aria-hidden); pass a label to expose it. */
export function icon(name: IconName, size = 20, label?: string): SVGSVGElement {
  const el = document.createElementNS(NS, 'svg');
  el.setAttribute('viewBox', '0 0 24 24');
  el.setAttribute('width', String(size));
  el.setAttribute('height', String(size));
  el.setAttribute('fill', 'none');
  el.setAttribute('stroke', 'currentColor');
  el.setAttribute('stroke-width', '1.8');
  el.setAttribute('stroke-linecap', 'round');
  el.setAttribute('stroke-linejoin', 'round');
  el.setAttribute('class', `icon icon-${name}`);
  if (label) {
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', label);
  } else el.setAttribute('aria-hidden', 'true');
  el.innerHTML = P[name] ?? '';
  return el;
}

/** The Blindr mark: a knight with a blindfold. */
export function brandMark(size = 30): SVGSVGElement {
  const el = document.createElementNS(NS, 'svg');
  el.setAttribute('viewBox', '0 0 100 100');
  el.setAttribute('width', String(size));
  el.setAttribute('height', String(size));
  el.setAttribute('class', 'brand-mark');
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML =
    '<rect width="100" height="100" rx="24" fill="#12151d"/>' +
    '<path d="M31 80 C32 68 44 64 48 52 C43 56 35 63 29 64 C22 65 17 59 19 53 C22 44 30 34 35 22 L39 6 L49 17 C68 19 81 41 77 80 Z" fill="#f2b544"/>' +
    '<rect x="14" y="27" width="62" height="13" rx="6.500" fill="#0a0c11" stroke="#ffd68a" stroke-width="2.600" transform="rotate(-12 45 33)"/>';
  return el;
}
