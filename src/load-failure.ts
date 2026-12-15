// One way of saying that something this site serves did not arrive: a library, a model, a data file.
//
// A browser's own words for a failed request differ by engine ("Failed to fetch" in Chrome, "NetworkError
// when attempting to fetch resource." in Firefox, "Load failed" in Safari), so none of them is ever shown.
// The place that made the request records what kind of failure it was, as plain data that also crosses from
// a worker to its page, and the sentence is written here from that and from the name of what was wanted.
import { ToolError, UnsupportedError } from './errors.ts';

/**
 * What went wrong:
 * - `network`: the request never got an answer, or the answer stopped arriving part-way;
 * - `status`: an answer came, and it was not the file (404, 503 and so on);
 * - `code`: one of this site's own scripts did not arrive (a chunk or a worker): the engine does not say why;
 * - `unpack`: this browser has no DecompressionStream to unpack a gzipped download with;
 * - `other`: anything else, such as a file that came whole and could not be unpacked, compiled or started.
 */
export type LoadProblem =
  | { kind: 'network' }
  | { kind: 'status'; status: number }
  | { kind: 'code' }
  | { kind: 'unpack' }
  | { kind: 'other' };

/** True on a web page and in its workers, where a script that is missing was to come over the network. */
const ON_PAGE = typeof (globalThis as { location?: unknown }).location === 'object';

function statusReason(status: number): string {
  if (status === 404 || status === 410) return `the file is missing from this site (status ${status})`;
  if (status >= 500) return `the site had an error (status ${status}); try again in a few minutes`;
  if (status === 401 || status === 403) return `the site refused the request (status ${status})`;
  if (status === 429) return 'the site is turning requests away for now (status 429); try again in a few minutes';
  return `the site answered with status ${status} and not the file`;
}

/** Why, as a clause that can follow a colon: "…could not be downloaded: the connection failed; …". */
export function loadReason(problem: LoadProblem, page = ON_PAGE): string {
  switch (problem.kind) {
    case 'network': return 'the connection failed; check your connection and try again';
    case 'status': return statusReason(problem.status);
    case 'code': return page
      ? 'its code did not arrive from this site; check your connection, then reload the page and try again'
      : 'its code is missing from this installation; install gruntkit again';
    case 'unpack': return 'this browser cannot unpack it, which needs DecompressionStream (Chrome 80, Firefox 113, Safari 16.4 or later)';
    default: return page ? 'what arrived could not be unpacked or started here; reload the page and try again' : 'it could not be started here';
  }
}

/**
 * The sentence: `what` as it is named in the middle of a sentence ("FFmpeg", "pandoc", "the translation
 * model"), then what went wrong. A name that begins with an article gets its capital; pandoc and qpdf keep
 * their lower case. It was "downloaded" when the request itself failed and "loaded" when what came was no use.
 */
export function loadFailureMessage(what: string, problem: LoadProblem, page = ON_PAGE): string {
  const name = what.replace(/^(?:the|an?) /, (article) => article[0]!.toUpperCase() + article.slice(1));
  const verb = problem.kind === 'network' || problem.kind === 'status' ? 'downloaded' : 'loaded';
  return `${name} could not be ${verb}: ${loadReason(problem, page)}`;
}

/** A request for one of this site's files that did not bring the file. Its message is the reason in our words, never the engine's. */
export class LoadFailure extends Error {
  override name = 'LoadFailure';
  readonly problem: LoadProblem;
  constructor(problem: LoadProblem) {
    super(loadReason(problem));
    this.problem = problem;
  }
}

/** What kind of failure an error is: a LoadFailure says; anything else was not seen failing as a request, so it is `other`. */
export const problemOf = (error: unknown): LoadProblem => (error instanceof LoadFailure ? error.problem : { kind: 'other' });

/** A request that must at least be answered: one that is not fails as `network`, whatever the engine called it. */
export function answered(request: Promise<Response>, signal?: AbortSignal | null): Promise<Response> {
  return request.catch((error: unknown) => {
    if (signal?.aborted) throw error; // Stopped by the caller, who says so in its own words.
    throw new LoadFailure({ kind: 'network' });
  });
}

/** fetch for one of this site's files: it resolves only with an answer that is the file. */
export async function fetchFile(url: string | URL, init?: RequestInit): Promise<Response> {
  const response = await answered(fetch(url, init), init?.signal);
  if (!response.ok) throw new LoadFailure({ kind: 'status', status: response.status });
  return response;
}

/** The body of an answer that has begun, read with no unpacking: if it stops arriving, that is a `network` failure too. */
export const arriving = <T>(reading: Promise<T>): Promise<T> => reading.catch((error: unknown) => {
  throw error instanceof LoadFailure ? error : new LoadFailure({ kind: 'network' });
});

/** A dynamic import of this site's own code: if it fails, the code did not arrive. */
export const imported = <T>(loading: Promise<T>): Promise<T> => loading.catch((error: unknown) => {
  throw error instanceof ToolError || error instanceof LoadFailure ? error : new LoadFailure({ kind: 'code' });
});

/**
 * What a worker's `error` event means when the worker has not answered yet: with a message, its script ran
 * and threw; with none, the script never arrived. The message itself is the engine's and is not passed on.
 */
export const workerProblem = (event: { message?: string }): LoadProblem => ({ kind: event.message ? 'other' : 'code' });

/**
 * The failure as an UnsupportedError: the request was fine, and what it needs could not be fetched here, so
 * a worked example skips and does not fail. An error that is already a ToolError passes as it is.
 */
export const unavailable = (what: string, error: unknown): ToolError =>
  (error instanceof ToolError ? error : new UnsupportedError(loadFailureMessage(what, problemOf(error))));
