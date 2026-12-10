/** An error caused by the caller's input, safe to show as-is. */
export class ToolError extends Error {
  override name = 'ToolError';
}
