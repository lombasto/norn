// code-use fixture: atLoad runs while the module loads (not a call), later runs after the entry opened its session (a call)
export function atLoad() { return 1; }
atLoad();
export function later(n) {
  if (n > 5) { return 'big'; }
  return 'small';
}
