import { ToolError, type Engine, type FileData, type Param } from '../../registry.ts';
import { equalBytes, newPasswordBytes } from './security-crypto.ts';
import {
  ALL_ALLOWED, algorithmFamily, algorithmLabel, describePermissions, isRestricted, openPdf, permissionsToP, writeEncrypted, writePlain,
  type Algorithm, type Opened, type Permissions,
} from './security-core.ts';
import { describeFile, inputPdf, pdfFile, stem } from './util.ts';

// Password protection for PDFs with the Standard Security Handler: add it, change it, remove it.
// Passwords never appear in any text or data these engines return.

const ALGORITHMS = ['aes-256', 'aes-128'] as const;

const algorithmParam: Param = {
  type: 'enum', values: ALGORITHMS, default: 'aes-256',
  description: 'Cipher to write; every string and stream is encrypted, metadata included. "aes-256" (the PDF 2.0 scheme, revision 6) is the strong choice and opens in current readers: its passwords are UTF-8, up to 127 bytes, prepared with SASLprep as PDF 2.0 requires (some readers, macOS PDFKit among them, decompose accented letters first and then reject such a password, so ASCII passwords are the most portable). "aes-128" (PDF 1.6, revision 4) is for older readers, derives its key with MD5 and limits passwords to 32 printable ASCII characters.',
};

const permissionParams: Record<string, Param> = {
  print: { type: 'enum', values: ['high', 'low', 'none'], default: 'high', description: 'Printing: "high" allows it, "low" allows only degraded (low-resolution) printing, "none" forbids it.', valueLabels: { high: 'Allowed', low: 'Low resolution only', none: 'Not allowed' } },
  copy: { type: 'boolean', default: true, description: 'Allow copying and extracting text and graphics.' },
  modify: { type: 'boolean', default: true, description: 'Allow changing the page contents.' },
  annotate: { type: 'boolean', default: true, description: 'Allow adding and changing comments and other annotations.' },
  fillForms: { type: 'boolean', default: true, description: 'Allow filling in existing form fields. Can only be false when "annotate" is false too.' },
  assemble: { type: 'boolean', default: true, description: 'Allow inserting, deleting and rotating pages. Can only be false when "modify" is false too.' },
};

const currentPasswordParam: Param = {
  type: 'string', default: '', secret: true,
  description: 'Only for an input that is already password-protected: its owner password, or its password to open. The existing protection is then replaced entirely.',
};

/**
 * The permissions asked for. Two of the flags only add to another: the standard lets a reader assemble pages
 * whenever modifying is allowed, and fill forms whenever annotating is allowed. Asking to forbid the lesser
 * one alone would produce a file that does not do what was asked, so it is refused.
 */
function permissionsOf(args: Record<string, unknown>): Permissions {
  const permissions: Permissions = {
    print: args.print as Permissions['print'],
    copy: args.copy as boolean, modify: args.modify as boolean, annotate: args.annotate as boolean,
    fillForms: args.fillForms as boolean, assemble: args.assemble as boolean,
  };
  if (!permissions.assemble && permissions.modify) throw new ToolError('"assemble": false has no effect while "modify" is true, because readers allow page assembly whenever modifying is allowed; set "modify" to false as well');
  if (!permissions.fillForms && permissions.annotate) throw new ToolError('"fillForms": false has no effect while "annotate" is true, because readers allow form filling whenever annotating is allowed; set "annotate" to false as well');
  return permissions;
}

/** Open the input for a tool that adds protection: a plain file, or an encrypted one with its current password. */
async function openForProtecting(file: FileData, currentPassword: string): Promise<Opened> {
  const opened = await openPdf(file, currentPassword || undefined, 'currentPassword');
  if (!opened.security && currentPassword) throw new ToolError(`${file.name} is not password-protected, so "currentPassword" does not apply; leave it out`);
  return opened;
}

interface Protection {
  algorithm: Algorithm;
  userPassword: string;
  ownerPassword: string;
  permissions: Permissions;
}

async function protect(file: FileData, opened: Opened, protection: Protection, suffix: string, notes: string[] = []) {
  const { algorithm, permissions } = protection;
  const family = algorithmFamily(algorithm);
  const user = newPasswordBytes(protection.userPassword, family, 'userPassword');
  const owner = newPasswordBytes(protection.ownerPassword, family, 'ownerPassword');
  const bytes = await writeEncrypted(opened.context, { algorithm, user, owner, p: permissionsToP(permissions) });
  const out = pdfFile(`${stem(file.name)}-${suffix}.pdf`, bytes);
  const samePassword = equalBytes(user, owner);
  const lines = [
    describeFile(out, opened.pages),
    algorithm === 'aes-256' ? 'Encrypted with AES-256, the strong current standard.' : 'Encrypted with AES-128, for older readers.',
    user.length === 0
      ? 'Opens without a password.'
      : samePassword
        ? 'A password is needed to open it; the same password is the owner password, so whoever opens it has full rights.'
        : 'A password is needed to open it; the owner password is separate.',
    `Permissions for someone who opens it without the owner password: ${describePermissions(permissions)}.`,
    ...(isRestricted(permissions) ? ['These restrictions are advisory: the file states them and cooperating readers honour them, but they are not enforced by the encryption.'] : []),
    ...notes,
  ];
  return {
    text: lines.join('\n'),
    data: {
      file: out.name, pages: opened.pages, bytes: out.bytes.length,
      algorithm: algorithmLabel(algorithm), openPassword: user.length > 0, separateOwnerPassword: !samePassword, permissions,
      ...(opened.security ? { replaced: { algorithm: opened.security.algorithm, authenticatedAs: opened.role } } : {}),
    },
    files: [out],
  };
}

const replacedNote = (opened: Opened): string[] =>
  opened.security ? [`The input was already encrypted (${opened.security.algorithm}); it was opened with the ${opened.role} password and its protection was replaced.`] : [];

export const pdfProtect: Engine = {
  id: 'pdf-protect',
  outputsFiles: true,
  params: {
    input: inputPdf,
    userPassword: { type: 'string', required: true, secret: true, description: 'Password needed to open the PDF.' },
    ownerPassword: { type: 'string', default: '', secret: true, description: 'Password that grants full rights. Leave empty to use the open password for both; it must differ from the open password when any permission is restricted.' },
    algorithm: algorithmParam,
    ...permissionParams,
    currentPassword: currentPasswordParam,
  },
  async run(args) {
    const file = args.input as FileData;
    const userPassword = args.userPassword as string;
    const ownerPassword = (args.ownerPassword as string) || userPassword;
    const permissions = permissionsOf(args);
    if (userPassword === '') throw new ToolError('"userPassword" is empty; give the password that should open the PDF (to restrict a PDF that opens without a password, use pdf-restrict)');
    if (isRestricted(permissions) && ownerPassword === userPassword) {
      throw new ToolError('Restricting permissions needs an "ownerPassword" different from "userPassword": a reader that is given a password matching the owner password grants full rights');
    }
    const opened = await openForProtecting(file, args.currentPassword as string);
    return protect(file, opened, { algorithm: args.algorithm as Algorithm, userPassword, ownerPassword, permissions }, 'protected', replacedNote(opened));
  },
};

export const pdfRestrict: Engine = {
  id: 'pdf-restrict',
  outputsFiles: true,
  params: {
    input: inputPdf,
    ownerPassword: { type: 'string', required: true, secret: true, description: 'Password that lifts the restrictions.' },
    // This tool only restricts, so it starts with copying and editing forbidden rather than with nothing restricted.
    ...permissionParams,
    copy: { ...permissionParams.copy!, default: false },
    modify: { ...permissionParams.modify!, default: false },
    algorithm: algorithmParam,
    currentPassword: currentPasswordParam,
  },
  async run(args) {
    const file = args.input as FileData;
    const ownerPassword = args.ownerPassword as string;
    const permissions = permissionsOf(args);
    if (ownerPassword === '') throw new ToolError('"ownerPassword" is empty; give the password that should lift the restrictions');
    if (!isRestricted(permissions)) {
      throw new ToolError('Nothing is restricted: untick (set to false) at least one of "copy", "modify", "annotate", "fillForms", "assemble", or set "print" to "low" or "none"');
    }
    const opened = await openForProtecting(file, args.currentPassword as string);
    return protect(file, opened, { algorithm: args.algorithm as Algorithm, userPassword: '', ownerPassword, permissions }, 'restricted', replacedNote(opened));
  },
};

export const pdfUnlock: Engine = {
  id: 'pdf-unlock',
  outputsFiles: true,
  params: {
    input: inputPdf,
    password: { type: 'string', required: true, secret: true, description: 'The owner password, or the password that opens the PDF. For a PDF that opens without a password but is restricted, this must be the owner password.' },
  },
  async run(args) {
    const file = args.input as FileData;
    const opened = await openPdf(file, (args.password as string) || undefined, 'password');
    if (!opened.security) throw new ToolError(`${file.name} is not password-protected; there is nothing to remove`);
    const out = pdfFile(`${stem(file.name)}-unlocked.pdf`, await writePlain(opened.context));
    return {
      text: [
        describeFile(out, opened.pages),
        `Removed ${opened.security.algorithm} encryption; the ${opened.role} password was given.`,
        `Permissions the file had stated: ${describePermissions(opened.security.permissions)}.`,
      ].join('\n'),
      data: {
        file: out.name, pages: opened.pages, bytes: out.bytes.length,
        removed: { algorithm: opened.security.algorithm, authenticatedAs: opened.role, permissions: opened.security.permissions },
      },
      files: [out],
    };
  },
};

export const pdfChangePassword: Engine = {
  id: 'pdf-change-password',
  outputsFiles: true,
  params: {
    input: inputPdf,
    currentPassword: { type: 'string', required: true, secret: true, description: 'The current owner password, or the current password to open. For a PDF that opens without a password but is restricted, this must be the owner password.' },
    userPassword: { type: 'string', default: '', secret: true, description: 'New password to open the PDF. Leave empty for a PDF that opens without a password (then "ownerPassword" is required).' },
    ownerPassword: { type: 'string', default: '', secret: true, description: 'New owner password. Leave empty to use the new open password for both.' },
    algorithm: algorithmParam,
  },
  async run(args) {
    const file = args.input as FileData;
    const userPassword = args.userPassword as string;
    const ownerPassword = (args.ownerPassword as string) || userPassword;
    if (ownerPassword === '') throw new ToolError('Give a new "userPassword", a new "ownerPassword", or both (to remove the passwords altogether, use pdf-unlock)');
    const opened = await openPdf(file, (args.currentPassword as string) || undefined, 'currentPassword');
    if (!opened.security) throw new ToolError(`${file.name} is not password-protected, so it has no password to change; use pdf-protect to add one`);
    const permissions = opened.security.permissions;
    const notes = [`The input (${opened.security.algorithm}) was opened with the ${opened.role} password; its permission flags were kept.`];
    if (isRestricted(permissions) && ownerPassword === userPassword) notes.push('Because the open password is also the owner password, readers grant full rights to whoever opens the file, whatever the flags say.');
    return protect(file, opened, { algorithm: args.algorithm as Algorithm, userPassword, ownerPassword, permissions: { ...ALL_ALLOWED, ...permissions } }, 'repassworded', notes);
  },
};
