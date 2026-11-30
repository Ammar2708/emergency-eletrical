// Only application-authored messages may reach the UI. SDK/provider errors are
// mapped to generic messages; their bodies, URLs and stack traces stay private.
export class SafeError extends Error {}
