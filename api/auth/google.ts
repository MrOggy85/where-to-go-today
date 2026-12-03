/**
 * Sign in with Google: OpenID Connect authorization code flow with PKCE, for a server that keeps the client secret.
 *
 * Self-contained on purpose (no imports from this app, WebCrypto and fetch only, so it runs on Deno and Workers):
 * the next app copies this file. The app supplies its routes, its cookie names and what an email means to it.
 *
 *   GET /start     -> begin(): redirect to Google, plus a short-lived cookie holding state, nonce and PKCE verifier
 *   GET /callback  -> finish(): checks state, exchanges the code with the secret, checks the ID token, gives the email
 *
 * The ID token comes straight from Google's token endpoint over TLS, in exchange for our secret, so its signature
 * need not be checked (OpenID Connect Core 3.1.3.7); its issuer, audience, expiry and nonce are.
 */

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
}

export interface FlowCookie {
  /** `__Host-` prefixed in production: only this exact host can set it, never a sibling subdomain. */
  name: string;
  secure: boolean;
}

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const FLOW_SECONDS = 600;

function b64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function random(n = 32) {
  return b64url(crypto.getRandomValues(new Uint8Array(n)));
}

function cookieHeader(c: FlowCookie, value: string, maxAge: number) {
  // Lax: the cookie must come back on Google's top-level redirect to the callback.
  return [`${c.name}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`]
    .concat(c.secure ? ['Secure'] : []).join('; ');
}

function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq !== -1 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

/** The redirect to Google. `chooseAccount` shows Google's account chooser instead of reusing the signed-in one. */
export async function begin(
  cfg: GoogleConfig,
  redirectUri: string,
  cookie: FlowCookie,
  opts: { chooseAccount?: boolean } = {},
): Promise<Response> {
  const state = random();
  const nonce = random();
  const verifier = random();
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));

  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email',
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    ...(opts.chooseAccount ? { prompt: 'select_account' } : {}),
  }).toString();

  return new Response(null, {
    status: 302,
    headers: {
      location: url.toString(),
      'set-cookie': cookieHeader(cookie, `${state}.${nonce}.${verifier}`, FLOW_SECONDS),
      'cache-control': 'no-store',
    },
  });
}

export type FinishResult =
  | { ok: true; email: string }
  | { ok: false; reason: 'cancelled' | 'state' | 'exchange' | 'token' | 'unverified' };

/** Header that ends the flow cookie; send it with whatever finish() leads to. */
export function clearFlowCookie(cookie: FlowCookie) {
  return cookieHeader(cookie, '', 0);
}

/** Checks Google's redirect back and returns the verified email, lower-case. */
export async function finish(
  cfg: GoogleConfig,
  redirectUri: string,
  cookie: FlowCookie,
  req: Request,
  fetchFn: typeof fetch = fetch,
): Promise<FinishResult> {
  const url = new URL(req.url);
  if (url.searchParams.get('error')) return { ok: false, reason: 'cancelled' };

  const [state, nonce, verifier] = (readCookie(req, cookie.name) ?? '').split('.');
  const code = url.searchParams.get('code');
  if (!state || !nonce || !verifier || !code || url.searchParams.get('state') !== state) {
    return { ok: false, reason: 'state' };
  }

  const resp = await fetchFn(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: verifier,
    }),
  });
  if (!resp.ok) return { ok: false, reason: 'exchange' };
  const idToken = ((await resp.json()) as { id_token?: string }).id_token;
  const payload = idToken?.split('.')[1];
  if (!payload) return { ok: false, reason: 'token' };

  let claims: { iss?: string; aud?: string; exp?: number; nonce?: string; email?: string; email_verified?: boolean };
  try {
    const b = atob(payload.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - payload.length % 4) % 4));
    claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(b, (c) => c.charCodeAt(0))));
  } catch {
    return { ok: false, reason: 'token' };
  }
  if (!ISSUERS.includes(claims.iss ?? '') || claims.aud !== cfg.clientId || claims.nonce !== nonce) {
    return { ok: false, reason: 'token' };
  }
  if (typeof claims.exp !== 'number' || claims.exp < Date.now() / 1000) return { ok: false, reason: 'token' };
  if (!claims.email || claims.email_verified !== true) return { ok: false, reason: 'unverified' };
  return { ok: true, email: claims.email.toLowerCase() };
}
