/** An error caused by the caller's input, safe to show as-is. */
export class ToolError extends Error {
  override name = 'ToolError';
  constructor(message?: string, options?: ErrorOptions) {
    super(message === undefined ? message : shortenQuotes(message), options);
  }
}

/**
 * A refusal from the shared parameter checks (src/registry.ts): which parameter, and whether it was left out or
 * empty. The message names the tool for agents and the command line; a page says it its own way.
 */
export class ParamError extends ToolError {
  readonly key: string;
  /** Left out, or given as an empty value. */
  readonly empty: boolean;
  constructor(message: string, key: string, empty: boolean) {
    super(message);
    this.key = key;
    this.empty = empty;
  }
}

/** Quoted input past this many characters is cut short in a refusal. */
const QUOTE_LIMIT = 200;

/**
 * Many refusals quote the input ("Cannot read colour "…""). Quoting a 100,000-character input made the message as
 * long as the input, which then filled the page, the terminal or an agent's context. A long quoted run keeps its
 * start and says how much was left out.
 */
function shortenQuotes(message: string): string {
  if (message.length <= QUOTE_LIMIT) return message;
  return message.replace(/"([^"]*)"/g, (whole, inner: string) => {
    if (inner.length <= QUOTE_LIMIT) return whole;
    let cut = 80;
    if (/[\uDC00-\uDFFF]/.test(inner[cut] ?? '')) cut--; // Never split a surrogate pair.
    return `"${inner.slice(0, cut)}…" (${inner.length.toLocaleString('en')} characters)`;
  });
}

/** The caller's request is fine, but this environment cannot do it (a browser without an AVIF encoder, say). */
export class UnsupportedError extends ToolError {
  override name = 'UnsupportedError';
}

/**
 * What the CLI, the MCP server and the tool pages say when a tool fails with something other than a
 * ToolError (a bug, not a refusal of the input). The probe's judge grades these as crashes.
 */
export const unexpectedMessage = (toolId: string, error: unknown): string =>
  `${toolId} failed unexpectedly: ${(error instanceof Error ? error.message : String(error)).trim() || (error as Error)?.name || 'unknown error'}`;

/** The exceptions pdf.js raises for a damaged or unreadable PDF (its parser's own errors, not ours). */
const PDFJS_FILE_ERRORS = new Set(['UnknownErrorException', 'InvalidPDFException', 'FormatError', 'ResponseException', 'MissingPDFException', 'UnexpectedResponseException']);

/**
 * The ToolError for an error pdf.js raised while reading `fileName`, or undefined when the error is
 * not one of pdf.js's file errors (a ToolError, or a bug of ours, which must not be hidden).
 */
export function pdfjsError(error: unknown, fileName?: string): ToolError | undefined {
  if (error instanceof ToolError || !(error instanceof Error)) return undefined;
  const subject = fileName ?? 'The PDF';
  if (error.name === 'PasswordException') return new ToolError(`${subject} is password-protected; encrypted PDFs cannot be opened here`);
  if (!PDFJS_FILE_ERRORS.has(error.name)) return undefined;
  const why = error.message.trim().replace(/\.$/, '');
  return new ToolError(`${subject} could not be read as a PDF${why ? ` (${why})` : ''}; the file is damaged or is not a PDF`);
}
