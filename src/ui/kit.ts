// Small UI building blocks shared by all screens.
import { h, svg } from './dom.ts';
import type { Child } from './dom.ts';
import { icon } from './icons.ts';
import type { IconName } from './icons.ts';

export function button(label: Child, onclick: (e: Event) => void, opts: { kind?: 'primary' | 'ghost' | 'danger' | ''; size?: 'small' | 'big' | ''; icon?: IconName; block?: boolean; title?: string; disabled?: boolean } = {}): HTMLButtonElement {
  return h(
    'button',
    { class: ['btn', opts.kind, opts.size, opts.block ? 'block' : ''].filter(Boolean).join(' '), type: 'button', onclick, title: opts.title, disabled: opts.disabled },
    opts.icon ? icon(opts.icon, opts.size === 'small' ? 16 : 18) : null,
    label,
  );
}

export function iconButton(name: IconName, label: string, onclick: (e: Event) => void, cls = ''): HTMLButtonElement {
  return h('button', { class: `icon-btn ${cls}`, type: 'button', 'aria-label': label, title: label, onclick }, icon(name));
}

/** A radio group drawn as a segmented control. */
export function segmented<T extends string>(label: string, options: { value: T; label: string; icon?: IconName }[], value: T, onChange: (v: T) => void, block = false): HTMLElement {
  const root = h('div', { class: `seg ${block ? 'block' : ''}`, role: 'radiogroup', 'aria-label': label });
  const btns = options.map((o) =>
    h(
      'button',
      {
        type: 'button',
        role: 'radio',
        'aria-checked': String(o.value === value),
        tabindex: o.value === value ? '0' : '-1',
        onclick: () => select(o.value, true),
        onkeydown: (e: KeyboardEvent) => {
          const i = options.findIndex((x) => x.value === value);
          const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
          if (!d) return;
          e.preventDefault();
          select(options[(i + d + options.length) % options.length].value, true);
        },
      },
      o.icon ? icon(o.icon, 16) : null,
      o.label,
    ),
  );
  function select(v: T, focus: boolean): void {
    value = v;
    btns.forEach((b, i) => {
      const on = options[i].value === v;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    });
    onChange(v);
  }
  btns.forEach((b) => (b.style.display = 'inline-flex'));
  btns.forEach((b) => Object.assign(b.style, { alignItems: 'center', justifyContent: 'center', gap: '6px' }));
  root.append(...btns);
  return root;
}

export function switchInput(checked: boolean, onChange: (v: boolean) => void, label?: string): HTMLElement {
  const input = h('input', { type: 'checkbox', role: 'switch', checked, 'aria-label': label, onchange: (e: Event) => onChange((e.target as HTMLInputElement).checked) });
  return h('span', { class: 'switch' }, input, h('span', { class: 'track' }));
}

/** A circular progress ring with content in the middle. */
export function ring(fraction: number, size: number, stroke: number, center: Child, cls = ''): HTMLElement {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const f = Math.max(0, Math.min(1, fraction));
  const el = svg(
    'svg',
    { class: 'ring', width: size, height: size, viewBox: `0 0 ${size} ${size}` },
    svg('circle', { class: 'ring-track', cx: size / 2, cy: size / 2, r, 'stroke-width': stroke }),
    svg('circle', { class: `ring-value ${cls}`, cx: size / 2, cy: size / 2, r, 'stroke-width': stroke, 'stroke-dasharray': c.toFixed(2), 'stroke-dashoffset': (c * (1 - f)).toFixed(2) }),
  );
  el.setAttribute('aria-hidden', 'true');
  return h('div', { class: 'ring-wrap', style: `width:${size}px;height:${size}px` }, el, h('div', { class: 'ring-label' }, center));
}

export function stat(label: string, value: string | number, hint?: string): HTMLElement {
  return h('div', { class: 'stat', title: hint }, h('div', { class: 'stat-num' }, String(value)), h('div', { class: 'stat-label' }, label));
}

export function pill(text: Child, kind: '' | 'accent' | 'good' | 'bad' | 'info' = '', ic?: IconName): HTMLElement {
  return h('span', { class: `pill ${kind}` }, ic ? icon(ic, 13) : null, text);
}

export function emptyState(ic: IconName, title: string, text: string, action?: HTMLElement): HTMLElement {
  return h('div', { class: 'empty' }, icon(ic, 34), h('strong', {}, title), h('div', { class: 'small' }, text), action ?? null);
}

export function banner(ic: IconName, title: string, text: Child, actions: HTMLElement[] = [], kind: '' | 'info' | 'bad' = ''): HTMLElement {
  return h('div', { class: `banner ${kind}`, role: kind === 'bad' ? 'alert' : null }, icon(ic, 22), h('div', { class: 'banner-body' }, h('div', { class: 'banner-title' }, title), h('div', { class: 'banner-text' }, text)), actions.length ? h('div', { class: 'banner-actions' }, ...actions) : null);
}

// ---------- toasts ----------

let toastHost: HTMLElement | null = null;

export interface ToastOptions {
  action?: { label: string; run: () => void };
  /** ms before it disappears; 0 keeps it until dismissed */
  duration?: number;
  /** replaces an existing toast with the same id */
  id?: string;
}

export function toast(text: string, opts: ToastOptions = {}): () => void {
  if (!toastHost) {
    toastHost = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.appendChild(toastHost);
  }
  if (opts.id) toastHost.querySelector(`[data-id="${opts.id}"]`)?.remove();
  const el = h('div', { class: `toast ${opts.action ? '' : 'plain'}`, 'data-id': opts.id ?? '' }, h('span', { class: 'toast-text' }, text));
  const close = (): void => el.remove();
  if (opts.action) {
    const a = opts.action;
    el.append(
      h(
        'button',
        {
          class: 'btn small primary',
          type: 'button',
          onclick: () => {
            close();
            a.run();
          },
        },
        a.label,
      ),
    );
  }
  toastHost.appendChild(el);
  const ms = opts.duration ?? (opts.action ? 0 : 3800);
  if (ms) setTimeout(close, ms);
  return close;
}

// ---------- dialogs ----------

export interface DialogButton {
  label: string;
  kind?: 'primary' | 'danger' | '';
  value: string;
}

/** A modal dialog. Resolves with the chosen button's value, or '' when dismissed (Escape, backdrop). */
export function dialog(title: string, body: Child, buttons: DialogButton[]): Promise<string> {
  return new Promise((resolve) => {
    const prev = document.activeElement as HTMLElement | null;
    const done = (v: string): void => {
      document.removeEventListener('keydown', onKey, true);
      scrim.remove();
      prev?.focus?.();
      resolve(v);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        e.preventDefault();
        done('');
      } else if (e.key === 'Tab') {
        // keep focus inside the dialog
        const f = [...box.querySelectorAll<HTMLElement>('button, [href], input, select, textarea')];
        if (!f.length) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    const box = h(
      'div',
      { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('h2', {}, title),
      h('div', { class: 'muted stack' }, body),
      h('div', { class: 'dialog-actions' }, ...buttons.map((b) => h('button', { class: `btn ${b.kind ?? ''}`, type: 'button', onclick: () => done(b.value) }, b.label))),
    );
    const scrim = h(
      'div',
      {
        class: 'scrim',
        onclick: (e: Event) => {
          if (e.target === scrim) done('');
        },
      },
      box,
    );
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(scrim);
    (box.querySelector('.btn.primary, .btn.danger') as HTMLElement | null)?.focus() ?? (box.querySelector('button') as HTMLElement | null)?.focus();
  });
}

export async function confirmDialog(title: string, body: Child, okLabel: string, danger = false): Promise<boolean> {
  return (await dialog(title, body, [{ label: 'Cancel', value: '' }, { label: okLabel, kind: danger ? 'danger' : 'primary', value: 'ok' }])) === 'ok';
}

// ---------- formatting ----------

export function fmtDate(t: number, withTime = true): string {
  const d = new Date(t);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }), ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}) });
}

export function fmtDuration(ms: number): string {
  const min = Math.round(ms / 60000);
  if (min < 1) return 'under 1 min';
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}

export function fmtAgo(t: number): string {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const d = Math.round(s / 86400);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}
