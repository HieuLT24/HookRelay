import React, { useEffect, useRef, useState } from 'react';
import { ingestEvent } from './eventsApi.js';

export default function EventsPage() {
  const [type, setType] = useState('');
  const [payloadText, setPayloadText] = useState('{}');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [eventId, setEventId] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const producerKeyInput = useRef(null);
  const request = useRef(null);

  useEffect(() => {
    const input = producerKeyInput.current;
    return () => {
      input.value = '';
      request.current?.abort();
    };
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    if (request.current) return;
    setError('');
    setEventId('');
    let payload;
    try {
      payload = JSON.parse(payloadText);
    } catch {
      setError('Payload must be valid JSON.');
      return;
    }

    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    try {
      const result = await ingestEvent({ type, payload }, producerKeyInput.current.value, idempotencyKey, controller.signal);
      if (!controller.signal.aborted) setEventId(result.eventId);
    } catch (failure) {
      if (!controller.signal.aborted) {
        const messages = {
          401: 'The producer API key was rejected. Enter an active key and try again.',
          409: 'This Idempotency-Key was already used with different content. Use the original type and payload, or a new key for a new event.',
          413: 'The request is too large. The maximum body size is 256 KiB.',
        };
        setError(messages[failure.status] || failure.message || 'Unable to submit the event.');
      }
    } finally {
      if (!controller.signal.aborted) setPending(false);
      if (request.current === controller) request.current = null;
    }
  }

  return (
    <section className="console-panel" aria-labelledby="events-ingestion-heading">
      <div className="console-section-heading">
        <h2 id="events-ingestion-heading">Ingest an event</h2>
        <p>Submit an event using a producer API key. Acceptance does not confirm webhook delivery.</p>
      </div>
      <form className="console-form" onSubmit={handleSubmit}>
        <label className="console-field" htmlFor="event-producer-key">
          <span>Producer API key</span>
          <input ref={producerKeyInput} id="event-producer-key" type="password" required disabled={pending} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="hr_live_…" aria-describedby="event-producer-key-help" />
        </label>
        <p id="event-producer-key-help">Enter an active producer key. It is kept only in this field and cleared when you leave this page.</p>
        <div className="console-form-grid">
          <label className="console-field" htmlFor="event-type">
            <span>Event type</span>
            <input id="event-type" value={type} onChange={(event) => setType(event.target.value)} required maxLength={255} disabled={pending} placeholder="order.paid" />
          </label>
          <label className="console-field" htmlFor="event-idempotency-key">
            <span>Idempotency-Key (optional)</span>
            <input id="event-idempotency-key" value={idempotencyKey} onChange={(event) => setIdempotencyKey(event.target.value)} disabled={pending} autoComplete="off" spellCheck={false} aria-describedby="event-idempotency-help" />
          </label>
        </div>
        <p id="event-idempotency-help">Use 1–255 visible ASCII characters without spaces. The value is sent exactly as entered. Reusing it with the same content returns the same event ID; leaving it blank submits an independent event.</p>
        <label className="console-field" htmlFor="event-payload">
          <span>Payload (JSON object)</span>
          <textarea id="event-payload" className="console-code" value={payloadText} onChange={(event) => setPayloadText(event.target.value)} required rows={10} disabled={pending} spellCheck={false} aria-describedby="event-payload-help" />
        </label>
        <p id="event-payload-help">Provide a JSON object, such as {'{}'}, with a request body no larger than 256 KiB.</p>
        <div className="console-actions">
          <button className="console-button is-primary" type="submit" disabled={pending}>{pending ? 'Submitting…' : 'Submit event'}</button>
        </div>
      </form>
      {error && <p className="console-message error" role="alert">{error}</p>}
      {eventId && (
        <div className="console-message success" role="status">
          <strong>Event accepted (HTTP 202)</strong>
          <p>Event ID: <code className="console-code">{eventId}</code></p>
          <p>This confirms ingestion acceptance. Delivery completion is separate.</p>
        </div>
      )}
    </section>
  );
}
