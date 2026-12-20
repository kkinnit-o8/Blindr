// Re-render hook so screens can refresh the app without circular imports.
let renderFn: (() => void) | null = null;
let leaveFns: (() => void)[] = [];

export function setRenderer(fn: () => void): void {
  renderFn = fn;
}

export function rerender(): void {
  renderFn?.();
}

export function go(hash: string): void {
  if (location.hash === hash) rerender();
  else location.hash = hash;
}

/** Screens register teardown work (timers, document listeners) for when they are replaced. */
export function onScreenLeave(fn: () => void): void {
  leaveFns.push(fn);
}

export function runScreenLeave(): void {
  const fns = leaveFns;
  leaveFns = [];
  for (const f of fns) {
    try {
      f();
    } catch (e) {
      console.error(e);
    }
  }
}
