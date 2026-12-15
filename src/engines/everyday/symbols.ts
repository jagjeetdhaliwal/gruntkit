// A hand-picked set of symbols people copy and paste, grouped, with their Unicode
// names (lower case) and a few extra words people search for. Shared by the
// symbol-search tool and the symbols app.
import { ToolError, type Engine } from '../../registry.ts';

export interface SymbolEntry { char: string; name: string; group: string; extra: string }

// Each line: character, Unicode name, then optional extra search words after a "|".
const RAW: Record<string, string> = {
  arrows: `
← leftwards arrow|left
↑ upwards arrow|up
→ rightwards arrow|right
↓ downwards arrow|down
↔ left right arrow
↕ up down arrow
↖ north west arrow|diagonal
↗ north east arrow|diagonal
↘ south east arrow|diagonal
↙ south west arrow|diagonal
⇐ leftwards double arrow|implied by
⇒ rightwards double arrow|implies
⇔ left right double arrow|if and only if iff
⇑ upwards double arrow
⇓ downwards double arrow
↩ leftwards arrow with hook|return
↪ rightwards arrow with hook
↺ anticlockwise open circle arrow|undo counterclockwise
↻ clockwise open circle arrow|redo refresh
⟵ long leftwards arrow
⟶ long rightwards arrow
⟷ long left right arrow
➔ heavy wide-headed rightwards arrow
➜ heavy round-tipped rightwards arrow
➤ black rightwards arrowhead|pointer
⮕ rightwards black arrow
⬅ leftwards black arrow
⬆ upwards black arrow
⬇ downwards black arrow
↳ downwards arrow with tip rightwards|reply indent
⤴ arrow pointing rightwards then curving upwards
⤵ arrow pointing rightwards then curving downwards
▲ black up-pointing triangle|up caret
▼ black down-pointing triangle|down caret
◀ black left-pointing triangle
▶ black right-pointing triangle|play`,
  stars: `
★ black star|filled solid
☆ white star|outline empty
✦ black four pointed star|sparkle
✧ white four pointed star|sparkle
✩ stress outlined white star
✪ circled white star
✫ open centre black star
✬ black centre white star
✭ outlined black star
✮ heavy outlined black star
✯ pinwheel star
✰ shadowed white star
✱ heavy asterisk
✲ open centre asterisk
✳ eight spoked asterisk
✴ eight pointed black star
✵ eight pointed pinwheel star
✶ six pointed black star
✷ eight pointed rectilinear black star
✸ heavy eight pointed rectilinear black star
✹ twelve pointed black star
❂ circled open centre eight pointed star
⋆ star operator|small
⁂ asterism
✨ sparkles|emoji glitter
⭐ white medium star|emoji
🌟 glowing star|emoji`,
  hearts: `
♥ black heart suit|filled love
♡ white heart suit|outline love
❤ heavy black heart|red love
❥ rotated heavy black heart bullet
❦ floral heart|fleuron
❧ rotated floral heart bullet|hedera fleuron
❣ heavy heart exclamation mark ornament
💕 two hearts|emoji love
💖 sparkling heart|emoji
💔 broken heart|emoji
💙 blue heart|emoji
💚 green heart|emoji
💛 yellow heart|emoji
💜 purple heart|emoji
🖤 black heart|emoji
🤍 white heart|emoji`,
  checks: `
✓ check mark|tick yes done
✔ heavy check mark|tick yes done
☐ ballot box|empty checkbox unchecked
☑ ballot box with check|checked checkbox tick
☒ ballot box with x|crossed checkbox
✗ ballot x|cross no wrong
✘ heavy ballot x|cross no wrong
✕ multiplication x|close cross
✖ heavy multiplication x|close cross
❌ cross mark|emoji no wrong
✅ white heavy check mark|emoji tick done
❎ negative squared cross mark|emoji
⊠ squared times`,
  currency: `
$ dollar sign|usd
€ euro sign|eur
£ pound sign|gbp sterling
¥ yen sign|jpy yuan cny
¢ cent sign
₹ indian rupee sign|inr
₽ ruble sign|rub
₩ won sign|krw
₪ new sheqel sign|ils shekel
₫ dong sign|vnd
₱ peso sign|php philippine
₺ turkish lira sign|try
₴ hryvnia sign|uah
₦ naira sign|ngn
₡ colon sign|crc colón
₲ guarani sign|pyg
₵ cedi sign|ghs
₸ tenge sign|kzt
₼ manat sign|azn
₿ bitcoin sign|btc crypto
¤ currency sign|generic
฿ thai currency symbol baht|thb
৳ bengali rupee sign|taka bdt
₣ french franc sign
₤ lira sign`,
  maths: `
± plus-minus sign|plus or minus
∓ minus-or-plus sign
× multiplication sign|times multiply
÷ division sign|divide
− minus sign
≠ not equal to
≈ almost equal to|approximately
≡ identical to|congruent equivalent
≤ less-than or equal to
≥ greater-than or equal to
≪ much less-than
≫ much greater-than
∞ infinity
√ square root|radical
∛ cube root
∑ n-ary summation|sum sigma
∏ n-ary product|product pi
∫ integral
∬ double integral
∮ contour integral
∂ partial differential|derivative
∆ increment|delta change
∇ nabla|del gradient
∝ proportional to
∠ angle
⊥ up tack|perpendicular
∥ parallel to
° degree sign|temperature angle
′ prime|minutes feet
″ double prime|seconds inches
‰ per mille sign|per thousand
‱ per ten thousand sign|basis point
∈ element of|in set
∉ not an element of
∋ contains as member
⊂ subset of
⊃ superset of
⊆ subset of or equal to
⊇ superset of or equal to
∪ union
∩ intersection
∅ empty set
∀ for all|universal quantifier
∃ there exists|existential quantifier
∄ there does not exist
¬ not sign|negation
∧ logical and|wedge
∨ logical or|vee
⊕ circled plus|xor direct sum
⊗ circled times|tensor product
∴ therefore
∵ because
ℕ double-struck capital n|natural numbers
ℤ double-struck capital z|integers
ℚ double-struck capital q|rational numbers
ℝ double-struck capital r|real numbers
ℂ double-struck capital c|complex numbers
π greek small letter pi|pi
½ vulgar fraction one half|fraction
⅓ vulgar fraction one third|fraction
⅔ vulgar fraction two thirds|fraction
¼ vulgar fraction one quarter|fraction
¾ vulgar fraction three quarters|fraction
⅕ vulgar fraction one fifth|fraction
⅛ vulgar fraction one eighth|fraction
⁰ superscript zero|power exponent
¹ superscript one|power exponent
² superscript two|squared power exponent
³ superscript three|cubed power exponent
⁴ superscript four|power exponent
ⁿ superscript latin small letter n|power exponent
₀ subscript zero
₁ subscript one
₂ subscript two|chemistry
₃ subscript three`,
  punctuation: `
© copyright sign
® registered sign|trademark
™ trade mark sign|trademark tm
℠ service mark
§ section sign|law
¶ pilcrow sign|paragraph
† dagger|obelus footnote
‡ double dagger|footnote
• bullet|dot list
‣ triangular bullet
◦ white bullet
· middle dot|interpunct
… horizontal ellipsis|dots
– en dash|range
— em dash|dash
‘ left single quotation mark|curly quote
’ right single quotation mark|apostrophe curly quote
“ left double quotation mark|curly quote
” right double quotation mark|curly quote
« left-pointing double angle quotation mark|guillemet
» right-pointing double angle quotation mark|guillemet
‹ single left-pointing angle quotation mark
› single right-pointing angle quotation mark
¿ inverted question mark|spanish
¡ inverted exclamation mark|spanish
‽ interrobang
№ numero sign|number
℃ degree celsius|temperature
℉ degree fahrenheit|temperature
℗ sound recording copyright
@ commercial at|at sign email
& ampersand|and
※ reference mark
⁋ reversed pilcrow sign`,
  shapes: `
■ black square|filled
□ white square|outline
▪ black small square
▫ white small square
◼ black medium square
◻ white medium square
● black circle|filled dot
○ white circle|outline ring
◉ fisheye|target radio button
◎ bullseye
◆ black diamond|filled
◇ white diamond|outline
❖ black diamond minus white x
▰ black parallelogram|progress bar
▱ white parallelogram|progress bar
△ white up-pointing triangle
▽ white down-pointing triangle
◢ black lower right triangle
◣ black lower left triangle
◤ black upper left triangle
◥ black upper right triangle
⬟ black pentagon
⬢ black hexagon
⬡ white hexagon
█ full block
▓ dark shade
▒ medium shade
░ light shade
▀ upper half block
▄ lower half block
═ box drawings double horizontal|line
║ box drawings double vertical|line
╔ box drawings double down and right|corner
╗ box drawings double down and left|corner
╚ box drawings double up and right|corner
╝ box drawings double up and left|corner
─ box drawings light horizontal|line
│ box drawings light vertical|line
┌ box drawings light down and right|corner
┐ box drawings light down and left|corner
└ box drawings light up and right|corner
┘ box drawings light up and left|corner`,
  weather: `
☀ black sun with rays|sunny
☁ cloud|cloudy
☂ umbrella|rain
☃ snowman|winter
❄ snowflake|snow winter cold
☼ white sun with rays
☾ last quarter moon|night crescent
☽ first quarter moon|crescent
⚡ high voltage sign|lightning
☔ umbrella with rain drops
❀ white florette|flower
✿ black florette|flower
❁ eight petalled outlined black florette|flower
✾ six petalled black and white florette|flower
☘ shamrock|clover
⚘ flower
🌸 cherry blossom|emoji flower
🌙 crescent moon|emoji`,
  music: `
♩ quarter note|crotchet
♪ eighth note|quaver
♫ beamed eighth notes|quavers
♬ beamed sixteenth notes|semiquavers
♭ music flat sign
♮ music natural sign
♯ music sharp sign
𝄞 musical symbol g clef|treble clef
𝄢 musical symbol f clef|bass clef
🎵 musical note|emoji
🎶 multiple musical notes|emoji`,
  games: `
♠ black spade suit|cards
♣ black club suit|cards
♥ black heart suit|cards
♦ black diamond suit|cards
♤ white spade suit|cards
♧ white club suit|cards
♡ white heart suit|cards
♢ white diamond suit|cards
♔ white chess king
♕ white chess queen
♖ white chess rook|castle
♗ white chess bishop
♘ white chess knight|horse
♙ white chess pawn
♚ black chess king
♛ black chess queen
♜ black chess rook|castle
♝ black chess bishop
♞ black chess knight|horse
♟ black chess pawn
⚀ die face-1|dice one
⚁ die face-2|dice two
⚂ die face-3|dice three
⚃ die face-4|dice four
⚄ die face-5|dice five
⚅ die face-6|dice six
♻ black universal recycling symbol|recycle
☮ peace symbol
☯ yin yang
☢ radioactive sign|nuclear
☣ biohazard sign
⚠ warning sign|caution alert
⛔ no entry
☠ skull and crossbones|pirate danger poison
⚓ anchor
✈ airplane|aeroplane flight
☎ black telephone|phone
✉ envelope|email mail letter
✂ black scissors|cut
✏ pencil|edit
⌘ place of interest sign|command key mac
⌥ option key|alt mac
⇧ upwards white arrow|shift key
⌫ erase to the left|backspace delete key
⏎ return symbol|enter key
⎋ broken circle with northwest arrow|escape key
⏻ power symbol
⌚ watch|time
⌛ hourglass|time wait
☕ hot beverage|coffee tea`,
  zodiac: `
♈ aries
♉ taurus
♊ gemini
♋ cancer
♌ leo
♍ virgo
♎ libra
♏ scorpius|scorpio
♐ sagittarius
♑ capricorn
♒ aquarius
♓ pisces
☉ sun|astronomy
☿ mercury|planet
♀ female sign|venus woman
♂ male sign|mars man
⚥ male and female sign
♃ jupiter|planet
♄ saturn|planet
♅ uranus|planet
♆ neptune|planet`,
  greek: `
α greek small letter alpha
β greek small letter beta
γ greek small letter gamma
δ greek small letter delta
ε greek small letter epsilon
ζ greek small letter zeta
η greek small letter eta
θ greek small letter theta
ι greek small letter iota
κ greek small letter kappa
λ greek small letter lamda|lambda
μ greek small letter mu|micro
ν greek small letter nu
ξ greek small letter xi
ο greek small letter omicron
ρ greek small letter rho
σ greek small letter sigma
τ greek small letter tau
υ greek small letter upsilon
φ greek small letter phi
χ greek small letter chi
ψ greek small letter psi
ω greek small letter omega
Γ greek capital letter gamma
Δ greek capital letter delta
Θ greek capital letter theta
Λ greek capital letter lamda|lambda
Ξ greek capital letter xi
Π greek capital letter pi
Σ greek capital letter sigma
Φ greek capital letter phi
Ψ greek capital letter psi
Ω greek capital letter omega|ohm`,
};

export const SYMBOL_GROUPS = Object.keys(RAW);

export const SYMBOLS: SymbolEntry[] = Object.entries(RAW).flatMap(([group, block]) => block.trim().split('\n').map((line) => {
  const space = line.indexOf(' ');
  const [name, extra = ''] = line.slice(space + 1).split('|');
  return { char: line.slice(0, space), name: name!, group, extra };
}));

const codePoints = (char: string) => [...char].map((c) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`).join(' ');

/** Entries with a word starting with each word of the query, or that are the query itself, then a group named by the query. */
export function findSymbols(query: string, group = 'all'): SymbolEntry[] {
  const q = query.trim().toLowerCase();
  const pool = group === 'all' ? SYMBOLS : SYMBOLS.filter((entry) => entry.group === group);
  if (q === '') return pool;
  const words = q.split(/\s+/);
  const named = pool.filter((entry) => {
    if (entry.char === query.trim()) return true;
    const own = `${entry.name} ${entry.extra}`.split(/[\s-]+/);
    return words.every((word) => own.some((part) => part.startsWith(word)));
  });
  // A query that is a group's name ("currency", "maths") also brings the rest of that group.
  return SYMBOL_GROUPS.includes(q) ? [...named, ...pool.filter((entry) => entry.group === q && !named.includes(entry))] : named;
}

export const symbolSearch: Engine = {
  id: 'symbol-search',
  params: {
    query: { type: 'string', description: 'Words to look for in the symbol names, such as "check", "right arrow" or "euro"; or a symbol itself to get its name. Empty lists the whole group.', default: '' },
    group: { type: 'enum', values: ['all', ...SYMBOL_GROUPS], description: 'Only look in one group.', default: 'all' },
    limit: { type: 'number', description: 'The most results to return (1-500).', default: 50 },
  },
  /** A page for one group lists it whole: each symbol with its name and its code point, as a search of the group finds them. */
  tables(fixed) {
    const { group } = fixed;
    if (typeof group !== 'string' || !(SYMBOL_GROUPS as readonly string[]).includes(group)) return undefined;
    return [{
      runs: [{ group, limit: 500 }],
      read([data]) {
        const { symbols } = data as { symbols: { char: string; codePoints: string; name: string }[] };
        return {
          title: `All ${symbols.length} symbols in “${group}”`,
          head: ['Symbol', 'Name', 'Code point'],
          rows: symbols.map((symbol) => [symbol.char, symbol.name, symbol.codePoints]),
        };
      },
    }];
  },
  run({ query, group, limit }) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new ToolError('"limit" must be a whole number from 1 to 500');
    // The same character can sit in two groups (♥ is a heart and a card suit); show it once.
    const seen = new Set<string>();
    const found = findSymbols(String(query), group).filter((entry) => !seen.has(entry.char) && seen.add(entry.char));
    const shown = found.slice(0, limit);
    if (shown.length === 0) return { text: `No symbols match "${query}".`, data: { count: 0, symbols: [] } };
    return {
      text: shown.map((entry) => `${entry.char}\t${codePoints(entry.char)}\t${entry.name}`).join('\n'),
      data: { count: found.length, symbols: shown.map((entry) => ({ char: entry.char, codePoints: codePoints(entry.char), name: entry.name, group: entry.group })) },
    };
  },
};
