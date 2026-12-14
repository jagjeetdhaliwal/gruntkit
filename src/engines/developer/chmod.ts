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

/** What a umask leaves: files start from 666 and directories from 777, minus the masked bits. */
function umask(text: string) {
  let mask: number;
  if (/^[0-7]{1,4}$/.test(text)) mask = parseInt(text, 8) & 0o777;
  else if (/^u=[rwx]*,g=[rwx]*,o=[rwx]*$/.test(text)) {
    // umask -S lists what is allowed; the mask is the rest.
    const allowed = text.split(',').reduce((bits, part, i) => bits | ([...part.slice(2)].reduce((b, ch) => b | ({ r: 4, w: 2, x: 1 } as Record<string, number>)[ch]!, 0) << (6 - i * 3)), 0);
    mask = 0o777 & ~allowed;
  } else throw new ToolError('A umask is 1 to 4 octal digits (such as 022 or 0027) or the umask -S form u=rwx,g=rx,o=rx');
  const rwx = (bits: number) => triad((bits >> 6) & 7, false, 's') + triad((bits >> 3) & 7, false, 's') + triad(bits & 7, false, 't');
  const octal = (bits: number) => bits.toString(8).padStart(3, '0');
  const file = 0o666 & ~mask;
  const dir = 0o777 & ~mask;
  const allowed = 0o777 & ~mask;
  const symbolic = ['u', 'g', 'o'].map((who, i) => `${who}=${['r', 'w', 'x'].filter((_, j) => (allowed >> (6 - i * 3)) & (4 >> j)).join('')}`).join(',');
  const data = { umask: `0${octal(mask)}`, symbolic, files: { octal: octal(file), symbolic: rwx(file) }, directories: { octal: octal(dir), symbolic: rwx(dir) }, command: `umask 0${octal(mask)}` };
  const out = [`umask: ${data.umask} (umask -S: ${symbolic})`, `new files: ${octal(file)} (${rwx(file)})`, `new directories: ${octal(dir)} (${rwx(dir)})`, `command: ${data.command}`];
  return { text: out.join('\n'), data };
}

export const chmod: Engine = {
  id: 'chmod',
  params: {
    input: { type: 'text', description: 'A mode as octal (755, 0644, 4755) or as an ls-style string (rwxr-xr-x, or -rwxr-xr-x with the file-type character; a trailing @, + or . from ls -l is ignored). For a umask: octal (022) or the umask -S form (u=rwx,g=rx,o=rx).', required: true },
    mode: { type: 'enum', values: ['permissions', 'umask'], description: 'permissions explains a file mode; umask works out the modes new files and directories get.', default: 'permissions' },
  },
  run({ input, mode: kind }) {
    if (kind === 'umask') return umask((input as string).trim());
    const text = (input as string).trim();
    let mode: number;
    if (/^[0-7]{3,4}$/.test(text)) mode = parseInt(text, 8);
    // ls -l may end the string with @ (extended attributes, macOS), + (an ACL) or . (an SELinux context).
    else if (/^[-dlbcps]?[rwxsStT-]{9}[@+.]?$/.test(text)) mode = fromSymbolic(text.replace(/[@+.]$/, '').slice(-9));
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
