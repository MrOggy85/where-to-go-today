-- Cloudflare Access mode: the verified sign-in email picks the profile. Lower-case, at
-- most one profile per address; NULL for a profile nobody signs in as. Set with
-- set-email.sh, never in this public repo.
ALTER TABLE profiles ADD COLUMN email TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS profiles_email ON profiles(email);
