export function buildEndpointBody(editor) {
  let eventTypes;
  try {
    eventTypes = JSON.parse(editor.eventTypes);
  } catch {
    throw new Error('Event types must be a JSON array of strings.');
  }
  if (!Array.isArray(eventTypes) || eventTypes.length < 1 || eventTypes.length > 100
    || eventTypes.some((type) => typeof type !== 'string' || !/\S/.test(type) || [...type].length > 255)) {
    throw new Error('Enter 1–100 event types, each a non-blank string of up to 255 characters.');
  }
  if (new Set(eventTypes).size !== eventTypes.length) {
    throw new Error('Event types must be unique.');
  }

  const body = { url: editor.url, description: editor.description || null, eventTypes, status: editor.status };
  if (!editor.original) return body;
  const original = editor.original;
  if (editor.url === original.url) delete body.url;
  if (editor.description === (original.description ?? '')) delete body.description;
  if (editor.status === original.status) delete body.status;
  if (eventTypes.length === original.eventTypes.length
    && eventTypes.every((type, index) => type === original.eventTypes[index])) delete body.eventTypes;
  return body;
}
