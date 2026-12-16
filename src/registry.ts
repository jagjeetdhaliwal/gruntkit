import { ParamError, pdfjsError, ToolError, UnsupportedError } from './errors.ts';
import { withNeed, type Need } from './needs.ts';
import type { Platform } from './platform.ts';

export { ParamError, ToolError, UnsupportedError };

// The registry is the single source of truth. An engine does the work; a tool
// is an engine plus a preset. MCP, the CLI, the catalog and the website are
// all generated from the same records.

export type ParamType = 'string' | 'text' | 'number' | 'boolean' | 'enum' | 'file';

export interface Param {
  /** `text` is a string that is usually long or multi-line. */
  type: ParamType;
  description: string;
  /** The web form's label when the name does not say it ("input" holding line items); agents still use the name. */
  label?: string;
  required?: boolean;
  default?: string | number | boolean;
  /** Allowed values when type is `enum`. */
  values?: readonly string[];
  /** For `enum`: how a value reads in the web form's list, where its name alone says little ("Fraktur (𝔄𝔟𝔠)"). */
  valueLabels?: Readonly<Record<string, string>>;
  /**
   * For `enum`: the values are names people type or look up as they are (CSS keywords, character sets, time zones),
   * so the web form's list shows them unchanged rather than as words (see src/value-labels.ts).
   */
  asWritten?: true;
  /**
   * The web form's hint under the field, for an `enum` whose description mostly lists the values with details that
   * the drop-down's labels now show. Agents, the command line and the built page's options list keep the description.
   */
  hint?: string;
  /** For `file`: accept several files; the engine then receives an array. */
  multiple?: boolean;
  /** For `file`: accepted kinds, as extensions or MIME patterns (".pdf", "image/*"). */
  accept?: readonly string[];
  /**
   * A password or other secret: masked on the website and never repeated in example commands.
   * On a `file` param (a certificate with its private key), the file's name is left out of example commands too.
   */
  secret?: boolean;
  /**
   * Turning it on sends something over the network. The website leaves it out of the tool's form
   * (which runs as you type) and offers it as a separate button instead.
   */
  online?: boolean;
  /**
   * For agents and the command line only (a data table to use instead of fetching one): the website
   * leaves it out of the tool's form.
   */
  agentOnly?: boolean;
}

/** A file handed to or returned by a tool. Adapters turn paths and uploads into this. */
export interface FileData {
  name: string;
  /** MIME type, or "application/octet-stream" when unknown. */
  type: string;
  bytes: Uint8Array;
  /** A few words the web page shows over the file's preview, when its name does not say what it is ("Red-blind (protanopia)"). */
  caption?: string;
}

export interface ToolResult {
  /** Human- and model-readable output. */
  text: string;
  /** The same result as structured data, when that is useful. */
  data?: unknown;
  /** Files the tool produced. Adapters save them and report where. */
  files?: FileData[];
  /**
   * One sentence the web page shows above the result, for a finding the text itself cannot show (whether two texts
   * match, which line endings came in). Agents get the same facts in `data`.
   */
  note?: string;
}

export type Args = Record<string, any>;

/**
 * A formula a calculator works by, written by hand beside the code it describes and shown on the tool's page.
 * test/formulas.test.ts evaluates every line exactly as it is written here, with the tool's own arguments, and
 * compares it with what the tool answers, so a formula that drifts from the code fails. A formula no test can
 * tie to the tool is not written down.
 *
 * In a line: + − × ÷ ^ and brackets, √( ), ² and ³, n! for a factorial, |x| for the size of x, min( ), max( ),
 * floor( ), ceil( ), trunc( ), round( ), ln( ), log10( ), exp( ), sin( ), cos( ), tan( ) of an angle in radians,
 * asin( ), acos( ), atan( ) giving one, π, Σ( ) for the sum of a list and count( ) for how many it holds.
 * Multiplication is always written.
 */
export interface Formula {
  /** Which of a tool's jobs this is, when it has several ("Metric units", "What is X% of Y"). */
  title?: string;
  /**
   * The arguments this formula belongs to ({ units: 'metric' }). A page whose tool or preset fixes one of them
   * another way does not show it; a page that leaves them open shows every variant.
   */
  when?: Args;
  /**
   * The arguments this formula has nothing to say for ({ employerMatchPercent: 0 }, where no employer adds
   * anything): a page that fixes one of them at that value does not show it.
   */
  unless?: Args;
  /** One line for each thing worked out, the answer first: "M = P × r ÷ (1 − (1 + r)^−n)", then "r = R ÷ 100 ÷ 12". */
  lines: string[];
  /** What each letter stands for, in the order the page lists them. */
  where: Record<string, string>;
  /** What the tool takes for granted: monthly payments, a 365-day year. Each a short sentence. */
  assumes?: string[];
  /**
   * For the test: the argument each letter is read from. A text of numbers is read as a list. `data:<field>` reads
   * a figure the tool reports in its result for a choice that was made (the factor for an activity level), or a
   * list of numbers it read out of a text that is more than numbers (the weights of "90 x 3, 80 x 1");
   * `data:shares.*.area` reads one figure from each item of a list. `clock:<argument>` reads a time written as
   * h:mm:ss or mm:ss as its seconds, and `index:<argument>` gives the place of each item of a list, from 0.
   */
  inputs: Record<string, string>;
  /**
   * For the test: the field of the tool's `data` each worked-out letter must equal (a dotted path). A text there
   * is read as its number when it gives one: alone, as a percentage ("63.2%"), before its unit ("80 km/h") or in
   * brackets ("1:30:00 (1.5 h)"). `clock:<field>` reads a time written as h:mm:ss or mm:ss as its seconds.
   */
  results: Record<string, string>;
  /**
   * For the test: how far a result may be from the tool's (it rounds to the cent: 0.005), for every result or for
   * each letter that is rounded ({ BMR: 0.5 }). A result with none agrees to 9 digits.
   */
  within?: number | Record<string, number>;
  /** For the test: arguments to try, as well as the tool's own examples and others near them. */
  cases: Args[];
  /** For the test: false for arguments the formula does not cover (a rate of 0, which the tool works out another way). */
  covers?: (args: Args) => boolean;
}

/** A unit as a converter page names it. */
export interface UnitWords {
  /** As the tool takes and prints it: "kg", "C". */
  symbol: string;
  /** As it is written in a formula: "kg", "°C". */
  sign: string;
  name: string;
  plural: string;
}

/** One step of a conversion as a page writes it: multiply by 2.54, add 32. `by` is exact unless the conversion says it is rounded. */
export interface ConversionStep { op: '×' | '÷' | '+' | '−'; by: string }

/** How one unit becomes another, from an engine's own table of units. */
export interface UnitRelation {
  from: UnitWords;
  to: UnitWords;
  /** In order: "× 9/5" then "+ 32"; one step for a plain factor; none when the two units are the same size. */
  steps: ConversionStep[];
  /** True when every number in the steps is exact; false when the factor is rounded to ROUNDED_FIGURES significant figures. */
  exact: boolean;
}

/** A run of the tool whose answer a page shows, and how the page reads it. */
export interface ConversionRun { args: Args; value: string }

/**
 * What a converter's page says about the conversion its arguments fix (Engine.conversion). The facts come from
 * the engine's table of units; every figure a page shows beside them is one of these runs of the tool, made when
 * the page is built.
 */
export interface Conversion {
  /** How many significant figures a rounded factor and the figures of a pair's table keep. */
  figures: number;
  /** One unit to another (kg to lb): the rule, the tool's answer for one unit when the rule is a plain factor, and a table of common values. */
  pair?: UnitRelation & { one?: ConversionRun; rows: ConversionRun[] };
  /** Every unit of one kind, each as the tool gives one of it in the kind's base unit. */
  units?: { base: UnitWords; rows: (ConversionRun & { unit: UnitWords })[] };
  /** Every pair of a kind whose units do not start at the same zero (temperature), as rules. */
  rules?: UnitRelation[];
  /** For a converter whose arguments fix neither a pair nor a kind: every kind of unit it converts, with the units of each. */
  kinds?: { kind: string; units: UnitWords[] }[];
  /** Reads a run's `data`: the converted figure, and a note to put beside it (π/6 for 0.523599 rad). */
  read(data: unknown): { result: string; exact: boolean; note?: string };
}

/**
 * A table a page shows under its example: figures the tool gives for the options the page fixes (a currency pair
 * at common amounts, a pair of time zones through a day, every symbol of a group). See Engine.tables.
 */
export interface PageTable {
  /** The table's heading, which says what its rows are and, where they hold for a time only, for when. */
  title: string;
  head: string[];
  rows: string[][];
  /** One or two sentences above the table: what its subject is (an algorithm's output and the standard that defines it). */
  lead?: string;
  /** One sentence under the table: where its figures come from and what they hold for. */
  note?: string;
  /** A page of this site the note points to, written after it as "<text> <name>." with the name a link to /<path>. */
  see?: { text: string; path: string; name: string };
}

/**
 * How a page's table is made: the runs of the tool it is read from, and how. Every cell is read from the `data`
 * of those runs, made when the page is built, so the table is the tool's own answer and nothing is typed in.
 */
export interface TablePlan {
  runs: Args[];
  /** The table, from the `data` and the printed text of each run in the order of `runs`. */
  read(data: unknown[], texts: string[]): PageTable;
  /**
   * Set when the table says what the tool is (the codecs it writes, an algorithm's test vectors) rather than what the
   * options a page fixes give: it is the same on every page of the tool that fixes those options, so a page showing it
   * still shows a second worked example where it has one to show.
   */
  general?: boolean;
}

export interface Engine {
  id: string;
  params: Record<string, Param>;
  /** Set when `run` returns `files`; adapters then offer a place to save them. */
  outputsFiles?: boolean;
  /**
   * Set when a run fetches data over the network without an `online` param being switched on (exchange rates).
   * The MCP server says so in the tool's annotations; see `usesNetwork`.
   */
  network?: boolean;
  /**
   * How the web page shows the result text. `pre`: lines are never wrapped (ASCII art, which wrapping scatters);
   * `sans`: a proportional font, for text the code font draws badly (stacked combining marks).
   * `crisp`: image previews are scaled without smoothing, so dithering and pixel blocks stay visible.
   * `original`: the result pictures are versions of the input picture, so the page shows the input first, beside them.
   */
  display?: { pre?: boolean; sans?: boolean; crisp?: boolean; original?: boolean };
  /** The formulas the engine works by, for its tools' pages: see Formula. */
  formula?: Formula | Formula[];
  /** For a converter with a table of units: what a page says of the conversion these arguments fix, if they fix one. See Conversion. */
  conversion?(args: Args): Conversion | undefined;
  /**
   * The tables a page shows for the options it fixes (`fixed`: a page's preset, with the tool's own), if they fix
   * enough to make one. `example` is the arguments of the page's first worked example, for a table that carries
   * it on (the same dated rates for other amounts). See TablePlan. It may answer later (a promise), so that data only
   * the build's tables use is imported when they are asked for and stays out of the browser's script.
   */
  tables?(fixed: Args, example?: Args): TablePlan[] | undefined | Promise<TablePlan[] | undefined>;
  /** `platform` supplies what differs between Node and browsers (see platform.ts). */
  run(args: Args, platform: Platform): ToolResult | Promise<ToolResult>;
}

export const CATEGORIES = ['data', 'developer', 'text', 'utilities', 'design', 'security', 'business', 'social', 'files', 'images', 'pdf', 'media'] as const;
export type Category = (typeof CATEGORIES)[number];

export interface ToolSpec {
  id: string;
  name: string;
  description: string;
  category: Category;
  keywords?: string[];
  /** Engine arguments fixed by this tool; they are hidden from callers. */
  preset?: Args;
  /** Descriptions of engine params rewritten for this tool, where the engine's own text covers other modes. */
  paramDescriptions?: Record<string, string>;
  /**
   * A program the tool needs on the machine when it is run from the command line or the MCP server (needs.ts).
   * The tool's description then ends with the sentence that says so, which a web page leaves out.
   */
  needs?: Need;
}

export interface Tool extends Required<Omit<ToolSpec, 'paramDescriptions' | 'needs'>> {
  needs?: Need;
  engine: Engine;
  /** Engine params minus the ones the preset fixes. */
  params: Record<string, Param>;
}


export function defineTool(engine: Engine, spec: ToolSpec): Tool {
  const preset = spec.preset ?? {};
  for (const key of Object.keys(preset)) {
    if (!(key in engine.params)) throw new Error(`${spec.id}: preset key "${key}" is not a param of ${engine.id}`);
  }
  const { paramDescriptions = {}, needs, ...rest } = spec;
  for (const key of Object.keys(paramDescriptions)) {
    if (!(key in engine.params) || key in preset) throw new Error(`${spec.id}: described param "${key}" is not a param of ${engine.id} it offers`);
  }
  const params = Object.fromEntries(Object.entries(engine.params).filter(([key]) => !(key in preset))
    .map(([key, param]) => [key, key in paramDescriptions ? { ...param, description: paramDescriptions[key]! } : param]));
  return { keywords: [], ...rest, description: withNeed(spec.description, needs), ...(needs ? { needs } : {}), preset, engine, params };
}

/**
 * Reads a plain decimal number from text: an optional sign, digits with an optional fraction, and an optional
 * exponent ("12", "-0.5", ".5", "1e-6"). Unlike Number(), it refuses hex, binary and octal ("0x10" is not 16),
 * "Infinity", and text with anything else in it. Returns undefined when the text is not such a number.
 */
export function parseDecimal(text: string): number | undefined {
  const trimmed = text.trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * The choice a value names. Agents write sha256 or sha-256 for SHA-256, and p256 for P-256: an exact match wins,
 * then one ignoring case, then one ignoring case, spaces and punctuation, each only when exactly one choice fits.
 * Choices told apart by punctuation alone (1,234.56 and 1.234,56; - and * bullets) still need the exact spelling.
 */
export function enumChoice(values: readonly string[], value: string): string | undefined {
  if (values.includes(value)) return value;
  const one = (same: (choice: string) => boolean) => {
    const found = values.filter(same);
    return found.length === 1 ? found[0] : undefined;
  };
  const lower = value.trim().toLowerCase();
  const loose = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}+#]/gu, '');
  return one((choice) => choice.toLowerCase() === lower)
    ?? (loose(value) ? one((choice) => loose(choice) === loose(value)) : undefined);
}

function coerce(tool: Tool, key: string, param: Param, value: unknown): unknown {
  const fail = (expected: string): never => {
    // An empty box on a form ("" for a number) is a value not given yet, not a wrong one.
    if (value === '' || (Array.isArray(value) && value.length === 0)) throw new ParamError(`${tool.id}: "${key}" is empty; it must be ${expected}`, key, true);
    throw new ParamError(`${tool.id}: "${key}" must be ${expected}`, key, false);
  };
  switch (param.type) {
    case 'string':
    case 'text':
      // A plain number sent for text (current: 20 where "20 mA" is also allowed) is read as its digits.
      if (typeof value === 'number' && Number.isFinite(value)) return String(value);
      return typeof value === 'string' ? value : fail('a string');
    case 'number': {
      // Text such as "0x10" is not a decimal number: parseDecimal refuses it where Number() would read 16.
      const n = typeof value === 'string' ? parseDecimal(value) : value;
      return typeof n === 'number' && Number.isFinite(n) ? n : fail('a number');
    }
    case 'boolean':
      if (typeof value === 'boolean') return value;
      if (value === 'true') return true;
      if (value === 'false') return false;
      return fail('true or false');
    case 'enum': {
      const chosen = typeof value === 'string' && param.values ? enumChoice(param.values, value) : undefined;
      return chosen ?? fail(`one of: ${param.values?.join(', ')}`);
    }
    case 'file': {
      const isFile = (v: unknown): v is FileData => !!v && typeof v === 'object' && (v as FileData).bytes instanceof Uint8Array;
      if (param.multiple) {
        const list = Array.isArray(value) ? value : [value];
        return list.length > 0 && list.every(isFile) ? list : fail('one or more files');
      }
      return isFile(value) ? value : fail('a file');
    }
  }
}

/** Check and normalise caller arguments, then merge in defaults and the preset. */
export function resolveArgs(tool: Tool, raw: Args = {}): Args {
  const args: Args = {};
  for (const key of Object.keys(raw)) {
    if (!(key in tool.params)) {
      const known = Object.keys(tool.params).join(', ') || 'none';
      throw new ToolError(`${tool.id}: unknown parameter "${key}" (accepted: ${known})`);
    }
  }
  for (const [key, param] of Object.entries(tool.params)) {
    const value = raw[key];
    if (value === undefined || value === null) {
      if (param.default !== undefined) args[key] = param.default;
      else if (param.required) throw new ParamError(`${tool.id}: missing required parameter "${key}"`, key, true);
      continue;
    }
    args[key] = coerce(tool, key, param, value);
  }
  return { ...args, ...tool.preset };
}

/**
 * A table's run (TablePlan.runs) as the tool takes it: an engine plans its runs with every argument they need, and
 * those the tool's own preset fixes, which a caller must not give, are left to the preset. One the preset fixes
 * another way is a plan for another tool, and an error.
 */
export function tableRun(tool: Tool, args: Args): Args {
  for (const [key, value] of Object.entries(tool.preset)) {
    if (key in args && JSON.stringify(args[key]) !== JSON.stringify(value)) throw new Error(`${tool.id}: a table's run sets ${key} to ${JSON.stringify(args[key])}, which the tool fixes at ${JSON.stringify(value)}`);
  }
  return Object.fromEntries(Object.entries(args).filter(([key]) => !(key in tool.preset)));
}

export async function runTool(tool: Tool, raw: Args = {}, platform: Platform = {}): Promise<ToolResult> {
  const args = resolveArgs(tool, raw);
  try {
    return distinctNames(await tool.engine.run(args, platform));
  } catch (error) {
    // A damaged PDF makes pdf.js throw from wherever it is first read (a page, its text, its drawing):
    // that is a refusal of the input, even where an engine does not catch it itself.
    throw pdfjsError(error) ?? error;
  }
}

/**
 * Output files with distinct names: two inputs both called IMG.jpg made two IMG.webp, and a page offered two downloads
 * of the same name (the second saved over the first). Later ones become IMG-2.webp, IMG-3.webp.
 */
function distinctNames(result: ToolResult): ToolResult {
  if (!result.files || result.files.length < 2) return result;
  const taken = new Set<string>();
  let changed = false;
  const files = result.files.map((file) => {
    let name = file.name;
    if (taken.has(name.toLowerCase())) {
      const dot = name.lastIndexOf('.') > 0 ? name.lastIndexOf('.') : name.length;
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${file.name.slice(0, dot)}-${n}${file.name.slice(dot)}`;
      changed = true;
    }
    taken.add(name.toLowerCase());
    return name === file.name ? file : { ...file, name };
  });
  return changed ? { ...result, files } : result;
}

/** The extra argument file-producing tools accept from the command line and the local MCP server: where to save. */
export const OUTPUT_DIR = 'outputDir';

/** True when a tool takes at least one file. */
export const takesFiles = (tool: Tool): boolean => Object.values(tool.params).some((param) => param.type === 'file');

/** JSON Schema for a tool's input, as MCP and the catalog expect it. */
export function inputSchema(tool: Tool) {
  const properties: Record<string, object> = {};
  const required: string[] = [];
  for (const [key, param] of Object.entries(tool.params)) {
    const type = param.type === 'text' || param.type === 'enum' || param.type === 'file' ? 'string' : param.type;
    const fileNote = param.type === 'file' ? ' (path to a local file)' : '';
    properties[key] = {
      ...(param.type === 'file' && param.multiple ? { type: 'array', items: { type: 'string' } } : { type }),
      description: param.description + fileNote,
      ...(param.type === 'enum' ? { enum: param.values } : {}),
      ...(param.default !== undefined ? { default: param.default } : {}),
      ...(param.secret ? { writeOnly: true } : {}),
    };
    if (param.required) required.push(key);
  }
  return { type: 'object' as const, properties, required, additionalProperties: false };
}

/** Whether a run of this engine can reach the network: it fetches data itself, or has a param that sends something when switched on. */
export const usesNetwork = (engine: Engine): boolean => engine.network === true || Object.values(engine.params).some((param) => param.online === true);
