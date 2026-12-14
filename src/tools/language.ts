import { defineTool, type Tool } from '../registry.ts';
import { grammarCheck } from '../engines/language/grammar.ts';
import { spellCheck } from '../engines/language/spelling.ts';
import { thesaurus } from '../engines/language/thesaurus.ts';
import { translateOffline } from '../engines/language/translate.ts';

// Proofreading, a thesaurus and translation, all on the device: Harper for grammar, Hunspell
// dictionaries for spelling, WordNet for words, Firefox Translations models for translation.
export const languageTools: Tool[] = [
  defineTool(grammarCheck, { id: 'grammar-checker', name: 'Grammar Checker', category: 'text',
    description: 'Check English for grammar, spelling, punctuation and style mistakes with Harper, which runs on your device. Each comes with a fix, and you get a corrected copy.',
    keywords: ['grammar check', 'proofread', 'check my writing', 'punctuation checker', 'sentence checker', 'grammarly alternative', 'harper', 'offline grammar'] }),
  defineTool(spellCheck, { id: 'spell-checker', name: 'Spell Checker', category: 'text',
    description: 'Find misspelt words with suggestions, from Hunspell dictionaries for US, UK, Australian and Canadian English, French, Spanish, Dutch, Swedish, Danish, Russian and Romanian.',
    keywords: ['spelling check', 'check spelling', 'misspelled words', 'typo finder', 'hunspell', 'british spelling', 'spellcheck online'] }),
  defineTool(thesaurus, { id: 'thesaurus', name: 'Thesaurus', category: 'text',
    description: 'Synonyms, opposites and definitions for an English word or phrase, meaning by meaning with examples, most common meaning first. From WordNet 3.1.',
    keywords: ['synonyms', 'antonyms', 'another word for', 'opposite of', 'definition', 'dictionary', 'wordnet', 'similar words'] }),
  defineTool(translateOffline, { id: 'translator-offline', name: 'Offline Translator', category: 'text',
    description: 'Translate between English and Spanish, French or German on your device with Mozilla\'s Firefox Translations models; nothing is sent anywhere. Names with letters the models do not know (Zoë, Zürich) are kept as written.',
    keywords: ['translate', 'translation', 'english to spanish', 'english to french', 'english to german', 'private translation', 'bergamot', 'firefox translations'] }),
];
