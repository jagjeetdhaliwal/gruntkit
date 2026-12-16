// Paper sizes, kept apart from the PDF code so that the website's form can name them without loading it.

/** Paper sizes in points (1/72 inch), portrait. ISO sizes are the millimetre sizes converted and rounded to 0.01 pt. */
export const PAPER: Record<string, readonly [number, number]> = {
  a3: [841.89, 1190.55],
  a4: [595.28, 841.89],
  a5: [419.53, 595.28],
  letter: [612, 792],
  legal: [612, 1008],
  tabloid: [792, 1224],
};
export const PAPER_NAMES = ['a4', 'letter', 'legal', 'a3', 'a5', 'tabloid'] as const;

const TITLES: Record<string, string> = { a3: 'A3', a4: 'A4', a5: 'A5', letter: 'US Letter', legal: 'US Legal', tabloid: 'Tabloid' };

/** A paper size by its name and its size: ISO sizes in millimetres, US sizes in inches ("A4 (210 × 297 mm)"); undefined for a name that is not a paper size. */
export function paperLabel(key: string): string | undefined {
  const size = Object.hasOwn(PAPER, key) ? PAPER[key] : undefined;
  if (!size) return undefined;
  const [width, height] = size;
  return key.startsWith('a')
    ? `${TITLES[key]} (${Math.round((width / 72) * 25.4)} × ${Math.round((height / 72) * 25.4)} mm)`
    : `${TITLES[key]} (${width / 72} × ${height / 72} in)`;
}
