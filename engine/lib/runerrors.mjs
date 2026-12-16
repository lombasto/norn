// Shared error types for the launcher, stop parser and worktree locks. CLI and dashboard callers distinguish refusals by identity.
export class RunRefused extends Error { constructor(msg, code) { super(msg); this.code = code; } }
export class RunError extends Error { constructor(msg, code = 2) { super(msg); this.code = code; } }
