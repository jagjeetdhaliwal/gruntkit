// Diagram editor: Mermaid text on the left, a live SVG drawing on the right. The
// mermaid library (MIT) is large, so it is fetched with a dynamic import the first
// time this app opens and never sits in the main bundle. The diagram is kept in this
// browser's localStorage; nothing is sent anywhere.
import type { Mermaid, MermaidConfig } from 'mermaid';
import { KEYS, readSetting, writeSetting } from '../storage.ts';
import { Scope, button, field, h, note, row, saveBlob, select, setStatus, statusLine } from './dom.ts';
import { diagramEditorMeta } from './meta.ts';
import type { WebApp } from './types.ts';
import './diagram.css';

/** Starter diagrams, one per kind. The alias pages pick one with the `template` preset. */
export const TEMPLATES = {
  flowchart: {
    label: 'Flowchart',
    text: 'flowchart TD\n  start([Order placed]) --> stock{In stock?}\n  stock -- Yes --> pack[Pack the parcel]\n  stock -- No --> wait[Reorder from supplier]\n  wait --> pack\n  pack --> ship[Hand to courier]\n  ship --> done([Delivered])',
  },
  sequence: {
    label: 'Sequence diagram',
    text: 'sequenceDiagram\n  actor Reader\n  participant App\n  participant Library as Library server\n  Reader->>App: Search for "tides"\n  App->>Library: GET /books?q=tides\n  Library-->>App: 3 matches\n  App-->>Reader: Show the list\n  Reader->>App: Reserve the first one\n  App->>Library: POST /holds\n  Library-->>App: Hold confirmed\n  Note over Reader,App: Collect within 7 days',
  },
  class: {
    label: 'Class diagram',
    text: 'classDiagram\n  class Shelf {\n    +String label\n    +add(Book book)\n  }\n  class Book {\n    +String title\n    +int pages\n    +isLong() bool\n  }\n  class Ebook {\n    +float sizeMb\n  }\n  Shelf "1" o-- "*" Book : holds\n  Book <|-- Ebook',
  },
  state: {
    label: 'State diagram',
    text: 'stateDiagram-v2\n  [*] --> Idle\n  Idle --> Heating : switch on\n  Heating --> Boiled : 100 °C reached\n  Boiled --> Idle : click off\n  Heating --> Idle : lifted off base\n  Boiled --> [*]',
  },
  er: {
    label: 'Entity relationship',
    text: 'erDiagram\n  MEMBER ||--o{ LOAN : borrows\n  BOOK ||--o{ LOAN : "lent in"\n  MEMBER {\n    int id PK\n    string name\n  }\n  BOOK {\n    string isbn PK\n    string title\n  }\n  LOAN {\n    int memberId FK\n    string isbn FK\n    date due\n  }',
  },
  gantt: {
    label: 'Gantt chart',
    text: 'gantt\n  title Garden shed build\n  dateFormat YYYY-MM-DD\n  section Groundwork\n    Clear the site      :a1, 2026-03-02, 3d\n    Lay the base        :a2, after a1, 4d\n  section Build\n    Frame and walls     :b1, after a2, 5d\n    Roof and felt       :b2, after b1, 3d\n  section Finish\n    Paint               :c1, after b2, 2d\n    Move tools in       :milestone, after c1, 0d',
  },
  'org-chart': {
    label: 'Org chart',
    text: 'flowchart TD\n  head[Priya Shah<br/>Head teacher]\n  head --> deputy[Tom Okafor<br/>Deputy head]\n  head --> office[Lena Berg<br/>School office]\n  deputy --> maths[Sam Reid<br/>Maths]\n  deputy --> science[Ana Lopes<br/>Science]\n  deputy --> english[Joe Park<br/>English]',
  },
  mindmap: {
    label: 'Mind map',
    text: 'mindmap\n  root((Weekend in Porto))\n    Getting there\n      Train from Lisbon\n      Airport metro\n    Eat\n      Francesinha\n      Bolhão market\n    See\n      Ribeira\n      Livraria Lello\n      Port cellars',
  },
  pie: {
    label: 'Pie chart',
    text: 'pie title Where a weekday goes\n  "Sleep" : 8\n  "Work" : 8\n  "Travel" : 1.5\n  "Meals" : 2\n  "Free time" : 4.5',
  },
  timeline: {
    label: 'Timeline',
    text: 'timeline\n  title Our first app\n  2023 : Idea on a napkin\n       : First sketches\n  2024 : Beta with 50 testers\n  2025 : Launch : 10 000 users\n  2026 : Version 2',
  },
} as const;

export type TemplateId = keyof typeof TEMPLATES;
const isTemplate = (value: unknown): value is TemplateId => typeof value === 'string' && Object.hasOwn(TEMPLATES, value);
const isStarter = (text: string) => Object.values(TEMPLATES).some((t) => t.text === text);

const THEMES = [['default', 'Default'], ['neutral', 'Neutral'], ['forest', 'Forest'], ['dark', 'Dark']] as const;
type ThemeId = (typeof THEMES)[number][0];
const isTheme = (value: unknown): value is ThemeId => THEMES.some(([id]) => id === value);

/** The first word of the diagram (after any front matter, comments and directives): flowchart, gantt, pie, ... */
export function diagramKind(text: string): string {
  const body = text.replace(/^\s*---\n[\s\S]*?\n---\s*\n/, '');
  for (const line of body.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('%%')) continue;
    return (/^[A-Za-z][\w-]*/.exec(trimmed)?.[0] ?? '').toLowerCase().replace(/^graph$/, 'flowchart');
  }
  return '';
}

/** The diagram, its colours, and the template it was started from (if any). */
interface Saved { text: string; theme: ThemeId; from?: TemplateId }

function readSaved(): Saved | undefined {
  try {
    const saved = JSON.parse(readSetting(KEYS.diagram) ?? 'null') as Partial<Saved> | null;
    if (!saved || typeof saved.text !== 'string') return undefined;
    return { text: saved.text, theme: isTheme(saved.theme) ? saved.theme : 'default', from: isTemplate(saved.from) ? saved.from : undefined };
  } catch {
    return undefined;
  }
}

// What a diagram may not change about the renderer: Mermaid already refuses the first six
// in %%{init}%% directives and front matter; the rest keep labels as plain SVG text and
// stop diagrams from bringing their own CSS.
const LOCKED = ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'suppressErrorRendering', 'maxEdges', 'htmlLabels', 'themeCSS', 'dompurifyConfig', 'deterministicIds', 'deterministicIDSeed'];

const config = (theme: ThemeId): MermaidConfig => ({
  startOnLoad: false,
  securityLevel: 'strict',
  htmlLabels: false,
  flowchart: { htmlLabels: false },
  // Mermaid's Gantt text defaults to 11 px on a 1200-wide drawing: readable on screen only at 14.
  gantt: { fontSize: 14, sectionFontSize: 14, barHeight: 26, barGap: 6, leftPadding: 110, gridLineStartPadding: 40 },
  suppressErrorRendering: true,
  deterministicIds: true,
  deterministicIDSeed: 'gruntkit',
  secure: LOCKED,
  theme,
  // Mermaid 12 lays diagrams out with ELK by default, a further 1.5 MB of script; dagre is a
  // fraction of that. A diagram can still ask for ELK in its own front matter.
  layout: 'dagre',
  maxTextSize: 100_000,
});

/** Mermaid's SVG, cleaned of anything that could run or navigate: scripts, event handlers, foreign HTML and links. */
function cleanSvg(markup: string): SVGSVGElement | undefined {
  const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const svg = doc.documentElement;
  if (!(svg instanceof SVGSVGElement) || doc.querySelector('parsererror')) return undefined;
  for (const el of [...svg.querySelectorAll('script, foreignObject, iframe, object, embed')]) el.remove();
  for (const el of [svg, ...svg.querySelectorAll('*')]) {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || ((name === 'href' || name === 'xlink:href') && !attr.value.startsWith('#'))) el.removeAttribute(attr.name);
    }
  }
  return svg;
}

/** The drawing's size in CSS pixels, from its viewBox. */
function sizeOf(svg: SVGSVGElement): { width: number; height: number } {
  const box = (svg.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const width = box[2] && Number.isFinite(box[2]) ? box[2] : Number.parseFloat(svg.getAttribute('width') ?? '') || 800;
  const height = box[3] && Number.isFinite(box[3]) ? box[3] : Number.parseFloat(svg.getAttribute('height') ?? '') || 600;
  return { width: Math.ceil(width), height: Math.ceil(height) };
}

/** A standalone copy for saving: fixed pixel size and a solid background behind it. */
function exportable(svg: SVGSVGElement, background: string): { text: string; width: number; height: number } {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const { width, height } = sizeOf(copy);
  copy.setAttribute('width', String(width));
  copy.setAttribute('height', String(height));
  copy.removeAttribute('style');
  copy.setAttribute('style', `background-color: ${background}`);
  const text = new XMLSerializer().serializeToString(copy);
  return { text: `<?xml version="1.0" encoding="UTF-8"?>\n${text}`, width, height };
}

/** Plain names for Mermaid's diagram types. */
const KINDS: Record<string, string> = {
  flowchart: 'flowchart', 'flowchart-v2': 'flowchart', 'flowchart-elk': 'flowchart', graph: 'flowchart', sequence: 'sequence diagram',
  class: 'class diagram', classDiagram: 'class diagram', state: 'state diagram', stateDiagram: 'state diagram', er: 'ER diagram',
  gantt: 'Gantt chart', mindmap: 'mind map', pie: 'pie chart', timeline: 'timeline', journey: 'user journey', gitGraph: 'git graph',
};

let renders = 0;

export const diagramEditor: WebApp = {
  ...diagramEditorMeta,
  mount(root, preset) {
    const scope = new Scope();
    const wanted = isTemplate(preset?.template) ? preset.template : undefined;
    const saved = readSaved();
    // An alias page (gantt-chart-maker, ...) opens on its template unless the saved diagram was started from it.
    const keep = saved && (!wanted || saved.from === wanted);
    const first = keep ? saved.text : TEMPLATES[wanted ?? 'flowchart'].text;
    let from: TemplateId | undefined = keep ? saved.from : wanted ?? 'flowchart';

    const area = h('textarea', { rows: 20, spellcheck: false, value: first, attrs: { 'aria-label': 'Mermaid text', autocapitalize: 'off', autocomplete: 'off' } });
    const template = select([['', 'Start from a template…'], ...Object.entries(TEMPLATES).map(([id, t]) => [id, t.label] as const)], '');
    const theme = select(THEMES, saved?.theme ?? 'default');
    const stage = h('div', { className: 'wa-diagram', attrs: { role: 'img', 'aria-label': 'Diagram preview' } });
    const stageWrap = h('div', { className: 'wa-diagram-wrap' }, stage);
    const status = statusLine('Loading the diagram renderer…');
    // Keep the line breaks of a syntax error, so its ^ points under the right place.
    status.style.whiteSpace = 'pre-wrap';
    let mermaid: Mermaid | undefined;
    let current: SVGSVGElement | undefined;
    let pending = 0;

    const background = () => (theme.value === 'dark' ? '#333333' : '#ffffff');
    const save = () => {
      writeSetting(KEYS.diagram, isStarter(area.value) && theme.value === 'default' ? null : JSON.stringify({ text: area.value, theme: theme.value as ThemeId, from } satisfies Saved));
    };
    const setButtons = () => { for (const b of [saveSvg, savePng]) b.disabled = !current; };

    const draw = async () => {
      if (!mermaid || scope.done) return;
      const text = area.value;
      const ticket = ++renders;
      if (!text.trim()) {
        stage.replaceChildren();
        current = undefined;
        setButtons();
        setStatus(status, 'Type a diagram, or start from a template.');
        return;
      }
      mermaid.initialize(config(theme.value as ThemeId));
      try {
        const { svg, diagramType } = await mermaid.render(`wa-mermaid-${ticket}`, text);
        if (ticket !== renders || scope.done) return;
        const clean = cleanSvg(svg);
        if (!clean) throw new Error('The renderer returned no drawing.');
        stage.replaceChildren(document.importNode(clean, true));
        stage.style.background = background();
        current = stage.querySelector('svg') ?? undefined;
        // A wide, short drawing (a Gantt chart, a timeline) shrunk into the side column has 5 px text: it goes
        // below the text at full width, at least wide enough to read, scrolling sideways on a phone.
        const box = current?.viewBox.baseVal;
        const wide = !!box && box.height > 0 && box.width / box.height > 2;
        stageWrap.parentElement?.classList.toggle('wide', wide);
        stage.classList.toggle('wide', wide);
        const kind = KINDS[diagramType] ?? diagramType;
        stage.setAttribute('aria-label', `Preview of the ${kind}`);
        setStatus(status, `Drawn as ${/^[aeiou]|^(er|fsm|xml|html|sql|uml)\b/i.test(kind) ? 'an' : 'a'} ${kind}.`, 'ok');
      } catch (error) {
        if (ticket !== renders || scope.done) return;
        // Keep the last good drawing on screen while the text is being fixed.
        // Mermaid's list of expected tokens means nothing to most people: keep the line and the pointer, and say what to check.
        const lines = (error instanceof Error ? error.message : String(error)).split('\n').filter((line) => !/^Expecting /.test(line)).slice(0, 3);
        const parse = /parse error/i.test(lines[0] ?? '');
        setStatus(status, `Not drawn yet: ${lines.join('\n')}${parse ? '\nCheck the brackets and arrows on that line or the line before it.' : ''}`, 'error');
      } finally {
        // Mermaid measures text in a temporary element; make sure none is left behind.
        document.getElementById(`dwa-mermaid-${ticket}`)?.remove();
      }
      setButtons();
    };
    const later = () => { clearTimeout(pending); pending = window.setTimeout(() => void draw(), 250); };
    scope.add(() => clearTimeout(pending));

    area.addEventListener('input', () => { save(); later(); });
    theme.addEventListener('change', () => { save(); void draw(); });
    // Picking a template replaces the text; your own diagram can be brought back once.
    let previous: { text: string; from?: TemplateId } | undefined;
    const restore = button('Bring back my diagram', () => {
      if (previous === undefined) return;
      area.value = previous.text;
      from = previous.from;
      previous = undefined;
      restore.hidden = true;
      save();
      void draw();
    });
    restore.hidden = true;
    template.addEventListener('change', () => {
      const id = template.value;
      template.value = '';
      if (!isTemplate(id)) return;
      if (area.value.trim() && !isStarter(area.value)) previous = { text: area.value, from };
      restore.hidden = previous === undefined;
      area.value = TEMPLATES[id].text;
      from = id;
      save();
      void draw();
    });

    const name = () => diagramKind(area.value) || 'diagram';
    const saveSvg = button('Save SVG', () => {
      if (!current) return;
      saveBlob(new Blob([exportable(current, background()).text], { type: 'image/svg+xml' }), `${name()}.svg`);
    });
    const savePng = button('Save PNG', async () => {
      if (!current) return;
      const { text, width, height } = exportable(current, background());
      const image = new Image();
      image.src = scope.url(new Blob([text], { type: 'image/svg+xml' }));
      try {
        await image.decode();
        const scale = Math.min(2, 8000 / Math.max(width, height));
        const canvas = h('canvas', { width: Math.round(width * scale), height: Math.round(height * scale) });
        const c = canvas.getContext('2d')!;
        c.fillStyle = background();
        c.fillRect(0, 0, canvas.width, canvas.height);
        c.drawImage(image, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => { if (blob) saveBlob(blob, `${name()}.png`); else setStatus(status, 'This browser could not make the PNG.', 'error'); }, 'image/png');
      } catch {
        setStatus(status, 'This browser could not make the PNG. Save the SVG instead.', 'error');
      }
    });
    saveSvg.disabled = savePng.disabled = true;

    root.append(
      row(field('Template', template), field('Colours', theme)),
      h('div', { className: 'wa-diagram-layout' }, field('Mermaid text', area, 'The drawing updates as you type.'), stageWrap),
      status, row(saveSvg, savePng, restore),
      note('Write flowcharts, sequence, class, state and ER diagrams, Gantt charts, mind maps, pie charts and timelines in Mermaid syntax. Click actions and HTML inside labels are switched off. Your diagram is kept in this browser only.'),
    );

    void import('mermaid').then((module) => {
      if (scope.done) return;
      mermaid = module.default;
      return draw();
    }, () => setStatus(status, 'The diagram renderer could not be loaded. Check your connection and reload the page.', 'error'));
    return scope.dispose;
  },
};
