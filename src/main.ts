import './styles.css';
import { h, clear } from './ui/dom.ts';
import { pathScreen } from './ui/screens/path.ts';
import { practiceScreen } from './ui/screens/practice.ts';
import { progressScreen } from './ui/screens/progress.ts';
import { settingsScreen } from './ui/screens/settings.ts';
import { reviewScreen } from './ui/screens/review.ts';
import { setRenderer } from './ui/nav.ts';
import { setSessionDoneHandler } from './ui/session/run.ts';
import { initInstall, onInstallChange } from './ui/install.ts';
import { data } from './store.ts';
import { setNato } from './voice/say.ts';
import { registerSW } from 'virtual:pwa-register';

const TABS = [
  { hash: '#/path', label: 'Path', icon: '🧭' },
  { hash: '#/practice', label: 'Practice', icon: '♞' },
  { hash: '#/progress', label: 'Progress', icon: '📈' },
  { hash: '#/settings', label: 'Settings', icon: '⚙️' },
];

const app = document.getElementById('app')!;

function render(): void {
  const hash = location.hash || '#/path';
  clear(app);
  let screen: HTMLElement;
  if (hash.startsWith('#/review/')) screen = reviewScreen(decodeURIComponent(hash.slice('#/review/'.length)));
  else if (hash === '#/practice') screen = practiceScreen();
  else if (hash === '#/progress') screen = progressScreen();
  else if (hash === '#/settings') screen = settingsScreen();
  else screen = pathScreen();
  const active = hash.startsWith('#/review') ? '#/progress' : TABS.some((t) => t.hash === hash) ? hash : '#/path';
  app.append(
    h('header', { class: 'topbar' }, h('div', { class: 'brand' }, h('span', { class: 'logo', 'aria-hidden': 'true' }, '♞'), 'Blindr'), h('div', { class: 'tagline' }, 'Blindfold chess trainer')),
    h('main', { class: 'content' }, screen),
    h(
      'nav',
      { class: 'tabs' },
      ...TABS.map((t) => h('a', { href: t.hash, class: `tab ${t.hash === active ? 'active' : ''}`, 'aria-current': t.hash === active ? 'page' : null }, h('span', { class: 'tab-icon' }, t.icon), h('span', {}, t.label))),
    ),
  );
  window.scrollTo(0, 0);
}

setNato(data.settings.nato);
setRenderer(render);
setSessionDoneHandler(render);
window.addEventListener('hashchange', render);
initInstall();
onInstallChange(() => {
  if (location.hash === '#/settings') render();
});
// Voices load asynchronously in some browsers; refresh the settings list when they arrive.
if ('speechSynthesis' in window) speechSynthesis.addEventListener?.('voiceschanged', () => location.hash === '#/settings' && render());
render();

registerSW({ immediate: true });
