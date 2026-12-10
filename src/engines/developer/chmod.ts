import { ToolError, type Engine } from '../../registry.ts';

const triad = (bits: number, special: boolean, mark: string) =>
  `${bits & 4 ? 'r' : '-'}${bits & 2 ? 'w' : '-'}${special ? (bits & 1 ? mark : mark.toUpperCase()) : bits & 1 ? 'x' : '-'}`;

function fromSymbolic(text: string): number {
  let mode = 0;
  const expect = (index: number, allowed: string) => {
    const ch = text[index]!;
    if (!allowed.includes(ch)) throw new ToolError(`Character ${index + 1} of "${text}" is "${ch}"; expected one of "${allowed}"`);
    return ch;
  };
  for (let who = 0; who < 3; who++) {
    const shift = 6 - who * 3;
    if (expect(who * 3, 'r-') === 'r') mode |= 4 << shift;
    if (expect(who * 3 + 1, 'w-') === 'w') mode |= 2 << shift;
    const special = who === 2 ? 't' : 's';
    const x = expect(who * 3 + 2, `x-${special}${special.toUpperCase()}`);
    if (x === 'x' || x === special) mode |= 1 << shift;
    if (x.toLowerCase() === special) mode |= [0o4000, 0o2000, 0o1000][who]!;
  }
  return mode;
}

export const chmod: Engine = {
  id: 'chmod',
  params: {
    input: { type: 'text', description: 'A mode as octal (755, 0644, 4755) or as an ls-style string (rwxr-xr-x, or -rwxr-xr-x with the file-type character).', required: true },
  },
  run({ input }) {
    const text = (input as string).trim();
    let mode: number;
    if (/^[0-7]{3,4}$/.test(text)) mode = parseInt(text, 8);
    else if (/^[-dlbcps]?[rwxsStT-]{9}$/.test(text)) mode = fromSymbolic(text.slice(-9));
    else throw new ToolError('input must be 3 or 4 octal digits (such as 755) or 9 permission characters (such as rwxr-xr-x)');
    const [setuid, setgid, sticky] = [Boolean(mode & 0o4000), Boolean(mode & 0o2000), Boolean(mode & 0o1000)];
    const classes = [(mode >> 6) & 7, (mode >> 3) & 7, mode & 7] as const;
    const symbolic = triad(classes[0], setuid, 's') + triad(classes[1], setgid, 's') + triad(classes[2], sticky, 't');
    const octal = mode.toString(8).padStart(mode > 0o777 ? 4 : 3, '0');
    const describe = (bits: number) => ({ read: Boolean(bits & 4), write: Boolean(bits & 2), execute: Boolean(bits & 1) });
    const words = (bits: number) => ['read', 'write', 'execute'].filter((_, i) => bits & (4 >> i)).join(', ') || 'none';
    const data = {
      octal, symbolic, owner: describe(classes[0]), group: describe(classes[1]), other: describe(classes[2]),
      setuid, setgid, sticky, command: `chmod ${octal} <file>`,
    };
    const special = [setuid && 'setuid', setgid && 'setgid', sticky && 'sticky'].filter(Boolean).join(', ') || 'none';
    const out = [`octal: ${octal}`, `symbolic: ${symbolic}`, `owner: ${words(classes[0])}`, `group: ${words(classes[1])}`, `other: ${words(classes[2])}`, `special: ${special}`, `command: ${data.command}`];
    return { text: out.join('\n'), data };
  },
};
