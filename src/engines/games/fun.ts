// Small random draws for fun and test data: a yes-or-no answer ball, random animals
// and random dates. All take a seed so a draw can be repeated.
import type { Engine } from '../../registry.ts';
import { need, num } from '../calc/util.ts';
import { utcMs } from '../convert/time-core.ts';
import { randomSource } from '../design/util.ts';
import { seedOf } from './puzzles.ts';

const seedParam = { type: 'string', default: '', description: 'Any text; the same seed gives the same draw. Empty picks a random seed, which is reported.' } as const;

// ---------------------------------------------------------------- answer ball

const ANSWERS: Record<'yes' | 'maybe' | 'no', string[]> = {
  yes: ['Yes, without a doubt.', 'All signs say yes.', 'Go for it.', 'The odds are on your side.', 'Yes, but take your time.', 'Absolutely.', 'It looks good from here.'],
  maybe: ['Too foggy to tell; ask again.', 'Sleep on it.', 'Could go either way.', 'Ask me after lunch.', 'The answer is still forming.', 'Flip a coin and see how you feel.'],
  no: ['Not this time.', 'Doubtful.', 'The signs point away.', 'Better not.', 'No, and do not ask twice.', 'Unlikely, sorry.', 'Wait for a better moment.'],
};

export const answerBall: Engine = {
  id: 'answer-ball',
  params: {
    question: { type: 'string', default: '', description: 'Your yes-or-no question (it is not read; it only feels right to ask).' },
    seed: seedParam,
  },
  run({ question, seed }) {
    const used = seedOf(seed);
    const random = randomSource(used);
    const kind = (['yes', 'maybe', 'no'] as const)[Math.floor(random() * 3)]!;
    const list = ANSWERS[kind];
    const answer = list[Math.floor(random() * list.length)]!;
    return { text: `${String(question).trim() ? `${String(question).trim()}\n` : ''}${answer}\n\n(${kind}; seed: ${used}. For fun only.)`, data: { answer, kind, seed: used } };
  },
};

// ---------------------------------------------------------------- random animal

const ANIMALS: Record<string, string> = {
  mammal: 'aardvark,alpaca,anteater,armadillo,badger,bat,bear,beaver,bison,camel,capybara,cheetah,chimpanzee,chipmunk,cow,coyote,deer,dog,dolphin,donkey,elephant,ferret,fox,gazelle,giraffe,goat,gorilla,hamster,hare,hedgehog,hippopotamus,horse,hyena,jaguar,kangaroo,koala,lemur,leopard,lion,llama,lynx,meerkat,mole,moose,mouse,narwhal,orangutan,otter,panda,pangolin,platypus,porcupine,rabbit,raccoon,red panda,rhinoceros,seal,sheep,skunk,sloth,squirrel,tapir,tiger,walrus,whale,wolf,wombat,yak,zebra',
  bird: 'albatross,blue jay,budgie,cardinal,cockatoo,crane,crow,duck,eagle,emu,falcon,flamingo,goose,hawk,heron,hummingbird,kingfisher,kiwi,magpie,ostrich,owl,parrot,peacock,pelican,penguin,pigeon,puffin,robin,rooster,sparrow,stork,swan,toucan,turkey,vulture,woodpecker',
  reptile: 'alligator,chameleon,cobra,crocodile,gecko,iguana,komodo dragon,python,rattlesnake,tortoise,turtle',
  amphibian: 'axolotl,bullfrog,newt,salamander,toad,tree frog',
  fish: 'angelfish,clownfish,eel,goldfish,hammerhead shark,manta ray,pufferfish,salmon,seahorse,swordfish,trout,tuna',
  invertebrate: 'ant,bee,beetle,butterfly,crab,dragonfly,firefly,grasshopper,jellyfish,ladybird,lobster,octopus,scorpion,snail,spider,squid,starfish',
};

export const randomAnimal: Engine = {
  id: 'random-animal',
  params: {
    count: num('How many animals, 1 to 50.', 1),
    group: { type: 'enum', values: ['any', ...Object.keys(ANIMALS)], default: 'any', description: 'Draw only from one group.' },
    seed: seedParam,
  },
  run({ count, group, seed }) {
    need(Number.isInteger(count) && count >= 1 && count <= 50, '"count" must be a whole number from 1 to 50');
    const pool = Object.entries(ANIMALS).filter(([g]) => group === 'any' || g === group).flatMap(([g, list]) => list.split(',').map((name) => ({ name, group: g })));
    need(count <= pool.length, `There are only ${pool.length} animals to draw from`);
    const used = seedOf(seed);
    const random = randomSource(used);
    const picked = Array.from({ length: count }, () => pool.splice(Math.floor(random() * pool.length), 1)[0]!);
    return { text: `${picked.map((a) => `${a.name} (${a.group})`).join('\n')}\n\nseed: ${used}`, data: { animals: picked, seed: used } };
  },
};

// ---------------------------------------------------------------- random date

const DAY = 86_400_000;

function parseDay(text: string, name: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text).trim());
  // utcMs sets the year with setUTCFullYear: Date.UTC reads years 0 to 99 as 1900 to 1999.
  const ms = m ? utcMs({ year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) }) : NaN;
  need(m && new Date(ms).toISOString().slice(0, 10) === text.trim(), `"${name}" must be a real date written YYYY-MM-DD`);
  return ms;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export const randomDate: Engine = {
  id: 'random-date',
  params: {
    from: { type: 'string', default: '2000-01-01', description: 'Earliest date, YYYY-MM-DD.' },
    to: { type: 'string', default: '2030-12-31', description: 'Latest date, YYYY-MM-DD (included).' },
    count: num('How many dates, 1 to 1000.', 1),
    weekdaysOnly: { type: 'boolean', default: false, description: 'Only Monday to Friday.' },
    unique: { type: 'boolean', default: true, description: 'No date twice.' },
    sort: { type: 'boolean', default: false, description: 'Sort the dates, earliest first.' },
    format: { type: 'enum', values: ['iso', 'long', 'us', 'eu'], default: 'iso', description: 'iso: 2024-03-15; long: Friday 15 March 2024; us: 03/15/2024; eu: 15/03/2024.', valueLabels: { iso: 'ISO (2024-03-15)', long: 'Friday 15 March 2024', us: 'US (03/15/2024)', eu: 'EU (15/03/2024)' }, hint: 'How each date is written.' },
    seed: seedParam,
  },
  run({ from, to, count, weekdaysOnly, unique, sort, format, seed }) {
    const a = parseDay(from, 'from'), b = parseDay(to, 'to');
    need(a <= b, '"from" must not be after "to"');
    need(Number.isInteger(count) && count >= 1 && count <= 1000, '"count" must be a whole number from 1 to 1000');
    const span = (b - a) / DAY + 1;
    const ok = (d: number) => !weekdaysOnly || (new Date(d).getUTCDay() % 6 !== 0);
    let available = span;
    if (weekdaysOnly) { available = 0; for (let d = a; d <= b && available <= count; d += DAY) if (ok(d)) available++; }
    need(available > 0, 'There are no weekdays in that range');
    need(!unique || available >= count, `There are only ${available} ${weekdaysOnly ? 'weekdays' : 'days'} in that range`);
    const used = seedOf(seed);
    const random = randomSource(used);
    const seen = new Set<number>();
    const dates: number[] = [];
    while (dates.length < count) {
      const d = a + Math.floor(random() * span) * DAY;
      if (!ok(d) || (unique && seen.has(d))) continue;
      seen.add(d);
      dates.push(d);
    }
    if (sort) dates.sort((x, y) => x - y);
    const show = (d: number) => {
      const t = new Date(d);
      const iso = t.toISOString().slice(0, 10);
      const [y, m, day] = iso.split('-');
      return format === 'iso' ? iso : format === 'us' ? `${m}/${day}/${y}` : format === 'eu' ? `${day}/${m}/${y}` : `${WEEKDAYS[t.getUTCDay()]} ${Number(day)} ${MONTHS[Number(m) - 1]} ${y}`;
    };
    const list = dates.map(show);
    return { text: `${list.join('\n')}\n\nseed: ${used}`, data: { dates: list, seed: used } };
  },
};
