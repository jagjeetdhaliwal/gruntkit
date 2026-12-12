/** An error caused by the caller's input, safe to show as-is. */
export class ToolError extends Error {
  override name = 'ToolError';
}

/** The caller's request is fine, but this environment cannot do it (a browser without an AVIF encoder, say). */
export class UnsupportedError extends ToolError {
  override name = 'UnsupportedError';
}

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
