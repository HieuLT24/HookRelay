import React, { useEffect, useState } from 'react';
import { apiRequest } from '../../lib/apiClient.js';

export default function EventHistory({auth}) {
  const [page, setPage] = useState(1);
  const [id, setId] = useState('');
  const [type, setType] = useState('');
  const [draft, setDraft] = useState('');
  const [response, setResponse] = useState(null);
  const path = id ? '/events/' + id : '/events?' + new URLSearchParams({page, limit: 20, ...(type ? {type} : {})});
  useEffect(() => {
    const controller = new AbortController();
    apiRequest(path, {...auth, signal: controller.signal})
      .then(data => { if (!controller.signal.aborted) setResponse({path, data}); })
      .catch(error => { if (!controller.signal.aborted) setResponse({path, error: error.message}); });
    return () => controller.abort();
  }, [auth, path]);
  const current = response?.path === path ? response : null;
  const data = current?.data;
  return <section className="console-panel">
    <h2>Event history</h2>
    {id ? <button type="button" className="console-button" onClick={() => setId('')}>Back to events</button> :
      <form className="console-actions" onSubmit={e => { e.preventDefault(); setPage(1); setType(draft); }}>
        <label>Event type <input value={draft} onChange={e => setDraft(e.target.value)} placeholder="All types" /></label>
        <button className="console-button">Filter</button>
      </form>}
    {!current && <p role="status">Loading events?</p>}
    {current?.error && <p role="alert">{current.error}</p>}
    {data && (id ? <>
      <h3>{data.type}</h3><code>{data.id}</code>
      <pre>{JSON.stringify(data.payload, null, 2)}</pre>
      <h3>Deliveries</h3>
      {data.deliveries.length ? <ul>{data.deliveries.map(d => <li key={d.id}><code>{d.id}</code> ? {d.status} ? endpoint {d.endpointId}</li>)}</ul>
        : <p>No matching endpoints when this event was accepted.</p>}
    </> : <>
      {!data.items.length && <p>No events found.</p>}
      <ul>{data.items.map(e => <li key={e.id}><button type="button" className="delivery-link" onClick={() => setId(e.id)}>{e.type}</button>
        {' ? '}{new Date(e.createdAt).toLocaleString()} ? <code>{e.id}</code></li>)}</ul>
      <div className="console-actions"><button type="button" className="console-button" disabled={page <= 1} onClick={() => setPage(page-1)}>Previous</button>
        <span>Page {page}</span><button type="button" className="console-button" disabled={page*20 >= data.total} onClick={() => setPage(page+1)}>Next</button></div>
    </>)}
  </section>;
}
