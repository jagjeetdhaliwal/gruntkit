import type { Examples } from './types.ts';

// Keys, certificates and the CSR were made with openssl and ssh-keygen for these
// examples only; the JWTs were signed with Node's crypto module. Expected values
// were checked with openssl, ssh-keygen and Node crypto unless a source says otherwise.

const ED_KEY = `-----BEGIN PRIVATE KEY-----
MC4CAQAwBQYDK2VwBCIEIKuPE+CXLmdCrbZr6P2WMB7X8IFIK22AP3pHLdZQNwC3
-----END PRIVATE KEY-----
`;
const ED_PUB = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEARpvg4VEqp24sufVWDOthzIopIxGOolqrjsNmFLj6OqY=
-----END PUBLIC KEY-----
`;
// ED_PUB with the last byte of its key left off.
const ED_PUB_SHORT = `-----BEGIN PUBLIC KEY-----
MCkwBQYDK2VwAyAARpvg4VEqp24sufVWDOthzIopIxGOolqrjsNmFLj6Og==
-----END PUBLIC KEY-----
`;
const EC_KEY = `-----BEGIN EC PRIVATE KEY-----
MHcCAQEEIOFycvOH0fBWKcGZDVB3s7/BLKdZnGMP78VjyWSK3VIwoAoGCCqGSM49
AwEHoUQDQgAEGoCkUXEoJeZ0tCVA8KBKhEPD2lVI2FzzmJWKRMtl9hB3viFgtL2B
I4PaFTJGlZ8WPUGBDk7/QR5XK2X/8WSj6w==
-----END EC PRIVATE KEY-----
`;
const RSA_PUB = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA6imASuzWLXSs3Zap9mUG
3mMS1rT4PDrt6hKQPTmULXss3zXYHHPZqiG+PQOwYMM+OAGLTIqQqmPlApZD+Adt
l4S5LvwWKPpu8amcvlkDTSG00HZ+1t4YYMeyl9WpBKJY9fQleDFSTPqcbpYQMkpw
eccpYchWN70fP2yMZOt1gpppPvOwd5EwKRcdgglIHEj/YxNrSvP3Sk+oR9xHOvdR
dhxWM0RnqFPAnrOtcPTFFFh2oFW1DXI9awEHN+iuk1+TA3e+ALwKKe2/LBHQzvmH
tToyGb8XRYJam1PXLFT68vgg2zr3wM42jp1nXVGyQNGUyksT10tetvnDJQm86gH1
EQIDAQAB
-----END PUBLIC KEY-----
`;
const CA_CERT = `-----BEGIN CERTIFICATE-----
MIIBrDCCAVKgAwIBAgICEAEwCgYIKoZIzj0EAwIwPTELMAkGA1UEBhMCR0IxFDAS
BgNVBAoMC0V4YW1wbGUgTHRkMRgwFgYDVQQDDA9jYS5leGFtcGxlLnRlc3QwHhcN
MjYxMjExMTUwNzE3WhcNMzYxMjA4MTUwNzE3WjA9MQswCQYDVQQGEwJHQjEUMBIG
A1UECgwLRXhhbXBsZSBMdGQxGDAWBgNVBAMMD2NhLmV4YW1wbGUudGVzdDBZMBMG
ByqGSM49AgEGCCqGSM49AwEHA0IABBqApFFxKCXmdLQlQPCgSoRDw9pVSNhc85iV
ikTLZfYQd74hYLS9gSOD2hUyRpWfFj1BgQ5O/0EeVytl//Fko+ujQjBAMB0GA1Ud
DgQWBBSRf13w36koqnjbvI1CwBk/KUv/kjAPBgNVHRMBAf8EBTADAQH/MA4GA1Ud
DwEB/wQEAwIBBjAKBggqhkjOPQQDAgNIADBFAiEAsqryiGRO3vg5ydQGl/PII09j
9Gk9EHg0VBt8XlnXYGcCIA8epowFyPsiR/Yu9IgPTwDD64M6lduLtZZ4LUpz1SSg
-----END CERTIFICATE-----
`;
const LEAF_CERT = `-----BEGIN CERTIFICATE-----
MIIDRTCCAuugAwIBAgIDCgsMMAoGCCqGSM49BAMCMD0xCzAJBgNVBAYTAkdCMRQw
EgYDVQQKDAtFeGFtcGxlIEx0ZDEYMBYGA1UEAwwPY2EuZXhhbXBsZS50ZXN0MB4X
DTI2MTIxMTE1MDcxN1oXDTI4MDExMjE1MDcxN1owYTELMAkGA1UEBhMCR0IxEDAO
BgNVBAgMB0VuZ2xhbmQxDzANBgNVBAcMBkxvbmRvbjEUMBIGA1UECgwLRXhhbXBs
ZSBMdGQxGTAXBgNVBAMMEHd3dy5leGFtcGxlLnRlc3QwggEiMA0GCSqGSIb3DQEB
AQUAA4IBDwAwggEKAoIBAQDqKYBK7NYtdKzdlqn2ZQbeYxLWtPg8Ou3qEpA9OZQt
eyzfNdgcc9mqIb49A7Bgwz44AYtMipCqY+UClkP4B22XhLku/BYo+m7xqZy+WQNN
IbTQdn7W3hhgx7KX1akEolj19CV4MVJM+pxulhAySnB5xylhyFY3vR8/bIxk63WC
mmk+87B3kTApFx2CCUgcSP9jE2tK8/dKT6hH3Ec691F2HFYzRGeoU8Ces61w9MUU
WHagVbUNcj1rAQc36K6TX5MDd74AvAop7b8sEdDO+Ye1OjIZvxdFglqbU9csVPry
+CDbOvfAzjaOnWddUbJA0ZTKSxPXS162+cMlCbzqAfURAgMBAAGjgeowgecwEwYD
VR0lBAwwCgYIKwYBBQUHAwEwDgYDVR0PAQH/BAQDAgWgMF8GCCsGAQUFBwEBBFMw
UTAkBggrBgEFBQcwAYYYaHR0cDovL29jc3AuZXhhbXBsZS50ZXN0MCkGCCsGAQUF
BzAChh1odHRwOi8vY2EuZXhhbXBsZS50ZXN0L2NhLmNydDAuBgNVHR8EJzAlMCOg
IaAfhh1odHRwOi8vY2EuZXhhbXBsZS50ZXN0L2NhLmNybDAvBgNVHREEKDAmghB3
d3cuZXhhbXBsZS50ZXN0ggxleGFtcGxlLnRlc3SHBMAAAgowCgYIKoZIzj0EAwID
SAAwRQIgXNFaYkwXqyGk1EIfUN0/LGvrUzQHbR6NRoqe7B/sa3oCIQC5GAVwteTE
u4pE/PMD8UdqoXQNhJWwZXflVF4EEbIV2Q==
-----END CERTIFICATE-----
`;
const LEAF_CSR = `-----BEGIN CERTIFICATE REQUEST-----
MIIC6DCCAdACAQAwYTELMAkGA1UEBhMCR0IxEDAOBgNVBAgMB0VuZ2xhbmQxDzAN
BgNVBAcMBkxvbmRvbjEUMBIGA1UECgwLRXhhbXBsZSBMdGQxGTAXBgNVBAMMEHd3
dy5leGFtcGxlLnRlc3QwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQDq
KYBK7NYtdKzdlqn2ZQbeYxLWtPg8Ou3qEpA9OZQteyzfNdgcc9mqIb49A7Bgwz44
AYtMipCqY+UClkP4B22XhLku/BYo+m7xqZy+WQNNIbTQdn7W3hhgx7KX1akEolj1
9CV4MVJM+pxulhAySnB5xylhyFY3vR8/bIxk63WCmmk+87B3kTApFx2CCUgcSP9j
E2tK8/dKT6hH3Ec691F2HFYzRGeoU8Ces61w9MUUWHagVbUNcj1rAQc36K6TX5MD
d74AvAop7b8sEdDO+Ye1OjIZvxdFglqbU9csVPry+CDbOvfAzjaOnWddUbJA0ZTK
SxPXS162+cMlCbzqAfURAgMBAAGgQjBABgkqhkiG9w0BCQ4xMzAxMC8GA1UdEQQo
MCaCEHd3dy5leGFtcGxlLnRlc3SCDGV4YW1wbGUudGVzdIcEwAACCjANBgkqhkiG
9w0BAQsFAAOCAQEAEAorE7Ift1EDckGrDGS5HdJHX2cEt2BjowbkcGfgNn7v4hNN
KI0r7jgkK1g36UrshcsJqz1AURzpA3zOLKKPX7ibMEGJr5F5udRCfLcA6T4gVHYQ
dNd2GT1IedsA5J8Uam02nzb73Ayn0H/Whg8VH1liRlNEKRzXtQ8K2KcHvKJd2oHW
Q0axVd4vvuYvgynO80sfzITjqAxDJdKv44wbBpwmrNmQYsDNcriO5Dt89zEZ6GTL
V0DuiJ3XjA+ahML0ZP4sDl5M6T62z7HsSDSqhxByVN890xK04FoPp1THME9BYD29
crSHg5lcIJ3hunHy+/pzVEMsPMOVMq6+bT8zWA==
-----END CERTIFICATE REQUEST-----
`;
const SSH_ED = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFyUHy6J/1fyNNaOL1usEKeEih2ZEU4ngXNwjFwOnRgC ada@example.test';
const SSH_RSA = 'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABgQCzWw70j3LF16pT/+3dEJIlXR9SkZm6On3UROAePGzZUDtfmoZ1v8BZui8go6NCISkxwYjhNQagakZedxeGV/ij2dbwpElb3KTQ+BD6MHg+nfKgPTfCz90xhpcyX7K8QGlwLCBLV5ZKBuyBmKdOJ9J6myd/1qiAJU5/Z9qNvoyWM7A9pqwE0BTZolKAbPCV3sUmdj+5jvr3JXsO5nKHl0LsEqhhrSaK30R7M8m2rdZgui8pnvHccuizqI6vvyjll7glEQQEh4XkIqX/RvVd+wttfENBQmU/uPcXjGse61sQ5whV4AxsU6lP8XbnTaZ3Sg7uaEwTcCWCswVtZfnHigkIB0ysFbIhUCrS5drnkDGb0HRcK2LmC+pQvbTEpQgRf5/83bAhIPYax1ZsMMDSXUnUesi6i4xl2MXu0ByZMNjkdbuLUrTtBt63dDhYHTAUwU0xiaijS1a9iacoaBjTwX0Z1kTY7I5GpdFRcMqSrW2RSC3jbZ0RzHkAqiqk8T4yK7c= build bot';
const JWT_HS256 = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkFkYSBMb3ZlbGFjZSIsImlzcyI6Imh0dHBzOi8vYXV0aC5leGFtcGxlLnRlc3QiLCJhdWQiOiJhcGkiLCJpYXQiOjE3NjcyMjU2MDAsImV4cCI6MTc2NzIyOTIwMH0.Jn1dyMRAKooHoQz_zxtfWPH6dpmWZoqOSwtjVW8qkkk';
const JWT_RS256 = 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCIsImtpZCI6InJzYS0xIn0.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkFkYSBMb3ZlbGFjZSIsImlzcyI6Imh0dHBzOi8vYXV0aC5leGFtcGxlLnRlc3QiLCJhdWQiOiJhcGkiLCJpYXQiOjE3NjcyMjU2MDAsImV4cCI6MTc2NzIyOTIwMH0.3WOUPo0k5CGFaxk62DmUVb3crcDRG_sFupzCdbRotaEb6FbLsPslKHu-ZHp1z5FLdT3CxyCcq0Kl0mQ9Cf005R6r32Vby5HY4M2Ir-firVA6GSFUrsO2TUq3yBGtQyttyf_di8H2c9TRnnAmVrP7UQpJ6j5fs56eXRD48eHkHnlxiC84eQsJhcYsr6nzlbZSqGxtumg-D_3HxSVmrpOA3GFSm0ofkfw7jpxzso-pdRT4cSkffni8xdtyX6pyp0JJvJ9cFUEZM4tbj1xpE1duGTggH_AKGORuFmfWr2HDgOT_3d9RI4l6ecLrCNReYqGc8oJsTa4mg6ZoPAGIxZ_dBg';
const JWT_PS256 = 'eyJhbGciOiJQUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkFkYSBMb3ZlbGFjZSIsImlzcyI6Imh0dHBzOi8vYXV0aC5leGFtcGxlLnRlc3QiLCJhdWQiOiJhcGkiLCJpYXQiOjE3NjcyMjU2MDAsImV4cCI6MTc2NzIyOTIwMH0.PZjhXv7Jr-VXqCT15ka16LctZOG78p4EhD83TXK5EtDgOyYP55zOEPeIRt7rIXoPSz6kzUUSb2hI9JlFyjj0q3eCLIRbxYCCxchByF4_7IEl_Qgr1ao8DTsopufOMXD4A6XdmGLWdWCvgHjF65IYrcKJ1zQjKN2DFlWSfC8Dcre9kxJFDCZAZ4lsEqR0jiNL5vdPl3gAWzwRa9EtKQQN0jzRYrBqMz6i_QnGdxp22ko8s1wJhP6kDJUr6iIU6_307scnZ3zytHAEJ9dDWpCU-A1HrMplUSsHALp0vWGRP7BhpOalBBEsNuGVIKyI4kyVnKaJJUeZtalU9kYSxkT6Fg';
const JWT_ES256 = 'eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCIsImtpZCI6ImVjLTEifQ.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkFkYSBMb3ZlbGFjZSIsImlzcyI6Imh0dHBzOi8vYXV0aC5leGFtcGxlLnRlc3QiLCJhdWQiOiJhcGkiLCJpYXQiOjE3NjcyMjU2MDAsImV4cCI6MTc2NzIyOTIwMH0.264PhS6XygzxHU6mbOp0onanz9n7GOitt-Si4G5--JNNT61ZtBr-_DU8tIAKtLZDoilckO52IDGthdZEPEbM5g';
const JWT_EDDSA = 'eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkFkYSBMb3ZlbGFjZSIsImlzcyI6Imh0dHBzOi8vYXV0aC5leGFtcGxlLnRlc3QiLCJhdWQiOiJhcGkiLCJpYXQiOjE3NjcyMjU2MDAsImV4cCI6MTc2NzIyOTIwMH0.M48Vxl8sEwExUJJn0yGWv9xkhPcB3s1XYfsGwIJeORIwPDVzHCIQcCKuuqxJC1Sc4k0H6C7XQwYRYuzAklDMCw';
const JWKS = '{"keys":[{"kty":"RSA","n":"6imASuzWLXSs3Zap9mUG3mMS1rT4PDrt6hKQPTmULXss3zXYHHPZqiG-PQOwYMM-OAGLTIqQqmPlApZD-Adtl4S5LvwWKPpu8amcvlkDTSG00HZ-1t4YYMeyl9WpBKJY9fQleDFSTPqcbpYQMkpweccpYchWN70fP2yMZOt1gpppPvOwd5EwKRcdgglIHEj_YxNrSvP3Sk-oR9xHOvdRdhxWM0RnqFPAnrOtcPTFFFh2oFW1DXI9awEHN-iuk1-TA3e-ALwKKe2_LBHQzvmHtToyGb8XRYJam1PXLFT68vgg2zr3wM42jp1nXVGyQNGUyksT10tetvnDJQm86gH1EQ","e":"AQAB","kid":"rsa-1"},{"kty":"EC","x":"GoCkUXEoJeZ0tCVA8KBKhEPD2lVI2FzzmJWKRMtl9hA","y":"d74hYLS9gSOD2hUyRpWfFj1BgQ5O_0EeVytl__Fko-s","crv":"P-256","kid":"ec-1"}]}';

const SAML_POST = 'PHNhbWxwOlJlc3BvbnNlIHhtbG5zOnNhbWxwPSJ1cm46b2FzaXM6bmFtZXM6dGM6U0FNTDoyLjA6cHJvdG9jb2wiIHhtbG5zOnNhbWw9InVybjpvYXNpczpuYW1lczp0YzpTQU1MOjIuMDphc3NlcnRpb24iIElEPSJfcjEiIFZlcnNpb249IjIuMCIgSXNzdWVJbnN0YW50PSIyMDI2LTAxLTAxVDAwOjAwOjAwWiIgRGVzdGluYXRpb249Imh0dHBzOi8vc3AuZXhhbXBsZS50ZXN0L2FjcyI+PHNhbWw6SXNzdWVyPmh0dHBzOi8vaWRwLmV4YW1wbGUudGVzdDwvc2FtbDpJc3N1ZXI+PHNhbWxwOlN0YXR1cz48c2FtbHA6U3RhdHVzQ29kZSBWYWx1ZT0idXJuOm9hc2lzOm5hbWVzOnRjOlNBTUw6Mi4wOnN0YXR1czpTdWNjZXNzIi8+PC9zYW1scDpTdGF0dXM+PHNhbWw6QXNzZXJ0aW9uIElEPSJfYTEiIFZlcnNpb249IjIuMCIgSXNzdWVJbnN0YW50PSIyMDI2LTAxLTAxVDAwOjAwOjAwWiI+PHNhbWw6SXNzdWVyPmh0dHBzOi8vaWRwLmV4YW1wbGUudGVzdDwvc2FtbDpJc3N1ZXI+PHNhbWw6U3ViamVjdD48c2FtbDpOYW1lSUQ+YWRhQGV4YW1wbGUudGVzdDwvc2FtbDpOYW1lSUQ+PC9zYW1sOlN1YmplY3Q+PHNhbWw6Q29uZGl0aW9ucyBOb3RCZWZvcmU9IjIwMjYtMDEtMDFUMDA6MDA6MDBaIiBOb3RPbk9yQWZ0ZXI9IjIwMjYtMDEtMDFUMDA6MDU6MDBaIj48c2FtbDpBdWRpZW5jZVJlc3RyaWN0aW9uPjxzYW1sOkF1ZGllbmNlPmh0dHBzOi8vc3AuZXhhbXBsZS50ZXN0PC9zYW1sOkF1ZGllbmNlPjwvc2FtbDpBdWRpZW5jZVJlc3RyaWN0aW9uPjwvc2FtbDpDb25kaXRpb25zPjxzYW1sOkF0dHJpYnV0ZVN0YXRlbWVudD48c2FtbDpBdHRyaWJ1dGUgTmFtZT0iZW1haWwiPjxzYW1sOkF0dHJpYnV0ZVZhbHVlPmFkYUBleGFtcGxlLnRlc3Q8L3NhbWw6QXR0cmlidXRlVmFsdWU+PC9zYW1sOkF0dHJpYnV0ZT48L3NhbWw6QXR0cmlidXRlU3RhdGVtZW50Pjwvc2FtbDpBc3NlcnRpb24+PC9zYW1scDpSZXNwb25zZT4=';
const SAML_REDIRECT = 'https://idp.example.test/sso?SAMLRequest=fZBBa8MwDIX%2FitF9idvDDiIJhPVS6C7ttsMuw2SCGmLZteTSn18vY6wbbKCLnt6HntSJC3PCseiR93QqJGouYWbBZdBDyYzRiRdkF0hQJzyMjztcNxZTjhqnOMMN8j%2FhRCirjwxmu%2Bnh7bQC80JZqtJDNVRZpNCWRR1rlez6%2Fs6uaj1Zi0u9gtnUlJ6dLtRRNQm2rX9PDV1cSDM1Wg2tSAQzfi18iCwlUD5QPvuJnve7b1R%2BkW4SGLqPa3CJk4c%2FnF17a%2Frsfj5zuAI%3D&RelayState=abc';
const DURING = '2026-01-01T00:30:00Z';

export const authExamples: Examples = {
  'jwt-verify': [
    { title: 'HS256 with a shared secret', args: { token: JWT_HS256, secret: 'a-string-secret-at-least-256-bits-long', at: DURING }, expect: { text: 'valid: signature verified (HS256), expires 2026-01-01T01:00:00.000Z' }, source: 'token signed with Node crypto.createHmac' },
    { title: 'the wrong secret', args: { token: JWT_HS256, secret: 'wrong', at: DURING }, expect: { contains: ['invalid: the signature does not match'] } },
    { title: 'expired, and for another audience', args: { token: JWT_HS256, secret: 'a-string-secret-at-least-256-bits-long', at: '2026-01-01T02:00:00Z', audience: 'web' }, expect: { contains: ['invalid: expired at 2026-01-01T01:00:00.000Z', 'aud "api" does not include "web"'] } },
    { title: 'RS256 with a PEM public key', args: { token: JWT_RS256, key: RSA_PUB, at: DURING }, expect: { contains: ['valid: signature verified (RS256)'] }, source: 'token signed with Node crypto.sign' },
    { title: 'PS256', args: { token: JWT_PS256, key: RSA_PUB, at: DURING }, expect: { contains: ['valid: signature verified (PS256)'] }, source: 'token signed with Node crypto.sign' },
    { title: 'ES256, picking the key from a JWKS by kid', args: { token: JWT_ES256, key: JWKS, at: DURING }, expect: { contains: ['valid: signature verified (ES256)'] }, source: 'token signed with Node crypto.sign' },
    { title: 'EdDSA (Ed25519)', args: { token: JWT_EDDSA, key: ED_PUB, at: DURING }, expect: { contains: ['valid: signature verified (EdDSA)'] }, source: 'token signed with Node crypto.sign' },
    { title: 'a token whose alg differs from the expected one is rejected', args: { token: JWT_RS256, key: JWKS, algorithm: 'HS256', at: DURING }, expect: { error: 'but HS256 was expected' } },
    { title: 'a key of the wrong type for the algorithm', args: { token: JWT_RS256, key: ED_PUB, at: DURING }, expect: { error: 'The key is an Ed25519 key, but an RSA key is needed here' } },
  ],
  'pem-jwk-converter': [
    { title: 'PEM public key to JWK', args: { input: ED_PUB, alg: 'EdDSA', use: 'sig' }, expect: { text: '{\n  "kty": "OKP",\n  "crv": "Ed25519",\n  "x": "Rpvg4VEqp24sufVWDOthzIopIxGOolqrjsNmFLj6OqY",\n  "use": "sig",\n  "alg": "EdDSA",\n  "kid": "F-sfEuASW-EAk7VH62roy_YBVWz3q0Mm0uAr0Wqyj-o"\n}' }, source: "Node crypto.createPublicKey(...).export({ format: 'jwk' })" },
    { title: 'an EC private key keeps d', args: { input: EC_KEY, kid: false }, expect: { text: '{\n  "kty": "EC",\n  "crv": "P-256",\n  "x": "GoCkUXEoJeZ0tCVA8KBKhEPD2lVI2FzzmJWKRMtl9hA",\n  "y": "d74hYLS9gSOD2hUyRpWfFj1BgQ5O_0EeVytl__Fko-s",\n  "d": "4XJy84fR8FYpwZkNUHezv8Esp1mcYw_vxWPJZIrdUjA"\n}' }, source: "Node crypto.createPrivateKey(...).export({ format: 'jwk' })" },
    { title: 'JWK to PEM', args: { input: '{"kty":"OKP","crv":"Ed25519","x":"Rpvg4VEqp24sufVWDOthzIopIxGOolqrjsNmFLj6OqY"}' }, expect: { text: ED_PUB.trim() }, source: 'openssl pkey -pubout' },
    { title: 'JSON with a mistake in it is an error that says where', args: { input: '{"a": 1,}' }, expect: { error: 'The input looks like JSON but does not parse: expected a property name in double quotes at line 1, column 9, found "}"' } },
    { title: 'a public key that is a byte short', args: { input: ED_PUB_SHORT }, expect: { error: 'The Ed25519 public key could not be loaded: its public key is 31 bytes long; an Ed25519 public key is exactly 32' } },
    { title: 'a JWK whose x and y are swapped is not a point on the curve', args: { input: '{"kty":"EC","crv":"P-256","x":"d74hYLS9gSOD2hUyRpWfFj1BgQ5O_0EeVytl__Fko-s","y":"GoCkUXEoJeZ0tCVA8KBKhEPD2lVI2FzzmJWKRMtl9hA"}' }, expect: { error: 'The EC P-256 JWK could not be loaded: its public point is not on the curve P-256; the key is damaged, or belongs to another curve' } },
    { title: 'a JWK coordinate that lost a byte', args: { input: '{"kty":"EC","crv":"P-256","x":"GoCkUXEoJeZ0tCVA8KBKhEPD2lVI2FzzmJWKRMtl9g","y":"d74hYLS9gSOD2hUyRpWfFj1BgQ5O_0EeVytl__Fko-s"}' }, expect: { error: 'The EC P-256 JWK could not be loaded: its "x" is 31 bytes long; on P-256 it is exactly 32, with leading zeros kept' } },
  ],
  'x509-decoder': [
    {
      title: 'a server certificate and the CA that issued it',
      args: { input: LEAF_CERT + CA_CERT, at: '2027-01-01T00:00:00Z' },
      expect: { contains: [
        'Subject: CN=www.example.test, O=Example Ltd, L=London, ST=England, C=GB',
        'Alternative names: DNS:www.example.test, DNS:example.test, IP:192.0.2.10',
        'Valid: 2026-12-11T15:07:17.000Z to 2028-01-12T15:07:17.000Z (valid, 376 days left)',
        'Public key: RSA 2048 bits',
        'Serial: 0A:0B:0C',
        'Extended key usage: serverAuth',
        'OCSP: http://ocsp.example.test',
        'SHA-256 fingerprint: A0:EC:49:A5:E1:84:92:93:1E:6F:2C:03:E8:6A:AD:F4:A2:28:BD:91:D8:21:F4:14:C5:E1:E5:FB:60:9F:83:63',
        'Signed by the next certificate: yes',
        'Public key: EC P-256',
        'Self-signed: yes',
      ] },
      source: 'openssl x509 -text and -fingerprint -sha256; openssl verify',
    },
    {
      title: 'a certificate signing request',
      args: { input: LEAF_CSR },
      expect: { text: 'Type: certificate request\nSubject: CN=www.example.test, O=Example Ltd, L=London, ST=England, C=GB\nAlternative names: DNS:www.example.test, DNS:example.test, IP:192.0.2.10\nPublic key: RSA 2048 bits\nSignature: sha256WithRSAEncryption\nSignature valid: yes' },
      source: 'openssl req -text -verify',
    },
    { title: 'text that is not PEM or DER', args: { input: 'hello' }, expect: { error: 'No certificate found' } },
  ],
  'csr-generator': [
    {
      title: 'from an existing Ed25519 key (Ed25519 signatures are deterministic)',
      args: { commonName: 'www.example.test', organization: 'Example Ltd', country: 'GB', privateKey: ED_KEY },
      expect: { text: '-----BEGIN CERTIFICATE REQUEST-----\nMIHsMIGfAgEAMD4xCzAJBgNVBAYTAkdCMRQwEgYDVQQKDAtFeGFtcGxlIEx0ZDEZ\nMBcGA1UEAwwQd3d3LmV4YW1wbGUudGVzdDAqMAUGAytlcAMhAEab4OFRKqduLLn1\nVgzrYcyKKSMRjqJaq47DZhS4+jqmoC4wLAYJKoZIhvcNAQkOMR8wHTAbBgNVHREE\nFDASghB3d3cuZXhhbXBsZS50ZXN0MAUGAytlcANBAPwjUBLOovcuFphGKuDYuTmh\nUwvOaPsEpEOKG3JKVZV0SP3D5/jkYWuy/xA8UMi32+W45qRvMWWygI0OGgcaLAk=\n-----END CERTIFICATE REQUEST-----' },
      source: 'openssl req -verify accepts it',
    },
    { title: 'with a new P-256 key', args: { commonName: 'www.example.test', keyType: 'ecdsa-p256' }, expect: { contains: ['-----BEGIN CERTIFICATE REQUEST-----', '-----BEGIN PRIVATE KEY-----'] } },
  ],
  'self-signed-cert': [
    {
      title: 'from an existing Ed25519 key, with a fixed serial and start',
      args: { commonName: 'localhost', altNames: '127.0.0.1', privateKey: ED_KEY, serial: '01', notBefore: '2026-01-01T00:00:00Z', days: 365 },
      expect: { text: '-----BEGIN CERTIFICATE-----\nMIIBdDCCASagAwIBAgIBATAFBgMrZXAwFDESMBAGA1UEAwwJbG9jYWxob3N0MB4X\nDTI2MDEwMTAwMDAwMFoXDTI3MDEwMTAwMDAwMFowFDESMBAGA1UEAwwJbG9jYWxo\nb3N0MCowBQYDK2VwAyEARpvg4VEqp24sufVWDOthzIopIxGOolqrjsNmFLj6Oqaj\ngZwwgZkwDAYDVR0TAQH/BAIwADAOBgNVHQ8BAf8EBAMCB4AwHQYDVR0lBBYwFAYI\nKwYBBQUHAwEGCCsGAQUFBwMCMBoGA1UdEQQTMBGCCWxvY2FsaG9zdIcEfwAAATAd\nBgNVHQ4EFgQUXX3Lh7tPW5HPA5r7VOxA+u+GF0wwHwYDVR0jBBgwFoAUXX3Lh7tP\nW5HPA5r7VOxA+u+GF0wwBQYDK2VwA0EAk1rMq9669BpvDaS1A3AM/jIdQezJ9fga\n8fIRg2zJD7//CT9abNtMHUfY9IMmZoN9m3TIqwV+UZZorHlF6JAiAQ==\n-----END CERTIFICATE-----' },
      source: 'openssl verify -check_ss_sig accepts it',
    },
    { title: 'with a new P-256 key', args: { commonName: 'localhost', days: 30 }, expect: { contains: ['-----BEGIN CERTIFICATE-----', '-----BEGIN PRIVATE KEY-----'] } },
  ],
  'ssh-key-fingerprint': [
    { args: { input: SSH_ED, hash: 'both' }, expect: { text: '256 SHA256:N8Npwb44GokvQt9slgiiF3S1p8i47pTi1m2eUixgAxU ada@example.test (ED25519)\n256 MD5:22:8e:81:8f:2e:94:9f:4a:7a:27:fd:30:5e:cc:9b:c3 ada@example.test (ED25519)' }, source: 'ssh-keygen -l and ssh-keygen -l -E md5' },
    { title: 'RSA', args: { input: SSH_RSA }, expect: { text: '3072 SHA256:Q0rq0Ut6AeukUWKsyyUeJvDWxxfH+wzxjBhxRaGBLgw build bot (RSA)' }, source: 'ssh-keygen -l' },
  ],
  'pkce-generator': [
    { args: { verifier: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk' }, expect: { text: 'code_verifier: dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk\ncode_challenge: E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM\ncode_challenge_method: S256' }, source: 'RFC 7636 Appendix B' },
    { title: 'a new random verifier', args: {}, expect: { matches: '^code_verifier: [A-Za-z0-9_-]{43}\\ncode_challenge: [A-Za-z0-9_-]{43}\\ncode_challenge_method: S256$' } },
  ],
  'oauth-url-builder': [
    {
      title: 'an authorisation code request with PKCE',
      args: { url: 'https://auth.example.test/authorize', clientId: 'my-app', redirectUri: 'https://app.example.test/callback', scope: 'openid email', state: 'xyz123', codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', extra: 'prompt=consent' },
      expect: { text: 'https://auth.example.test/authorize?response_type=code&client_id=my-app&redirect_uri=https%3A%2F%2Fapp.example.test%2Fcallback&scope=openid%20email&state=xyz123&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256&prompt=consent' },
    },
    {
      title: 'inspect a risky URL',
      args: { url: 'http://auth.example.test/authorize?response_type=token&client_id=abc&redirect_uri=http://evil.example/cb&scope=openid', mode: 'inspect' },
      expect: { contains: ['response_type  token', 'warning: the authorisation endpoint is not HTTPS', 'the implicit flow', 'warning: no state', 'warning: redirect_uri uses plain http'] },
      source: 'RFC 9700 sections 2.1.2 and 4.1',
    },
  ],
  'saml-decoder': [
    { title: 'an HTTP-POST response', args: { input: SAML_POST, output: 'summary' }, expect: { contains: ['binding: HTTP-POST (Base64)', 'type: Response', 'Status: urn:oasis:names:tc:SAML:2.0:status:Success', 'NameID: ada@example.test', 'Audience: https://sp.example.test', 'email: ada@example.test', 'signed: false'] } },
    { title: 'an HTTP-Redirect request URL', args: { input: SAML_REDIRECT, output: 'summary' }, expect: { contains: ['binding: HTTP-Redirect (DEFLATE + Base64)', 'type: AuthnRequest', 'AssertionConsumerServiceURL: https://sp.example.test/acs', 'Issuer: https://sp.example.test'] }, source: 'built with Python zlib (raw DEFLATE) and base64' },
    { title: 'the pretty-printed XML', args: { input: SAML_POST, output: 'xml' }, expect: { contains: ['  <saml:Issuer>https://idp.example.test</saml:Issuer>\n  <samlp:Status>'] } },
  ],
  'basic-auth-header': [
    { args: { username: 'Aladdin', password: 'open sesame' }, expect: { text: 'Authorization: Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==' }, source: 'RFC 7617 section 2' },
    { title: 'decode', args: { direction: 'decode', header: 'Authorization: Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==' }, expect: { text: 'username: Aladdin\npassword: open sesame' } },
  ],
  'cookie-parser': [
    { title: 'a Cookie request header', args: { input: 'Cookie: sid=abc123; theme=dark; cart=%7B%22n%22%3A2%7D; sid=old' }, expect: { text: 'sid = abc123\ntheme = dark\ncart = %7B%22n%22%3A2%7D  (decoded: {"n":2})\nsid = old\nwarning: sid appears more than once (different paths or domains); servers usually take the first' } },
    {
      title: 'Set-Cookie headers',
      args: { input: 'Set-Cookie: __Host-sid=abc; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=3600\nSet-Cookie: track=1; Expires=Wed, 21 Oct 2015 07:28:00 GMT; SameSite=None; Domain=.Example.com', at: '2026-01-01T00:00:00Z' },
      expect: { text: '__Host-sid = abc\n  attributes: Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=3600\n  expires: 2026-01-01T01:00:00.000Z\ntrack = 1\n  attributes: Expires=2015-10-21T07:28:00.000Z; SameSite=None; Domain=example.com\n  expires: 2015-10-21T07:28:00.000Z (already past, so the cookie is deleted)\n  warning: SameSite=None without Secure is rejected by browsers' },
      source: 'RFC 6265 sections 5.1.1 and 5.2',
    },
  ],
  'csp-builder': [
    {
      title: 'audit a policy',
      args: { input: "Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline' https:; img-src * data:; report-uri /csp" },
      expect: { contains: ["script-src: 'self' 'unsafe-inline' https:", "'unsafe-inline' allows any inline script", "add object-src 'none'", 'no base-uri', 'no frame-ancestors'] },
    },
    {
      title: 'build a header and meta tag, adding the quotes keywords need',
      args: { input: 'default-src self\nscript-src self cdn.example.com nonce-r4nd0m\nobject-src none\nbase-uri none\nframe-ancestors none', mode: 'build' },
      expect: { text: 'Content-Security-Policy: default-src \'self\'; script-src \'self\' cdn.example.com \'nonce-r4nd0m\'; object-src \'none\'; base-uri \'none\'; frame-ancestors \'none\'\n<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\' cdn.example.com \'nonce-r4nd0m\'; object-src \'none\'; base-uri \'none\'">\nnote: frame-ancestors is left out of the meta tag because browsers ignore it there; send it as a header' },
    },
    { title: 'JSON with a mistake in it is an error that says where', args: { input: '{"a": 1,}', mode: 'build' }, expect: { error: 'input is not valid JSON: expected a property name in double quotes at line 1, column 9, found "}"' } },
  ],
};
