// Kaomoji: Japanese-style faces made of characters, grouped by feeling, with search words.
import { ToolError, type Engine } from '../../registry.ts';

export interface Kaomoji { face: string; group: string; words: string }

// Each line: group :: face :: search words.
const RAW = String.raw`
happy :: (＾▽＾) :: smile grin
happy :: (◕‿◕) :: smile cute
happy :: ＼(＾▽＾)／ :: cheer yay hooray
happy :: (≧▽≦) :: excited laugh
happy :: (*^‿^*) :: blush smile
happy :: (ᵔ◡ᵔ) :: smile content
happy :: ヽ(・∀・)ﾉ :: cheer yay
happy :: (o^▽^o) :: smile cheerful
happy :: (⌒‿⌒) :: smile calm
happy :: ٩(◕‿◕)۶ :: yay celebrate
happy :: (✿◠‿◠) :: flower smile cute
happy :: (๑˃ᴗ˂)ﻭ :: excited determined
happy :: ( ˘ ³˘) :: whistle carefree
love :: (♥‿♥) :: heart eyes
love :: (｡♥‿♥｡) :: heart eyes crush
love :: (づ￣ ³￣)づ :: kiss hug
love :: (っ˘з(˘⌣˘ ) :: kiss couple
love :: ♡(ӦｖӦ｡) :: heart adore
love :: (´ε｀ )♡ :: kiss heart
love :: ( ˘⌣˘)♡(˘⌣˘ ) :: couple love
love :: (ɔˆ ³(ˆ⌣ˆc) :: kiss hug couple
hug :: (づ｡◕‿‿◕｡)づ :: hug cuddle
hug :: ⊂(・▽・⊂) :: hug come here
hug :: (つ≧▽≦)つ :: hug excited
hug :: (っ´▽｀)っ :: hug warm
sad :: (╥﹏╥) :: cry tears
sad :: (ಥ﹏ಥ) :: cry sob
sad :: (︶︹︺) :: sad frown
sad :: (´；ω；｀) :: cry tears
sad :: (ㅠ﹏ㅠ) :: cry sob
sad :: ( ╥ω╥ ) :: cry
sad :: (っ˘̩╭╮˘̩)っ :: sad lonely
sad :: (◞‸◟) :: disappointed
angry :: (╬ಠ益ಠ) :: rage furious
angry :: (ノಠ益ಠ)ノ :: rage
angry :: (｀Д´) :: angry shout
angry :: ٩(╬ʘ益ʘ╬)۶ :: furious
angry :: (▼皿▼#) :: angry grr
angry :: ( ￣＾￣) :: hmph pout
angry :: (ꐦ°᷄д°᷅) :: annoyed
flip :: (╯°□°）╯︵ ┻━┻ :: table flip rage
flip :: (ノ°Д°）ノ︵ ┻━┻ :: table flip angry
flip :: ┻━┻ ︵ヽ(\`Д´)ﾉ︵ ┻━┻ :: double table flip
flip :: ┬─┬ノ( º _ ºノ) :: put table back calm
flip :: (ノ^_^)ノ┻━┻ ┬─┬ ノ( ^_^ノ) :: table flip and back
shrug :: ¯\_(ツ)_/¯ :: shrug dunno whatever
shrug :: ┐(´～｀)┌ :: shrug meh
shrug :: ╮(￣ω￣;)╭ :: shrug sigh
shrug :: ┐(￣ヘ￣)┌ :: shrug annoyed
shrug :: ¯\_(ಠ_ಠ)_/¯ :: shrug unimpressed
disapproval :: ಠ_ಠ :: look of disapproval stare
disapproval :: (¬_¬) :: side eye suspicious
disapproval :: (￢_￢;) :: side eye awkward
disapproval :: (눈_눈) :: stare judge
disapproval :: (-_-) :: unamused deadpan
surprised :: (°ロ°) :: shock gasp
surprised :: Σ(°△°|||) :: shocked
surprised :: (⊙_⊙) :: stare wide eyes
surprised :: (O_O) :: shocked stare
surprised :: w(°ｏ°)w :: wow amazed
surprised :: (ﾟДﾟ;) :: shocked scared
embarrassed :: (⁄ ⁄•⁄ω⁄•⁄ ⁄) :: shy blush
embarrassed :: (*/ω＼*) :: shy hide face
embarrassed :: (〃▽〃) :: blush shy
embarrassed :: (^_^;) :: nervous sweat awkward
embarrassed :: (；一_一) :: awkward
confused :: (・・ ) ? :: confused what
confused :: (⊙＿⊙')? :: confused huh
confused :: ¿ⓧ_ⓧﮌ :: confused dizzy
confused :: (｀_´)ゞ :: salute
sleepy :: (－_－) zzZ :: sleep tired
sleepy :: (∪｡∪)｡｡｡zzz :: sleep
sleepy :: (-.-)Zzz... :: sleep bored
sleepy :: ( ´ ▽ \` ).｡ｏ♡ :: dream daydream
greeting :: (^_^)/ :: wave hello hi
greeting :: ( ´ ∀ \` )ノ :: wave hi bye
greeting :: ヾ(＾∇＾) :: wave hello bye
greeting :: (*・ω・)ﾉ :: wave hi
greeting :: (￣▽￣)ノ :: wave bye
dance :: ┏(・o･)┛♪┗ (･o･) ┓ :: dance party
dance :: ヾ(⌐■_■)ノ♪ :: dance cool music
dance :: ♪┏(・o･)┛♪ :: dance music
dance :: ＼(ﾟｰﾟ＼) :: dance
music :: ♪～(￣ε￣) :: whistle sing music
music :: ヽ(o´∀\`)ﾉ♪♬ :: sing music happy
cool :: (⌐■_■) :: cool sunglasses deal with it
cool :: ( •_•)>⌐■-■ :: deal with it sunglasses
cool :: (•̀ᴗ•́)و ̑̑ :: determined fight on
fight :: (ง'̀-'́)ง :: fight fists
fight :: (ง •̀_•́)ง :: fight determined
fight :: ᕦ(ò_óˇ)ᕤ :: strong muscle flex
fight :: (ﾉ°益°)ﾉ :: attack
running :: ε=ε=ε=┌(;*´Д\`)ﾉ :: run away flee
running :: ┌(＾＾)┘ :: run
running :: ヽ(￣д￣;)ノ=3=3=3 :: run hurry
hiding :: |ω･) :: peek hide
hiding :: ┬┴┬┴┤(･_├┬┴┬┴ :: peek wall hide
hiding :: (っ- ‸ - ς) :: hide
cat :: (=^･ω･^=) :: cat kitty meow
cat :: (=^‥^=) :: cat
cat :: ฅ^•ﻌ•^ฅ :: cat paws
cat :: (^･o･^)ﾉ” :: cat wave
dog :: ∪＾ェ＾∪ :: dog puppy
dog :: (ᵔᴥᵔ) :: dog bear
dog :: U・ᴥ・U :: dog
bear :: ʕ•ᴥ•ʔ :: bear
bear :: ʕ ˵• ₒ •˵ ʔ :: bear surprised
bear :: ʕっ•ᴥ•ʔっ :: bear hug
bunny :: ／(=･x･=)＼ :: bunny rabbit
bird :: (・Θ・) :: bird chick
fish :: ><(((('> :: fish
food :: (っ˘ڡ˘ς) :: yummy eat food
food :: ( ˘▽˘)っ♨ :: hot food soup
food :: (￣～￣) :: chew eat
magic :: (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧ :: magic sparkle
magic :: (∩^o^)⊃━☆ﾟ.*･｡ﾟ :: magic wand spell
magic :: ✧*｡٩(ˊᗜˋ*)و✧*｡ :: sparkle excited
sorry :: m(_ _)m :: bow sorry thanks
sorry :: (シ_ _)シ :: bow sorry
sorry :: <(_ _)> :: bow apology
thinking :: (￣～￣;) :: thinking hmm
thinking :: (・_・ヾ :: thinking scratch head
thinking :: ( ˘･з･) :: thinking pout
writing :: φ(..) :: write note
writing :: ✍(◔◡◔) :: write
`;

let parsed: Kaomoji[] | undefined;
export function kaomojiList(): Kaomoji[] {
  parsed ??= RAW.trim().split('\n').map((line) => {
    const [group, face, words] = line.split(' :: ');
    return { group: group!, face: face!.replace(/\\`/g, '`'), words: words! };
  });
  return parsed;
}

export const KAOMOJI_GROUPS = [...new Set(kaomojiList().map((k) => k.group))];

export const kaomoji: Engine = {
  id: 'kaomoji',
  params: {
    query: { type: 'string', description: 'A feeling or word, such as "shrug", "happy", "table flip" or "cat"; every word must match. Empty lists every kaomoji.', default: '' },
    group: { type: 'enum', values: ['all', ...KAOMOJI_GROUPS], description: 'Only kaomoji from this group.', default: 'all' },
  },
  run({ query, group }) {
    const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
    const found = kaomojiList().filter((k) => (group === 'all' || k.group === group)
      && words.every((word) => `${k.group} ${k.words}`.split(' ').some((w) => w.startsWith(word))));
    if (found.length === 0) {
      if (group === 'all' && words.length === 0) throw new ToolError('No kaomoji found');
      return { text: `No kaomoji match "${String(query).trim()}". Groups: ${KAOMOJI_GROUPS.join(', ')}.`, data: { count: 0, kaomoji: [] } };
    }
    return {
      text: found.map((k) => k.face).join('\n'),
      data: { count: found.length, kaomoji: found.map(({ face, group: g, words: w }) => ({ face, group: g, words: w })) },
    };
  },
};
