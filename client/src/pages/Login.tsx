import { useState } from 'react';
import { api } from '../api.ts';
import { ChevronRight, Compass } from '../icons.tsx';
import type { Me } from '../types.ts';
import ui from '../ui.module.css';
import css from './Login.module.css';

interface Props {
  me: Me;
  onChange: (me: Me) => void;
}

const NOT_HOUSEHOLD = 'This Google account is not part of the household.';

/** Why the last Google sign-in failed, from `?login=` on the way back, read once and taken off the address. */
function takeLoginError(): string | null {
  const why = new URLSearchParams(location.search).get('login');
  if (!why) return null;
  history.replaceState(null, '', location.pathname + location.hash);
  if (why === 'not-household') return NOT_HOUSEHOLD;
  if (why === 'cancelled') return null;
  if (why === 'throttled') return 'Too many attempts, try again later.';
  return 'Google sign-in did not work. Try again.';
}

/**
 * With Google sign-in: one button. Otherwise two steps: the shared household password, then which adult is holding
 * the phone.
 */
export function Login({ me, onChange }: Props) {
  const [loginError] = useState(takeLoginError);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onChange(await api.login(password));
      setPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'login failed');
    } finally {
      setBusy(false);
    }
  }

  async function choose(profileId: string) {
    setBusy(true);
    try {
      await api.chooseProfile(profileId);
      onChange(await api.me());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'could not select profile');
      setBusy(false);
    }
  }

  const picking = me.authenticated && me.profiles;

  if (me.google) {
    return (
      <div>
        <div className={css.brand}>
          <span className={css.mark}>
            <Compass size={28} />
          </span>
          <h1 className={css.wordmark}>What should we do today?</h1>
          <p className={css.sub}>A private family outing planner</p>
        </div>
        {loginError && <p className={ui.error}>{loginError}</p>}
        <a
          className={css.submit}
          href={loginError === NOT_HOUSEHOLD ? '/api/auth/google?choose=1' : '/api/auth/google'}
        >
          {loginError === NOT_HOUSEHOLD ? 'Use another Google account' : 'Sign in with Google'}
        </a>
      </div>
    );
  }

  return (
    <div>
      <div className={css.brand}>
        <span className={css.mark}>
          <Compass size={28} />
        </span>
        <h1 className={css.wordmark}>What should we do today?</h1>
        <p className={css.sub}>{picking ? 'Who is using the app?' : 'A private family outing planner'}</p>
      </div>

      {error && <p className={ui.error}>{error}</p>}

      {picking
        ? (
          <div className={css.profiles}>
            {me.profiles!.map((p) => (
              <button
                key={p.id}
                type='button'
                className={css.profile}
                disabled={busy}
                onClick={() => choose(p.id)}
              >
                <span className={css.initial}>{p.name.slice(0, 1).toUpperCase()}</span>
                <span className={css.profileName}>{p.name}</span>
                <ChevronRight size={20} className={css.chevron} />
              </button>
            ))}
          </div>
        )
        : (
          <form className={ui.cardRoomy} onSubmit={submit}>
            <label className={ui.field}>
              <span className={ui.fieldLabel}>Household password</span>
              <input
                className={ui.input}
                type='password'
                autoComplete='current-password'
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <button className={css.submit} type='submit' disabled={busy || !password}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
        )}
    </div>
  );
}
