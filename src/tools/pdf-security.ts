import { defineTool, type Tool } from '../registry.ts';
import { pdfChangePassword, pdfProtect, pdfRestrict, pdfUnlock } from '../engines/pdf/security.ts';

const WRITES = 'Writes the PDF Standard Security Handler with AES-256 (revision 6, the PDF 2.0 scheme; default) or AES-128 (revision 4, for old readers); every string and stream is encrypted, including metadata. AES-256 passwords are UTF-8 (up to 127 bytes, prepared with SASLprep as PDF 2.0 requires; some readers, macOS PDFKit among them, decompose accented letters first and then reject such a password, so ASCII passwords are the most portable); AES-128 passwords are printable ASCII, up to 32 characters.';
const ADVISORY = 'Permission flags are advisory: the file states them and cooperating readers honour them, but anyone who can open the file holds the decryption key, so they do not stop software that ignores them.';
const REWRITE = 'The file is rewritten, which invalidates any digital signatures in it. Passwords are never included in the output text.';
const NO_CRACKING = 'The password you give is checked against the file; no password is guessed, searched for or bypassed.';
const READS = 'Reads RC4 40-bit and 128-bit, AES-128 and AES-256 password encryption (revisions 2 to 6); certificate-based encryption is rejected.';

export const pdfSecurityTools: Tool[] = [
  defineTool(pdfProtect, { id: 'pdf-protect', name: 'Password-Protect PDF', category: 'pdf',
    description: `Encrypt a PDF so that it needs a password to open, optionally with a separate owner password and restricted permissions (printing, copying, modifying, annotating, form filling, page assembly), and return the encrypted PDF. ${WRITES} ${ADVISORY} An input that is already encrypted is rejected unless "currentPassword" is given, in which case its protection is replaced. ${REWRITE}`,
    keywords: ['encrypt', 'password', 'lock', 'secure', 'aes', 'owner password', 'user password'] }),
  defineTool(pdfRestrict, { id: 'pdf-restrict', name: 'Restrict PDF Permissions', category: 'pdf',
    description: `Set permission flags on a PDF that still opens without a password: forbid or limit printing, copying, modifying, annotating, form filling or page assembly, with an owner password that lifts the restrictions; returns the encrypted PDF. ${ADVISORY} ${WRITES} An input that is already encrypted is rejected unless "currentPassword" is given, in which case its protection is replaced. ${REWRITE}`,
    keywords: ['permissions', 'no print', 'no copy', 'owner password', 'encrypt', 'restrictions', 'lock'] }),
  defineTool(pdfUnlock, { id: 'pdf-unlock', name: 'Remove PDF Password', category: 'pdf',
    description: `Remove password protection from a PDF when you supply its password, and return the decrypted PDF with the algorithm and permissions it had. ${NO_CRACKING} The owner password always works; the password to open works too, but a file that opens without a password and is only restricted needs its owner password. ${READS} An input that is not encrypted is rejected. ${REWRITE}`,
    keywords: ['decrypt', 'remove password', 'unprotect', 'remove restrictions', 'unsecure'] }),
  defineTool(pdfChangePassword, { id: 'pdf-change-password', name: 'Change PDF Password', category: 'pdf',
    description: `Replace the passwords of an encrypted PDF: decrypts it with the current password and re-encrypts it with a new password to open, a new owner password, or both, keeping its permission flags; returns the re-encrypted PDF. ${NO_CRACKING} The file is always re-encrypted with the chosen algorithm (AES-256 by default), whatever it used before. ${READS} An input that is not encrypted is rejected. ${REWRITE}`,
    keywords: ['password', 'rekey', 're-encrypt', 'owner password', 'user password', 'upgrade encryption'] }),
];
