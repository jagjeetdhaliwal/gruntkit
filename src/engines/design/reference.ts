import { ToolError, type Engine } from '../../registry.ts';

// Two small references: screen and viewport sizes with common CSS breakpoints, and the
// WAI-ARIA 1.2 roles.

// ------------------------------------------------------------------ screen sizes

interface Device { name: string; models: string[]; kind: 'phone' | 'tablet' | 'laptop' | 'desktop'; width: number; height: number; dpr: number; panel?: [number, number] }

// CSS-pixel screen sizes in portrait and device pixel ratios, as the makers' specifications give them
// (cross-checked with the device list Playwright ships for its emulation). Laptops are named by common
// machines at their default scaling, or by the panel and the Windows scaling, since that is a setting.
// `panel` is the screen's real resolution from the maker's specifications, where CSS size x pixel
// ratio does not give it: Android ratios such as 2.625 are rounded, the iPhone mini draws at
// 1125x2436 and scales that down to its 1080x2340 panel, and MacBooks draw their default "looks like"
// size at 2x and scale it to the panel. Elsewhere the product is the panel.
// A name lists models sharing a size: "iPhone 14 Pro, 15, 16" stands for iPhone 14 Pro, iPhone 15 and
// iPhone 16 (a part starting with a digit takes the first part's leading words), and search matches each.
const d = (name: string, kind: Device['kind'], width: number, height: number, dpr: number, panel?: [number, number]): Device => {
  const parts = name.split(', ');
  const brand = /^(\D*?)\s*\d/.exec(parts[0]!)?.[1] ?? '';
  const models = parts.map((part) => (/^\d/.test(part) && brand ? `${brand} ${part}` : part));
  return { name, models, kind, width, height, dpr, ...(panel ? { panel } : {}) };
};
export const DEVICES: Device[] = [
  d('iPhone SE (2nd and 3rd gen)', 'phone', 375, 667, 2),
  d('iPhone 12 mini, 13 mini', 'phone', 375, 812, 3, [1080, 2340]),
  d('iPhone 12, 13, 14, 16e', 'phone', 390, 844, 3),
  d('iPhone 14 Plus', 'phone', 428, 926, 3),
  d('iPhone 14 Pro, 15, 15 Pro, 16', 'phone', 393, 852, 3),
  d('iPhone 14 Pro Max, 15 Plus, 15 Pro Max, 16 Plus', 'phone', 430, 932, 3),
  d('iPhone 16 Pro, 17, 17 Pro', 'phone', 402, 874, 3),
  d('iPhone Air', 'phone', 420, 912, 3),
  d('iPhone 16 Pro Max, 17 Pro Max', 'phone', 440, 956, 3),
  d('Pixel 7, 8, 8a', 'phone', 412, 915, 2.625, [1080, 2400]),
  d('Pixel 9', 'phone', 360, 808, 3),
  d('Pixel 9 Pro', 'phone', 427, 952, 3, [1280, 2856]),
  d('Pixel 8 Pro, 9 Pro XL', 'phone', 448, 997, 3, [1344, 2992]),
  d('Galaxy S24, Galaxy S25', 'phone', 360, 780, 3),
  d('iPad mini (6th gen)', 'tablet', 744, 1133, 2),
  d('iPad (10th gen), iPad Air 11"', 'tablet', 820, 1180, 2),
  d('iPad Pro 11" (2018-2022)', 'tablet', 834, 1194, 2),
  d('iPad Pro 11" (2024)', 'tablet', 834, 1210, 2),
  d('iPad Pro 12.9" (2018-2022), iPad Air 13"', 'tablet', 1024, 1366, 2),
  d('iPad Pro 13" (2024)', 'tablet', 1032, 1376, 2),
  d('Galaxy Tab S9', 'tablet', 640, 1024, 2.5),
  d('Small laptop', 'laptop', 1280, 800, 2),
  d('Laptop (1080p at 150%)', 'laptop', 1280, 720, 1.5),
  d('Laptop (common Windows)', 'laptop', 1366, 768, 1),
  d('Laptop (1080p at 125%)', 'laptop', 1536, 864, 1.25),
  d('MacBook Air 13" (2020), MacBook Pro 13"', 'laptop', 1440, 900, 2, [2560, 1600]),
  d('MacBook Air 13" (2022 and later)', 'laptop', 1470, 956, 2, [2560, 1664]),
  d('MacBook Pro 14"', 'laptop', 1512, 982, 2),
  d('MacBook Pro 16"', 'laptop', 1728, 1117, 2),
  d('Full HD monitor', 'desktop', 1920, 1080, 1),
  d('QHD monitor', 'desktop', 2560, 1440, 1),
];

export const BREAKPOINTS: Record<string, [string, number][]> = {
  tailwind: [['sm', 640], ['md', 768], ['lg', 1024], ['xl', 1280], ['2xl', 1536]],
  bootstrap: [['sm', 576], ['md', 768], ['lg', 992], ['xl', 1200], ['xxl', 1400]],
  material: [['compact', 0], ['medium', 600], ['expanded', 840], ['large', 1200], ['extra-large', 1600]],
};

export const screenSizes: Engine = {
  id: 'screen-sizes',
  params: {
    kind: { type: 'enum', values: ['all', 'phone', 'tablet', 'laptop', 'desktop'], description: 'Which devices to list.', default: 'all' },
    search: { type: 'string', description: 'Only devices whose name contains this, such as "iPhone 15".', default: '' },
    breakpoints: { type: 'enum', values: Object.keys(BREAKPOINTS), description: 'Breakpoint set to place each device in.', default: 'tailwind' },
  },
  run({ kind, search, breakpoints }) {
    const query = String(search).trim().toLowerCase().replace(/\s+/g, ' ');
    const list = DEVICES.filter((x) => (kind === 'all' || x.kind === kind) && (!query || x.name.toLowerCase().includes(query) || x.models.some((model) => model.toLowerCase().includes(query))));
    const set = BREAKPOINTS[breakpoints]!;
    const band = (width: number) => set.filter(([, min]) => width >= min).pop()?.[0] ?? (breakpoints === 'material' ? 'compact' : 'base (below sm)');
    const rows = list.map(({ panel, ...x }) => ({ ...x, physical: panel ? `${panel[0]}x${panel[1]}` : `${Math.round(x.width * x.dpr)}x${Math.round(x.height * x.dpr)}`, breakpoint: band(x.width) }));
    const lines = [
      ...(rows.length ? rows.map((r) => `${r.name}: ${r.width}x${r.height} CSS px, ${r.dpr}x (${r.physical} pixels), ${breakpoints} ${r.breakpoint}`) : [`No device matches "${search}".`]),
      '',
      `${breakpoints} breakpoints (min-width): ${set.map(([name, min]) => `${name} ${min}px`).join(', ')}`,
      'Phones and tablets are given in portrait, laptops and monitors in landscape; the visible page is smaller by the browser\'s own bars.',
    ];
    return { text: lines.join('\n'), data: { count: rows.length, devices: rows, breakpoints: Object.fromEntries(set) } };
  },
};

// ------------------------------------------------------------------ ARIA roles

interface Role { role: string; kind: string; about: string; html?: string; needs?: string; context?: string }

const KINDS = ['landmark', 'widget', 'composite widget', 'document structure', 'live region', 'window'] as const;
const r = (role: string, kind: typeof KINDS[number], about: string, html?: string, needs?: string, context?: string): Role => ({ role, kind, about, html, needs, context });

// From WAI-ARIA 1.2 (W3C Recommendation, 2023) and HTML-AAM for the native equivalents. The
// descriptions are short summaries written for this tool.
export const ROLES: Role[] = [
  r('banner', 'landmark', 'Site-wide header: logo, site name, main search.', '<header> not inside article, aside, main, nav or section'),
  r('complementary', 'landmark', 'Supporting content beside the main content, such as a sidebar.', '<aside>'),
  r('contentinfo', 'landmark', 'Site-wide footer: copyright, contact and legal links.', '<footer> not inside article, aside, main, nav or section'),
  r('form', 'landmark', 'A form that is a landmark; it needs an accessible name.', '<form> with an accessible name'),
  r('main', 'landmark', 'The main content of the page; one per page.', '<main>'),
  r('navigation', 'landmark', 'A set of links for moving around the site or page.', '<nav>'),
  r('region', 'landmark', 'A section important enough to list among landmarks; it needs an accessible name.', '<section> with an accessible name'),
  r('search', 'landmark', 'The search area of a page or site.', '<search>'),

  r('button', 'widget', 'Something you press to make something happen.', '<button>, <input type="button">'),
  r('checkbox', 'widget', 'An on/off (or mixed) choice.', '<input type="checkbox">', 'aria-checked'),
  r('gridcell', 'widget', 'A cell of an interactive grid.', '<td> in a grid', undefined, 'row'),
  r('link', 'widget', 'A reference to another page or place; activating it navigates.', '<a href>'),
  r('menuitem', 'widget', 'A choice in a menu or menubar.', undefined, undefined, 'menu, menubar or group'),
  r('menuitemcheckbox', 'widget', 'A menu choice that can be ticked.', undefined, 'aria-checked', 'menu, menubar or group'),
  r('menuitemradio', 'widget', 'A menu choice that is one of a set where only one can be ticked.', undefined, 'aria-checked', 'menu, menubar or group'),
  r('option', 'widget', 'A choice in a listbox.', '<option>', undefined, 'listbox or group'),
  r('progressbar', 'widget', 'How far a long task has got.', '<progress>'),
  r('radio', 'widget', 'One choice of a set where only one can be picked.', '<input type="radio">', 'aria-checked'),
  r('scrollbar', 'widget', 'Controls how much of a region is scrolled into view.', undefined, 'aria-controls, aria-valuenow'),
  r('searchbox', 'widget', 'A text box for search terms.', '<input type="search">'),
  r('separator', 'widget', 'A divider between sections; when it can be focused and moved, it is a widget with a value.', '<hr>', 'aria-valuenow (when focusable)'),
  r('slider', 'widget', 'Picks a value from a range by moving a thumb.', '<input type="range">', 'aria-valuenow'),
  r('spinbutton', 'widget', 'A number you step up and down.', '<input type="number">'),
  r('switch', 'widget', 'An on/off control shown as a switch.', undefined, 'aria-checked'),
  r('tab', 'widget', 'The label of a tab panel; selecting it shows the panel.', undefined, undefined, 'tablist'),
  r('tabpanel', 'widget', 'The content shown for a tab.'),
  r('textbox', 'widget', 'Free text input.', '<input type="text">, <textarea>'),
  r('treeitem', 'widget', 'An item in a tree, which may have children.', undefined, undefined, 'tree or group'),

  r('combobox', 'composite widget', 'A text box or button that pops up a list of choices.', '<select>, <input list>', 'aria-expanded'),
  r('grid', 'composite widget', 'A table you move around with the arrow keys.'),
  r('listbox', 'composite widget', 'A list to pick one or more options from.', '<select multiple>, <datalist>'),
  r('menu', 'composite widget', 'A list of commands or choices, usually popped up.'),
  r('menubar', 'composite widget', 'A menu that stays visible, usually across the top.'),
  r('radiogroup', 'composite widget', 'A set of radio buttons.'),
  r('tablist', 'composite widget', 'The set of tabs.'),
  r('tree', 'composite widget', 'A list whose items can be expanded and collapsed.'),
  r('treegrid', 'composite widget', 'A grid whose rows can be expanded and collapsed.'),

  r('application', 'document structure', 'A region that handles its own keys; use rarely, as it turns off screen-reader reading keys.'),
  r('article', 'document structure', 'A self-contained piece, such as a post or comment.', '<article>'),
  r('blockquote', 'document structure', 'A quotation from another source.', '<blockquote>'),
  r('caption', 'document structure', 'The caption of a table, grid or figure.', '<caption>, <figcaption>'),
  r('cell', 'document structure', 'A cell of a (non-interactive) table.', '<td>', undefined, 'row'),
  r('code', 'document structure', 'A piece of computer code.', '<code>'),
  r('columnheader', 'document structure', 'The header cell of a column.', '<th> heading a column', undefined, 'row'),
  r('definition', 'document structure', 'The definition of a term.', '<dd>'),
  r('deletion', 'document structure', 'Content marked as removed.', '<del>'),
  r('document', 'document structure', 'Content to be read, inside an application.'),
  r('emphasis', 'document structure', 'Stressed text.', '<em>'),
  r('feed', 'document structure', 'A scrolling list of articles that loads more as you go.'),
  r('figure', 'document structure', 'An illustration, diagram or code listing with its caption.', '<figure>'),
  r('generic', 'document structure', 'A container with no meaning of its own.', '<div>, <span>'),
  r('group', 'document structure', 'A set of related items not important enough to be a landmark.', '<fieldset>, <details>, <optgroup>'),
  r('heading', 'document structure', 'A heading for a section.', '<h1> to <h6>', 'aria-level'),
  r('img', 'document structure', 'An image, or several elements that together form one image; it needs a text alternative.', '<img alt="...">'),
  r('insertion', 'document structure', 'Content marked as added.', '<ins>'),
  r('list', 'document structure', 'A list of items.', '<ul>, <ol>, <menu>'),
  r('listitem', 'document structure', 'An item in a list.', '<li>', undefined, 'list or directory'),
  r('math', 'document structure', 'A mathematical expression.', '<math>'),
  r('meter', 'document structure', 'A measurement within a known range, such as disk use.', '<meter>', 'aria-valuenow'),
  r('none', 'document structure', 'Removes the element\'s own role (same as presentation); its content stays.'),
  r('note', 'document structure', 'An aside to the main content, such as a tip.'),
  r('paragraph', 'document structure', 'A paragraph.', '<p>'),
  r('presentation', 'document structure', 'Removes the element\'s own role (same as none); its content stays.'),
  r('row', 'document structure', 'A row of cells.', '<tr>', undefined, 'table, grid, treegrid or rowgroup'),
  r('rowgroup', 'document structure', 'A group of rows.', '<thead>, <tbody>, <tfoot>', undefined, 'table, grid or treegrid'),
  r('rowheader', 'document structure', 'The header cell of a row.', '<th> heading a row', undefined, 'row'),
  r('strong', 'document structure', 'Important text.', '<strong>'),
  r('subscript', 'document structure', 'Text set below the line.', '<sub>'),
  r('superscript', 'document structure', 'Text set above the line.', '<sup>'),
  r('table', 'document structure', 'A non-interactive table of rows and columns.', '<table>'),
  r('term', 'document structure', 'A word or phrase that has a definition.', '<dfn>, <dt>'),
  r('time', 'document structure', 'A date or time.', '<time>'),
  r('toolbar', 'document structure', 'A set of controls, such as formatting buttons.'),
  r('tooltip', 'document structure', 'A small popup describing an element, shown on focus or hover.'),

  r('alert', 'live region', 'An important, usually urgent message read out at once.'),
  r('log', 'live region', 'New messages added in order, such as a chat history.'),
  r('marquee', 'live region', 'Changing information that is not essential, such as a ticker.'),
  r('status', 'live region', 'Advice or a result that is not urgent, read out when the reader is idle.', '<output>'),
  r('timer', 'live region', 'A counter of time that is counting up or down.'),

  r('alertdialog', 'window', 'A dialog holding an urgent message that needs a response.'),
  r('dialog', 'window', 'A window over the page that asks for information or a response.', '<dialog>'),
];

const describe = (x: Role) => [
  `${x.role} (${x.kind})`,
  `  ${x.about}`,
  x.html ? `  Native HTML: ${x.html} (prefer it to the role)` : '  No native HTML element; use the role.',
  x.needs ? `  Required: ${x.needs}` : '',
  x.context ? `  Must sit inside: ${x.context}` : '',
].filter(Boolean).join('\n');

// The query is the caller's text, so it is matched as plain text rather than built into a regular expression.
/** Whether `html` names the element `<tag ...>` or `<tag>`. */
function hasTag(html: string, tag: string): boolean {
  const open = `<${tag}`;
  for (let at = html.indexOf(open); at >= 0; at = html.indexOf(open, at + 1)) {
    if (/[\s>]/.test(html[at + open.length] ?? '')) return true;
  }
  return false;
}

/** Whether `text` holds `term` (or its plural with "s") as a whole word, as /\bterms?\b/ would find it. */
function hasWord(text: string, term: string): boolean {
  if (!term) return false;
  const wordChar = (i: number) => /\w/.test(text[i] ?? '');
  const boundary = (i: number) => wordChar(i - 1) !== wordChar(i);
  for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + 1)) {
    const end = at + term.length;
    if (boundary(at) && (boundary(end) || (text[end] === 's' && boundary(end + 1)))) return true;
  }
  return false;
}

// WAI-ARIA 1.2 states and properties: the global ones go on any role; for the others, the roles listed
// as "Used in Roles" (subclass roles inherit them too).
const GLOBAL_ARIA = new Set(['atomic', 'busy', 'controls', 'current', 'describedby', 'details', 'dropeffect', 'flowto', 'grabbed', 'hidden', 'keyshortcuts', 'label', 'labelledby', 'live', 'owns', 'relevant', 'roledescription']);
const RANGE_ROLES = ['meter', 'progressbar', 'scrollbar', 'separator', 'slider', 'spinbutton'];
const ARIA_USED_IN: Record<string, string[]> = {
  autocomplete: ['combobox', 'searchbox', 'textbox'],
  checked: ['checkbox', 'menuitemcheckbox', 'menuitemradio', 'option', 'radio', 'switch'],
  expanded: ['application', 'button', 'checkbox', 'combobox', 'gridcell', 'link', 'listbox', 'menuitem', 'row', 'rowheader', 'tab', 'treeitem'],
  haspopup: ['application', 'button', 'combobox', 'gridcell', 'link', 'menuitem', 'slider', 'tab', 'textbox', 'treeitem'],
  level: ['heading', 'listitem', 'row', 'treeitem'],
  modal: ['alertdialog', 'dialog'],
  multiline: ['textbox'],
  multiselectable: ['grid', 'listbox', 'tablist', 'tree'],
  placeholder: ['searchbox', 'textbox'],
  pressed: ['button'],
  readonly: ['checkbox', 'combobox', 'grid', 'gridcell', 'listbox', 'radiogroup', 'slider', 'spinbutton', 'textbox'],
  required: ['checkbox', 'combobox', 'gridcell', 'listbox', 'radiogroup', 'spinbutton', 'textbox', 'tree'],
  selected: ['gridcell', 'option', 'row', 'tab'],
  sort: ['columnheader', 'rowheader'],
  valuemax: RANGE_ROLES, valuemin: RANGE_ROLES, valuenow: RANGE_ROLES, valuetext: RANGE_ROLES,
};

/** Input types whose role HTML-AAM gives through another type listed here: email, tel and url are text boxes. */
const INPUT_ALIASES: Record<string, string> = { email: 'text', tel: 'text', url: 'text', submit: 'button', reset: 'button', image: 'button' };

export const ariaRoles: Engine = {
  id: 'aria-roles',
  params: {
    input: { type: 'string', description: 'A role (such as tab), an HTML element (such as nav or <button>) or a word (such as "menu"); empty lists every role by kind.', default: '' },
    kind: { type: 'enum', values: ['all', ...KINDS], description: 'Only roles of this kind.', default: 'all' },
  },
  run({ input, kind }) {
    const query = String(input).trim().toLowerCase().replace(/^<|\/?>$/g, '').replace(/^role\s*=\s*["']?|["']$/g, '');
    let list = ROLES.filter((x) => kind === 'all' || x.kind === kind);
    const inKind = (roles: Role[]) => roles.filter((x) => list.includes(x));
    // A state or property, such as aria-expanded: the roles that take it.
    const attribute = /^aria-([a-z]+)$/.exec(query)?.[1];
    if (attribute) {
      if (GLOBAL_ARIA.has(attribute)) {
        return { text: `aria-${attribute} is a global state or property: it can go on any role and on any HTML element.`, data: { count: 0, roles: [] } };
      }
      const users = ROLES.filter((x) => ARIA_USED_IN[attribute]?.includes(x.role) || x.needs?.split(/[\s,]+/).includes(`aria-${attribute}`));
      if (!users.length) throw new ToolError(`aria-${attribute} is not a WAI-ARIA 1.2 state or property this reference lists; try a role such as checkbox or a word such as "menu"`);
      const shown = inKind(users);
      if (!shown.length) throw new ToolError(`No ${kind} role takes aria-${attribute}; set Kind to all to see the ${users.length} that do`);
      const required = shown.filter((x) => x.needs?.split(/[\s,]+/).includes(`aria-${attribute}`)).map((x) => x.role);
      const head = `aria-${attribute} is a state or property, not a role. Roles that take it: ${shown.map((x) => x.role).join(', ')}.${required.length ? ` Required on: ${required.join(', ')}.` : ''}`;
      return { text: `${head}\n\n${shown.map(describe).join('\n\n')}`, data: { count: shown.length, roles: shown } };
    }
    if (query) {
      const exact = list.filter((x) => x.role === query);
      // <input type="checkbox">, input type=checkbox or input[type=checkbox]: matched on the type.
      const inputType = /^input\s*\[?\s*type\s*=\s*["']?([a-z-]+)/.exec(query)?.[1];
      const typed = inputType ? INPUT_ALIASES[inputType] ?? inputType : undefined;
      const element = typed ? list.filter((x) => x.html?.includes(`<input type="${typed}"`)) : list.filter((x) => x.html && hasTag(x.html, query));
      const term = query.replace(/[^a-z0-9 ]/g, '');
      const word = list.filter((x) => !exact.includes(x) && !element.includes(x) && (hasWord(x.role, term) || hasWord(x.about.toLowerCase(), term)));
      list = [...exact, ...element.filter((x) => !exact.includes(x)), ...word];
      if (!list.length) {
        // The role exists, but the Kind filter hides it.
        const other = ROLES.find((x) => x.role === query);
        if (other && kind !== 'all') throw new ToolError(`${other.role} is ${/^[aeiou]/.test(other.kind) ? 'an' : 'a'} ${other.kind} role, not a ${kind}; set Kind to all`);
        throw new ToolError(`No ARIA role matches "${String(input).length > 80 ? `${String(input).slice(0, 80)}…` : input}"`);
      }
    }
    const text = query
      ? list.map(describe).join('\n\n')
      : KINDS.filter((k) => kind === 'all' || k === kind).map((k) => `${k}: ${ROLES.filter((x) => x.kind === k).map((x) => x.role).join(', ')}`).join('\n');
    return { text: `${text}\n\nThe first rule of ARIA: when a native HTML element does the job, use it instead of a role.`, data: { count: list.length, roles: list } };
  },
};
