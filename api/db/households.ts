import { newId, nowIso, row, rows, run } from './db.ts';
import type { Profile } from './types.ts';

export interface Household {
  id: string;
  name: string;
  passwordHash: string;
  timezone: string;
}

interface HouseholdRow {
  id: string;
  name: string;
  password_hash: string;
  timezone: string;
}

/** v1 has exactly one household; the row is the whole tenancy boundary. */
export async function getHousehold(): Promise<Household | null> {
  const r = await row<HouseholdRow>('SELECT * FROM households ORDER BY created_at LIMIT 1');
  return r ? { id: r.id, name: r.name, passwordHash: r.password_hash, timezone: r.timezone } : null;
}

export async function createHousehold(
  name: string,
  passwordHash: string,
  timezone = 'Asia/Tokyo',
): Promise<Household> {
  const id = newId();
  await run(
    'INSERT INTO households (id, name, password_hash, timezone, created_at) VALUES (?, ?, ?, ?, ?)',
    id,
    name,
    passwordHash,
    timezone,
    nowIso(),
  );
  return { id, name, passwordHash, timezone };
}

export async function setHouseholdPassword(id: string, passwordHash: string) {
  await run('UPDATE households SET password_hash = ? WHERE id = ?', passwordHash, id);
}

export function listProfiles(householdId: string): Promise<Profile[]> {
  return rows<Profile>('SELECT id, name FROM profiles WHERE household_id = ? ORDER BY created_at', householdId);
}

export function getProfile(householdId: string, id: string): Promise<Profile | null> {
  return row<Profile>('SELECT id, name FROM profiles WHERE household_id = ? AND id = ?', householdId, id);
}

export async function createProfile(householdId: string, name: string): Promise<Profile> {
  const id = newId();
  await run(
    'INSERT INTO profiles (id, household_id, name, created_at) VALUES (?, ?, ?, ?)',
    id,
    householdId,
    name,
    nowIso(),
  );
  return { id, name };
}

/** The profile a verified sign-in email belongs to (Cloudflare Access mode). Emails are stored lower-case. */
export function getProfileByEmail(email: string): Promise<(Profile & { householdId: string }) | null> {
  return row<Profile & { householdId: string }>(
    'SELECT id, name, household_id AS householdId FROM profiles WHERE email = ?',
    email.toLowerCase(),
  );
}
