import { defineTool, type Tool } from '../registry.ts';
import { caesar, substitution, vigenere, xorCipher } from '../engines/ciphers/classic.ts';
import { emailHeaders } from '../engines/ciphers/email-headers.ts';
import { enigma } from '../engines/ciphers/enigma.ts';
import { homoglyphDetector } from '../engines/ciphers/homoglyph.ts';
import { cipherIdentifier } from '../engines/ciphers/identify.ts';
import { otpauthQr } from '../engines/ciphers/otpauth.ts';
import { pgpEncrypt, pgpKeyGen, pgpSignVerify } from '../engines/ciphers/pgp.ts';
import { rsaTool } from '../engines/ciphers/rsa.ts';
import { shamir } from '../engines/ciphers/shamir.ts';
import { steganography } from '../engines/ciphers/stego.ts';
import { checksumList } from '../engines/ciphers/sums.ts';

export const ciphersTools: Tool[] = [
  // Classical ciphers and puzzles
  defineTool(caesar, { id: 'caesar-cipher', name: 'Caesar Cipher', category: 'security',
    description: 'Shift each letter of a text a set number of places along the alphabet to encode or decode it, or list all 25 shifts to break a message whose shift is unknown.',
    keywords: ['caesar shift', 'shift cipher', 'rot', 'decoder', 'puzzle', 'geocaching', 'brute force'] }),
  defineTool(vigenere, { id: 'vigenere-cipher', name: 'Vigenère Cipher', category: 'security',
    description: 'Encode or decode text with a key word using the Vigenère cipher, or its autokey, Beaufort and variant Beaufort forms. Case and punctuation are kept.',
    keywords: ['vigenere', 'polyalphabetic', 'key word cipher', 'autokey', 'beaufort', 'puzzle', 'ctf'] }),
  defineTool(substitution, { id: 'atbash-cipher', name: 'Atbash, ROT47 and Substitution Cipher', category: 'security',
    description: 'Encode or decode text with Atbash (A becomes Z), ROT47 (every printable ASCII character) or a substitution alphabet from 26 letters or a key word.',
    keywords: ['atbash', 'rot47', 'substitution cipher', 'keyword cipher', 'mirror alphabet', 'cryptogram', 'puzzle'] }),
  defineTool(xorCipher, { id: 'xor-cipher', name: 'XOR Cipher', category: 'security',
    description: 'XOR text, hex or Base64 with a repeating key and show the result as hex, Base64 or text, or try all 256 single-byte keys and rank the results that read most like English.',
    keywords: ['xor', 'xor decrypt', 'single byte xor', 'repeating key xor', 'ctf', 'cryptopals', 'brute force'] }),
  defineTool(cipherIdentifier, { id: 'cipher-identifier', name: 'Cipher Identifier', category: 'security',
    description: 'Guess which cipher or encoding a text uses (Caesar, Atbash, Vigenère with its key, substitution, Base64, hex, binary, Morse and more) from its letter statistics, and try to decode it.',
    keywords: ['identify cipher', 'what cipher', 'cipher detector', 'index of coincidence', 'frequency analysis', 'ctf', 'decode unknown'] }),
  defineTool(enigma, { id: 'enigma-machine', name: 'Enigma Machine Simulator', category: 'security',
    description: 'Encipher and decipher messages like the Enigma I, M3 and four-rotor M4: choose rotors, reflector, ring settings, start positions and plugboard. The middle rotor double-steps as on the real machine.',
    keywords: ['enigma', 'enigma simulator', 'wwii cipher', 'bletchley park', 'rotor machine', 'kriegsmarine', 'm4'] }),

  // Keys, shares and hidden data
  defineTool(rsaTool, { id: 'rsa-encrypt', name: 'RSA Encrypt, Decrypt, Sign and Verify', category: 'security',
    description: 'Encrypt a short message with an RSA public key (OAEP) and decrypt it with the private key, or sign text and verify signatures with PKCS #1 v1.5 or PSS. Keys are PEM.',
    keywords: ['rsa', 'rsa encryption', 'oaep', 'rsa signature', 'public key encryption', 'pem', 'verify signature'] }),
  defineTool(pgpEncrypt, { id: 'pgp-encrypt', name: 'PGP Encrypt and Decrypt', category: 'security',
    description: 'Encrypt a message to someone\'s OpenPGP public key or with a password, or decrypt one with your private key, compatible with GnuPG. Uses OpenPGP.js (LGPL-3.0).',
    keywords: ['pgp', 'gpg', 'openpgp', 'pgp encrypt', 'pgp decrypt', 'gnupg', 'encrypt email', 'public key encryption'] }),
  defineTool(pgpSignVerify, { id: 'pgp-verify', name: 'PGP Sign and Verify', category: 'security',
    description: 'Check a PGP signature (clear-signed, detached or inside a message) against the signer\'s public key, or sign text with your private key. Uses OpenPGP.js (LGPL-3.0).',
    keywords: ['pgp signature', 'gpg verify', 'verify signature', 'clearsign', 'detached signature', 'pgp sign', 'openpgp'] }),
  defineTool(pgpKeyGen, { id: 'pgp-key-generator', name: 'PGP Key Generator', category: 'security',
    description: 'Make an OpenPGP key pair for GnuPG, email and Git signing: Curve25519 or RSA, with a passphrase and a revocation certificate. Uses OpenPGP.js (LGPL-3.0).',
    keywords: ['pgp key', 'gpg key', 'generate pgp key', 'openpgp key pair', 'gpg --gen-key', 'public key', 'revocation certificate'] }),
  defineTool(shamir, { id: 'shamir-secret-sharing', name: 'Shamir Secret Sharing', category: 'security',
    description: 'Split a secret, such as a recovery phrase or key, into shares so that any chosen number of them (3 of 5, say) recover it and fewer reveal nothing; or combine shares to get it back.',
    keywords: ['shamir', 'secret sharing', 'sss', 'split secret', 'threshold', 'key backup', 'seed phrase backup'] }),
  defineTool(steganography, { id: 'steganography', name: 'Steganography: Hide Text in an Image', category: 'security',
    description: 'Hide a text message in the lowest bits of a picture\'s pixels and save it as a PNG that looks unchanged, or read a message hidden this way back out.',
    keywords: ['steganography', 'hide message in image', 'lsb', 'hidden text', 'secret message', 'ctf', 'stego'] }),
  defineTool(otpauthQr, { id: 'otpauth-qr', name: '2FA QR Code Generator (otpauth)', category: 'security',
    description: 'Turn a two-factor secret key into the otpauth:// QR code that authenticator apps scan, to move TOTP or HOTP codes to a new phone or app.',
    keywords: ['2fa qr', 'totp qr', 'otpauth', 'google authenticator', 'authenticator migration', 'mfa', 'key uri'] }),
  defineTool(checksumList, { id: 'sha256sums', name: 'SHA256SUMS Create and Verify', category: 'security',
    description: 'Write a SHA256SUMS (or SHA512SUMS, MD5SUMS) list for a set of files, or check downloaded files against a published list and see which match, fail or are missing.',
    keywords: ['sha256sums', 'sha256sum -c', 'checksum file', 'verify release', 'md5sums', 'integrity check', 'shasum'] }),

  // Phishing checks
  defineTool(emailHeaders, { id: 'email-header-analyzer', name: 'Email Header Analyser', category: 'security',
    description: 'Paste an email\'s headers to see the servers it passed through with the delay at each hop, the SPF, DKIM and DMARC results, and warning signs such as a mismatched Reply-To.',
    keywords: ['email headers', 'message header analyzer', 'received headers', 'spf dkim dmarc', 'phishing check', 'email trace', 'mxtoolbox'] }),
  defineTool(homoglyphDetector, { id: 'homoglyph-detector', name: 'Look-alike Domain (Homoglyph) Detector', category: 'security',
    description: 'Check domains, links and email addresses for look-alike characters, such as a Cyrillic "а" in pаypal.com: shows each odd character, the Punycode form and which known site it imitates.',
    keywords: ['homoglyph', 'idn homograph', 'spoof url', 'punycode phishing', 'lookalike domain', 'confusable characters', 'typosquatting'] }),
];
