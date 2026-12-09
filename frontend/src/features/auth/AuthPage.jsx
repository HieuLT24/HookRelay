import React, { useState } from 'react';
import { getCurrentUser, login, register } from './authApi';

function AuthPage({ onAuthenticated, sessionMessage = '' }) {
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState({ type: '', message: '' });
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setStatus({ type: '', message: '' });
    try {
      if (mode === 'register') {
        await register({ email, password });
        setMode('login');
        setPassword('');
        setStatus({ type: 'success', message: 'Account created. Sign in to continue.' });
      } else {
        const result = await login({ email, password });
        const user = await getCurrentUser(result.accessToken);
        onAuthenticated(user, result.accessToken);
      }
    } catch (error) {
      setStatus({ type: 'error', message: error.message });
    } finally {
      setBusy(false);
    }
  }

  function selectMode(nextMode) {
    setMode(nextMode);
    setPassword('');
    setStatus({ type: '', message: '' });
  }

  return (
    <main className="auth-shell">
      <section className="signal-panel">
        <div className="brand-lockup"><span className="brand-mark" aria-hidden="true">↗</span><span>HookRelay</span></div>
        <div className="signal-copy"><p className="eyebrow">Reliable event infrastructure</p><h1>Keep the signal moving.</h1><p className="lede">Route webhooks with confidence, visibility, and a clean handoff from producer to receiver.</p></div>
        <div className="signal-map" aria-hidden="true"><span className="map-line map-line-top" /><span className="map-line map-line-bottom" /><span className="map-node map-node-source" /><span className="map-node map-node-core"><span /></span><span className="map-node map-node-destination" /><span className="packet packet-one" /><span className="packet packet-two" /><span className="map-label map-label-source">PRODUCER</span><span className="map-label map-label-destination">RECEIVER</span></div>
        <div className="signal-footer"><span>Developer workspace</span><span>Delivery, made visible.</span></div>
      </section>

      <section className="form-panel">
        <div className="form-wrap">
          <div className="form-heading"><p className="eyebrow">Developer console</p><h2>{mode === 'login' ? 'Sign in to your relay.' : 'Create your relay account.'}</h2><p className="form-intro">One workspace for every event that matters.</p></div>
          <div className="mode-switch" aria-label="Authentication mode"><button className={mode === 'login' ? 'is-active' : ''} type="button" aria-pressed={mode === 'login'} disabled={busy} onClick={() => selectMode('login')}>Sign in</button><button className={mode === 'register' ? 'is-active' : ''} type="button" aria-pressed={mode === 'register'} disabled={busy} onClick={() => selectMode('register')}>Register</button></div>
          {sessionMessage && !status.message && <p className="form-message" role="status">{sessionMessage}</p>}
          <form onSubmit={handleSubmit} aria-busy={busy}>
            <fieldset className="auth-fields" disabled={busy}>
            <label htmlFor="email">Email</label><input id="email" type="email" autoComplete="email" placeholder="you@company.com" value={email} onChange={(event) => setEmail(event.target.value)} required />
            <div className="label-row"><label htmlFor="password">Password</label><span>8–128 characters</span></div><input id="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} placeholder="Enter your password" minLength="8" maxLength="128" value={password} onChange={(event) => setPassword(event.target.value)} required />
            </fieldset>
            {status.message && <p className={`form-message ${status.type}`} role={status.type === 'error' ? 'alert' : 'status'}>{status.message}</p>}
            <button className="button button-primary" type="submit" disabled={busy}><span>{busy ? 'Working…' : mode === 'login' ? 'Continue' : 'Create account'}</span><span aria-hidden="true">↗</span></button>
          </form>
          <p className="security-note">Sessions expire after one hour. Keep your credentials private.</p>
        </div>
      </section>
    </main>
  );
}

export default AuthPage;
