/**
 * Runtime settings the shared code needs, set once by whichever entry point starts the app
 * (`main.ts` for Deno, `cloudflare/src/index.ts` for the Worker). Shared modules read this
 * instead of `Deno.env` or a Worker `env`, so they run unchanged on either.
 */
import type { AccessConfig } from './auth/access.ts';

export interface Config {
  /** Local development: cookies without `Secure`. */
  dev: boolean;
  /** PBKDF2 iterations for new password hashes. Workers refuses more than 100,000. */
  pbkdf2Iterations: number;
  /** Largest single photo accepted. The Worker keeps photos in D1, which stores at most 2 MB per value. */
  maxPhotoBytes: number;
  /**
   * Cloudflare Access in front (Worker only): every request must carry a valid Access token whose email belongs to a
   * profile. Replaces the password login and the profile picker. Null keeps the password login.
   */
  access: AccessConfig | null;
}

export const config: Config = {
  dev: false,
  pbkdf2Iterations: 100_000,
  maxPhotoBytes: 6 * 1024 * 1024,
  access: null,
};

export function configure(c: Partial<Config>) {
  Object.assign(config, c);
}
