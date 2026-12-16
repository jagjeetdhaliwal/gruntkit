import { ToolError, type Engine } from '../../registry.ts';
import { randomBytes, toBase64Url, utf8 } from '../convert/bytes.ts';

// OAuth 2.0 helpers: PKCE (RFC 7636) and authorisation request URLs (RFC 6749 section 4.1, OpenID
// Connect Core 1.0, and the OAuth 2.0 Security BCP, RFC 9700).

const UNRESERVED = /^[A-Za-z0-9\-._~]{43,128}$/;

async function s256(verifier: string): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(verifier))));
}

export const pkce: Engine = {
  id: 'pkce',
  params: {
    verifier: { type: 'string', description: 'An existing code_verifier to compute the challenge for (43-128 characters from A-Z a-z 0-9 - . _ ~). Empty makes a new random one.', default: '', secret: true },
    length: { type: 'number', description: 'Length of a new random verifier (43-128). 43 characters carry 256 bits.', default: 43 },
    method: { type: 'enum', values: ['S256', 'plain'], description: 'code_challenge_method. S256 is what servers expect; plain sends the verifier itself and is for clients that cannot hash.', default: 'S256' },
  },
  async run({ verifier, length, method }) {
    let value = String(verifier).trim();
    if (value) {
      if (!UNRESERVED.test(value)) throw new ToolError('verifier must be 43 to 128 characters from A-Z a-z 0-9 - . _ ~ (RFC 7636 section 4.1)');
    } else {
      if (!Number.isInteger(length) || length < 43 || length > 128) throw new ToolError('length must be a whole number from 43 to 128');
      value = toBase64Url(randomBytes(Math.ceil((length * 3) / 4))).slice(0, length);
    }
    const challenge = method === 'S256' ? await s256(value) : value;
    const text = `code_verifier: ${value}\ncode_challenge: ${challenge}\ncode_challenge_method: ${method}`;
    return { text, data: { codeVerifier: value, codeChallenge: challenge, codeChallengeMethod: method } };
  },
};

// ---------------------------------------------------------------------------

const KNOWN: Record<string, string> = {
  response_type: 'what the client wants back: code (authorisation code flow), or token / id_token (implicit flows)',
  client_id: 'the application\'s identifier at the authorisation server',
  redirect_uri: 'where the server sends the user back; it must match a registered URI exactly',
  scope: 'space-separated permissions requested',
  state: 'an unguessable value the client checks on return, against CSRF',
  code_challenge: 'the PKCE challenge derived from the code_verifier',
  code_challenge_method: 'how the challenge was derived: S256 or plain',
  nonce: 'OpenID Connect: a value echoed in the ID token, against replay',
  prompt: 'OpenID Connect: none, login, consent or select_account',
  login_hint: 'a hint about which account to sign in with',
  max_age: 'OpenID Connect: the longest time since the user last signed in, in seconds',
  response_mode: 'how the response is returned: query, fragment or form_post',
  access_type: 'Google: offline asks for a refresh token',
  audience: 'Auth0 and others: the API the token is for',
  resource: 'RFC 8707: the resource server the token is for',
  acr_values: 'OpenID Connect: the authentication context class requested',
  ui_locales: 'preferred languages for the login pages',
  request_uri: 'a pushed authorisation request (RFC 9126) to use instead of these parameters',
};

function warnings(params: URLSearchParams, url: URL): string[] {
  const out: string[] = [];
  const type = params.get('response_type') ?? '';
  const scopes = (params.get('scope') ?? '').split(/\s+/).filter(Boolean);
  if (params.has('request_uri')) return out;
  if (!type) out.push('response_type is missing');
  if (!params.get('client_id')) out.push('client_id is missing');
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) out.push('the authorisation endpoint is not HTTPS');
  if (/(^|\s)token(\s|$)/.test(type)) out.push('response_type includes "token" (the implicit flow), which RFC 9700 says not to use; use code with PKCE');
  if (/(^|\s)code(\s|$)/.test(type) && !params.has('code_challenge')) out.push('no PKCE code_challenge: RFC 9700 asks every client, public or confidential, to use PKCE');
  if (params.get('code_challenge_method') === 'plain') out.push('code_challenge_method is plain; use S256 unless the client cannot hash');
  if (params.has('code_challenge') && !params.has('code_challenge_method')) out.push('code_challenge_method is missing, so servers assume plain; add code_challenge_method=S256');
  if (!params.get('state') && !params.has('code_challenge')) out.push('no state: without it (or PKCE) the redirect is open to CSRF');
  const redirect = params.get('redirect_uri');
  if (redirect) {
    try {
      const target = new URL(redirect);
      if (target.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) out.push('redirect_uri uses plain http on a non-loopback host');
      if (target.hash) out.push('redirect_uri must not contain a fragment (#)');
    } catch {
      if (!/^[a-z][a-z0-9+.-]*:/i.test(redirect)) out.push('redirect_uri is not an absolute URI');
    }
  }
  if (scopes.includes('openid') && /id_token/.test(type) && !params.get('nonce')) out.push('an id_token is requested from the front channel without a nonce, which OpenID Connect requires');
  return out;
}

function inspect(url: URL) {
  const params = url.searchParams;
  const list = [...params].map(([name, value]) => ({ name, value, meaning: Object.hasOwn(KNOWN, name) ? KNOWN[name]! : '' }));
  const notes = warnings(params, url);
  const width = Math.max(...list.map((p) => p.name.length), 0);
  const text = [
    `endpoint: ${url.origin}${url.pathname}`,
    ...list.map((p) => `${p.name.padEnd(width)}  ${p.value}`),
    ...(notes.length ? ['', ...notes.map((n) => `warning: ${n}`)] : []),
  ].join('\n');
  return { text, data: { endpoint: `${url.origin}${url.pathname}`, parameters: list, scopes: (params.get('scope') ?? '').split(/\s+/).filter(Boolean), warnings: notes } };
}

export const oauthUrl: Engine = {
  id: 'oauth-url',
  params: {
    url: { type: 'string', description: 'build: the authorisation endpoint, such as https://accounts.example.com/oauth2/authorize. inspect: a whole authorisation URL to take apart.', required: true },
    mode: { type: 'enum', values: ['build', 'inspect'], description: 'build adds the parameters below to the endpoint; inspect lists the parameters of an existing URL and flags risky choices.', default: 'build' },
    clientId: { type: 'string', description: 'client_id.', default: '' },
    redirectUri: { type: 'string', description: 'redirect_uri.', default: '' },
    scope: { type: 'string', description: 'scope, space-separated, such as "openid email profile".', default: '' },
    responseType: { type: 'enum', values: ['code', 'token', 'id_token', 'code id_token', 'id_token token'], description: 'response_type. code is the authorisation code flow, the one to use.', default: 'code', asWritten: true },
    state: { type: 'string', description: 'state. Empty makes a random one (128 bits).', default: '' },
    codeChallenge: { type: 'string', description: 'PKCE code_challenge (from pkce-generator); code_challenge_method is then S256.', default: '' },
    nonce: { type: 'string', description: 'OpenID Connect nonce.', default: '' },
    extra: { type: 'text', description: 'More parameters, one key=value per line (such as prompt=consent or access_type=offline).', default: '' },
  },
  run({ url, mode, clientId, redirectUri, scope, responseType, state, codeChallenge, nonce, extra }) {
    let endpoint: URL;
    try {
      endpoint = new URL(String(url).trim());
    } catch {
      throw new ToolError('url must be an absolute URL, such as https://auth.example.com/authorize');
    }
    if (mode === 'inspect') return inspect(endpoint);
    if (!clientId) throw new ToolError('clientId is required to build an authorisation URL');
    const params = endpoint.searchParams;
    const set = (name: string, value: string) => { if (value) params.set(name, value); };
    set('response_type', responseType);
    set('client_id', clientId);
    set('redirect_uri', redirectUri);
    set('scope', scope.trim().split(/\s+/).filter(Boolean).join(' '));
    set('state', state || toBase64Url(randomBytes(16)));
    if (codeChallenge) {
      if (!/^[A-Za-z0-9_-]{43}$/.test(codeChallenge)) throw new ToolError('codeChallenge must be an S256 challenge: 43 Base64URL characters');
      params.set('code_challenge', codeChallenge);
      params.set('code_challenge_method', 'S256');
    }
    set('nonce', nonce);
    for (const line of String(extra).split(/\r\n|\r|\n/).map((l) => l.trim()).filter(Boolean)) {
      const at = line.indexOf('=');
      if (at <= 0) throw new ToolError(`extra line "${line}" is not key=value`);
      params.set(line.slice(0, at).trim(), line.slice(at + 1).trim());
    }
    // URLSearchParams writes spaces as "+"; %20 is understood everywhere and is what RFC 3986 means.
    endpoint.search = params.toString().replace(/\+/g, '%20');
    const built = endpoint.toString();
    const result = inspect(new URL(built));
    return { text: [built, ...result.data.warnings.map((w) => `warning: ${w}`)].join('\n'), data: { url: built, parameters: result.data.parameters, warnings: result.data.warnings } };
  },
};
