import { steganography } from '../engines/ciphers/stego.ts';
import { addFixture, fixtures } from './fixtures.ts';
import { ADA_FINGERPRINT, ADA_PRIVATE, ADA_PUBLIC, GPG_CLEARSIGNED, GPG_DETACHED, GPG_MESSAGE, GPG_SYMMETRIC } from './pgp-keys.ts';
import { RSA_512_PUBLIC, RSA_CIPHERTEXT, RSA_NOT_A_KEY, RSA_PRIVATE, RSA_PUBLIC, RSA_SIGNATURE } from './rsa-keys.ts';
import type { Examples } from './types.ts';

// Cipher vectors come from the classic textbook examples (ATTACKATDAWN with LEMON,
// QUEENLY autokey, Cryptopals set 1 challenges 3 and 5) and Enigma rotor-wiring
// checks used by working machine owners (AAAAA -> BDZGO; with rings BBB -> EWTYX).
// Checksums were checked with shasum and md5; RSA against Node's crypto module.

addFixture('stego-png', async (platform) => {
  const result = await steganography.run({ input: await fixtures.png!(platform), mode: 'hide', message: 'meet at dawn' }, platform);
  return result.files![0]!;
});

const TALE_LEMON = 'Tx iof elq prdx at gtqqg, ve amg gsi icedx at gtqqg, ve amg gsi mur zj iwfosy, wg hee hup ess bq jacytwtbrdw, uh jlw fvr ptaqu zj nsytir, wg hee hup ibcps sr wanvqrhwmfm, ve amg gsi esndsz cs wmsvg, tx iof elq grlwab bq hmfxyieg.';

const HEADERS = `Delivered-To: ada@example.com
Received: by 2002:a05:7300:1234 with SMTP id abc;
        Tue, 2 Apr 2024 10:00:09 -0700 (PDT)
Received: from mail.sender.example (mail.sender.example. [203.0.113.5])
        by mx.google.com with ESMTPS id x1;
        Tue, 2 Apr 2024 10:00:05 -0700 (PDT)
Received: from [10.0.0.4] (unknown [10.0.0.4])
	by mail.sender.example (Postfix) with ESMTPSA id 99;
	Tue, 2 Apr 2024 16:59:58 +0000
Authentication-Results: mx.google.com;
       dkim=pass header.i=@sender.example header.s=s1;
       spf=pass (google.com: domain of bob@sender.example designates 203.0.113.5 as permitted sender) smtp.mailfrom=bob@sender.example;
       dmarc=pass (p=REJECT) header.from=sender.example
DKIM-Signature: v=1; a=rsa-sha256; d=sender.example; s=s1; h=from:to; bh=abc; b=def
Return-Path: <bob@sender.example>
From: "Bob" <bob@sender.example>
Reply-To: <payments@other.example>
To: ada@example.com
Subject: =?UTF-8?B?SW52b2ljZSDinIU=?=
Message-ID: <123@sender.example>
Date: Tue, 2 Apr 2024 16:59:57 +0000`;

const SPOOFED = `Received: from mailer.bulk.example ([198.51.100.7])
        by mx.example.net with SMTP; Mon, 1 Jul 2024 09:00:00 +0000
Authentication-Results: mx.example.net; spf=softfail smtp.mailfrom=bulk.example; dkim=none; dmarc=fail header.from=bank.example
From: "security@bank.example" <alerts@bulk.example>
Subject: Verify your account`;

export const ciphersExamples: Examples = {
  'caesar-cipher': [
    { args: { input: 'Hello, World' }, expect: { text: 'Khoor, Zruog' } },
    { title: 'decode', args: { input: 'Khoor, Zruog', direction: 'decode' }, expect: { text: 'Hello, World' } },
    { title: 'every shift, when it is unknown', args: { input: 'Wkh', direction: 'all' }, expect: { contains: [' 3: The', '13: Jxu', '25: Xli'] } },
  ],
  'vigenere-cipher': [
    { args: { input: 'ATTACKATDAWN', key: 'LEMON' }, expect: { text: 'LXFOPVEFRNHR' }, source: 'the standard textbook example' },
    { title: 'decode, keeping case and punctuation', args: { input: 'Lxfopv ef rnhr!', key: 'lemon', direction: 'decode' }, expect: { text: 'Attack at dawn!' } },
    { title: 'autokey', args: { input: 'ATTACKATDAWN', key: 'QUEENLY', variant: 'autokey' }, expect: { text: 'QNXEPVYTWTWP' }, source: 'the standard autokey example' },
    { title: 'Beaufort', args: { input: 'ATTACKATDAWN', key: 'LEMON', variant: 'beaufort' }, expect: { text: 'LLTOLBETLNPR' } },
    { title: 'a key with no letters', args: { input: 'abc', key: '123' }, expect: { error: 'at least one letter' } },
  ],
  'atbash-cipher': [
    { args: { input: 'Hello' }, expect: { text: 'Svool' } },
    { title: 'ROT47', args: { input: 'Hello World', cipher: 'rot47' }, expect: { text: 'w6==@ (@C=5' } },
    { title: 'a key-word substitution', args: { input: 'Flee at once. We are discovered!', cipher: 'substitution', key: 'zebras' }, expect: { text: 'Siaa zq lkba. Va zoa rfpbluaoar!', data: { alphabet: { cipher: 'ZEBRASCDFGHIJKLMNOPQTUVWXY' } } } },
    { title: 'decode the same', args: { input: 'SIAA ZQ LKBA. VA ZOA RFPBLUAOAR!', cipher: 'substitution', key: 'zebras', direction: 'decode' }, expect: { text: 'FLEE AT ONCE. WE ARE DISCOVERED!' } },
  ],
  'xor-cipher': [
    {
      title: 'repeating-key XOR',
      args: { input: "Burning 'em, if you ain't quick and nimble\nI go crazy when I hear a cymbal", key: 'ICE' },
      expect: { text: '0b3637272a2b2e63622c2e69692a23693a2a3c6324202d623d63343c2a26226324272765272a282b2f20430a652e2c652a3124333a653e2b2027630c692b20283165286326302e27282f' },
      source: 'Cryptopals set 1, challenge 5',
    },
    {
      title: 'crack a single-byte key',
      args: { input: '1b37373331363f78151b7f2b783431333d78397828372d363c78373e783a393b3736', inputFormat: 'hex', mode: 'crack' },
      expect: { contains: ["key 0x58 ('X')  score 6.32: Cooking MC's like a pound of bacon"] },
      source: 'Cryptopals set 1, challenge 3',
    },
    { title: 'back to text with a hex key', args: { input: '1f001f', inputFormat: 'hex', key: '7e', keyFormat: 'hex', outputFormat: 'text' }, expect: { text: 'a~a' } },
  ],
  'cipher-identifier': [
    {
      title: 'a Caesar shift',
      args: { input: 'Wkh txlfn eurzq ira mxpsv ryhu wkh odcb grj. Wklv lv d whvw phvvdjh wr vhh li wkh lghqwlilhu fdq ilqg wkh vkliw.' },
      expect: { contains: ['1. Caesar cipher, shift 3 (90%)', '-> The quick brown fox jumps over the lazy dog.'] },
    },
    { title: 'a Vigenère key is found', args: { input: TALE_LEMON }, expect: { contains: ['Vigenère cipher, key length 5', 'the likeliest key is LEMON', '-> It was the best of times'] } },
    { title: 'Atbash', args: { input: 'Gsv jfrxp yildm ulc qfnkh levi gsv ozab wlt. Gsrh rh z gvhg nvhhztv gl hvv ru gsv rwvmgrurvi xzm urmw rg.' }, expect: { contains: ['1. Atbash (90%)'] } },
    { title: 'Base64', args: { input: 'SGVsbG8gV29ybGQsIHRoaXMgaXMgYmFzZTY0IQ==' }, expect: { contains: ['1. Base64 (90%)', '-> Hello World, this is base64!'] } },
    { title: 'hex', args: { input: '48656c6c6f2c20776f726c6421' }, expect: { contains: ['Hexadecimal', '-> Hello, world!'] } },    { title: 'Morse code', args: { input: '.... . .-.. .-.. --- / .-- --- .-. .-.. -..' }, expect: { contains: ['1. Morse code (95%)', '-> HELLO WORLD'] }, source: 'ITU-R M.1677-1' },
  ],
  'enigma-machine': [
    { args: { input: 'AAAAA' }, expect: { text: 'BDZGO', data: { finalPositions: 'AAF' } } },
    { title: 'ring settings BBB', args: { input: 'AAAAA', rings: 'BBB' }, expect: { text: 'EWTYX' } },
    { title: 'the middle rotor double-steps', args: { input: 'AAA', positions: 'ADU' }, expect: { data: { finalPositions: 'BFX' } } },
    {
      title: 'an M4 with Beta at A and B-thin works like an M3 with reflector B',
      args: { input: 'HELLO WORLD', model: 'M4', rotors: 'Beta II IV I', reflector: 'B-thin', rings: 'ABCD', positions: 'AXYZ', plugboard: 'AQ BW' },
      expect: { text: 'BJYVW AXSGG' },
    },
    { title: 'the same message on the M3', args: { input: 'BJYVW AXSGG', model: 'M3', rotors: 'II IV I', rings: 'BCD', positions: 'XYZ', plugboard: 'AQ BW', grouping: false }, expect: { text: 'HELLOWORLD' } },
  ],
  'rsa-encrypt': [
    { title: 'decrypt (RSA-OAEP, SHA-256)', args: { action: 'decrypt', input: RSA_CIPHERTEXT, key: RSA_PRIVATE }, expect: { text: 'Meet at noon' }, source: 'ciphertext from Node crypto.publicEncrypt' },
    { title: 'sign (PKCS #1 v1.5 is deterministic)', args: { action: 'sign', input: 'hello', key: RSA_PRIVATE }, expect: { text: RSA_SIGNATURE }, source: 'Node crypto.createSign' },
    { title: 'verify', args: { action: 'verify', input: 'hello', key: RSA_PUBLIC, signature: RSA_SIGNATURE }, expect: { data: { valid: true } } },
    { title: 'a changed message fails', args: { action: 'verify', input: 'hullo', key: RSA_PUBLIC, signature: RSA_SIGNATURE }, expect: { data: { valid: false } } },
    { title: 'encrypt (randomised, so only its shape is fixed)', args: { action: 'encrypt', input: 'hi', key: RSA_PUBLIC }, expect: { matches: '^[A-Za-z0-9+/]{342}==$', data: { keyBits: 2048, bytes: 256 } } },
    { title: 'signing needs the private key', args: { action: 'sign', input: 'hi', key: RSA_PUBLIC }, expect: { error: 'you need the private key' } },
    { title: 'a key too short for the padding and hash', args: { action: 'encrypt', input: 'hi', key: RSA_512_PUBLIC, hash: 'SHA-512' }, expect: { error: 'A 512-bit RSA key is too short for RSA-OAEP with SHA-512, which needs a key of at least 1033 bits; use a longer key or a shorter hash' } },
    { title: 'a PUBLIC KEY block that does not hold an RSA key', args: { action: 'encrypt', input: 'hi', key: RSA_NOT_A_KEY }, expect: { error: 'The RSA key could not be used to encrypt: the key inside it is not an RSA public key (a SEQUENCE of two INTEGERs: the modulus and the public exponent)' } },
  ],
  'pgp-encrypt': [
    { title: 'decrypt a message GnuPG encrypted to the key', args: { action: 'decrypt', input: GPG_MESSAGE, privateKey: ADA_PRIVATE, passphrase: 'correct horse' }, expect: { text: 'Meet at noon.' }, source: 'gpg --encrypt' },
    { title: 'decrypt a password-protected message', args: { action: 'decrypt', input: GPG_SYMMETRIC, password: 'open sesame' }, expect: { text: 'Password only.' }, source: 'gpg --symmetric' },
    {
      title: 'encrypt to a public key (random each time), then decrypt it again',
      args: { input: 'Meet at noon.', publicKey: ADA_PUBLIC },
      expect: { matches: '^-----BEGIN PGP MESSAGE-----\\n', data: { recipients: [{ userId: 'Ada Example <ada@example.com>', fingerprint: ADA_FINGERPRINT }], password: false, signed: false } },
      then: { args: { action: 'decrypt', privateKey: ADA_PRIVATE, passphrase: 'correct horse' }, into: 'input', expect: { text: 'Meet at noon.' } },
    },
    {
      title: 'encrypt and sign, then decrypt and check the signature',
      args: { input: 'Signed and sealed.', publicKey: ADA_PUBLIC, privateKey: ADA_PRIVATE, passphrase: 'correct horse' },
      expect: { data: { signed: true } },
      then: { args: { action: 'decrypt', privateKey: ADA_PRIVATE, passphrase: 'correct horse', publicKey: ADA_PUBLIC }, into: 'input', expect: { text: `Signed and sealed.\n\nSignature: good, by Ada Example <ada@example.com> (${ADA_FINGERPRINT})`, data: { signedBy: ['93DABBEDB5B89F25'], signatures: [{ valid: true, userId: 'Ada Example <ada@example.com>' }] } } },
    },
    {
      title: 'encrypt with a password, then decrypt',
      args: { input: 'Under the mat.', password: 'tulip' },
      expect: { data: { password: true, recipients: [] } },
      then: { args: { action: 'decrypt', password: 'tulip' }, into: 'input', expect: { text: 'Under the mat.' } },
    },
    { title: 'the wrong password', args: { action: 'decrypt', input: GPG_SYMMETRIC, password: 'open sesame!' }, expect: { error: 'could not be decrypted' } },
    { title: 'the wrong passphrase', args: { action: 'decrypt', input: GPG_MESSAGE, privateKey: ADA_PRIVATE, passphrase: 'wrong' }, expect: { error: 'The passphrase does not unlock this private key' } },
    { title: 'decrypting needs the private key, not the public one', args: { action: 'decrypt', input: GPG_MESSAGE, privateKey: ADA_PUBLIC }, expect: { error: 'This is a public key' } },
  ],
  'pgp-verify': [
    {
      title: 'a clear-signed message from GnuPG',
      args: { input: GPG_CLEARSIGNED, publicKey: ADA_PUBLIC },
      expect: { text: `Good signature from Ada Example <ada@example.com>\nKey fingerprint: ${ADA_FINGERPRINT} (key ID 93DABBEDB5B89F25)\nMade: 2026-01-03 00:00:00 UTC`, data: { valid: true, signedText: 'I agree to the terms.' } },
      source: 'gpg --clearsign; gpg --verify agrees',
    },
    {
      title: 'a downloaded file with its detached signature',
      args: { file: { fixture: 'bin' }, signature: GPG_DETACHED, publicKey: ADA_PUBLIC },
      expect: { contains: ['Good signature from Ada Example <ada@example.com>'], data: { valid: true, file: 'data.bin', signatures: [{ keyId: '93DABBEDB5B89F25', created: '2026-01-03 00:00:00 UTC' }] } },
      source: 'gpg --detach-sign data.bin; gpg --verify agrees',
    },
    { title: 'a changed text fails', args: { input: GPG_CLEARSIGNED.replace('agree', 'refuse'), publicKey: ADA_PUBLIC }, expect: { contains: ['BAD signature: the signature does not match the text'], data: { valid: false } } },
    { title: 'the wrong file for a detached signature', args: { file: { fixture: 'txt' }, signature: GPG_DETACHED, publicKey: ADA_PUBLIC }, expect: { contains: ['BAD signature: the signature does not match the file notes.txt'], data: { valid: false } } },
    {
      title: 'sign (each signature carries a random salt), then verify it',
      args: { action: 'sign', input: 'I agree to the terms.', privateKey: ADA_PRIVATE, passphrase: 'correct horse' },
      expect: { matches: '^-----BEGIN PGP SIGNED MESSAGE-----\\nHash: SHA512\\n\\nI agree to the terms\\.\\n-----BEGIN PGP SIGNATURE-----\\n', data: { signer: { fingerprint: ADA_FINGERPRINT } } },
      then: { args: { publicKey: ADA_PUBLIC }, into: 'input', expect: { contains: ['Good signature from Ada Example <ada@example.com>'], data: { valid: true } } },
    },
    {
      title: 'a detached signature, checked against the text',
      args: { action: 'sign', input: 'release-2.0.tar.gz', format: 'detached', privateKey: ADA_PRIVATE, passphrase: 'correct horse' },
      expect: { matches: '^-----BEGIN PGP SIGNATURE-----\\n' },
      then: { args: { input: 'release-2.0.tar.gz', publicKey: ADA_PUBLIC }, into: 'signature', expect: { data: { valid: true } } },
    },
    { title: 'signing needs the passphrase', args: { action: 'sign', input: 'hi', privateKey: ADA_PRIVATE }, expect: { error: 'This private key is protected' } },
  ],
  'pgp-key-generator': [
    {
      title: 'a Curve25519 key (random, so only its form is fixed)',
      args: { name: 'Grace Hopper', email: 'grace@example.com', passphrase: 'cobol 1959' },
      expect: {
        matches: '^User ID: Grace Hopper <grace@example\\.com>\\nFingerprint: ([0-9A-F]{4} ){4}[0-9A-F]{4}  ([0-9A-F]{4} ){4}[0-9A-F]{4}\\nAlgorithm: EdDSA \\(Ed25519\\) with a Curve25519 \\(ECDH\\) encryption subkey\\nExpires: never\\nPrivate key: protected by the passphrase\\n\\n-----BEGIN PGP PUBLIC KEY BLOCK-----',
        contains: ['-----BEGIN PGP PRIVATE KEY BLOCK-----', '-----BEGIN PGP PUBLIC KEY BLOCK-----\nComment: This is a revocation certificate'],
        data: { userId: 'Grace Hopper <grace@example.com>', protected: true },
      },
    },
    { title: 'an email address only, expiring in a year', args: { email: 'ops@example.com', expires: 365 }, expect: { contains: ['User ID: <ops@example.com>', 'Private key: NOT protected by a passphrase'], matches: 'Expires: \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d:\\d\\d UTC' } },
    { title: 'a name or email is needed', args: {}, expect: { error: 'Give a name or an email address' } },
    { title: 'not an email address', args: { email: 'grace at example' }, expect: { error: 'does not look like an email address' } },
  ],
  'shamir-secret-sharing': [
    {
      title: 'split (new random shares each time)',
      args: { input: 'correct horse' },
      expect: { matches: '^1-[0-9a-f]{26}\\n2-[0-9a-f]{26}\\n3-[0-9a-f]{26}\\n4-[0-9a-f]{26}\\n5-[0-9a-f]{26}\\n\\nAny 3 of these 5 shares recover the secret; 2 or fewer reveal nothing about it\\.$', data: { seeded: false } },
    },
    { title: 'any three shares recover it', args: { mode: 'combine', input: '1-f36212ecc1718559024720968e\n3-2082758aa3eb0def8a5b197d57\n5-c37c763fc1905125625410b377' }, expect: { text: 'correct horse' } },
    { title: 'a different three', args: { mode: 'combine', input: '4-537116a16582a05c087c42569c\n2-b08f151407f9fc96e0734b98bc\n3-2082758aa3eb0def8a5b197d57' }, expect: { text: 'correct horse' } },
    { title: 'two are not enough', args: { mode: 'combine', input: '2-b08f151407f9fc96e0734b98bc\n4-537116a16582a05c087c42569c' }, expect: { error: 'too few shares' } },
    { title: 'a hex key, 2 of 3', args: { mode: 'combine', secretFormat: 'hex', input: '3-4c7103c96614d8707b8da8b615c8dbf3\n1-cd313d655a6a0c83d9955d497227fdfb' }, expect: { text: '00112233445566778899aabbccddeeff' } },
  ],
  steganography: [
    { title: 'hide', args: { input: { fixture: 'png' }, message: 'meet at dawn' }, expect: { contains: ['Hid 12 bytes in sample-hidden.png (64 x 48, room for 1144)'], files: { count: 1, type: 'image/png', image: { width: 64, height: 48 } } } },
    { title: 'reveal', args: { input: { fixture: 'stego-png' }, mode: 'reveal' }, expect: { text: 'meet at dawn' } },
    { title: 'an image with nothing hidden', args: { input: { fixture: 'png' }, mode: 'reveal' }, expect: { error: 'No hidden message found' } },
  ],
  'otpauth-qr': [
    {
      args: { secret: 'JBSW Y3DP EHPK 3PXP', account: 'ada@example.com', issuer: 'Example Co' },
      expect: {
        text: 'QR code for Example Co: ada@example.com (TOTP, 6 digits, every 30 seconds, SHA1), in otpauth-qr.svg.\nAnyone who scans this code can make your login codes. Do not share or store the image.',
        data: { uri: 'otpauth://totp/Example%20Co:ada%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example%20Co' },
        files: { count: 1, type: 'image/svg+xml', contains: ['<svg '] },
      },
    },
    { title: 'HOTP with 8 digits', args: { secret: 'JBSWY3DPEHPK3PXP', account: 'ada', type: 'hotp', digits: 8, counter: 5 }, expect: { data: { uri: 'otpauth://hotp/ada?secret=JBSWY3DPEHPK3PXP&digits=8&counter=5' } } },
    { title: 'not Base32', args: { secret: 'hello world!', account: 'ada' }, expect: { error: 'must be Base32' } },
  ],
  sha256sums: [
    {
      args: { inputs: [{ fixture: 'csv' }, { fixture: 'txt' }] },
      expect: { text: '4a1e67f2fe1d1cc7b31d0ca2ec441da4778203a036a77da10344c85e24ff0f92  notes.txt\na4fac2e579204448e08a5df10834e09dbdf474f92acb5109734ff8ea3ca84ff2  table.csv', files: { count: 1, contains: ['  notes.txt\n'] } },
      source: 'shasum -a 256',
    },
    { title: 'BSD style, MD5', args: { inputs: [{ fixture: 'txt' }], algorithm: 'MD5', style: 'bsd' }, expect: { text: 'MD5 (notes.txt) = 0f723ae7f9bf07744445e93ac5595156' }, source: 'md5' },
    {
      title: 'verify',
      args: { inputs: [{ fixture: 'txt' }, { fixture: 'csv' }], mode: 'verify', sums: '4a1e67f2fe1d1cc7b31d0ca2ec441da4778203a036a77da10344c85e24ff0f92  notes.txt\nbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb *table.csv\n1111111111111111111111111111111111111111111111111111111111111111  gone.iso\n' },
      expect: { text: 'notes.txt: OK\ntable.csv: FAILED\n\nWARNING: 1 computed checksum did NOT match; 1 listed file was not given', data: { ok: 1, failed: 1, missing: 1 } },
    },
    {
      title: 'a PGP clear-signed list',
      args: { inputs: [{ fixture: 'txt' }], mode: 'verify', sums: '-----BEGIN PGP SIGNED MESSAGE-----\nHash: SHA256\n\n4a1e67f2fe1d1cc7b31d0ca2ec441da4778203a036a77da10344c85e24ff0f92  notes.txt\n-----BEGIN PGP SIGNATURE-----\n\niHUEARYKAB0WIQRhVxgJm2Jb0RkS4F7nB0J8aZqLHAUCZ2kAAAAKCRDnB0J8aZqL\n=Xb3c\n-----END PGP SIGNATURE-----\n' },
      expect: { text: 'notes.txt: OK\n\nAll 1 checked file match\n\nThe list is PGP-signed, but its signature was NOT checked: anyone could have edited it. Check it first with PGP Sign and Verify (pgp-verify) and the publisher\'s public key.', data: { ok: 1, failed: 0, pgpSigned: true, signatureChecked: false } },
      source: 'RFC 4880 section 7: only the signed text is read',
    },
  ],
  'email-header-analyzer': [
    {
      args: { input: HEADERS },
      expect: {
        contains: [
          'Subject: Invoice ✅',
          'Authentication: SPF pass, DKIM pass, DMARC pass',
          'Earliest public IP: 203.0.113.5',
          'Route (3 hops, oldest first, 11 s in all):\n1. [10.0.0.4] -> mail.sender.example with ESMTPSA',
          '2. mail.sender.example [203.0.113.5] -> mx.google.com with ESMTPS  (+7 s)',
          '- Reply-To (payments@other.example) is on a different domain from From (bob@sender.example)',
        ],
      },
    },
    {
      title: 'a spoofed sender',
      args: { input: SPOOFED },
      expect: { contains: ['SPF softfail', 'DMARC fail', 'The From display name shows the address security@bank.example, but the real sender is alerts@bulk.example'] },
    },
    { title: 'not headers', args: { input: 'hello there' }, expect: { error: 'No headers found' } },
  ],
  'homoglyph-detector': [
    {
      title: 'a Cyrillic letter in a familiar name',
      args: { input: 'pаypal.com' },
      expect: { text: 'pаypal.com: IMITATES paypal.com\n  as sent to DNS: xn--pypal-4ve.com\n  reads as: paypal.com\n  label "pаypal" mixes Latin and Cyrillic\n  2: "а" U+0430 Cyrillic, looks like "a"' },
    },
    { title: 'an all-Cyrillic Punycode link', args: { input: 'https://xn--80ak6aa92e.com/login' }, expect: { contains: ['IMITATES apple.com', '4: "ӏ" U+04CF Cyrillic, looks like "l"'] } },
    { title: 'ASCII tricks', args: { input: 'rnicrosoft.com\npaypa1.com\ngoogle.com' }, expect: { contains: ['rnicrosoft.com: IMITATES microsoft.com', 'paypa1.com: IMITATES paypal.com', 'google.com: plain ASCII'] } },
    { title: 'look-alikes under a subdomain', args: { input: 'login.pаypal.com\nwww.аррӏе.com\nwww.paypal.com' }, expect: { contains: ['login.pаypal.com: IMITATES paypal.com', 'www.аррӏе.com: IMITATES apple.com', 'www.paypal.com: plain ASCII'] } },
    { title: 'a ligature, mapped as browsers do', args: { input: 'ﬁle.com' }, expect: { contains: ['as sent to DNS: file.com'] } },
  ],
};
