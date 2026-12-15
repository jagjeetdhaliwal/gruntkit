// Kept apart from src/taxonomy.ts, which lists every page of the site: a tool's page asks only this of it, and so
// does not have to fetch that list to draw its form.

/**
 * Tools that are quick and take no files but are still too slow, or too costly, to
 * run on every keystroke (key generation, encryption with key stretching, PDF output).
 * The website gives them a Run button instead of running them as you type.
 */
export const HEAVY = new Set([
  'rsa-key-generator', 'ssh-key-generator', 'key-pair-generator', 'encrypt-text', 'decrypt-text',
  'text-to-pdf', 'markdown-to-pdf', 'html-to-pdf', 'code-to-image', 'jwt-generator',
  'rsa-encrypt', 'pgp-encrypt', 'pgp-verify', 'pgp-key-generator', 'argon2-hash', 'scrypt-hash', 'pbkdf2-hash', 'htpasswd-generator', 'csr-generator', 'self-signed-cert',
  'grammar-checker', 'translator-offline', 'ip-geolocation-offline',
]);
