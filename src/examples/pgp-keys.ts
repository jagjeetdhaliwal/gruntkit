// A fixed OpenPGP key for the PGP examples: Curve25519 (EdDSA + ECDH), made with OpenPGP.js
// generateKey, user ID "Ada Example <ada@example.com>", passphrase "correct horse", dated
// 2026-01-01. The messages and signatures below were made with GnuPG 2.4.9 after importing
// this key (gpg --encrypt, --symmetric, --clearsign and --detach-sign, the last two with
// --faked-system-time 20260103T000000), so the examples check against another implementation.
// Never use this key for anything real: its private half is published here.

export const ADA_FINGERPRINT = '47DE DE7A 7EA6 96AF BC8B  8DFE 93DA BBED B5B8 9F25';

export const ADA_PUBLIC = `-----BEGIN PGP PUBLIC KEY BLOCK-----

xjMEaVW5ABYJKwYBBAHaRw8BAQdARgE0xsi16SE/JVE+wFBvwKYe7YRO2wrG
9vbfozN4ThXNHUFkYSBFeGFtcGxlIDxhZGFAZXhhbXBsZS5jb20+wsATBBMW
CgCFBYJpVbkAAwsJBwkQk9q77bW4nyVFFAAAAAAAHAAgc2FsdEBub3RhdGlv
bnMub3BlbnBncGpzLm9yZ5Ri68NmI6XpIPwbLdtvA8tz2exPit8f3gtxnBs4
VxXnBRUKCA4MBBYAAgECGQECmwMCHgEWIQRH3t56fqaWr7yLjf6T2rvttbif
JQAAp0IBAOne7THeh5zgfdqiG3VwCS6hp3TXZ0bz10FygdbZubUjAQDZ5iAN
Byxnli5NNadQr8Uut2Lx6vJSvE838l8Adzf1Cs44BGlVuQASCisGAQQBl1UB
BQEBB0BxIx0YP9fQfE2qx8dl6v0TLQsHd1vb/48m6Lp2q9QSQgMBCAfCvgQY
FgoAcAWCaVW5AAkQk9q77bW4nyVFFAAAAAAAHAAgc2FsdEBub3RhdGlvbnMu
b3BlbnBncGpzLm9yZ0hS86DfwnirXnfUsxu+kqKKoIpWoowSn6fFhEtUnz3N
ApsMFiEER97een6mlq+8i43+k9q77bW4nyUAAKNUAP9Z8OEwyt2LOIZF+s1T
c2uWQaO6X5FI1lbulBQVTveclQEAmmHmnki+cbZEsBQCCDCm+zbNDuV+ozev
uHQJNxqxLws=
=dPiD
-----END PGP PUBLIC KEY BLOCK-----
`;

export const ADA_PRIVATE = `-----BEGIN PGP PRIVATE KEY BLOCK-----

xYYEaVW5ABYJKwYBBAHaRw8BAQdARgE0xsi16SE/JVE+wFBvwKYe7YRO2wrG
9vbfozN4ThX+CQMIwDefh/buR2TgWNA7Tnr9nlbAceHYuJA0uNhq0RBC2g0j
PWTXi0TzjWBeU21wWuXVwjBD+jX8mnGyKxmfozJluoVTiwqBx+qsBUQECZGj
FM0dQWRhIEV4YW1wbGUgPGFkYUBleGFtcGxlLmNvbT7CwBMEExYKAIUFgmlV
uQADCwkHCRCT2rvttbifJUUUAAAAAAAcACBzYWx0QG5vdGF0aW9ucy5vcGVu
cGdwanMub3JnlGLrw2Yjpekg/Bst228Dy3PZ7E+K3x/eC3GcGzhXFecFFQoI
DgwEFgACAQIZAQKbAwIeARYhBEfe3np+ppavvIuN/pPau+21uJ8lAACnQgEA
6d7tMd6HnOB92qIbdXAJLqGndNdnRvPXQXKB1tm5tSMBANnmIA0HLGeWLk01
p1CvxS63YvHq8lK8TzfyXwB3N/UKx4sEaVW5ABIKKwYBBAGXVQEFAQEHQHEj
HRg/19B8TarHx2Xq/RMtCwd3W9v/jybounar1BJCAwEIB/4JAwiXHdN8/Ct0
NuAvHb9MC56vmR3otHn22flS00iyUBZWJwVRNuwsW/THAOOR770D+2n8mYhg
bXhJuF6qBK8hD4MF1FN9IfJkS8LBeTZTK3SLwr4EGBYKAHAFgmlVuQAJEJPa
u+21uJ8lRRQAAAAAABwAIHNhbHRAbm90YXRpb25zLm9wZW5wZ3Bqcy5vcmdI
UvOg38J4q1531LMbvpKiiqCKVqKMEp+nxYRLVJ89zQKbDBYhBEfe3np+ppav
vIuN/pPau+21uJ8lAACjVAD/WfDhMMrdiziGRfrNU3NrlkGjul+RSNZW7pQU
FU73nJUBAJph5p5IvnG2RLAUAggwpvs2zQ7lfqM3r7h0CTcasS8L
=4jRy
-----END PGP PRIVATE KEY BLOCK-----
`;

export const GPG_MESSAGE = `-----BEGIN PGP MESSAGE-----

hF4DtPMt9dKU7g0SAQdAreTw7P2l6IdyX4uCLDA2NNJte9LlJWX8WIXAkNaBMw0w
UruRh0Hu3x/ouZkdML+55LoHW7YJ/DqwUoOGZvxmF+Zc3b9w1W+IlLMlxp3pWnWp
0j4BglXaWJjYrMoOOzlso+m5yhmlAQf6UN2PKhTO5SRb3SXKOUqKReGdpQzDrqZ4
u+005rCUbLDCt/rSBeWwdQ==
=+HlR
-----END PGP MESSAGE-----
`;

export const GPG_SYMMETRIC = `-----BEGIN PGP MESSAGE-----

jA0ECQMIrzuRRiNrhqX00kMBURJF8I5a/uJoYa6zh8MNDONI6SRAnELUUjNARpDH
VIE+w3kLf6FX9yP3+Xo1l0rtY+Oq7tLTuX2mPbhqxicc6BFw
=b1cM
-----END PGP MESSAGE-----
`;

export const GPG_CLEARSIGNED = `-----BEGIN PGP SIGNED MESSAGE-----
Hash: SHA512

I agree to the terms.
-----BEGIN PGP SIGNATURE-----

iHUEARYKAB0WIQRH3t56fqaWr7yLjf6T2rvttbifJQUCaVhcAAAKCRCT2rvttbif
Jaa6AQCaKllj53e8041E2yycd8R7lNhOwMqRiRcBx70evEK/ZwD/Tgvn0a2ciyHs
uh6Ec5yrAC4YhJo9ditqkfER9R7g0Q8=
=xEDF
-----END PGP SIGNATURE-----
`;

// gpg --detach-sign of the 64-byte "data.bin" fixture (bytes 0 to 63), a binary signature.
export const GPG_DETACHED = `-----BEGIN PGP SIGNATURE-----

iHUEABYKAB0WIQRH3t56fqaWr7yLjf6T2rvttbifJQUCaVhcAAAKCRCT2rvttbif
Jb8fAQCJiPhanxKED5h1eatK/XkrzwXgECxhWGmmpUFG2HSAOwEAtzOV0A3SSl9u
ZGGGimo1hsSHPh5/xvNjUchmlNEmOws=
=IwAL
-----END PGP SIGNATURE-----
`;
