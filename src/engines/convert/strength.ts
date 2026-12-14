// Password strength, estimated with zxcvbn-ts (MIT): the open-source port of
// Dropbox's zxcvbn. It finds the cheapest way to build the password from known
// pieces (about 30,000 common passwords, English words, names, Wikipedia terms,
// keyboard runs, sequences, repeats, dates, look-alike swaps such as p@ssw0rd)
// and counts the guesses an attacker using them would need. The same password
// always gives the same answer, but the answer is an estimate, and the result
// says so.
//
// The library and its word lists (a few MB) are loaded on first use only, so
// no other tool, and no page of the website, pays for them.
import type { Engine } from '../../registry.ts';
import { ToolError } from '../../registry.ts';
import { breachCount, breachVerdict, PWNED_SOURCE } from './pwned.ts';

type Checker = { check(password: string): ZxcvbnResultLike };
interface MatchLike { pattern: string; token: string; dictionaryName?: string; l33t?: boolean; reversed?: boolean; regexName?: string; baseToken?: string; repeatCount?: number; graph?: string }
interface ZxcvbnResultLike {
  score: number;
  guesses: number;
  guessesLog10: number;
  crackTimes: Record<'onlineThrottlingXPerHour' | 'onlineNoThrottlingXPerSecond' | 'offlineSlowHashingXPerSecond' | 'offlineFastHashingXPerSecond', { seconds: number }>;
  sequence: MatchLike[];
}

let checker: Promise<Checker> | undefined;
function loadChecker(): Promise<Checker> {
  checker ??= (async () => {
    const [{ ZxcvbnFactory }, common, en] = await Promise.all([
      import('@zxcvbn-ts/core'),
      import('@zxcvbn-ts/language-common'),
      import('@zxcvbn-ts/language-en'),
    ]);
    return new ZxcvbnFactory({
      graphs: common.adjacencyGraphs,
      dictionary: { ...common.dictionary, ...en.dictionary },
      translations: en.translations,
    }) as unknown as Checker;
  })();
  return checker;
}

/** Guesses per second for each attack, as zxcvbn assumes. */
const ATTACKS = [
  ['onlineThrottled', 'onlineThrottlingXPerHour', 'Online, rate-limited (a website that slows down repeated tries)'],
  ['onlineUnthrottled', 'onlineNoThrottlingXPerSecond', 'Online, not rate-limited'],
  ['offlineSlowHash', 'offlineSlowHashingXPerSecond', 'Offline, slow hash (stolen database, bcrypt or similar)'],
  ['offlineFastHash', 'offlineFastHashingXPerSecond', 'Offline, fast hash (stolen database, MD5 or SHA-1, many GPUs)'],
] as const;

const DAY = 86_400;

function duration(seconds: number): string {
  if (seconds < 1) return 'less than a second';
  const units: [number, string][] = [[60, 'second'], [60, 'minute'], [24, 'hour'], [30.44, 'day'], [12, 'month'], [100, 'year']];
  let value = seconds;
  for (const [size, name] of units) {
    if (value < size) { const whole = Math.round(value); return `${whole} ${name}${whole === 1 ? '' : 's'}`; }
    value /= size;
  }
  return value < 1000 ? `${Math.round(value)} centuries` : 'longer than anyone will try';
}

const VERDICTS = ['very weak', 'weak', 'fair', 'strong', 'very strong'] as const;

type PatternType = 'common' | 'word' | 'name' | 'keyboard' | 'sequence' | 'repeat' | 'year' | 'date' | 'pattern';

/** A plain description of one piece zxcvbn found, or nothing for random characters. */
function describe(match: MatchLike): { type: PatternType; text: string } | undefined {
  const quoted = `"${match.token}"`;
  const variants = [match.l33t ? 'with look-alike swaps' : '', match.reversed ? 'reversed' : ''].filter(Boolean).join(', ');
  const suffix = variants ? ` (${variants})` : '';
  switch (match.pattern) {
    case 'dictionary':
      // Dictionary names carry their language: passwords-common, firstnames-en, wikipedia-en...
      if (match.dictionaryName?.startsWith('passwords')) return { type: 'common', text: `the common password ${quoted}${suffix}` };
      if (/^(first|last)names/.test(match.dictionaryName ?? '')) return { type: 'name', text: `the name ${quoted}${suffix}` };
      if (match.dictionaryName?.startsWith('userInputs')) return undefined;
      return { type: 'word', text: `the word ${quoted}${suffix}` };
    case 'spatial': return { type: 'keyboard', text: `the keyboard pattern ${quoted}` };
    case 'sequence': return { type: 'sequence', text: `the sequence ${quoted}` };
    case 'repeat': return { type: 'repeat', text: `${quoted}, "${match.baseToken}" repeated${match.repeatCount ? ` ${match.repeatCount} times` : ''}` };
    case 'date': return { type: 'date', text: `the date ${quoted}` };
    case 'regex': return match.regexName === 'recentYear' ? { type: 'year', text: `the year ${quoted}` } : { type: 'pattern', text: `the pattern ${quoted}` };
    default: return undefined; // bruteforce (random characters) and separators
  }
}

function charsets(password: string) {
  return {
    lowercase: /[a-z]/.test(password),
    uppercase: /[A-Z]/.test(password),
    digits: /\d/.test(password),
    symbols: /[\x20-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/.test(password),
    other: /[^\x20-\x7e]/u.test(password),
  };
}

export const passwordStrength: Engine = {
  id: 'password-strength',
  params: {
    password: { type: 'string', description: 'The password to check. It is checked where the tool runs and is not stored or sent anywhere.', required: true, secret: true },
    checkBreaches: { type: 'boolean', default: false, online: true, description: 'Also look it up in Have I Been Pwned’s Pwned Passwords, with k-anonymity: only the first 5 characters of the password’s SHA-1 are sent, and the match is made where the tool runs. Off by default, as it needs the network.' },
  },
  async run({ password, checkBreaches }, platform) {
    const value = password as string;
    if (value.length === 0) throw new ToolError('password is empty');
    const length = [...value].length;
    if (length > 256) throw new ToolError('password is longer than 256 characters');
    const result = (await loadChecker()).check(value);
    const breaches = checkBreaches === true
      ? await breachCount(value, platform).catch((error: Error) => {
        throw error instanceof ToolError && error.message.startsWith('Could not check') ? new ToolError(`${error.message} The strength estimate alone needs no network: leave checkBreaches off.`) : error;
      })
      : undefined;
    const score = result.score;
    const verdict = VERDICTS[score]!;
    const crackTimes = Object.fromEntries(ATTACKS.map(([key, from]) => [key, duration(result.crackTimes[from].seconds)]));
    const patterns = result.sequence.map(describe).filter((found): found is { type: PatternType; text: string } => Boolean(found));
    const has = (...types: PatternType[]) => patterns.some((found) => types.includes(found.type));
    const sets = charsets(value);

    const tips: string[] = [];
    if (breaches) tips.push('It has leaked: attackers try leaked passwords first, whatever their strength. Do not use it anywhere.');
    // At the top score the words are no weakness (a five-word passphrase is made of them), so they are not warned against.
    const fastHashSeconds = result.crackTimes.offlineFastHashingXPerSecond.seconds;
    const weakOffline = score >= 3 && fastHashSeconds < DAY;
    const strong = score === 4 && !weakOffline;
    if (has('common') && !strong) tips.push('It contains a password from lists attackers try first. Avoid it everywhere.');
    if (has('word', 'name') && !strong) tips.push('Words and names are guessed early, even with capitals or swaps like @ for a. Several random words together are much stronger.');
    if (has('common', 'word', 'name') && strong) tips.push('It is made of common words, but enough of them to be strong; keep them random words, not a known phrase or quote.');
    if (has('keyboard', 'sequence', 'repeat')) tips.push('Keyboard runs, sequences and repeats add almost nothing.');
    if (has('year', 'date')) tips.push('Years and dates, especially birthdays, are tried early.');
    if (length < 12) tips.push('Use at least 12 characters, or a passphrase of 5 or more random words.');
    // zxcvbn scores against online guessing; a fast hash leaked from a database is a much stronger attack.
    if (weakOffline) tips.push(`If a site stores it with a fast hash and its database leaks, it falls in ${crackTimes.offlineFastHash}: make it longer, or use 5 or more random words.`);
    if (score >= 3) tips.push('Use it for one account only, and keep it in a password manager.');
    else tips.push('A password manager can make and remember a long random one for you.');

    // Entropy as attackers meet it: log2 of the guesses the estimate needs, not the length times log2 of the alphabet.
    const entropyBits = Math.round(result.guessesLog10 * Math.log2(10) * 10) / 10;
    const lines = [
      weakOffline
        ? `Strength: ${verdict} against online guessing (${score} of 4), but weak if a fast-hashed database leaks (cracked in ${crackTimes.offlineFastHash}). This is an estimate.`
        : `Strength: ${verdict} (${score} of 4). This is an estimate.`,
      ...(breaches === undefined ? [] : [`Known breaches: ${breachVerdict(breaches)} (checked with ${PWNED_SOURCE}; only the first 5 characters of its SHA-1 were sent)`]),
      `Guesses needed: about 10^${result.guessesLog10.toFixed(1)}, which is ${entropyBits.toFixed(1)} bits of entropy`,
      `Length: ${length}, character sets: ${Object.entries(sets).filter(([, on]) => on).map(([name]) => name).join(', ')}`,
      ...(patterns.length ? ['Found:', ...patterns.map((found) => `- ${found.text}`)] : []),
      'Time to crack:',
      ...ATTACKS.map(([key, , label]) => `- ${label}: ${crackTimes[key]}`),
      'Tips:',
      ...tips.map((tip) => `- ${tip}`),
    ];
    return {
      text: lines.join('\n'),
      data: {
        score, verdict, estimate: true, weakOffline,
        guessesLog10: Math.round(result.guessesLog10 * 10) / 10,
        entropyBits,
        length, characterSets: sets,
        patterns, crackTimes, tips,
        ...(breaches === undefined ? {} : { breaches }),
      },
    };
  },
};
