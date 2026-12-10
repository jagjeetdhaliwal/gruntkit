/** An error caused by the caller's input, safe to show as-is. */
export class ToolError extends Error {
  override name = 'ToolError';
}

/** The caller's request is fine, but this environment cannot do it (a browser without an AVIF encoder, say). */
export class UnsupportedError extends ToolError {
  override name = 'UnsupportedError';
}
