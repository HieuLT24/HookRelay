import React, { useCallback, useEffect, useMemo, useState } from 'react';
import DeliveryEnginePage from '../features/delivery/DeliveryPage';
import AuthPage from '../features/auth/AuthPage';
import { getCurrentUser } from '../features/auth/authApi';
import { clearAccessToken, getAccessToken, saveAccessToken } from '../features/auth/authStorage';

export default function App() {
  const [session, setSession] = useState({ loading: true, user: null, token: null });
  const [message, setMessage] = useState('');
  const [bootstrapError, setBootstrapError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const token = getAccessToken();
    if (!token) {
      setSession({ loading: false, user: null, token: null });
      return;
    }
    let current = true;
    setBootstrapError('');
    setSession({ loading: true, user: null, token: null });
    getCurrentUser(token).then((user) => {
      if (current) setSession({ loading: false, user, token });
    }).catch((error) => {
      if (!current) return;
      if (error.status === 401) {
        clearAccessToken();
        setMessage('Your session expired. Sign in again.');
      } else {
        setBootstrapError(error.message);
      }
      setSession({ loading: false, user: null, token: null });
    });
    return () => { current = false; };
  }, [retry]);

  const signOut = useCallback((reason = 'Signed out.') => {
    clearAccessToken();
    setSession({ loading: false, user: null, token: null });
    setBootstrapError('');
    setMessage(reason);
  }, []);
  const expireSession = useCallback(() => {
    if (getAccessToken() === session.token) signOut('Your session expired. Sign in again.');
  }, [session.token, signOut]);
  const auth = useMemo(() => ({ token: session.token, onUnauthorized: expireSession }), [session.token, expireSession]);

  function signIn(user, token) {
    saveAccessToken(token);
    setMessage('');
    setSession({ loading: false, user, token });
  }

  if (session.loading || bootstrapError) {
    return <main className="session-screen"><section aria-busy={session.loading}>
      <h1>HookRelay</h1>
      {bootstrapError ? <>
        <p role="alert">{bootstrapError}</p>
        <button type="button" onClick={() => setRetry((value) => value + 1)}>Retry connection</button>
        <button type="button" onClick={() => signOut()}>Back to sign in</button>
      </> : <p role="status">Checking your session…</p>}
    </section></main>;
  }

  return session.user
    ? <DeliveryEnginePage key={session.user.id} user={session.user} auth={auth} onSignOut={() => signOut()} />
    : <AuthPage onAuthenticated={signIn} sessionMessage={message} />;
}
