// Fetches the catalogue (catalogue.ts): the list of every page, with search and the markup drawn from the list. The
// script a page starts with holds none of it. A page opened directly is drawn from its own HTML; the catalogue is
// asked for once that is done and the browser is idle (fetchWhenIdle), or at once by whatever needs it first: a
// search box that is opened or focused, a link to another page, the lists of recent and starred tools.
type Catalogue = typeof import('./catalogue.ts');

let arrived: Catalogue | undefined;
let fetching: Promise<Catalogue> | undefined;

/** The catalogue, fetched the first time it is asked for. A fetch that fails is forgotten, so the next call tries again. */
export function catalogue(): Promise<Catalogue> {
  fetching ??= import('./catalogue.ts').then(
    (module) => (arrived = module),
    (error: unknown) => { fetching = undefined; throw error; },
  );
  return fetching;
}

/** The catalogue, if it has arrived: for what must answer at once, like a search on each key pressed. */
export const known = (): Catalogue | undefined => arrived;

/** Runs `use` with the catalogue once it has arrived; never, if it cannot be fetched (the caller's part of the page then stays as it is). */
export function whenKnown(use: (catalogue: Catalogue) => void): void {
  if (arrived) use(arrived);
  else void catalogue().then(use, () => undefined);
}

/** Runs `task` when the browser has nothing else to do. Safari has no requestIdleCallback: there it is a short pause. */
function whenIdle(task: () => void): void {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(task, { timeout: 3000 });
  else setTimeout(task, 300);
}

/**
 * Fetches the catalogue when the browser has nothing else to do, so that search answers on the first key pressed and
 * a link to another page opens without a wait. `then` is run, idle again, once it has arrived: for what the site
 * fetches ahead after it (main.ts).
 */
export function fetchWhenIdle(then?: () => void): void {
  whenIdle(() => void catalogue().then(() => { if (then) whenIdle(then); }, () => undefined));
}
