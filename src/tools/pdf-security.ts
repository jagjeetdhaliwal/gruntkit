import { defineTool, type Tool } from '../registry.ts';
import { pdfChangePassword, pdfProtect, pdfRestrict, pdfUnlock } from '../engines/pdf/security.ts';
import { pdfDigitalSign, pdfVerifySignature } from '../engines/pdf/signature.ts';

// Intros stay short and plain; cipher and password details live in the "algorithm" option's description.
const ADVISORY = 'Restrictions are advisory: cooperating readers honour them, but they are not enforced by the encryption.';
const REWRITE = 'Rewriting the file invalidates any digital signatures in it; passwords never appear in the result.';
const NO_CRACKING = 'Your password is checked against the file; nothing is guessed or bypassed.';
const TRUST = 'A "valid, trusted" mark in Adobe Acrobat needs a certificate from a trusted provider (Adobe Approved Trust List, AATL, or the EU Trusted List).';
const READS = 'Reads RC4 and AES password encryption (revisions 2 to 6), not certificate-based encryption.';

export const pdfSecurityTools: Tool[] = [
  defineTool(pdfProtect, { id: 'pdf-protect', name: 'Password-Protect PDF', category: 'pdf',
    description: `Lock a PDF so it needs a password to open (AES-256 by default); you can also stop printing, copying or editing, with a separate owner password that lifts those limits. ${ADVISORY} A PDF that is already locked needs its current password, and its protection is then replaced. ${REWRITE}`,
    keywords: ['encrypt', 'password', 'lock', 'secure', 'aes', 'owner password', 'user password'] }),
  defineTool(pdfRestrict, { id: 'pdf-restrict', name: 'Restrict PDF Permissions', category: 'pdf',
    description: `Stop people printing, copying or editing a PDF that still opens without a password: choose what readers may not do and set an owner password that lifts the limits. ${ADVISORY} A PDF that is already locked needs its current password, and its protection is then replaced. ${REWRITE}`,
    keywords: ['permissions', 'no print', 'no copy', 'owner password', 'encrypt', 'restrictions', 'lock'] }),
  defineTool(pdfUnlock, { id: 'pdf-unlock', name: 'Remove PDF Password', category: 'pdf',
    description: `Remove the password from a PDF when you know it, and get back a PDF that opens freely, with a note of the protection it had. ${NO_CRACKING} The owner password always works; the password to open works too, except on a file that opens freely and is only restricted. ${READS} ${REWRITE}`,
    keywords: ['decrypt', 'remove password', 'unprotect', 'remove restrictions', 'unsecure'] }),
  defineTool(pdfChangePassword, { id: 'pdf-change-password', name: 'Change PDF Password', category: 'pdf',
    description: `Give a locked PDF a new password to open, a new owner password, or both, keeping its print and copy limits. ${NO_CRACKING} The file is re-encrypted with the chosen cipher (AES-256 by default), whatever it used before. ${READS} ${REWRITE}`,
    keywords: ['password', 'rekey', 're-encrypt', 'owner password', 'user password', 'upgrade encryption'] }),
  defineTool(pdfDigitalSign, { id: 'pdf-digital-sign', name: 'Digitally Sign a PDF', category: 'pdf',
    description: `Add a certificate-based digital signature to a PDF (PAdES-style: ETSI.CAdES.detached by default, or adbe.pkcs7.detached) using your .p12 or .pfx certificate and its password, with optional reason, location and contact details and an optional visible signature box (page, position, text, picture); invisible by default. The signature is appended as an incremental update covering the whole file, so the original bytes and earlier signatures are kept. Without a certificate, "selfSigned" makes a new key pair and a self-signed certificate for a name you give, on this device: PDF readers then show the signer's identity as unknown or not verified, because a self-signed certificate proves only that the file has not changed since signing, not who signed it; it is not a trusted or legal certification. ${TRUST} No timestamp authority is contacted and no revocation data (LTV) is embedded, so the signing time is the device clock. RSA and ECDSA (P-256, P-384, P-521) keys are supported; encrypted PDFs are rejected. The certificate password is never included in the output.`,
    keywords: ['digital signature', 'certificate', 'pades', 'cades', 'pkcs7', 'p12', 'pfx', 'esign', 'self-signed', 'sign with certificate'] }),
  defineTool(pdfVerifySignature, { id: 'pdf-verify-signature', name: 'Verify PDF Signatures', category: 'pdf',
    description: `List and check the digital signatures in a PDF: for each, the signer's name, certificate subject and issuer, validity dates, whether the certificate is self-signed, the signing time claimed, whether the signed byte ranges cover the whole file or the file was changed after signing, whether the content digest matches and whether the signature is cryptographically valid for the certificate's key; RFC 3161 document timestamps and embedded timestamp tokens are read too. It reports integrity (intact; changed after signing, when the signature is valid but does not cover the whole file; or changed) and the identity the certificate states; trust chains and revocation are not checked, because that needs trust lists (AATL, EU Trusted List) and the network, so identity is "not checked against trusted lists". ${TRUST}`,
    keywords: ['check signature', 'validate signature', 'signed pdf', 'pades', 'certificate', 'tampered', 'integrity', 'who signed'] }),
];
