// The times-table drill's name and description, kept apart from its code (see index.ts).
import type { AppMeta } from './types.ts';

export const timesTablePracticeMeta: AppMeta = {
  id: 'times-table-practice',
  name: 'Times Table Practice',
  description: 'Practise the times tables you pick with a quick quiz: type each answer, see at once whether it is right, and get a score with the facts to practise again at the end.',
  category: 'utilities',
  keywords: ['times tables game', 'multiplication practice', 'times table quiz', 'multiplication drill', 'learn times tables', 'maths facts'],
  features: [
    'Pick any of the 1 to 12 times tables',
    'Rounds of 10, 20 or 50 questions, up to × 10 or × 12',
    'Each answer marked right or wrong at once, with the correct product',
    'Score, streak and elapsed time while you play',
    'A list of the facts you got wrong, to practise again',
    'Facts asked both ways round, never the same fact twice in a row',
    'Arabic-Indic and Persian digits accepted as answers',
  ],
};
