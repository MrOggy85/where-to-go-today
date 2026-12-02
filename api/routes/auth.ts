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

/** Where Cloudflare Access ends its sign-in; the client goes there on Sign out in Access mode. */
const ACCESS_LOGOUT = '/cdn-cgi/access/logout';

const MAX_PASSWORD = 200;

/** Profiles are only listed after the password check, so names do not leak pre-auth. */
export async function getMe(auth: Auth | null): Promise<Response> {
  if (!auth) return jsonResponse({ authenticated: false, ...(config.access ? { access: true } : {}) }, 200);

  return jsonResponse({
    authenticated: true,
    household: { id: auth.householdId },
    profile: auth.profile,
    profiles: await listProfiles(auth.householdId),
    ...(config.access ? { access: true } : {}),
  });
}

export async function postLogin(req: Request, ip: string): Promise<Response> {
  // Under Cloudflare Access the password is not a way in at all.
  if (config.access) return errorResponse('not found', 404);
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
  // Under Cloudflare Access the signed-in email decides the profile.
  if (config.access) return errorResponse('not found', 404);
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
  if (config.access) return jsonResponse({ authenticated: false, logoutUrl: ACCESS_LOGOUT });
  if (auth) await destroySession(auth.sessionId);
  return withCookie(jsonResponse({ authenticated: false }), clearedCookie());
}
