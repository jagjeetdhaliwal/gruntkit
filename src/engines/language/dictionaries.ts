// The spell checker's Hunspell dictionaries: the wooorm/dictionaries npm packages, each loaded
// only when its language is asked for. Only dictionaries under a permissive, LGPL or MPL licence
// are offered (see src/data/README.md); German and Italian are GPL-only there and left out, and
// Polish and Portuguese take too long to load in nspell to be usable.

export interface SpellLanguage { name: string; pkg: string; licence: string }

export const SPELL_LANGUAGES = {
  'en-US': { name: 'English (US)', pkg: 'dictionary-en', licence: 'MIT and BSD (SCOWL)' },
  'en-GB': { name: 'English (UK)', pkg: 'dictionary-en-gb', licence: 'MIT and BSD (SCOWL)' },
  'en-AU': { name: 'English (Australia)', pkg: 'dictionary-en-au', licence: 'MIT and BSD (SCOWL)' },
  'en-CA': { name: 'English (Canada)', pkg: 'dictionary-en-ca', licence: 'MIT and BSD (SCOWL)' },
  fr: { name: 'French', pkg: 'dictionary-fr', licence: 'MPL-2.0' },
  es: { name: 'Spanish', pkg: 'dictionary-es', licence: 'LGPL-3.0 or MPL-1.1' },
  nl: { name: 'Dutch', pkg: 'dictionary-nl', licence: 'BSD-3-Clause' },
  sv: { name: 'Swedish', pkg: 'dictionary-sv', licence: 'LGPL-3.0' },
  da: { name: 'Danish', pkg: 'dictionary-da', licence: 'LGPL-2.1 or MPL-1.1' },
  ru: { name: 'Russian', pkg: 'dictionary-ru', licence: 'BSD-3-Clause' },
  ro: { name: 'Romanian', pkg: 'dictionary-ro', licence: 'LGPL-2.1 or MPL-1.1' },
} as const satisfies Record<string, SpellLanguage>;

export type SpellLanguageCode = keyof typeof SPELL_LANGUAGES;
export const SPELL_CODES = Object.keys(SPELL_LANGUAGES) as SpellLanguageCode[];
