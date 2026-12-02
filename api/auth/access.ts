import { config } from '../config.ts';

/**
 * Cloudflare Access in front of the app (`config.access` set): the edge signs every request it lets through with a
 * JWT in `Cf-Access-Jwt-Assertion`. This checks that token itself (signature, audience, issuer, expiry) rather than
 * trusting the edge, so a misconfigured Access application fails closed instead of opening the app.
 *
 * Runtime-free: WebCrypto and fetch only. The signing keys come from the team domain's certs endpoint and are cached;
 * an unknown key id triggers one refetch, which is how Cloudflare's key rotation shows up.
 */

export interface AccessConfig {
  /** `<team>.cloudflareaccess.com` */
  teamDomain: string;
  /** The Access application's Audience (AUD) tag. */
  aud: string;
}

export interface AccessIdentity {
  email: string;
  /** Access's user id plus the token's issue time: one value per sign-in, for the logs' `sid`. */
  login: string;
}

const HEADER = 'cf-access-jwt-assertion';
const KEYS_TTL_MS = 60 * 60 * 1000;
const REFETCH_GAP_MS = 60 * 1000;

let keys = new Map<string, CryptoKey>();
let keysAt = 0;

async function loadKeys(teamDomain: string) {
  const resp = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!resp.ok) throw new Error(`access certs: ${resp.status}`);
  const body = await resp.json() as { keys?: (JsonWebKey & { kid?: string })[] };
  const next = new Map<string, CryptoKey>();
  for (const jwk of body.keys ?? []) {
    if (!jwk.kid || jwk.kty !== 'RSA') continue;
    next.set(
      jwk.kid,
      await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']),
    );
  }
  keys = next;
  keysAt = Date.now();
}

async function keyFor(teamDomain: string, kid: string): Promise<CryptoKey | null> {
  const age = Date.now() - keysAt;
  if (age > KEYS_TTL_MS || (!keys.has(kid) && age > REFETCH_GAP_MS)) await loadKeys(teamDomain);
  return keys.get(kid) ?? null;
}

function b64url(s: string): Uint8Array<ArrayBuffer> {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

function part<T>(s: string): T {
  return JSON.parse(new TextDecoder().decode(b64url(s))) as T;
}

/** The verified identity on this request, or null. Never throws for a bad token; a certs outage throws. */
export async function accessIdentity(req: Request): Promise<AccessIdentity | null> {
  const ac = config.access;
  if (!ac) return null;
  const token = req.headers.get(HEADER);
  if (!token) return null;

  const segs = token.split('.');
  if (segs.length !== 3) return null;

  let header: { alg?: string; kid?: string };
  let claims: {
    aud?: string | string[];
    iss?: string;
    exp?: number;
    nbf?: number;
    iat?: number;
    email?: string;
    sub?: string;
  };
  try {
    header = part(segs[0]);
    claims = part(segs[1]);
  } catch {
    return null;
  }
  if (header.alg !== 'RS256' || !header.kid) return null;

  const key = await keyFor(ac.teamDomain, header.kid);
  if (!key) return null;
  let ok = false;
  try {
    ok = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      b64url(segs[2]),
      new TextEncoder().encode(`${segs[0]}.${segs[1]}`),
    );
  } catch {
    return null;
  }
  if (!ok) return null;

  const now = Date.now() / 1000;
  const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!auds.includes(ac.aud)) return null;
  if (claims.iss !== `https://${ac.teamDomain}`) return null;
  if (typeof claims.exp !== 'number' || claims.exp < now - 30) return null;
  if (typeof claims.nbf === 'number' && claims.nbf > now + 30) return null;
  if (typeof claims.email !== 'string' || !claims.email) return null;

  return { email: claims.email.toLowerCase(), login: `access:${claims.sub ?? ''}:${claims.iat ?? ''}` };
}
