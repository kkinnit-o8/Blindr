import './styles/index.css';
import { h, clear } from './ui/dom.ts';
import { icon, brandMark } from './ui/icons.ts';
import type { IconName } from './ui/icons.ts';
import { pathScreen } from './ui/screens/path.ts';
import { practiceScreen } from './ui/screens/practice.ts';
import { progressScreen } from './ui/screens/progress.ts';
import { settingsScreen } from './ui/screens/settings.ts';
import { reviewScreen } from './ui/screens/review.ts';
import { runScreenLeave, setRenderer } from './ui/nav.ts';
import { sessionActive, setSessionDoneHandler } from './ui/session/run.ts';
import { initInstall, onInstallChange, requestPersistence } from './ui/install.ts';
import { data, onExternalChange, onSaveFailed } from './store.ts';
import { setNato } from './voice/say.ts';
import { applyAppearance, watchSystemTheme } from './ui/appearance.ts';
import { banner, button, dialog, toast } from './ui/kit.ts';
import { streak, todayMs } from './training/activity.ts';
import { readinessInfo } from './ui/model.ts';
import { registerSW } from 'virtual:pwa-register';

interface Tab {
  hash: string;
  label: string;
  title: string;
  icon: IconName;
}

const TABS: Tab[] = [
  { hash: '#/path', label: 'Path', title: 'Your path', icon: 'path' },
  { hash: '#/practice', label: 'Practice', title: 'Practice', icon: 'practice' },
  { hash: '#/progress', label: 'Progress', title: 'Progress', icon: 'progress' },
  { hash: '#/settings', label: 'Settings', title: 'Settings', icon: 'settings' },
];

interface Route {
  tab: string;
  title: string;
  build: () => HTMLElement;
}

function parseRoute(hash: string): Route {
  if (hash.startsWith('#/review/')) {
    let id = '';
    try {
      id = decodeURIComponent(hash.slice('#/review/'.length));
    } catch {
      /* malformed link: the review screen shows "not found" */
    }
    return { tab: '#/progress', title: 'Game review', build: () => reviewScreen(id) };
  }
  if (hash === '#/practice') return { tab: hash, title: 'Practice', build: practiceScreen };
  if (hash === '#/progress') return { tab: hash, title: 'Progress', build: progressScreen };
  if (hash === '#/settings') return { tab: hash, title: 'Settings', build: settingsScreen };
  return { tab: '#/path', title: 'Your path', build: pathScreen };
}

// ---------- persistent frame ----------

const app = document.getElementById('app')!;
const main = h('main', { class: 'content', id: 'main', tabindex: '-1' });
const streakChip = h('a', { class: 'streak-chip', href: '#/progress' });
const railCard = h('div', { class: 'rail-card' });
const notices = h('div', { class: 'notices' });
const tabLinks = TABS.map((t, i) =>
  h('a', { href: t.hash, class: 'tab' }, h('span', { class: 'tab-icon' }, icon(t.icon, 22)), h('span', { class: 'tab-label' }, t.label), h('kbd', { class: 'tab-key', 'aria-hidden': 'true' }, String(i + 1))),
);

function buildFrame(): void {
  clear(app);
  app.append(
    h('a', { class: 'skip-link', href: '#main', onclick: (e: Event) => (e.preventDefault(), main.focus()) }, 'Skip to content'),
    h('header', { class: 'topbar' }, h('a', { class: 'brand', href: '#/path', 'aria-label': 'Blindr home' }, brandMark(30), 'Blindr'), h('div', { class: 'topbar-spacer' }), streakChip),
    h('div', { class: 'main-col' }, notices, main),
    h(
      'nav',
      { class: 'tabs', 'aria-label': 'Main' },
      h('a', { class: 'brand', href: '#/path', 'aria-label': 'Blindr home' }, brandMark(34), 'Blindr'),
      ...tabLinks,
      h('div', { class: 'rail-extra' }, railCard, h('div', { class: 'rail-foot' }, 'Works offline. Your training data stays on this device.')),
    ),
  );
}

function renderChrome(activeTab: string): void {
  tabLinks.forEach((a, i) => {
    if (TABS[i].hash === activeTab) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  const s = streak();
  clear(streakChip);
  streakChip.className = `streak-chip ${s.today ? 'on' : ''}`;
  streakChip.append(icon('flame', 16), String(s.current));
  streakChip.setAttribute('aria-label', s.current ? `${s.current}-day streak${s.today ? '' : ', train today to keep it'}` : 'No streak yet');
  streakChip.title = streakChip.getAttribute('aria-label')!;

  const goal = data.settings.dailyGoalMin * 60_000;
  const today = todayMs();
  const r = readinessInfo();
  clear(railCard);
  railCard.append(
    h('div', { class: 'row' }, h('strong', { class: 'grow' }, 'Today'), h('span', { class: 'num' }, `${Math.floor(today / 60_000)} / ${data.settings.dailyGoalMin} min`)),
    h('div', { class: 'bar' }, h('div', { class: 'bar-fill', style: `width:${Math.min(100, Math.round((today / goal) * 100))}%` })),
    h('div', { class: 'row', style: 'margin-top:12px' }, h('span', { class: 'grow' }, 'Simul readiness'), h('strong', { class: 'num' }, `${r.score}%`)),
    h('div', { class: 'row', style: 'margin-top:4px' }, h('span', { class: 'grow' }, 'Streak'), h('strong', { class: 'num' }, s.current === 1 ? '1 day' : `${s.current} days`)),
  );
}

let lastHash = '';

function render(): void {
  const hash = location.hash || '#/path';
  const route = parseRoute(hash);
  const navigated = hash !== lastHash;
  const scroll = navigated ? 0 : window.scrollY;
  runScreenLeave();
  clear(main);
  let screen: HTMLElement;
  try {
    screen = route.build();
  } catch (e) {
    console.error(e);
    screen = h(
      'div',
      { class: 'screen' },
      banner('alert', 'This screen could not be shown', 'Something went wrong while drawing it. Your training data is untouched. Reloading usually fixes it.', [button('Reload', () => location.reload(), { kind: 'primary', size: 'small' })], 'bad'),
    );
  }
  main.append(screen);
  renderChrome(route.tab);
  document.title = `${route.title} · Blindr`;
  window.scrollTo(0, scroll);
  if (navigated && lastHash) main.focus({ preventScroll: true });
  lastHash = hash;
}

// ---------- notices ----------

function showSaveFailed(): void {
  if (notices.querySelector('.save-failed')) return;
  const el = banner(
    'alert',
    'Your progress could not be saved',
    'This device refused to store data (storage may be full, or blocked in private browsing). Export a backup from Settings so nothing is lost.',
    [h('a', { class: 'btn small', href: '#/settings' }, 'Open settings')],
    'bad',
  );
  el.classList.add('save-failed');
  notices.append(el);
}

// ---------- service worker ----------

let updateReady: (() => void) | null = null;

function offerUpdate(): void {
  if (!updateReady || sessionActive()) return; // never interrupt a session; offered again when it ends
  const run = updateReady;
  toast('A new version of Blindr is ready.', { id: 'update', action: { label: 'Update', run } });
}

function initServiceWorker(): void {
  const update = registerSW({
    immediate: true,
    onNeedRefresh() {
      updateReady = () => void update(true);
      offerUpdate();
    },
    onOfflineReady() {
      toast('Blindr is ready to work offline.', { id: 'offline' });
    },
    onRegisteredSW(_url, reg) {
      // Installed apps can stay open for days: look for a new version now and then.
      if (!reg) return;
      const check = (): void => {
        if (document.visibilityState === 'visible' && navigator.onLine) void reg.update().catch(() => undefined);
      };
      document.addEventListener('visibilitychange', check);
      setInterval(check, 60 * 60_000);
    },
  });
}

// ---------- keyboard ----------

function shortcutsDialog(): void {
  const row = (keys: string[], text: string): HTMLElement => h('div', { class: 'row' }, h('span', { class: 'grow' }, text), ...keys.map((k) => h('kbd', {}, k)));
  void dialog(
    'Keyboard shortcuts',
    [
      row(['1', '2', '3', '4'], 'Path, Practice, Progress, Settings'),
      row(['Space'], 'In a session: talk (push to talk)'),
      row(['Enter'], 'In a session: next'),
      row(['P'], 'In a session: pause or resume'),
      row(['Esc'], 'In a session: stop'),
      row(['←', '→'], 'In a review: previous and next move'),
      row(['?'], 'Show this list'),
    ],
    [{ label: 'Close', value: '', kind: 'primary' }],
  );
}

function onKey(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || sessionActive()) return;
  const t = e.target as HTMLElement | null;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  if (document.querySelector('.scrim')) return;
  const i = '1234'.indexOf(e.key);
  if (e.key.length === 1 && i >= 0) {
    e.preventDefault();
    location.hash = TABS[i].hash;
  } else if (e.key === '?') {
    e.preventDefault();
    shortcutsDialog();
  }
}

// ---------- boot ----------

// A reload in the middle of a session leaves its history entry behind; neutralise it.
if ((history.state as { blindrSession?: boolean } | null)?.blindrSession) history.replaceState(null, '');
applyAppearance();
watchSystemTheme();
setNato(data.settings.nato);
buildFrame();
setRenderer(render);
setSessionDoneHandler(() => {
  render();
  offerUpdate();
});
window.addEventListener('hashchange', () => {
  if (!sessionActive()) render();
});
document.addEventListener('keydown', onKey);
initInstall();
onInstallChange(() => {
  if (!sessionActive() && (location.hash === '#/settings' || location.hash === '' || location.hash === '#/path')) render();
});
onExternalChange(() => {
  applyAppearance();
  setNato(data.settings.nato);
  if (!sessionActive()) render();
});
onSaveFailed(showSaveFailed);
render();
initServiceWorker();
// Once there is real progress, ask the browser not to evict it.
if (data.onboarded && (data.games.length || Object.keys(data.path).length)) void requestPersistence();
