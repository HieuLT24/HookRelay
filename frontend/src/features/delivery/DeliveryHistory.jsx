import React, { useEffect, useState } from 'react';
import { apiRequest } from '../../lib/apiClient.js';
import { deliveryListPath, pageSize } from './deliveryQuery.js';

const emptyFilters = { endpointId: '', status: '', from: '', to: '' };
const statuses = ['PENDING', 'IN_FLIGHT', 'RETRYING', 'SUCCEEDED', 'FAILED'];

function Timestamp({ value }) {
  return <time dateTime={value}>{new Date(value).toLocaleString()}</time>;
}

function Status({ value }) {
  return <span className={`console-badge delivery-status ${value.toLowerCase()}`}>{value.replace('_', ' ')}</span>;
}

function DeliveryDetail({ delivery, auth, reload }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function replay() {
    setBusy(true);
    setError('');
    try {
      await apiRequest('/deliveries/' + delivery.id + '/replay', { ...auth, method: 'POST' });
      reload();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <>
    <div className="console-toolbar"><h2>Delivery details</h2><Status value={delivery.status} /></div>
    <dl className="account-fields">
      <div><dt>Delivery ID</dt><dd><code>{delivery.id}</code></dd></div>
      <div><dt>Endpoint</dt><dd>{delivery.endpointUrl}<code className="console-code">{delivery.endpointId}</code></dd></div>
      <div><dt>Created</dt><dd><Timestamp value={delivery.createdAt} /></dd></div>
      {delivery.nextAttemptAt && <div><dt>Next retry</dt><dd><Timestamp value={delivery.nextAttemptAt} /></dd></div>}
      {delivery.lastError && <div><dt>Last error</dt><dd>{delivery.lastError}</dd></div>}
    </dl>
    {delivery.status === 'FAILED' && <button className="console-button is-primary" type="button" disabled={busy} onClick={replay}>{busy ? 'Queuing?' : 'Replay delivery'}</button>}
    {error && <p role="alert">{error}</p>}
    <h3>Attempt history</h3>
    {delivery.attempts.length === 0 ? <p>No attempts recorded.</p> : <div className="console-table-wrap">
      <table className="console-table" aria-label="Attempt history">
        <thead><tr><th scope="col">Attempt</th><th scope="col">Started</th><th scope="col">Result</th><th scope="col">Duration</th></tr></thead>
        <tbody>{delivery.attempts.map(attempt => <tr key={attempt.attemptNumber}>
          <th scope="row">{attempt.attemptNumber}</th><td><Timestamp value={attempt.startedAt} /></td>
          <td>{attempt.statusCode != null && <strong>HTTP {attempt.statusCode}</strong>}
            {attempt.error && <div>{attempt.error}</div>}
            {attempt.statusCode == null && !attempt.error && 'Awaiting result'}</td>
          <td>{attempt.durationMs == null ? '—' : `${attempt.durationMs} ms`}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    <h3>Related event</h3>
    <p><strong>{delivery.event.type}</strong><code className="console-code">{delivery.event.id}</code>
      <Timestamp value={delivery.event.createdAt} /></p>
    <details className="delivery-payload"><summary>Event payload</summary>
      <pre>{JSON.stringify(delivery.event.payload, null, 2)}</pre></details>
  </>;
}

export default function DeliveryHistory({ auth }) {
  const [draft, setDraft] = useState(emptyFilters);
  const [filters, setFilters] = useState(emptyFilters);
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState(null);
  const [revision, setRevision] = useState(0);
  const [response, setResponse] = useState(null);
  const path = selectedId ? '/deliveries/' + encodeURIComponent(selectedId) : deliveryListPath(filters, page);
  const current = response?.path === path && response.revision === revision ? response : null;
  const data = current?.data;

  useEffect(() => {
    const controller = new AbortController();
    apiRequest(path, { ...auth, signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setResponse({ path, revision, data: result });
    }).catch(error => {
      if (!controller.signal.aborted) setResponse({ path, revision, error: error.message });
    });
    return () => controller.abort();
  }, [auth, path, revision]);

  function changeFilter(event) {
    const { name, value } = event.target;
    setDraft(previous => ({ ...previous, [name]: value }));
  }

  function applyFilters(values) {
    setFilters(values);
    setPage(1);
    setRevision(r => r + 1);
  }

  const pageCount = data && !selectedId ? Math.max(1, Math.ceil(data.total / pageSize)) : 1;
  return <section className="console-panel delivery-history" aria-label="Delivery history">
    <div className="console-toolbar">
      {selectedId
        ? <button type="button" className="console-button" onClick={() => setSelectedId(null)}>Back to deliveries</button>
        : <h2>Delivery history</h2>}
      <button type="button" className="console-button" disabled={!current} onClick={() => setRevision(r => r + 1)}>Refresh</button>
    </div>
    {!selectedId && <form className="console-form" onSubmit={event => { event.preventDefault(); applyFilters(draft); }}>
      <div className="delivery-filters">
        <label className="console-field">Endpoint ID
          <input name="endpointId" value={draft.endpointId} onChange={changeFilter} list="delivery-endpoints" placeholder="All endpoints" />
        </label>
        <datalist id="delivery-endpoints">{Array.from(new Map(data?.items?.map(d => [d.endpointId, d.endpointUrl]))).map(([id, url]) =>
          <option key={id} value={id}>{url}</option>)}</datalist>
        <label className="console-field">Status
          <select name="status" value={draft.status} onChange={changeFilter}>
            <option value="">All statuses</option>
            {statuses.map(value => <option key={value} value={value}>{value.replace('_', ' ')}</option>)}
          </select>
        </label>
        <label className="console-field">Created from
          <input type="datetime-local" name="from" value={draft.from} onChange={changeFilter} max={draft.to || undefined} />
        </label>
        <label className="console-field">Created through
          <input type="datetime-local" name="to" value={draft.to} onChange={changeFilter} min={draft.from || undefined} />
        </label>
      </div>
      <div className="console-actions">
        <button type="submit" className="console-button is-primary">Apply filters</button>
        {(Object.values(draft).some(Boolean) || Object.values(filters).some(Boolean)) &&
          <button type="button" className="console-button" onClick={() => { setDraft(emptyFilters); applyFilters(emptyFilters); }}>Clear filters</button>}
      </div>
    </form>}
    {!current && <p role="status">{selectedId ? 'Loading delivery details…' : 'Loading deliveries…'}</p>}
    {current?.error && <p className="console-message error" role="alert">{current.error}</p>}
    {data && selectedId && <DeliveryDetail key={data.id} delivery={data} auth={auth} reload={() => setRevision(r => r + 1)} />}
    {data && !selectedId && <>
      {data.items.length ? <div className="console-table-wrap"><table className="console-table delivery-table" aria-label="Deliveries">
        <thead><tr><th scope="col">Event / endpoint</th><th scope="col">Status</th><th scope="col">Attempts</th><th scope="col">Created</th></tr></thead>
        <tbody>{data.items.map(delivery => <tr key={delivery.id}>
          <td><button type="button" className="delivery-link" onClick={() => setSelectedId(delivery.id)}
            aria-label={`View ${delivery.eventType} delivery ${delivery.id}`}>{delivery.eventType}</button>
            <code className="console-code">{delivery.endpointUrl}</code></td>
          <td><Status value={delivery.status} /></td><td>{delivery.attemptCount}</td>
          <td><Timestamp value={delivery.createdAt} /></td>
        </tr>)}</tbody>
      </table></div> : <p className="console-empty">{Object.values(filters).some(Boolean)
        ? 'No deliveries match these filters.' : 'No deliveries yet. Send an event to a subscribed endpoint to see its history.'}</p>}
      {(data.total > 0 || page > 1) && <nav className="console-toolbar delivery-pagination" aria-label="Delivery pages">
        <span>{data.total} {data.total === 1 ? 'delivery' : 'deliveries'} · Page {page} of {pageCount}</span>
        <div className="console-actions">
          <button type="button" className="console-button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <button type="button" className="console-button" disabled={page >= pageCount} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      </nav>}
    </>}
  </section>;
}
