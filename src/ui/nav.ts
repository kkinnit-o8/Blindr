// Re-render hook so screens can refresh the app without circular imports.
let renderFn: (() => void) | null = null;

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
