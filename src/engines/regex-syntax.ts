// Why a regular expression's source is not valid, worked out from the source itself, so that the reason reads the
// same in every JavaScript engine. Each engine words its own SyntaxError differently ("Unterminated group" in V8,
// "unterminated parenthetical" in SpiderMonkey, "missing )" in JavaScriptCore) and they stop at different errors
// when a pattern has several. The checks and their order follow V8's parser (regexp-parser.cc) and the wording is
// V8's, so Node says what it always said and the browsers now say it too. One rule is newer than the V8 in Node 24
// (13.6): a group name used twice where both groups could take part, such as (?<a>.)(?:x|(?<a>.)), which that V8
// lets through and the browsers the tests run (Chromium 159, Firefox 159, WebKit 27.2) all refuse. It is checked
// here as those engines check it.
//
// This explains a pattern the engine has already refused; it does not decide validity. It returns null when it
// finds nothing wrong (a construct this engine does not support yet) and when it cannot tell: the nested classes,
// set operations and \q{} of the v flag are not read here, so nothing is said about a v pattern from its first
// class on; and how many groups a pattern may have is each engine's own limit, so nothing is said past V8's.

const END = -1;
/** The most groups V8 takes. Past it the engine's own reason stands. */
const MAX_CAPTURES = 32767;
const MAX_REPEAT = 0x7fffffff;
const SYNTAX_CHARACTERS = '^$\\.*+?()[]{}|/';

class Reason extends Error {}
class Unknown extends Error {}

const isDigit = (c: number) => c >= 48 && c <= 57;
const isOctal = (c: number) => c >= 48 && c <= 55;
const hexValue = (c: number) => (c >= 48 && c <= 57 ? c - 48 : c >= 97 && c <= 102 ? c - 87 : c >= 65 && c <= 70 ? c - 55 : -1);
const ID_START = /^[\p{ID_Start}$_]$/u;
const ID_PART = /^[\p{ID_Continue}$\u200c\u200d]$/u;
const is = (c: number, text: string) => c !== END && text.includes(String.fromCharCode(c));

/** One open bracket: its kind, where it starts, and where the alternative now being read inside it starts. */
interface Group { kind: 'capture' | 'group' | 'lookahead' | 'lookbehind'; name?: string; start: number; alternativeStart: number }

/**
 * The reason `source` is not a valid regular expression with `flags`, in V8's words ("Unterminated group",
 * "Nothing to repeat", "Range out of order in character class" ...), or null if none is found (see above).
 * Call it only for a pattern the engine has refused.
 */
export function regexSyntaxError(source: string, flags: string): string | null {
  const sets = flags.includes('v');
  const unicode = sets || flags.includes('u');
  const size = source.length;
  let pos = 0;
  const fail = (reason: string): never => { throw new Reason(reason); };
  const unit = (at: number) => (at < size ? source.charCodeAt(at) : END);
  const cur = () => unit(pos);
  const next = () => unit(pos + 1);
  /** The character at `at`: a whole code point in Unicode mode (and always inside a group name), else one UTF-16 unit. */
  const pointAt = (at: number, whole = unicode) => (at >= size ? END : whole ? source.codePointAt(at)! : source.charCodeAt(at));
  const width = (point: number) => (point > 0xffff ? 2 : 1);

  // ----- groups -----
  /** The whole pattern, then each open bracket inside the one before it. */
  const open: Group[] = [{ kind: 'group', start: -1, alternativeStart: -1 }];
  let started = 0;
  let scanned: { captures: number; named: boolean } | undefined;
  let namedSeen = false;
  /** Each name a closed group has, with where the last group of that name starts. */
  const named = new Map<string, number>();
  /** How many of the open groups have each name. */
  const openNames = new Map<string, number>();
  const references: string[] = [];

  /**
   * Count the groups from here to the end and note whether any is named, as V8 does on first need. From inside a
   * class the rest of the class is passed over first, so in an unclosed class nothing after it is seen.
   */
  const scan = (inClass = false) => {
    if (scanned) return scanned;
    let captures = started;
    let found = false;
    const skipClass = (from: number) => {
      let at = from;
      while (at < size) { const c = source.charCodeAt(at++); if (c === 0x5c) at++; else if (c === 0x5d) break; }
      return at;
    };
    let at = inClass ? skipClass(pos) : pos;
    while (at < size) {
      const c = source.charCodeAt(at++);
      if (c === 0x5c) at++;
      else if (c === 0x5b) at = skipClass(at);
      else if (c === 0x28) {
        if (unit(at) === 0x3f) {
          at++;
          if (unit(at) !== 0x3c) continue;
          at++;
          if (unit(at) === 0x3d || unit(at) === 0x21) continue;
          found = true;
        }
        captures++;
      }
    }
    return (scanned = { captures, named: found });
  };
  const hasNamedGroups = (inClass = false) => namedSeen || scan(inClass).named;

  // ----- escapes -----
  const hexDigits = (count: number): number | undefined => {
    let value = 0;
    for (let i = 0; i < count; i++) {
      const digit = hexValue(unit(pos + i));
      if (digit < 0) return undefined;
      value = value * 16 + digit;
    }
    pos += count;
    return value;
  };
  /** After \u: four hex digits (a surrogate pair of two escapes is one character in Unicode mode) or {hex}. */
  const unicodeEscape = (whole = unicode): number | undefined => {
    if (cur() === 0x7b && whole) {
      const start = pos;
      pos++;
      let value = 0;
      let digits = 0;
      for (let digit = hexValue(cur()); digit >= 0; digit = hexValue(cur())) { value = value * 16 + digit; digits++; pos++; if (value > 0x10ffff) break; }
      if (digits > 0 && value <= 0x10ffff && cur() === 0x7d) { pos++; return value; }
      pos = start;
      return undefined;
    }
    const lead = hexDigits(4);
    if (lead !== undefined && whole && lead >= 0xd800 && lead <= 0xdbff && cur() === 0x5c && next() === 0x75) {
      const start = pos;
      pos += 2;
      const trail = hexDigits(4);
      if (trail !== undefined && trail >= 0xdc00 && trail <= 0xdfff) return 0x10000 + ((lead - 0xd800) << 10) + (trail - 0xdc00);
      pos = start;
    }
    return lead;
  };
  /** Up to three octal digits with a value under 256, starting at the first digit. */
  const octal = (): number => {
    let value = cur() - 48;
    pos++;
    if (isOctal(cur())) {
      value = value * 8 + cur() - 48;
      pos++;
      if (value < 32 && isOctal(cur())) { value = value * 8 + cur() - 48; pos++; }
    }
    return value;
  };
  /** \d \D \s \S \w \W, and \p{...} \P{...} in Unicode mode. False if the escape at `pos` is not one of them. */
  const classEscape = (inClass: boolean): boolean => {
    const c = next();
    if (is(c, 'dDsSwW')) { pos += 2; return true; }
    if (!unicode || (c !== 0x70 && c !== 0x50)) return false;
    const start = pos;
    pos += 2;
    const wrong = inClass ? 'Invalid property name in character class' : 'Invalid property name';
    if (cur() !== 0x7b) fail(wrong);
    let equals = 0;
    for (pos++; cur() !== 0x7d; pos++) {
      if (cur() === 0x3d && equals === 0) { equals++; continue; }
      if (!/^[A-Za-z0-9_]$/.test(source[pos] ?? '') || pos + 1 >= size) fail(wrong);
    }
    pos++;
    // Which property names exist is a matter of the engine's Unicode tables, so the engine is asked about this one.
    const escape = source.slice(start, pos);
    try { new RegExp(inClass ? `[${escape}]` : escape, sets ? 'v' : 'u'); } catch { fail(wrong); }
    return true;
  };
  /** Any other escape, from its backslash; returns the character it stands for. */
  const characterEscape = (inClass: boolean): number => {
    pos++;
    const c = cur();
    switch (c) {
      case 0x66: pos++; return 0x0c;
      case 0x6e: pos++; return 0x0a;
      case 0x72: pos++; return 0x0d;
      case 0x74: pos++; return 0x09;
      case 0x76: pos++; return 0x0b;
      case 0x63: {
        const letter = next();
        if ((letter >= 65 && letter <= 90) || (letter >= 97 && letter <= 122)) { pos += 2; return letter & 0x1f; }
        if (unicode) fail('Invalid Unicode escape');
        if (inClass && (isDigit(letter) || letter === 0x5f)) { pos += 2; return letter & 0x1f; }
        // The backslash is read as itself and the c comes next.
        return 0x5c;
      }
      case 0x30: case 0x31: case 0x32: case 0x33: case 0x34: case 0x35: case 0x36: case 0x37:
        if (c === 0x30 && !isDigit(next())) { pos++; return 0; }
        if (unicode) fail('Invalid decimal escape');
        return octal();
      case 0x78: {
        pos++;
        const value = hexDigits(2);
        if (value !== undefined) return value;
        if (unicode) fail('Invalid escape');
        return 0x78;
      }
      case 0x75: {
        pos++;
        const value = unicodeEscape();
        if (value !== undefined) return value;
        if (unicode) fail('Invalid Unicode escape');
        return 0x75;
      }
      default: {
        const point = pointAt(pos);
        // With u or v only the syntax characters and / may be escaped; a \k that is not a reference is refused
        // wherever the pattern names a group.
        if ((unicode && !(point < 128 && SYNTAX_CHARACTERS.includes(String.fromCharCode(point)))) || (!unicode && c === 0x6b && hasNamedGroups(inClass))) fail('Invalid escape');
        pos += width(point);
        return point;
      }
    }
  };
  /** A group name after its <, up to and including the >. */
  const groupName = (): string => {
    pos++;
    let name = '';
    for (let first = true; ; first = false) {
      let point = pointAt(pos, true);
      if (point === 0x5c && next() === 0x75) {
        pos += 2;
        const value = unicodeEscape(true);
        if (value === undefined) fail('Invalid Unicode escape');
        point = value!;
      } else {
        if (point === 0x5c) fail('Invalid capture group name');
        if (point !== END) pos += width(point);
      }
      if (!first && point === 0x3e) return name;
      if (point === END || point === 0x5c || !(first ? ID_START : ID_PART).test(String.fromCodePoint(point))) fail('Invalid capture group name');
      name += String.fromCodePoint(point);
    }
  };

  // ----- classes -----
  /** One member of a class: an escape that is itself a class (\d, \p{L}), or a single character. */
  const classAtom = (): { set: boolean; point: number } => {
    if (cur() !== 0x5c) {
      const point = pointAt(pos);
      pos += width(point);
      return { set: false, point };
    }
    const c = next();
    if (c === 0x62) { pos += 2; return { set: false, point: 0x08 }; }
    if (c === 0x2d && unicode) { pos += 2; return { set: false, point: 0x2d }; }
    if (c === END) fail('\\ at end of pattern');
    if (classEscape(true)) return { set: true, point: 0 };
    return { set: false, point: characterEscape(true) };
  };
  const characterClass = () => {
    // The v flag's classes nest and take set operations; they are not read here.
    if (sets) throw new Unknown();
    pos++;
    if (cur() === 0x5e) pos++;
    while (pos < size && cur() !== 0x5d) {
      const from = classAtom();
      if (cur() !== 0x2d) continue;
      pos++;
      if (pos >= size || cur() === 0x5d) break;
      const to = classAtom();
      if (from.set || to.set) {
        if (unicode) fail('Invalid character class');
        continue;
      }
      if (from.point > to.point) fail('Range out of order in character class');
    }
    if (pos >= size) fail('Unterminated character class');
    pos++;
  };

  // ----- quantifiers and groups -----
  /** {n}, {n,} or {n,m} at `pos`: its bounds, or undefined (and nothing read) if the braces are not a quantifier. */
  const interval = (): { min: number; max: number } | undefined => {
    const start = pos;
    const number = (): number => {
      let value = 0;
      for (; isDigit(cur()); pos++) value = Math.min(MAX_REPEAT, value * 10 + cur() - 48);
      return value;
    };
    pos++;
    if (!isDigit(cur())) { pos = start; return undefined; }
    const min = number();
    let max = min;
    if (cur() === 0x2c) {
      pos++;
      max = cur() === 0x7d ? MAX_REPEAT : number();
    }
    if (cur() !== 0x7d) { pos = start; return undefined; }
    pos++;
    return { min, max };
  };
  /** \1 to \9...: true (and read) when it refers to a group the pattern has. */
  const backReference = (): boolean => {
    const start = pos;
    let value = next() - 48;
    pos += 2;
    for (; isDigit(cur()); pos++) value = Math.min(MAX_CAPTURES + 1, value * 10 + cur() - 48);
    if (value > started && value > scan().captures) { pos = start; return false; }
    return true;
  };
  const openGroup = () => {
    const start = pos;
    pos++;
    let kind: Group['kind'] = 'capture';
    let isNamed = false;
    if (cur() === 0x3f) {
      // (?: (?= (?! (?<= (?<! (?<name> and the modifiers (?i: (?-i: (?i-m:
      let modifiers = '';
      let dash = false;
      let reading = false;
      do {
        const c = next();
        if (c === 0x3a) { pos += 2; reading = false; kind = 'group'; }
        else if (c === 0x3d || c === 0x21) { pos += 2; if (reading) fail('Invalid group'); kind = 'lookahead'; }
        else if (c === 0x3c) {
          pos++;
          if (reading) fail('Invalid group');
          if (next() === 0x3d || next() === 0x21) { pos += 2; kind = 'lookbehind'; }
          else isNamed = true;
        } else if (c === 0x2d) {
          pos++;
          reading = true;
          if (dash) fail('Multiple dashes in flag group');
          dash = true;
        } else if (is(c, 'ims')) {
          pos++;
          reading = true;
          if (modifiers.includes(String.fromCharCode(c))) fail('Repeated flag in flag group');
          modifiers += String.fromCharCode(c);
        } else { pos += 2; fail('Invalid group'); }
      } while (reading);
      if (dash && modifiers === '') fail('Invalid flag group');
    }
    let name: string | undefined;
    if (kind === 'capture') {
      if (started >= MAX_CAPTURES) throw new Unknown();
      started++;
      if (isNamed) {
        namedSeen = true;
        name = groupName();
        openNames.set(name, (openNames.get(name) ?? 0) + 1);
      }
    }
    open.push({ kind, ...(name === undefined ? {} : { name }), start, alternativeStart: start });
  };
  /**
   * The same name twice is allowed only where the two groups can never both take part: in different alternatives
   * of some bracket, or of the whole pattern. It is checked as each named group closes, which is when V8 checks it.
   */
  const closeGroup = (): Group => {
    pos++;
    const group = open.pop()!;
    if (group.name === undefined) return group;
    const stillOpen = openNames.get(group.name)! - 1;
    openNames.set(group.name, stillOpen);
    // A group of the same name around this one always clashes.
    if (stillOpen > 0) fail('Duplicate capture group name');
    // Of the closed groups only the last of the name needs looking at: an earlier one that clashed with this group
    // would have clashed with that one first. It clashes if it is inside this group, or if the innermost open
    // bracket that holds it (found by where the brackets start, which is in order) holds it in the alternative
    // now being read and not in one already passed.
    const other = named.get(group.name);
    if (other !== undefined) {
      let low = 0;
      for (let high = open.length - 1; low < high;) {
        const middle = (low + high + 1) >> 1;
        if (open[middle]!.start < other) low = middle; else high = middle - 1;
      }
      if (other > group.start || other >= open[low]!.alternativeStart) fail('Duplicate capture group name');
    }
    named.set(group.name, group.start);
    return group;
  };

  const pattern = () => {
    for (;;) {
      let closed: Group | undefined;
      const c = cur();
      if (c === END) {
        if (open.length > 1) fail('Unterminated group');
        return;
      } else if (c === 0x29) {
        if (open.length === 1) fail("Unmatched ')'");
        closed = closeGroup();
      } else if (c === 0x7c) {
        pos++;
        open[open.length - 1]!.alternativeStart = pos;
        continue;
      } else if (c === 0x2a || c === 0x2b || c === 0x3f) {
        fail('Nothing to repeat');
      } else if (c === 0x5e || c === 0x24) {
        pos++;
        continue;
      } else if (c === 0x28) {
        openGroup();
        continue;
      } else if (c === 0x5b) {
        characterClass();
      } else if (c === 0x5c) {
        const escaped = next();
        if (escaped === END) fail('\\ at end of pattern');
        if (escaped === 0x62 || escaped === 0x42) { pos += 2; continue; }
        if (escaped >= 0x31 && escaped <= 0x39) {
          if (!backReference()) {
            if (unicode) fail('Invalid escape');
            if (escaped >= 0x38) pos += 2;
            else { pos++; octal(); }
          }
        } else if (escaped === 0x30) {
          pos++;
          if (unicode && isDigit(next())) fail('Invalid decimal escape');
          octal();
        } else if (escaped === 0x6b && (unicode || hasNamedGroups())) {
          pos += 2;
          if (cur() !== 0x3c) fail('Invalid named reference');
          const name = groupName();
          // A reference from inside the group it names matches nothing and needs no checking.
          if (!openNames.get(name)) references.push(name);
        } else if (!classEscape(false)) {
          characterEscape(false);
        }
      } else {
        if (c === 0x7b && interval()) fail('Nothing to repeat');
        if (unicode && (c === 0x7b || c === 0x7d || c === 0x5d)) fail('Lone quantifier brackets');
        pos += width(pointAt(pos));
      }

      const q = cur();
      if (q === 0x7b) {
        const bounds = interval();
        if (!bounds) {
          if (unicode) fail('Incomplete quantifier');
          continue;
        }
        if (bounds.max < bounds.min) fail('numbers out of order in {} quantifier');
      } else if (q === 0x2a || q === 0x2b || q === 0x3f) pos++;
      else continue;
      if (cur() === 0x3f) pos++;
      // A lookbehind takes no quantifier, and with u or v neither does a lookahead.
      if (closed && (closed.kind === 'lookbehind' || (closed.kind === 'lookahead' && unicode))) fail('Invalid quantifier');
    }
  };

  try {
    pattern();
    if (references.some((name) => !named.has(name))) fail('Invalid named capture referenced');
    return null;
  } catch (error) {
    if (error instanceof Reason) return error.message;
    if (error instanceof Unknown) return null;
    throw error;
  }
}
