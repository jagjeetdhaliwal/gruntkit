// Emoji: find one by name or by a word people use for it, and strip emoji out of text.
import { ToolError, type Engine } from '../../registry.ts';
import { EMOJI_DATA } from './emoji-data.ts';
import { removeStrayJoiners } from '../text/shared.ts';

export interface Emoji { char: string; code: string; name: string; extra: string }

// Words people search for that are not in the Unicode name, keyed by code point.
const EXTRA: Record<string, string> = {
  '1f600': 'smile happy', '1f603': 'smile happy', '1f604': 'smile happy laugh', '1f601': 'grin happy', '1f606': 'laugh lol',
  '1f605': 'nervous relief', '1f923': 'laugh lol rofl', '1f602': 'laugh lol crying laughing', '1f642': 'smile', '1f643': 'sarcasm silly',
  '1f609': 'wink', '1f60a': 'smile blush happy', '1f607': 'angel innocent', '1f970': 'love hearts adore', '1f60d': 'love heart eyes crush',
  '1f929': 'star struck wow', '1f618': 'kiss love', '1f60b': 'yum tasty delicious', '1f61b': 'tongue cheeky', '1f61c': 'tongue wink crazy',
  '1f92a': 'crazy wild goofy', '1f911': 'money rich', '1f917': 'hug', '1f92d': 'oops giggle', '1f92b': 'quiet secret shush',
  '1f914': 'think hmm wonder', '1f610': 'meh blank', '1f611': 'meh unimpressed', '1f636': 'speechless silent', '1f60f': 'smug smirk',
  '1f612': 'annoyed meh', '1f644': 'eye roll whatever', '1f62c': 'awkward cringe', '1f925': 'lie liar', '1f60c': 'calm relief',
  '1f614': 'sad pensive', '1f62a': 'tired sleepy', '1f924': 'drool', '1f634': 'sleep tired zzz', '1f637': 'mask sick',
  '1f912': 'sick ill fever', '1f915': 'hurt injured', '1f922': 'sick gross nausea', '1f92e': 'sick vomit puke', '1f927': 'sneeze sick cold',
  '1f975': 'hot heat sweat', '1f976': 'cold freezing', '1f974': 'dizzy drunk tipsy', '1f635': 'dizzy', '1f92f': 'mind blown shocked',
  '1f920': 'cowboy', '1f973': 'party celebrate birthday', '1f60e': 'cool sunglasses', '1f913': 'nerd geek', '1f615': 'confused',
  '1f61f': 'worried', '1f641': 'sad frown', '1f62e': 'surprised wow', '1f62f': 'surprised shocked', '1f632': 'shocked amazed',
  '1f633': 'embarrassed blush flushed', '1f97a': 'please puppy eyes pleading', '1f626': 'shocked', '1f627': 'anguish',
  '1f628': 'scared afraid fear', '1f630': 'anxious nervous', '1f625': 'sad disappointed', '1f622': 'sad cry tear', '1f62d': 'cry sob sad',
  '1f631': 'scream scared horror', '1f616': 'confused frustrated', '1f623': 'struggle', '1f61e': 'sad disappointed', '1f613': 'sweat stress',
  '1f629': 'tired weary', '1f62b': 'tired exhausted', '1f971': 'yawn bored tired', '1f624': 'angry frustrated huff', '1f621': 'angry mad rage',
  '1f620': 'angry mad', '1f92c': 'swear curse angry', '1f608': 'devil evil', '1f47f': 'devil angry', '1f480': 'skull dead dying lol',
  '1f4a9': 'poop poo', '1f921': 'clown', '1f47b': 'ghost halloween boo', '1f47d': 'alien ufo', '1f916': 'robot bot',
  '1f63a': 'cat smile', '1f648': 'monkey see no evil embarrassed', '1f649': 'monkey hear no evil', '1f64a': 'monkey speak no evil',
  '1f48b': 'kiss lips', '1f498': 'love heart cupid', '1f49d': 'love heart gift', '1f496': 'love heart sparkle', '1f497': 'love heart',
  '1f493': 'love heart', '1f49e': 'love hearts', '1f495': 'love hearts', '1f494': 'heartbreak sad', '2764': 'love red heart',
  '1f9e1': 'love heart orange', '1f49b': 'love heart yellow', '1f49a': 'love heart green', '1f499': 'love heart blue', '1f49c': 'love heart purple',
  '1f5a4': 'love heart black', '1f90d': 'love heart white', '1f4af': '100 hundred perfect score', '1f4a5': 'boom explosion bang',
  '1f4ab': 'dizzy stars', '1f4a6': 'sweat water drops', '1f4a8': 'dash fast wind', '1f4ac': 'chat message speech bubble', '1f4a4': 'sleep zzz',
  '1f44b': 'wave hello hi bye', '1f91a': 'hand stop', '270b': 'hand high five stop', '1f596': 'vulcan spock', '1f44c': 'ok okay perfect',
  '270c': 'peace victory', '1f91e': 'luck fingers crossed', '1f91f': 'love you', '1f918': 'rock metal horns', '1f919': 'call me shaka',
  '1f448': 'point left', '1f449': 'point right', '1f446': 'point up', '1f447': 'point down', '261d': 'point up',
  '1f44d': 'thumbs up like yes approve good', '1f44e': 'thumbs down dislike no bad', '270a': 'fist power', '1f44a': 'fist bump punch',
  '1f44f': 'clap applause bravo', '1f64c': 'hooray celebrate praise', '1f450': 'open hands', '1f932': 'palms up', '1f91d': 'handshake deal agreement',
  '1f64f': 'pray please thanks thank you high five', '270d': 'write', '1f485': 'nails manicure', '1f4aa': 'muscle strong flex biceps gym',
  '1f440': 'eyes look see', '1f441': 'eye look', '1f9e0': 'brain smart', '1f937': 'shrug dunno whatever', '1f926': 'facepalm',
  '1f64b': 'raise hand hello', '1f647': 'bow sorry', '1f483': 'dance dancer', '1f57a': 'dance dancer', '1f6b6': 'walk',
  '1f3c3': 'run running', '1f525': 'fire hot lit flame', '2728': 'sparkles magic shiny', '2b50': 'star', '1f31f': 'star shine',
  '26a1': 'lightning zap electric', '2600': 'sun sunny weather', '2601': 'cloud weather', '2614': 'rain umbrella weather', '2744': 'snow cold winter',
  '1f308': 'rainbow pride', '1f319': 'moon night', '1f30d': 'earth world globe', '1f30e': 'earth world globe', '1f30f': 'earth world globe',
  '1f389': 'party celebrate tada congratulations', '1f38a': 'party celebrate confetti', '1f388': 'balloon party birthday', '1f381': 'gift present birthday',
  '1f382': 'birthday cake', '1f380': 'ribbon bow', '1f3c6': 'trophy winner champion', '1f947': 'gold medal first winner', '1f3af': 'target goal bullseye',
  '1f680': 'rocket launch ship it', '2705': 'tick check done yes', '2714': 'tick check done', '274c': 'cross wrong no x', '274e': 'cross no',
  '2753': 'question', '2757': 'exclamation important', '26a0': 'warning caution alert', '1f6ab': 'forbidden no ban', '26d4': 'no entry stop',
  '1f4b0': 'money bag rich', '1f4b5': 'money cash dollar', '1f4b8': 'money spend', '1f4b3': 'credit card payment', '1f4c8': 'chart up growth increase',
  '1f4c9': 'chart down decrease', '1f4ca': 'chart graph stats', '1f4dd': 'memo note write', '1f4cc': 'pin pushpin', '1f4ce': 'paperclip attachment',
  '1f4c5': 'calendar date', '1f4c6': 'calendar date', '23f0': 'alarm clock time', '231b': 'hourglass time wait', '23f3': 'hourglass time wait',
  '1f4a1': 'idea lightbulb', '1f50d': 'search magnifying glass find', '1f512': 'lock locked secure', '1f513': 'unlock unlocked', '1f511': 'key',
  '1f4f1': 'phone mobile', '1f4bb': 'laptop computer', '1f4e7': 'email mail', '1f4e9': 'email mail', '1f514': 'bell notification',
  '1f3b5': 'music note', '1f3b6': 'music notes', '1f3a4': 'mic microphone karaoke sing', '1f3a7': 'headphones music', '1f4f7': 'camera photo',
  '1f3ae': 'game video game controller', '26bd': 'football soccer', '1f3c0': 'basketball', '1f3c8': 'american football', '26be': 'baseball',
  '1f436': 'dog puppy', '1f415': 'dog', '1f431': 'cat kitten', '1f408': 'cat', '1f42d': 'mouse', '1f430': 'rabbit bunny', '1f98a': 'fox',
  '1f43b': 'bear', '1f43c': 'panda', '1f981': 'lion', '1f42f': 'tiger', '1f984': 'unicorn', '1f40d': 'snake', '1f422': 'turtle tortoise',
  '1f98b': 'butterfly', '1f41d': 'bee', '1f31e': 'sun smile', '1f339': 'rose flower', '1f337': 'tulip flower', '1f33b': 'sunflower flower',
  '1f338': 'cherry blossom flower spring', '1f340': 'clover luck', '1f332': 'tree', '1f334': 'palm tree beach', '1f335': 'cactus',
  '1f34e': 'apple', '1f34c': 'banana', '1f353': 'strawberry', '1f351': 'peach', '1f346': 'aubergine eggplant', '1f951': 'avocado',
  '1f355': 'pizza', '1f354': 'burger hamburger', '1f35f': 'fries chips', '1f32e': 'taco', '1f363': 'sushi', '1f35c': 'ramen noodles',
  '1f37f': 'popcorn', '1f369': 'donut doughnut', '1f36a': 'cookie biscuit', '1f370': 'cake', '1f36b': 'chocolate', '2615': 'coffee tea hot drink',
  '1f375': 'tea', '1f37a': 'beer', '1f37b': 'beers cheers', '1f377': 'wine', '1f942': 'cheers toast champagne', '1f37e': 'champagne celebrate',
  '1f697': 'car', '2708': 'plane flight travel', '1f3e0': 'home house', '1f3e1': 'home house garden', '1f6cc': 'bed sleep',
  '1f6bd': 'toilet loo', '1f9fb': 'toilet paper', '1f6bf': 'shower', '1f48d': 'ring engagement wedding', '1f48e': 'diamond gem',
  '1f451': 'crown king queen', '1f393': 'graduation school', '1f4da': 'books study', '1f4d6': 'book read', '270f': 'pencil write',
  '1f9e9': 'puzzle', '1f3b2': 'dice game', '1f0cf': 'joker card', '1f3c1': 'finish chequered flag race', '1f6a9': 'red flag warning',
  '1fae0': 'melting', '1fae1': 'salute', '1fae2': 'oops surprise', '1fae3': 'peek', '1fae4': 'unsure meh',
  '1fae5': 'invisible hidden', '1f979': 'touched grateful tears', '1f972': 'smile tear bittersweet', '1f9d0': 'monocle hmm',
  '1f9f8': 'teddy bear', '1fa77': 'love heart pink', '1fa75': 'love heart light blue', '1fa76': 'love heart grey',
};

let all: Emoji[] | undefined;
export function emojiList(): Emoji[] {
  all ??= EMOJI_DATA.trim().split('\n').map((line) => {
    const space = line.indexOf(' ');
    const text = line.startsWith('+');
    const hex = line.slice(text ? 1 : 0, space);
    const char = String.fromCodePoint(parseInt(hex, 16)) + (text ? '️' : '');
    return { char, code: `U+${hex.toUpperCase().padStart(4, '0')}`, name: line.slice(space + 1), extra: EXTRA[hex] ?? '' };
  });
  return all;
}

/** Emoji whose name or extra words contain every query word (as a word start); best matches first. */
export function findEmoji(query: string): Emoji[] {
  const q = query.trim().toLowerCase();
  if (q === '') return emojiList();
  const bare = q.replace(/️/g, '');
  const exact = emojiList().filter((e) => e.char.replace(/️/g, '') === bare);
  if (exact.length > 0) return exact;
  // Hyphens and underscores separate words too, so "thumbs-up" finds the thumbs up sign.
  const words = q.split(/[\s,_-]+/).filter(Boolean);
  const score = (e: Emoji): number => {
    const nameWords = e.name.split(/[\s-]+/);
    const extraWords = e.extra.split(' ');
    let total = 0;
    for (const word of words) {
      if (nameWords.includes(word)) total += 3;
      else if (extraWords.includes(word)) total += 3;
      else if (nameWords.some((w) => w.startsWith(word))) total += 1;
      else if (extraWords.some((w) => w.startsWith(word))) total += 1;
      else return -1;
    }
    return total * 100 - nameWords.length; // shorter names rank higher among equals
  };
  return emojiList()
    .map((e, i) => ({ e, i, s: score(e) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.e);
}

export const emojiSearch: Engine = {
  id: 'emoji-search',
  params: {
    query: { type: 'string', description: 'Words to look for, such as "heart", "laugh" or "thumbs up"; every word must match the start of a word in the emoji\'s name or its common search words. An emoji itself gives its name.', required: true },
    limit: { type: 'number', description: 'The most emoji to list, 1 to 2000.', default: 30 },
  },
  run({ query, limit }) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 2000) throw new ToolError('"limit" must be a whole number from 1 to 2000');
    if (String(query).trim() === '') throw new ToolError('Type a word to search for, such as "heart"');
    const found = findEmoji(String(query));
    const shown = found.slice(0, limit);
    if (found.length === 0) return { text: `No emoji match "${String(query).trim()}".`, data: { count: 0, emoji: [] } };
    const more = found.length > shown.length ? `\n(${found.length - shown.length} more; raise "limit" to see them)` : '';
    return {
      text: shown.map((e) => `${e.char}\t${e.code}\t${e.name}`).join('\n') + more,
      data: { count: found.length, emoji: shown.map(({ char, code, name }) => ({ char, code, name })) },
    };
  },
};

// An emoji is a pictographic character, a keycap sequence, a flag or one of the
// joiners, selectors and modifiers that build longer emoji.
const EMOJI_RUN = /(?:[#*0-9]️?⃣|\p{Regional_Indicator}{1,2}|\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier}|[\u{E0020}-\u{E007F}])*(?:‍(?:\p{Extended_Pictographic}|\p{Emoji_Component})(?:️|\p{Emoji_Modifier})*)*|\p{Emoji_Modifier})/gu;

export const removeEmojis: Engine = {
  id: 'remove-emojis',
  params: {
    input: { type: 'text', description: 'The text to clean.', required: true },
    keepSymbols: { type: 'boolean', description: 'Keep characters such as ©, ®, ™, ↔ and ✔ that are emoji only when followed by the emoji selector; the selector itself is still removed.', default: false },
    tidySpaces: { type: 'boolean', description: 'Tidy the spaces around each removed emoji: one space is kept between words, none at the start or end of a line.', default: true },
  },
  run({ input, keepSymbols, tidySpaces }) {
    let removed = 0;
    // Each removal leaves a marker, so the spaces around it can be tidied without touching other spacing.
    let marked = String(input).replace(EMOJI_RUN, (match) => {
      if (keepSymbols && /^\P{Emoji_Presentation}\uFE0F?$/u.test(match) && !/^\p{Emoji_Modifier}$/u.test(match)) return match.replace(/\uFE0F/g, '');
      removed++;
      return '\u0000';
    }).replace(/\uFE0F/g, '');
    // A ZWJ left over from a broken emoji sequence goes; one inside a Devanagari or Persian word stays.
    marked = removeStrayJoiners(marked, /\u200d/g);
    const out = tidySpaces
      ? marked.replace(/[ \t]*\u0000[\u0000 \t]*/g, (run, at: number, all: string) => {
        const before = at === 0 || /[\r\n]/.test(all[at - 1]!);
        const after = at + run.length >= all.length || /[\r\n.,!?;:)\]}]/.test(all[at + run.length]!);
        return before || after || !/[ \t]/.test(run) ? '' : ' ';
      })
      : marked.replace(/\u0000/g, '');
    return { text: out, data: { removed } };
  },
};
