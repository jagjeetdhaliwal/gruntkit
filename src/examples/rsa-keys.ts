// A 2048-bit RSA test key pair made with Node's crypto.generateKeyPairSync, with a ciphertext
// (RSA-OAEP, SHA-256, of "Meet at noon") and a PKCS #1 v1.5 SHA-256 signature of "hello" made by
// Node's publicEncrypt and createSign, so the examples check against an independent implementation.
// The private key is published here on purpose and must never protect anything.
export const RSA_PUBLIC = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAim0Yz4y+L6gOlsd0qVqL
aZw05Rz5Iq6EpEmwqRPukIcB9vVehMFJb6MiiXnCfV/qgX+oKTgJOHvozX9d/hG3
Q9kT0dNYvoeECtLT28O6oh+6jdzzXZ2wNz5SEUpJtfzkKZ9PiYwLjd20ti1DhsWF
BqNakSNVbhLQvyofNa6IdG3zfFILNUaKMWC0jVmctq/AX3StBNRMC5vR5ycgpL+u
J/S/prdVyo8VA7VbUVfwLkJH+PI0aqRdiRUtlcFOCfmayRRFbTh/mbZBhh9RPASd
9/Rm+IsFBl4iGFNuQ4R9xfWveAaflIBbE9xb2s2Ll1iE4CSwyr81u2Q8ehlh/cja
8wIDAQAB
-----END PUBLIC KEY-----`;

export const RSA_PRIVATE = `-----BEGIN PRIVATE KEY-----
MIIEvAIBADANBgkqhkiG9w0BAQEFAASCBKYwggSiAgEAAoIBAQCKbRjPjL4vqA6W
x3SpWotpnDTlHPkiroSkSbCpE+6QhwH29V6EwUlvoyKJecJ9X+qBf6gpOAk4e+jN
f13+EbdD2RPR01i+h4QK0tPbw7qiH7qN3PNdnbA3PlIRSkm1/OQpn0+JjAuN3bS2
LUOGxYUGo1qRI1VuEtC/Kh81roh0bfN8Ugs1RooxYLSNWZy2r8BfdK0E1EwLm9Hn
JyCkv64n9L+mt1XKjxUDtVtRV/AuQkf48jRqpF2JFS2VwU4J+ZrJFEVtOH+ZtkGG
H1E8BJ339Gb4iwUGXiIYU25DhH3F9a94Bp+UgFsT3FvazYuXWITgJLDKvzW7ZDx6
GWH9yNrzAgMBAAECggEAH66DgLE2MCMXH7RLw5z5DnVVd+CvNpxZuF4zRCdPMR3t
ObAD739rhtUACRXoiRhkTDpC6xgrqBVX/Xx6rzUvzCQJULs98vGCK5YALiq4cvWv
FVvuCU2XcLVfRBzMDQ5xzALtyc3XMSN+gjmO3HAll5TYnCJJobVFuJLz7K3jBj5z
0VVzbb6KInmevoQeQfuJGOVFJGc+Nousgyn4Tcjqhj0EFsLwpaXKNtKf2vuAOtei
QO4wibvtL731j4D4nu8Mf5GzTwvnQ4nrEQB0IqvzETne4VtZC5aHx9trIUa0jNMc
sg06XOXGnRn2UCWrudYZMbZajvhan9KIGbSJKTcXbQKBgQC9eKe+yavgRPmLnhbJ
qmUxgDobxwoht1CVcxe+lCVIbxJK/9ATa0rT+jV1PyHLSyQG1tT1v4cnUmvqBggd
H55ihlMSrLgQnOJvP2A70x9qjEOyq1ZsxoNJkNJ1diwL/DJuxI2d0nwX9Kmzqh6I
oeF4ECI6SW9PgWKslujFd9oOXwKBgQC7CA4ydS3uM19qiesK/iED3EukeSJrBIg3
ZUwXfmbDgQgIOkUYs3OrUBeqg2DVi1XOgATmH/ldB7K9Vjb91bgZz5CEG3U5Pm5H
MDNEORjZzDCAf6b9UpxHkhcyqk8r4VacZFmsQeYp94PoMu/RaZxOq3E3U0H2WiQb
gq5OK/eT7QKBgEeY2WKKGM3lopr0wU2xew3Kk6q9ewGkoOnolPdqSfBmMHZw1nMQ
HzWdHihRE/cbTODcu5qlpm/ggHDtmJFQymwWsDulUuTMM/Cv9TCGJiAAIvDYOA9g
sGnTNQQ4BIr+4RvkYFNcH5J53MrMpT8iVO4mwphd+ZcEoIHxgMJl+NtnAoGAbrPy
60zOlepUdNQTilsnIYjYQQ7uH1f8ZIWRx2oq21dZcL1Evr0hHup2R5ghzeP+Mw81
Vxzf1X/D/Su1uwMwSB7ClF9IQEzCq2JNRflhyzCAGN718YVfOUGwd221FOz4/fKr
3TjYSkjWC69yoYoYWbxCdBPUvENYkewEzgJaNXUCgYBAknoEDknUBzVjOokQYQKH
DZf4O8GtJmdAg4cXRifvgPbzIxyJ+aUQ2EEW/oP/sF/dsfa+MQuED2wFahiPh37x
48U7U3f7DtM6Sy5+JLdBfdy6tb7oAEiR6MZ6EkqIvCSdJTC7MBwo9NF9Y4UNV+li
AGN1h4exIX00pMCCxB9uQQ==
-----END PRIVATE KEY-----`;

// A 512-bit public key, too short for most of what the tool does, and a PUBLIC KEY block that says it is RSA
// but holds ten bytes that are no key. Both are for the examples of what the tool refuses.
export const RSA_512_PUBLIC = `-----BEGIN PUBLIC KEY-----
MFwwDQYJKoZIhvcNAQEBBQADSwAwSAJBALTctqNr8o4nhHSiM3zZ+1cfxhRvY48a
AhmD1eIcxc/omlzBEqvSjda12T8/A5uiPRUKi2fgsl3YiLBlNF9eLi0CAwEAAQ==
-----END PUBLIC KEY-----
`;
export const RSA_NOT_A_KEY = `-----BEGIN PUBLIC KEY-----
MBwwDQYJKoZIhvcNAQEBBQADCwAECAECAwQFBgcI
-----END PUBLIC KEY-----
`;

export const RSA_CIPHERTEXT = 'OKetDS1aGJUrQONjIUH3gFrotuIvNHAHcDNib94gEThov3bxKxEKPpZWREFyOB9WS5q56K+ScnN/Z0B98NWbwVOhg/ovQkYCy36ZuYmtfmXOb8Fyevl5ai9Y2Dq/BHfRqm/yA0xYKg1qMfX8Ty86ATwxTMHczRVE6fRJsqnIw2u0bFWlT+Oi31rXrzwoAgIMCUIxIQMoqpGJyrILXwUQaHKNcCN/oVkG1DDlk51/7GHq+RIDiiW8OPi5Q1uIABxiqEgeXcszvgfoy7jZn9cRt/vntNBSK8vZsrM6GHBhDQKma6rlttDdVZyC3bwaHPQQQihi1k7LIf2p/Tr5u/ZkaA==';

export const RSA_SIGNATURE = 'DvjMZ+1IfT8OYnM/KEfJepQEimqp/RVeRbt1CEhUsZCUufWWrGswt5UeyCg0fXa4FyQJbwCdenx7BUF8eM2K7ZwHtNkzkv1M+o0FzgCUEyHoL/j+IoiI6EfNUnUm40iP4CDxaGBLZdyYK1VyEfgtlKOHO1uTG6maI1uf6sSc/0xs+mTX/0oeSqGPa6FRK+z/SDePBTlMORRSYJAUv61hncCakindO+55EVUVB7JiO8KqVBWZXzLOQyL+JZ48vIy5bXJi8EYMSXLjlYL/r+jB4AlmibioDj3+bLdIw3jjHobppyMAwjhumkWbVr4NG2xIgtM94whAuqnrr/G/S61muQ==';
