import {
  type Auth,
  clearedCookie,
  createSession,
  destroySession,
  selectProfile,
  sessionCookie,
  sessionTag,
  withCookie,
} from '../auth/session.ts';
import { loginAllowed, resetLoginAttempts } from '../auth/guard.ts';
import { verifyPassword } from '../auth/password.ts';
import { getHousehold, getProfile, listProfiles } from '../db/households.ts';
import { errorResponse, jsonResponse, readJson } from '../db/validate.ts';
import logger from '../logger.ts';
import { config } from '../config.ts';
import { begin, clearFlowCookie, finish, type FlowCookie } from '../auth/google.ts';
import { getProfileByEmail } from '../db/households.ts';

const CALLBACK = '/api/auth/google/callback';

function flowCookie(): FlowCookie {
  return config.dev ? { name: 'wstd_google', secure: false } : { name: '__Host-wstd_google', secure: true };
}

/** Must match the redirect URI registered with Google exactly; https always, except in local development. */
function redirectUri(url: URL) {
  return `${config.dev ? url.protocol : 'https:'}//${url.host}${CALLBACK}`;
}

function goTo(location: string, ...cookies: string[]) {
  const headers = new Headers({ location, 'cache-control': 'no-store' });
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(null, { status: 302, headers });
}

/** GET /api/auth/google: off to Google. `?choose=1` shows Google's account chooser. */
export async function getGoogleStart(url: URL): Promise<Response> {
  if (!config.google) return errorResponse('not found', 404);
  return await begin(config.google, redirectUri(url), flowCookie(), {
    chooseAccount: url.searchParams.get('choose') === '1',
  });
}

/** GET /api/auth/google/callback: Google's answer. Always ends on the app, `?login=<why>` when it failed. */
export async function getGoogleCallback(req: Request, url: URL, ip: string): Promise<Response> {
  if (!config.google) return errorResponse('not found', 404);
  const clear = clearFlowCookie(flowCookie());
  if (!await loginAllowed(ip)) return goTo('/?login=throttled', clear);

  const result = await finish(config.google, redirectUri(url), flowCookie(), req);
  if (!result.ok) {
    // A cancel on Google's page is not an attack; everything else counts towards the throttle like a wrong password.
    if (result.reason !== 'cancelled') logger.warn('login failed', { ip, method: 'google', reason: result.reason });
    return goTo(`/?login=${result.reason}`, clear);
  }

  const profile = await getProfileByEmail(result.email);
  if (!profile) {
    logger.warn('login failed', { ip, method: 'google', reason: 'not-household' });
    return goTo('/?login=not-household', clear);
  }

  await resetLoginAttempts(ip);
  const sessionId = await createSession(profile.householdId, profile.id);
  logger.info('login succeeded', { ip, sid: await sessionTag(sessionId), method: 'google', profileId: profile.id });
  return goTo('/', clear, sessionCookie(sessionId));
}

const MAX_PASSWORD = 200;

/** Profiles are only listed after the password check, so names do not leak pre-auth. */
export async function getMe(auth: Auth | null): Promise<Response> {
  if (!auth) return jsonResponse({ authenticated: false, ...(config.google ? { google: true } : {}) }, 200);

  return jsonResponse({
    authenticated: true,
    household: { id: auth.householdId },
    profile: auth.profile,
    profiles: await listProfiles(auth.householdId),
    ...(config.google ? { google: true } : {}),
  });
}

export async function postLogin(req: Request, ip: string): Promise<Response> {
  // With Google sign-in the password is not a way in at all.
  if (config.google) return errorResponse('not found', 404);
  if (!await loginAllowed(ip)) return errorResponse('too many attempts, try again later', 429);

  const parsed = await readJson<{ password?: unknown }>(req);
  if (!parsed.ok) return parsed.resp;

  const password = parsed.value.password;
  if (typeof password !== 'string' || !password || password.length > MAX_PASSWORD) {
    return errorResponse('invalid credentials', 401);
  }

  const household = await getHousehold();
  if (!household) return errorResponse('no household configured, run make seed', 503);

  if (!await verifyPassword(password, household.passwordHash)) {
    logger.warn('login failed', { ip });
    return errorResponse('invalid credentials', 401);
  }

  await resetLoginAttempts(ip);

  // Fresh session id on every login: nothing carries over from a previous one.
  const sessionId = await createSession(household.id);
  logger.info('login succeeded', { ip, sid: await sessionTag(sessionId) });

  return withCookie(
    jsonResponse({ authenticated: true, household: { id: household.id }, profiles: await listProfiles(household.id) }),
    sessionCookie(sessionId),
  );
}

export async function postProfile(req: Request, auth: Auth): Promise<Response> {
  // With Google sign-in the signed-in email decides the profile.
  if (config.google) return errorResponse('not found', 404);
  const parsed = await readJson<{ profileId?: unknown }>(req);
  if (!parsed.ok) return parsed.resp;

  const profileId = parsed.value.profileId;
  if (typeof profileId !== 'string') return errorResponse('profileId is required');

  const profile = await getProfile(auth.householdId, profileId);
  if (!profile) return errorResponse('unknown profile', 404);

  await selectProfile(auth.sessionId, profile.id);
  return jsonResponse({ profile });
}

export async function postLogout(auth: Auth | null): Promise<Response> {
  if (auth) await destroySession(auth.sessionId);
  return withCookie(jsonResponse({ authenticated: false }), clearedCookie());
}
