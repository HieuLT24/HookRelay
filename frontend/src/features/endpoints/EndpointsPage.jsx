import React, { useCallback, useEffect, useState } from 'react';
import { createEndpoint, deleteEndpoint, getEndpoint, listEndpoints, replayFailed, rotateSecret, updateEndpoint } from './endpointsApi.js';
import { buildEndpointBody } from './endpointForm.js';

const emptyEndpoint = { url: '', description: '', eventTypes: '', status: 'ACTIVE' };

export default function EndpointsPage({ auth }) {
  const [endpoints, setEndpoints] = useState(null);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [query, setQuery] = useState('');
  const [editor, setEditor] = useState(null);
  const [detailLoadingId, setDetailLoadingId] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState('');
  const [success, setSuccess] = useState('');
  const [maintenance, setMaintenance] = useState('');
  const busy = loading || Boolean(detailLoadingId) || saving || deleting || Boolean(maintenance);

  const loadEndpoints = useCallback(async (signal) => {
    setLoading(true);
    setListError('');
    try {
      const result = await listEndpoints({ ...auth, signal });
      if (!signal?.aborted) setEndpoints(result);
    } catch (error) {
      if (!signal?.aborted) setListError(`Could not refresh endpoints. ${error.message}`);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [auth]);

  useEffect(() => {
    const controller = new AbortController();
    loadEndpoints(controller.signal);
    return () => controller.abort();
  }, [loadEndpoints]);

  function closeEditor() {
    setEditor(null);
    setShowSecret(false);
    setFormError('');
  }

  function startCreate() {
    setEditor({ ...emptyEndpoint });
    setShowSecret(false);
    setDeleteTarget(null);
    setFormError('');
    setActionError('');
    setSuccess('');
  }

  async function openEndpoint(id) {
    closeEditor();
    setDeleteTarget(null);
    setActionError('');
    setSuccess('');
    setDetailLoadingId(id);
    try {
      const endpoint = await getEndpoint(id, auth);
      setEditor({ ...endpoint, original: endpoint, description: endpoint.description ?? '', eventTypes: JSON.stringify(endpoint.eventTypes, null, 2) });
    } catch (error) {
      setActionError(`Could not open endpoint. ${error.message}`);
    } finally {
      setDetailLoadingId('');
    }
  }

  function changeField(event) {
    const { name, value } = event.target;
    setEditor((current) => ({ ...current, [name]: value }));
  }

  async function saveEndpoint(event) {
    event.preventDefault();
    if (busy) return;
    let body;
    try {
      body = buildEndpointBody(editor);
    } catch (error) {
      setFormError(error.message);
      return;
    }
    if (editor.id && Object.keys(body).length === 0) {
      setSuccess('No changes to save.');
      closeEditor();
      return;
    }
    setSaving(true);
    setFormError('');
    setSuccess('');
    let saved;
    try {
      saved = editor.id ? await updateEndpoint(editor.id, body, auth) : await createEndpoint(body, auth);
    } catch (error) {
      setFormError(`Could not save endpoint. ${error.message}`);
      setSaving(false);
      return;
    }
    const configuration = { ...saved, signingSecret: '********' };
    setEndpoints((current) => editor.id
      ? (current ?? []).map((endpoint) => endpoint.id === saved.id ? configuration : endpoint)
      : [configuration, ...(current ?? [])]);
    setSuccess(editor.id ? 'Endpoint updated.' : 'Endpoint created. Open View / edit to access its signing secret.');
    closeEditor();
    setSaving(false);
    await loadEndpoints();
  }

  async function maintainEndpoint(action) {
    if (busy) return;
    setMaintenance(action);
    setActionError('');
    setSuccess('');
    try {
      if (action === 'rotate') {
        const result = await rotateSecret(editor.id, auth);
        setEditor(current => ({...current, signingSecret: result.signingSecret}));
        setShowSecret(false);
        setSuccess('Secret rotated. Update the receiver before ' + new Date(result.previousValidUntil).toLocaleString() + '.');
      } else {
        const result = await replayFailed(editor.id, auth);
        setSuccess(result.queued + ' failed deliveries queued for replay.');
      }
    } catch (error) { setActionError(error.message); }
    finally { setMaintenance(''); }
  }

  function confirmDelete(endpoint) {
    closeEditor();
    setDeleteTarget(endpoint);
    setActionError('');
    setSuccess('');
  }

  async function removeEndpoint() {
    if (busy) return;
    setDeleting(true);
    setActionError('');
    setSuccess('');
    try {
      await deleteEndpoint(deleteTarget.id, auth);
    } catch (error) {
      setActionError(`Could not delete endpoint. ${error.message}`);
      setDeleting(false);
      return;
    }
    setEndpoints((current) => current.filter((endpoint) => endpoint.id !== deleteTarget.id));
    setDeleteTarget(null);
    setSuccess('Endpoint deleted.');
    setDeleting(false);
    await loadEndpoints();
  }

  const search = query.trim().toLowerCase();
  const visibleEndpoints = (endpoints ?? []).filter((endpoint) =>
    [endpoint.id, endpoint.url, endpoint.description ?? '', endpoint.status, ...endpoint.eventTypes]
      .some((value) => value.toLowerCase().includes(search)));

  return (
    <section className="console-panel" aria-labelledby="endpoints-heading">
      <div className="console-toolbar">
        <div>
          <h2 id="endpoints-heading">Registered endpoints</h2>
          <p>Manage destinations and the events they receive.</p>
        </div>
        <div className="console-actions">
          <button className="console-button" type="button" disabled={busy} onClick={() => loadEndpoints()}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
          <button className="console-button is-primary" type="button" disabled={busy} onClick={startCreate}>Add endpoint</button>
        </div>
      </div>

      {success && <p className="console-message success" role="status">{success}</p>}
      {actionError && <p className="console-message error" role="alert">{actionError}</p>}
      {listError && <p className="console-message error" role="alert">{listError} Use Refresh to try again.</p>}
      {detailLoadingId && <p role="status">Loading endpoint details…</p>}

      {editor && (
        <form className="console-form" aria-labelledby="endpoint-editor-heading" onSubmit={saveEndpoint} aria-busy={saving}>
          <h2 className="console-section-heading" id="endpoint-editor-heading">{editor.id ? 'Edit endpoint' : 'Add endpoint'}</h2>
          {editor.id && <p>Endpoint ID: <code className="console-code">{editor.id}</code></p>}
          <div className="console-form-grid">
            <label className="console-field" htmlFor="endpoint-url">
              Full URL
              <input id="endpoint-url" name="url" type="url" required maxLength={2048} value={editor.url} onChange={changeField} disabled={busy} placeholder="https://receiver.example.com/webhooks" aria-describedby="endpoint-url-help" autoFocus />
            </label>
            <label className="console-field" htmlFor="endpoint-status">
              Status
              <select id="endpoint-status" name="status" value={editor.status} onChange={changeField} disabled={busy}>
                <option value="ACTIVE">ACTIVE</option>
                <option value="PAUSED">PAUSED</option>
                <option value="DISABLED">DISABLED</option>
              </select>
            </label>
          </div>
          <p id="endpoint-url-help">Use HTTPS on the standard port, without credentials or fragments. The server checks public destinations. HTTP requires development or test mode with insecure HTTP enabled.</p>
          <label className="console-field" htmlFor="endpoint-description">
            Description (optional)
            <textarea id="endpoint-description" name="description" maxLength={1000} rows={3} value={editor.description} onChange={changeField} disabled={busy} />
          </label>
          <label className="console-field" htmlFor="endpoint-event-types">
            Event types (JSON array)
            <textarea id="endpoint-event-types" name="eventTypes" required rows={3} value={editor.eventTypes} onChange={changeField} disabled={busy} placeholder={'["order.paid", "invoice.created"]'} aria-describedby="endpoint-event-types-help" />
          </label>
          <p id="endpoint-event-types-help">Enter an array of exact event names, such as <code>["order.paid", "invoice.created"]</code>. Only <code>*</code> matches all events; every other value matches literally. Use 1–100 unique types, up to 255 characters each.</p>
          {editor.id && (
            <div className="console-secret">
              <h3 className="console-section-heading">Signing secret</h3>
              <code className="console-code">{showSecret ? editor.signingSecret : '••••••••••••••••'}</code>
              <button className="console-button" type="button" aria-pressed={showSecret} disabled={busy} onClick={() => setShowSecret((shown) => !shown)}>
                {showSecret ? 'Hide signing secret' : 'Reveal signing secret'}
              </button>
              <div className="console-actions">
                <button type="button" className="console-button" disabled={busy} onClick={() => maintainEndpoint('rotate')}>Rotate signing secret</button>
                <button type="button" className="console-button" disabled={busy || editor.original.status !== 'ACTIVE'} onClick={() => maintainEndpoint('replay')}>Replay failed deliveries</button>
              </div>
              <p>Created <time dateTime={editor.createdAt}>{new Date(editor.createdAt).toLocaleString()}</time>. Updated <time dateTime={editor.updatedAt}>{new Date(editor.updatedAt).toLocaleString()}</time>.</p>
            </div>
          )}
          {formError && <p className="console-message error" role="alert">{formError}</p>}
          <div className="console-actions">
            <button className="console-button is-primary" type="submit" disabled={busy}>{saving ? 'Saving…' : editor.id ? 'Save changes' : 'Create endpoint'}</button>
            <button className="console-button" type="button" disabled={busy} onClick={closeEditor}>Cancel</button>
          </div>
        </form>
      )}

      {deleteTarget && (
        <section className="console-form" aria-labelledby="endpoint-delete-heading" aria-busy={deleting}>
          <h2 className="console-section-heading" id="endpoint-delete-heading">Delete endpoint?</h2>
          <p>Delete <code className="console-code">{deleteTarget.url}</code>? It will stop receiving new events. Existing delivery history is preserved.</p>
          <div className="console-actions">
            <button className="console-button is-danger" type="button" disabled={busy} onClick={removeEndpoint}>{deleting ? 'Deleting…' : 'Confirm delete'}</button>
            <button className="console-button" type="button" disabled={busy} onClick={() => { setDeleteTarget(null); setActionError(''); }} autoFocus>Cancel</button>
          </div>
        </section>
      )}

      <div className="console-toolbar">
        <p role="status">{loading ? 'Loading endpoints…' : endpoints !== null ? `${visibleEndpoints.length} of ${endpoints.length} endpoints` : 'Endpoints unavailable'}</p>
        <label className="console-field" htmlFor="endpoints-search">
          Search endpoints
          <input className="console-search" id="endpoints-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="URL, description, event type, status or ID" />
        </label>
      </div>
      {visibleEndpoints.length > 0 && (
        <div className="console-table-wrap">
          <table className="console-table" aria-label="Endpoints" aria-busy={loading}>
            <thead><tr><th scope="col">Endpoint</th><th scope="col">Event types</th><th scope="col">Status</th><th scope="col">Updated</th><th scope="col">Actions</th></tr></thead>
            <tbody>
              {visibleEndpoints.map((endpoint) => (
                <tr key={endpoint.id}>
                  <th scope="row"><code className="console-code">{endpoint.url}</code>{endpoint.description && <p>{endpoint.description}</p>}</th>
                  <td><code className="console-code">{endpoint.eventTypes.join(', ')}</code></td>
                  <td><span className={`console-badge ${endpoint.status.toLowerCase()}`}>{endpoint.status}</span></td>
                  <td><time dateTime={endpoint.updatedAt}>{new Date(endpoint.updatedAt).toLocaleString()}</time></td>
                  <td>
                    <div className="console-actions">
                      <button className="console-button" type="button" disabled={busy} onClick={() => openEndpoint(endpoint.id)} aria-label={`View or edit ${endpoint.url}`}>{detailLoadingId === endpoint.id ? 'Loading…' : 'View / edit'}</button>
                      <button className="console-button is-danger" type="button" disabled={busy} onClick={() => confirmDelete(endpoint)} aria-label={`Delete ${endpoint.url}`}>Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!loading && endpoints !== null && visibleEndpoints.length === 0 && (
        <p className="console-empty">{endpoints.length === 0 ? 'No endpoints yet. Add an endpoint to receive events.' : 'No endpoints match your search. Change or clear the search to see more.'}</p>
      )}
    </section>
  );
}
