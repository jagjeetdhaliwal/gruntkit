// Everything the site keeps in this browser, under one versioned key prefix: KEYS in localStorage, and
// SESSION_KEYS in sessionStorage, which the browser empties when the tab closes.
// The "Your data" page lists these keys and their sizes; nothing else is stored here. (The AI image tools keep
// their downloaded models in the Cache API, which that page lists and erases too: see web/src/vision-ai.ts.)

export const PREFIX = 'gruntkit:v1:';

export const KEYS = {
  theme: `${PREFIX}theme`,
  sidebar: `${PREFIX}sidebar`,
  recent: `${PREFIX}recent`,
  favourites: `${PREFIX}favourites`,
  whiteboard: `${PREFIX}whiteboard`,
  flashcards: `${PREFIX}flashcards`,
  tally: `${PREFIX}tally`,
  scoreboard: `${PREFIX}scoreboard`,
  ruler: `${PREFIX}ruler`,
  todo: `${PREFIX}todo`,
  kanban: `${PREFIX}kanban`,
  habits: `${PREFIX}habits`,
  mindMap: `${PREFIX}mind-map`,
  teleprompter: `${PREFIX}teleprompter`,
  slides: `${PREFIX}slides`,
  diagram: `${PREFIX}diagram`,
  latex: `${PREFIX}latex`,
  soundMeter: `${PREFIX}sound-meter`,
  epubReader: `${PREFIX}epub-reader`,
  offlineOff: `${PREFIX}offline-off`,
} as const;

/** Kept only until the tab closes (sessionStorage): a game in progress that should outlive a reload, no longer. */
export const SESSION_KEYS = {
  bingo: `${PREFIX}bingo`,
} as const;

export const RECENT_LIMIT = 20;

/** Sent on window whenever stored data changes, so lists on screen can redraw. */
export const CHANGED = 'gruntkit:stored';

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // Storage can be switched off; the site then simply forgets.
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Full or disabled storage: carry on without remembering.
  }
  dispatchEvent(new CustomEvent(CHANGED, { detail: key }));
}

export const readSetting = (key: string): string | null => read(key);
export const writeSetting = (key: string, value: string | null): void => write(key, value);

const ID = /^[a-z0-9][a-z0-9-]{0,80}$/;

function readList<T>(key: string, valid: (item: unknown) => item is T): T[] {
  try {
    const parsed: unknown = JSON.parse(read(key) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(valid) : [];
  } catch {
    return [];
  }
}

// ----- recently used -----

export interface RecentItem { id: string; at: number }

const isRecent = (item: unknown): item is RecentItem =>
  typeof item === 'object' && item !== null && typeof (item as RecentItem).id === 'string' && ID.test((item as RecentItem).id) && typeof (item as RecentItem).at === 'number';

export const recent = (): RecentItem[] => readList(KEYS.recent, isRecent).slice(0, RECENT_LIMIT);

export function addRecent(id: string, now = Date.now()): void {
  if (!ID.test(id)) return;
  const list = [{ id, at: now }, ...recent().filter((item) => item.id !== id)].slice(0, RECENT_LIMIT);
  write(KEYS.recent, JSON.stringify(list));
}

export function removeRecent(id: string): void {
  const list = recent().filter((item) => item.id !== id);
  write(KEYS.recent, list.length ? JSON.stringify(list) : null);
}

export const clearRecent = (): void => write(KEYS.recent, null);

// ----- favourites -----

const isId = (item: unknown): item is string => typeof item === 'string' && ID.test(item);

export const favourites = (): string[] => [...new Set(readList(KEYS.favourites, isId))];
export const isFavourite = (id: string): boolean => favourites().includes(id);

export function setFavourites(ids: string[]): void {
  const clean = [...new Set(ids.filter(isId))];
  write(KEYS.favourites, clean.length ? JSON.stringify(clean) : null);
}

/** Star or unstar a tool; returns whether it is now a favourite. */
export function toggleFavourite(id: string): boolean {
  const list = favourites();
  const on = !list.includes(id);
  setFavourites(on ? [...list, id] : list.filter((item) => item !== id));
  return on;
}

// ----- what is stored -----

export interface StoredEntry { key: string; bytes: number }

/** The two places a page can keep text in this browser: one lasts, the other goes when the tab closes. */
const stores = (): Storage[] => {
  const out: Storage[] = [];
  for (const get of [() => localStorage, () => sessionStorage]) {
    try { out.push(get()); } catch { /* storage switched off: nothing is kept there */ }
  }
  return out;
};

/** Every entry this site has in localStorage and sessionStorage, with its size as UTF-8 (key plus value). */
export function stored(): StoredEntry[] {
  const out: StoredEntry[] = [];
  const encoder = new TextEncoder();
  for (const store of stores()) {
    try {
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (key === null) continue;
        out.push({ key, bytes: encoder.encode(key).length + encoder.encode(store.getItem(key) ?? '').length });
      }
    } catch {
      // Storage switched off: nothing is stored.
    }
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

/** Remove everything this site keeps in the browser's storage, what lasts and what would go with the tab alike. */
export function eraseAll(): void {
  for (const store of stores()) {
    try {
      store.clear();
    } catch {
      // Nothing to clear.
    }
  }
  dispatchEvent(new CustomEvent(CHANGED, { detail: '*' }));
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} byte${bytes === 1 ? '' : 's'}`;
  // In the largest unit that keeps the number under 1,024 as it is written: a downloaded model is tens of megabytes.
  let size = bytes / 1024;
  for (const unit of ['KB', 'MB']) {
    if (Number(size.toFixed(1)) < 1024) return `${size.toFixed(1)} ${unit}`;
    size /= 1024;
  }
  return `${size.toFixed(2)} GB`;
}
