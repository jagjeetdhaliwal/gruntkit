import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { fontInspect, openFont } from '../files/font.ts';
import { unwrapWoff2 } from '../files/woff2.ts';
import { cssString, cssValue } from './preview.ts';
import { describeJsonError, setOwn } from '../data/json-tools.ts';

// @font-face rules from font files, and design tokens in CSS, Sass, JS or Tailwind form.

// ------------------------------------------------------------------ @font-face

const FORMATS: Record<string, [string, string]> = {
  wOF2: ['woff2', 'woff2'], wOFF: ['woff', 'woff'], OTTO: ['opentype', 'otf'], '\0\x01\0\0': ['truetype', 'ttf'], true: ['truetype', 'ttf'], ttcf: ['collection', 'ttc'],
};
const ORDER = ['woff2', 'woff', 'opentype', 'truetype', 'collection'];
const STYLE_WORDS: [RegExp, number][] = [[/thin|hairline/i, 100], [/extra.?light|ultra.?light/i, 200], [/light/i, 300], [/medium/i, 500], [/semi.?bold|demi.?bold/i, 600], [/extra.?bold|ultra.?bold/i, 800], [/black|heavy/i, 900], [/bold/i, 700]];

interface FaceInfo { family: string; weight: string; style: string; format: string; file: FileData; fallback: string }

const SANS = 'system-ui, sans-serif';
const MONO = 'ui-monospace, monospace';

/**
 * The generic family to fall back on while the font loads or for glyphs it lacks: monospace for fixed-pitch
 * fonts (post.isFixedPitch, or PANOSE proportion 9), serif when OS/2 sFamilyClass or the PANOSE serif style
 * says serif, sans-serif otherwise.
 */
function fallbackFor(bytes: Uint8Array, monospaced: boolean): string {
  if (monospaced) return MONO;
  try {
    const os2 = openFont(bytes, 0).table('OS/2');
    if (!os2 || os2.byteLength < 42) return SANS;
    const familyClass = os2.getUint8(30); // high byte of sFamilyClass; 0 is "no classification"
    const [kind, serifStyle, , proportion] = [os2.getUint8(32), os2.getUint8(33), os2.getUint8(34), os2.getUint8(35)];
    if (kind === 2 && proportion === 9) return MONO; // PANOSE Latin text, monospaced
    if (familyClass) return [1, 2, 3, 4, 5, 7].includes(familyClass) ? 'serif' : SANS; // the serif classes
    if (kind === 2 && serifStyle >= 2 && serifStyle <= 10) return 'serif'; // cove to triangle serifs
  } catch {
    // Unreadable tables were already reported by the inspector; the plain fallback is fine here.
  }
  return SANS;
}

async function readFace(file: FileData, platform: unknown): Promise<FaceInfo> {
  const head = String.fromCharCode(...file.bytes.slice(0, 4));
  const kind = FORMATS[head];
  if (!kind) throw new ToolError(`${file.name} is not a TTF, OTF, WOFF or WOFF2 font`);
  const base = file.name.replace(/\.[^.]+$/, '');
  const guessWeight = () => STYLE_WORDS.find(([re]) => re.test(base))?.[1] ?? 400;
  if (kind[0] === 'collection') {
    // A collection holds several faces; the file name gives the style.
    const family = base.replace(/[-_ ]?(thin|hairline|extra.?light|ultra.?light|light|regular|book|medium|semi.?bold|demi.?bold|extra.?bold|ultra.?bold|bold|black|heavy|italic|oblique)+$/gi, '').replace(/[-_]+/g, ' ').trim() || base;
    return { family, weight: String(guessWeight()), style: /italic|oblique/i.test(base) ? 'italic' : 'normal', format: kind[0], file, fallback: SANS };
  }
  const plain = (await unwrapWoff2(file)).file;
  const info = await fontInspect.run({ input: plain, index: 0 }, platform as never);
  const data = info.data as Record<string, unknown>;
  const names = (data.names ?? {}) as Record<string, string>;
  const family = names.typographicFamily ?? names.family ?? base;
  const axes = (data.axes ?? []) as { tag: string; min: number; max: number }[];
  const wght = axes.find((a) => a.tag === 'wght');
  const weight = wght ? `${wght.min} ${wght.max}` : String((data.weightClass as number | undefined) ?? guessWeight());
  return { family, weight, style: data.italic ? 'italic' : 'normal', format: kind[0], file, fallback: fallbackFor(plain.bytes, data.monospaced === true) };
}

const toBase64 = (bytes: Uint8Array) => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
};

export const fontFace: Engine = {
  id: 'font-face',
  params: {
    inputs: { type: 'file', multiple: true, required: true, accept: ['.woff2', '.woff', '.ttf', '.otf', 'font/*'], description: 'Font files. Files of the same family, weight and style (such as a .woff2 and a .ttf) are combined into one rule.' },
    path: { type: 'string', description: 'The folder the fonts will be served from, as used in url().', default: '/fonts/' },
    display: { type: 'enum', values: ['swap', 'fallback', 'optional', 'block', 'auto'], description: 'font-display: swap shows fallback text at once and swaps when the font arrives.', default: 'swap', asWritten: true },
    family: { type: 'string', description: 'Family name to use in CSS. Empty takes it from the font.', default: '' },
    embed: { type: 'boolean', description: 'Put the font in the CSS as a Base64 data URI instead of a url() to a file. Makes the CSS much bigger.', default: false },
    preload: { type: 'boolean', description: 'Also give <link rel="preload"> tags for the head of the page.', default: true },
  },
  async run({ inputs, path, display, family, embed, preload }, platform) {
    const files = inputs as FileData[];
    if (!files.length) throw new ToolError('Add at least one font file');
    const folder = String(path).trim();
    if (/["'()\\\s]/.test(folder)) throw new ToolError('path must not contain quotes, brackets, backslashes or spaces');
    const prefix = folder === '' || folder.endsWith('/') ? folder : `${folder}/`;
    const faces = await Promise.all(files.map((file) => readFace(file, platform)));
    const override = String(family).trim();
    if (override && /["\\;{}]/.test(override)) throw new ToolError('family must not contain quotes, backslashes, ; or braces');
    const groups = new Map<string, FaceInfo[]>();
    for (const face of faces) {
      const name = override || face.family;
      const key = `${name}|${face.weight}|${face.style}`;
      groups.set(key, [...(groups.get(key) ?? []), { ...face, family: name }]);
    }
    const rules = [...groups.values()].map((group) => {
      group.sort((a, b) => ORDER.indexOf(a.format) - ORDER.indexOf(b.format));
      const sources = group.map((face) => {
        const url = embed ? `data:font/${face.format === 'opentype' ? 'otf' : face.format === 'truetype' ? 'ttf' : face.format};base64,${toBase64(face.file.bytes)}` : `${prefix}${encodeURI(face.file.name)}`;
        return `url("${url}") format("${face.format}")`;
      });
      const { family: name, weight, style } = group[0]!;
      return `@font-face {\n  font-family: ${cssString(name)};\n  src: ${sources.join(',\n       ')};\n  font-weight: ${weight};\n  font-style: ${style};\n  font-display: ${display};\n}`;
    });
    const css = rules.join('\n\n');
    const links = embed || !preload ? [] : [...groups.values()].map((group) => {
      const best = [...group].sort((a, b) => ORDER.indexOf(a.format) - ORDER.indexOf(b.format))[0]!;
      return `<link rel="preload" href="${prefix}${encodeURI(best.file.name)}" as="font" type="font/${best.format === 'opentype' ? 'otf' : best.format === 'truetype' ? 'ttf' : best.format}" crossorigin>`;
    });
    // One line per family, with the generic fallback its first face calls for.
    const families = new Map<string, string>();
    for (const group of groups.values()) if (!families.has(group[0]!.family)) families.set(group[0]!.family, group[0]!.fallback);
    const usage = [...families].map(([name, fallback]) => `font-family: ${cssString(name)}, ${fallback};`).join('\n');
    const text = [css, ...(links.length ? ['', 'In <head>, for the fonts used above the fold:', ...links] : []), '', 'Then use:', usage].join('\n');
    return { text, data: { css, preload: links, faces: [...groups.values()].map((g) => ({ family: g[0]!.family, weight: g[0]!.weight, style: g[0]!.style, files: g.map((f) => f.file.name) })) } };
  },
};

// ------------------------------------------------------------------ design tokens

interface Token { path: string[]; value: unknown; type?: string; description?: string }

function collect(node: unknown, path: string[], inheritedType: string | undefined, out: Token[]): void {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) {
    out.push({ path, value: node, type: inheritedType });
    return;
  }
  const obj = node as Record<string, unknown>;
  const type = (obj.$type as string | undefined) ?? inheritedType;
  if ('$value' in obj) { out.push({ path, value: obj.$value, type, description: obj.$description as string | undefined }); return; }
  // Tokens Studio style: { value, type } leaves.
  if ('value' in obj && (typeof obj.type === 'string' || Object.keys(obj).every((k) => ['value', 'type', 'description'].includes(k)))) {
    out.push({ path, value: obj.value, type: (obj.type as string | undefined) ?? type, description: obj.description as string | undefined });
    return;
  }
  for (const [key, child] of Object.entries(obj)) {
    if (key.startsWith('$')) continue;
    collect(child, [...path, key], type, out);
  }
}

const REF = /\{([^{}]+)\}/g;

function resolveAll(tokens: Token[]): Map<string, unknown> {
  const byPath = new Map(tokens.map((t) => [t.path.join('.'), t]));
  const done = new Map<string, unknown>();
  const resolving = new Set<string>();
  const resolve = (key: string): unknown => {
    if (done.has(key)) return done.get(key);
    const token = byPath.get(key);
    if (!token) throw new ToolError(`The reference {${key}} points at no token`);
    if (resolving.has(key)) throw new ToolError(`Token ${key} refers back to itself`);
    resolving.add(key);
    const deep = (value: unknown): unknown => {
      if (typeof value === 'string') {
        const whole = /^\{([^{}]+)\}$/.exec(value.trim());
        if (whole) return resolve(whole[1]!);
        return value.replace(REF, (_, ref: string) => String(format(resolve(ref), byPath.get(ref)?.type)));
      }
      if (Array.isArray(value)) return value.map(deep);
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deep(v)]));
      return value;
    };
    const value = deep(token.value);
    resolving.delete(key);
    done.set(key, value);
    return value;
  };
  for (const key of byPath.keys()) resolve(key);
  return done;
}

/** CSS functions for the DTCG colour spaces that have their own; the rest go in color(). */
const COLOR_FUNCTIONS: Record<string, (c: string[]) => string> = {
  hsl: ([h, s, l]) => `hsl(${h} ${pct(s!)} ${pct(l!)}`,
  hwb: ([h, w, b]) => `hwb(${h} ${pct(w!)} ${pct(b!)}`,
  lab: (c) => `lab(${c.join(' ')}`,
  lch: (c) => `lch(${c.join(' ')}`,
  oklab: (c) => `oklab(${c.join(' ')}`,
  oklch: (c) => `oklch(${c.join(' ')}`,
};
const COLOR_SPACES = new Set(['srgb', 'srgb-linear', 'display-p3', 'a98-rgb', 'prophoto-rgb', 'rec2020', 'xyz', 'xyz-d50', 'xyz-d65']);
const pct = (v: string) => (v === 'none' ? v : `${v}%`);

/**
 * A DTCG colour object ({ colorSpace, components, alpha }) as CSS: opaque sRGB as hex, see-through sRGB
 * as rgb(), hsl/hwb/lab/lch/oklab/oklch in their own functions, other spaces in color().
 */
function cssColor(o: { colorSpace?: unknown; components?: unknown; alpha?: unknown }): string | undefined {
  const space = String(o.colorSpace).toLowerCase();
  const parts = o.components;
  if (!Array.isArray(parts) || parts.length !== 3 || !parts.every((c) => (typeof c === 'number' && Number.isFinite(c)) || c === 'none')) return undefined;
  const alpha = typeof o.alpha === 'number' && o.alpha >= 0 && o.alpha < 1 ? o.alpha : undefined;
  const tail = alpha === undefined ? ')' : ` / ${alpha})`;
  if (space === 'srgb') {
    const channels = parts.map((c) => (c === 'none' ? 0 : Math.round(Math.min(1, Math.max(0, c as number)) * 255)));
    if (alpha === undefined) return `#${channels.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
    return `rgb(${channels.join(' ')}${tail}`;
  }
  const c = parts.map(String);
  if (Object.hasOwn(COLOR_FUNCTIONS, space)) return COLOR_FUNCTIONS[space]!(c) + tail;
  if (COLOR_SPACES.has(space)) return `color(${space} ${c.join(' ')}${tail}`;
  return undefined;
}

const dim = (v: unknown): string => (v && typeof v === 'object' && 'value' in v && 'unit' in v ? `${(v as { value: number }).value}${(v as { unit: string }).unit}` : String(v));

/** A token value as a CSS value, following the DTCG composite types. */
function format(value: unknown, type?: string): string {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return typeof value === 'number' && type === 'dimension' ? `${value}px` : String(value);
  }
  if (Array.isArray(value)) {
    if (type === 'cubicBezier' && value.length === 4 && value.every((n) => typeof n === 'number')) return `cubic-bezier(${value.join(', ')})`;
    if (type === 'fontFamily' || value.every((v) => typeof v === 'string')) return value.map((f) => (/\s/.test(String(f)) && !/^["']/.test(String(f)) ? `"${f}"` : String(f))).join(', ');
    if (type === 'shadow' || type === 'boxShadow' || value.every((v) => v && typeof v === 'object')) return value.map((v) => format(v, type === 'shadow' || type === 'boxShadow' ? type : undefined)).join(', ');
    return value.map((v) => format(v)).join(' ');
  }
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    if ('value' in o && 'unit' in o) return dim(o);
    if ('colorSpace' in o && 'components' in o) {
      const color = cssColor(o);
      if (!color) throw new ToolError(`${JSON.stringify(value)} is not a colour this tool can write: give colorSpace (srgb, display-p3, oklch...) and three numbers in components`);
      return color;
    }
    // Tokens Studio boxShadow: { x, y, blur, spread, color, type: 'dropShadow' | 'innerShadow' }, numbers in pixels.
    if (type === 'boxShadow' || ('x' in o && 'y' in o && ('blur' in o || 'color' in o))) {
      const px = (v: unknown): string => (typeof v === 'number' ? (v === 0 ? '0' : `${v}px`) : /^-?\d*\.?\d+$/.test(String(v)) ? (Number(v) === 0 ? '0' : `${v}px`) : dim(v));
      return `${o.type === 'innerShadow' ? 'inset ' : ''}${px(o.x ?? 0)} ${px(o.y ?? 0)} ${px(o.blur ?? 0)} ${px(o.spread ?? 0)} ${format(o.color ?? 'currentColor')}`;
    }
    if (type === 'shadow' || ('offsetX' in o && 'offsetY' in o)) return `${o.inset ? 'inset ' : ''}${dim(o.offsetX ?? 0)} ${dim(o.offsetY ?? 0)} ${dim(o.blur ?? 0)} ${dim(o.spread ?? 0)} ${format(o.color ?? 'currentColor')}`;
    if (type === 'border' || ('width' in o && 'style' in o)) return `${dim(o.width)} ${typeof o.style === 'string' ? o.style : 'solid'} ${format(o.color)}`;
    if (type === 'typography' || 'fontFamily' in o) {
      const fam = format(o.fontFamily, 'fontFamily');
      return `${o.fontStyle ? `${o.fontStyle} ` : ''}${o.fontWeight ?? 400} ${dim(o.fontSize ?? '1rem')}${o.lineHeight !== undefined ? `/${dim(o.lineHeight)}` : ''} ${fam}`;
    }
    if (type === 'transition' || 'duration' in o) return `${dim(o.duration)} ${format(o.timingFunction ?? 'ease', 'cubicBezier')} ${dim(o.delay ?? '0ms')}`;
    if (type === 'gradient' && Array.isArray(value)) return '';
    return JSON.stringify(value);
  }
  return String(value);
}

const kebab = (parts: string[]) => parts.map((p) => p.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[^A-Za-z0-9_-]+/g, '-').toLowerCase()).join('-').replace(/-+/g, '-').replace(/^-|-$/g, '');
const camel = (parts: string[]) => kebab(parts).replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());

export const designTokens: Engine = {
  id: 'design-tokens',
  params: {
    input: { type: 'text', description: 'Design tokens as JSON: the W3C Design Tokens format ($value, $type), Tokens Studio ({ value, type }), or plain nested values. {group.name} references are resolved.', required: true },
    format: { type: 'enum', values: ['css', 'scss', 'js', 'tailwind', 'json'], description: 'CSS custom properties, Sass variables, a JavaScript module, a Tailwind theme.extend object, or flat resolved JSON.', default: 'css' },
    prefix: { type: 'string', description: 'Text put before every variable name, such as ds.', default: '' },
    selector: { type: 'string', description: 'For css: the selector that holds the custom properties.', default: ':root' },
    references: { type: 'boolean', description: 'For css and scss: keep references as var(--x) or $x instead of copying the value.', default: true },
  },
  run({ input, format: outputFormat, prefix, selector, references }) {
    let parsed: unknown;
    try { parsed = JSON.parse(String(input)); } catch (error) { throw new ToolError(`The input is not valid JSON: ${describeJsonError(String(input)) ?? (error as Error).message}`); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ToolError('The tokens must be a JSON object of groups and tokens');
    const tokens: Token[] = [];
    collect(parsed, [], undefined, tokens);
    if (!tokens.length) throw new ToolError('No tokens found');
    const resolved = resolveAll(tokens);
    const pre = String(prefix).trim() ? [String(prefix).trim()] : [];
    const name = (path: string[]) => kebab([...pre, ...path]);
    const keyOf = (t: Token) => t.path.join('.');
    const refOnly = (t: Token) => (typeof t.value === 'string' ? /^\{([^{}]+)\}$/.exec(t.value.trim())?.[1] : undefined);
    let text: string;
    if (outputFormat === 'css' || outputFormat === 'scss') {
      // Sass needs a variable declared before it is used, so a token comes after the ones it refers to.
      const ordered = outputFormat === 'scss' ? referencesFirst(tokens) : tokens;
      const lines = ordered.map((t) => {
        const ref = references ? refOnly(t) : undefined;
        const varName = outputFormat === 'css' ? `--${name(t.path)}` : `$${name(t.path)}`;
        const value = ref ? (outputFormat === 'css' ? `var(--${name(ref.split('.'))})` : `$${name(ref.split('.'))}`) : cssValue(format(resolved.get(keyOf(t)), t.type));
        const comment = t.description ? ` /* ${t.description.replace(/\*\//g, '').replace(/</g, '‹')} */` : '';
        return outputFormat === 'css' ? `  ${varName}: ${value};${comment}` : `${varName}: ${value};${t.description ? ` // ${t.description.replace(/[\r\n]+/g, ' ')}` : ''}`;
      });
      const sel = String(selector).trim() || ':root';
      if (/[{};]/.test(sel)) throw new ToolError('selector must be a plain selector such as :root or [data-theme="dark"]');
      text = outputFormat === 'css' ? `${sel} {\n${lines.join('\n')}\n}` : lines.join('\n');
    } else if (outputFormat === 'json') {
      text = JSON.stringify(Object.fromEntries(tokens.map((t) => [name(t.path), format(resolved.get(keyOf(t)), t.type)])), null, 2);
    } else {
      // Nested object, keyed as in the input.
      const tree: Record<string, unknown> = {};
      const left: string[] = [];
      for (const t of tokens) {
        let node = tree;
        let path: string[];
        if (outputFormat === 'tailwind') {
          // The theme key replaces the top group; a token at the top level keeps its own name under the key.
          const key = tailwindKey(t.path[0]!, t.type);
          if (!key) { left.push(keyOf(t)); continue; }
          path = [key, ...(t.path.length > 1 ? t.path.slice(1) : t.path)];
        } else path = t.path.map((p) => camel([p]));
        for (const part of path.slice(0, -1)) {
          if (!Object.hasOwn(node, part)) setOwn(node, part, {});
          node = node[part] as Record<string, unknown>;
        }
        setOwn(node, path[path.length - 1]!, format(resolved.get(keyOf(t)), t.type));
      }
      text = outputFormat === 'js'
        ? `export const tokens = ${JSON.stringify(tree, null, 2)};\n`
        : `// tailwind.config.js\n${left.length ? `// Left out, as Tailwind has no theme key for them: ${left.join(', ')}\n` : ''}export default {\n  theme: {\n    extend: ${JSON.stringify(tree, null, 2).replace(/\n/g, '\n    ')},\n  },\n};\n`;
    }
    return { text, data: { count: tokens.length, tokens: tokens.map((t) => ({ name: name(t.path), path: keyOf(t), type: t.type ?? null, value: format(resolved.get(keyOf(t)), t.type) })) } };
  },
};

/** Tokens in input order, except that a token whose value is a reference comes after what it refers to. */
function referencesFirst(tokens: Token[]): Token[] {
  const byPath = new Map(tokens.map((t) => [t.path.join('.'), t]));
  const out: Token[] = [];
  const placed = new Set<Token>();
  const place = (t: Token): void => {
    if (placed.has(t)) return;
    placed.add(t);
    for (const [, ref] of JSON.stringify(t.value ?? null).matchAll(REF)) {
      const target = byPath.get(ref!);
      if (target) place(target);
    }
    out.push(t);
  };
  for (const t of tokens) place(t);
  return out;
}

/** Tailwind theme keys for common top-level group names. */
const TAILWIND_GROUPS: Record<string, string> = {
  color: 'colors', colors: 'colors', colour: 'colors', colours: 'colors', spacing: 'spacing', space: 'spacing', size: 'spacing', sizes: 'spacing', sizing: 'spacing',
  radius: 'borderRadius', radii: 'borderRadius', borderradius: 'borderRadius', borderwidth: 'borderWidth', shadow: 'boxShadow', shadows: 'boxShadow',
  font: 'fontFamily', fonts: 'fontFamily', fontfamily: 'fontFamily', fontfamilies: 'fontFamily', fontsize: 'fontSize', fontsizes: 'fontSize', fontweight: 'fontWeight', fontweights: 'fontWeight',
  lineheight: 'lineHeight', lineheights: 'lineHeight', letterspacing: 'letterSpacing', opacity: 'opacity', duration: 'transitionDuration', easing: 'transitionTimingFunction',
  breakpoint: 'screens', breakpoints: 'screens', screens: 'screens', zindex: 'zIndex',
};

/** Theme keys a token type always goes to (DTCG $type, or Tokens Studio type). */
const TAILWIND_TYPES: Record<string, string> = {
  color: 'colors', fontFamily: 'fontFamily', fontFamilies: 'fontFamily', fontWeight: 'fontWeight', fontWeights: 'fontWeight', shadow: 'boxShadow', boxShadow: 'boxShadow',
  duration: 'transitionDuration', cubicBezier: 'transitionTimingFunction', spacing: 'spacing', sizing: 'spacing', borderRadius: 'borderRadius', borderWidth: 'borderWidth',
  fontSizes: 'fontSize', lineHeights: 'lineHeight', letterSpacing: 'letterSpacing', opacity: 'opacity',
};

/** Keys that take a length, where a dimension token's group name decides; spacing otherwise. */
const LENGTH_KEYS = new Set(['spacing', 'borderRadius', 'borderWidth', 'fontSize', 'lineHeight', 'letterSpacing', 'screens']);
/** Keys that take a plain number. */
const NUMBER_KEYS = new Set(['zIndex', 'opacity', 'lineHeight', 'fontWeight']);

/**
 * Where a token goes in theme.extend: by its type where that settles it, then by its group name.
 * Undefined when Tailwind has no theme key for it (typography, border, gradient tokens).
 */
function tailwindKey(group: string, type?: string): string | undefined {
  const flat = group.toLowerCase().replace(/[-_]/g, '');
  const byGroup = Object.hasOwn(TAILWIND_GROUPS, flat) ? TAILWIND_GROUPS[flat] : undefined;
  if (type && Object.hasOwn(TAILWIND_TYPES, type)) return TAILWIND_TYPES[type];
  if (type === 'dimension') return byGroup && LENGTH_KEYS.has(byGroup) ? byGroup : 'spacing';
  if (type === 'number') return byGroup && NUMBER_KEYS.has(byGroup) ? byGroup : undefined;
  return type && type !== 'string' ? undefined : byGroup;
}
