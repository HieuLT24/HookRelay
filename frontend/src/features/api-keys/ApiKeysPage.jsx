import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createApiKey, listApiKeys, revokeApiKey } from './apiKeysApi.js';

const formatDate = (value) => new Date(value).toLocaleString();

export default function ApiKeysPage({ auth }) {
  const [keys, setKeys] = useState(null);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [mutationError, setMutationError] = useState('');
  const [notice, setNotice] = useState('');
  const [name, setName] = useState('');
  const [createdKey, setCreatedKey] = useState(null);
  const [copyState, setCopyState] = useState('');
  const [pending, setPending] = useState('');
  const [confirmingId, setConfirmingId] = useState(null);
  const [revokedIds, setRevokedIds] = useState([]);
  const request = useRef(null);
  const secretInput = useRef(null);

  const refreshKeys = useCallback(async (signal) => {
    setLoading(true);
    setListError('');
    try {
      const rows = await listApiKeys({ ...auth, signal });
      if (!signal.aborted) {
        setKeys(rows);
        setRevokedIds([]);
      }
    } catch (error) {
      if (!signal.aborted) setListError(`Unable to load key metadata: ${error.message}`);
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [auth]);

  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    setKeys(null);
    setCreatedKey(null);
    setName('');
    setNotice('');
    setMutationError('');
    setPending('');
    setConfirmingId(null);
    setRevokedIds([]);
    void refreshKeys(controller.signal).finally(() => {
      if (request.current === controller) request.current = null;
    });
    return () => {
      controller.abort();
      request.current?.abort();
    };
  }, [refreshKeys]);

  const isRevoked = (key) => Boolean(key.revokedAt) || revokedIds.includes(key.id);
  const activeCount = keys?.filter((key) => !isRevoked(key)).length ?? 0;
  const busy = loading || pending !== '';

  async function handleRefresh() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    await refreshKeys(controller.signal);
    if (request.current === controller) request.current = null;
  }

  async function handleCreate(event) {
    event.preventDefault();
    if (request.current || createdKey || keys === null || activeCount >= 10) return;
    const controller = new AbortController();
    request.current = controller;
    setPending('create');
    setMutationError('');
    setNotice('');
    setCopyState('');
    try {
      const result = await createApiKey(name === '' ? {} : { name }, { ...auth, signal: controller.signal });
      if (controller.signal.aborted) return;
      setCreatedKey({ id: result.id, key: result.key });
      setName('');
      setKeys((current) => [{
        id: result.id,
        name: result.name,
        prefix: result.prefix,
        createdAt: result.createdAt,
        revokedAt: result.revokedAt,
      }, ...current]);
      setNotice('API key created. Copy the secret before dismissing it or leaving this page.');
      await refreshKeys(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        setMutationError(error.status === 409 ? 'Maximum of 10 active API keys. Revoke a key before creating another.' : error.message);
      }
    } finally {
      if (!controller.signal.aborted) setPending('');
      if (request.current === controller) request.current = null;
    }
  }

  async function handleRevoke(key) {
    if (request.current || confirmingId !== key.id || isRevoked(key)) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(key.id);
    setMutationError('');
    setNotice('');
    try {
      await revokeApiKey(key.id, { ...auth, signal: controller.signal });
      if (controller.signal.aborted) return;
      setRevokedIds((current) => [...current, key.id]);
      setConfirmingId(null);
      if (createdKey?.id === key.id) setCreatedKey(null);
      setNotice('API key revoked. Producer requests using it will be rejected.');
      await refreshKeys(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        setMutationError(error.status === 404 ? 'This key was not found or is already revoked. Refresh the key metadata.' : error.message);
      }
    } finally {
      if (!controller.signal.aborted) setPending('');
      if (request.current === controller) request.current = null;
    }
  }

  async function handleCopy() {
    setCopyState('pending');
    try {
      await navigator.clipboard.writeText(createdKey.key);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
      secretInput.current?.focus();
      secretInput.current?.select();
    }
  }

  return (
    <section className="console-panel" aria-labelledby="api-keys-heading">
      <div className="console-section-heading">
        <h2 id="api-keys-heading">Producer API keys</h2>
        <p>Create credentials for event ingestion. Secrets are shown once and kept only on this page.</p>
      </div>

      <form className="console-form" onSubmit={handleCreate}>
        <label className="console-field" htmlFor="api-key-name">
          <span>Name (optional)</span>
          <input id="api-key-name" value={name} maxLength={100} onChange={(event) => setName(event.target.value)} disabled={busy || Boolean(createdKey)} placeholder="Production producer" />
        </label>
        <div className="console-actions">
          <button className="console-button is-primary" type="submit" disabled={busy || keys === null || activeCount >= 10 || Boolean(createdKey)}>
            {pending === 'create' ? 'Creating…' : 'Create API key'}
          </button>
          {keys !== null && <span>{activeCount} / 10 active keys</span>}
        </div>
        {activeCount >= 10 && <p className="console-message">Revoke an active key before creating another.</p>}
      </form>

      {notice && <p className="console-message success" role="status">{notice}</p>}
      {mutationError && <p className="console-message error" role="alert">{mutationError}</p>}
      {createdKey && (
        <section className="console-secret" aria-labelledby="new-api-key-heading">
          <h3 id="new-api-key-heading">Save your new API key</h3>
          <p>This secret cannot be retrieved again. Copy and dismiss it before creating another key.</p>
          <label className="console-field" htmlFor="new-api-key">
            <span>New API key</span>
            <input ref={secretInput} id="new-api-key" className="console-code" value={createdKey.key} readOnly autoComplete="off" spellCheck={false} onFocus={(event) => event.target.select()} />
          </label>
          <div className="console-actions">
            <button className="console-button" type="button" onClick={handleCopy} disabled={busy || copyState === 'pending'}>{copyState === 'pending' ? 'Copying…' : 'Copy key'}</button>
            <button className="console-button" type="button" disabled={copyState === 'pending'} onClick={() => { setCreatedKey(null); setCopyState(''); setNotice(''); }}>Dismiss secret</button>
          </div>
          {copyState === 'copied' && <p className="console-message success" role="status">API key copied.</p>}
          {copyState === 'failed' && <p className="console-message error" role="alert">Copy failed. Select the key above and copy it manually.</p>}
        </section>
      )}

      <div className="console-toolbar">
        <h3>Key metadata</h3>
        <button className="console-button" type="button" disabled={busy} onClick={handleRefresh}>{loading ? 'Refreshing…' : 'Refresh'}</button>
      </div>
      {listError && <p className="console-message error" role="alert">{listError} {keys !== null && 'The metadata shown may be out of date.'}</p>}
      {loading && <p className="console-empty" role="status">Loading key metadata…</p>}
      {!loading && keys?.length === 0 && <p className="console-empty">No API keys yet. Create one to send events from your producer.</p>}
      {keys?.length > 0 && (
        <div className="console-table-wrap">
          <table className="console-table" aria-label="API key metadata" aria-busy={busy}>
            <thead><tr><th scope="col">Name / ID</th><th scope="col">Prefix</th><th scope="col">Created</th><th scope="col">Status</th><th scope="col">Revoked</th><th scope="col">Action</th></tr></thead>
            <tbody>
              {keys.map((key) => (
                <tr key={key.id}>
                  <td><strong>{key.name || 'Unnamed key'}</strong><div className="console-code">{key.id}</div></td>
                  <td><code className="console-code">{key.prefix}…</code></td>
                  <td><time dateTime={key.createdAt}>{formatDate(key.createdAt)}</time></td>
                  <td><span className={`console-badge ${isRevoked(key) ? 'revoked' : 'active'}`}>{isRevoked(key) ? 'Revoked' : 'Active'}</span></td>
                  <td>{key.revokedAt ? <time dateTime={key.revokedAt}>{formatDate(key.revokedAt)}</time> : isRevoked(key) ? 'Timestamp pending refresh' : '—'}</td>
                  <td>
                    {!isRevoked(key) && (confirmingId === key.id ? (
                      <div>
                        <p>Revoke this key? Producer access stops immediately.</p>
                        <div className="console-actions">
                          <button className="console-button is-danger" type="button" disabled={busy} onClick={() => handleRevoke(key)}>{pending === key.id ? 'Revoking…' : 'Confirm revoke'}</button>
                          <button className="console-button" type="button" disabled={busy} onClick={() => setConfirmingId(null)}>Cancel</button>
                        </div>
                      </div>
                    ) : <button className="console-button is-danger" type="button" disabled={busy} aria-label={`Revoke ${key.name || key.prefix}`} onClick={() => setConfirmingId(key.id)}>Revoke</button>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
