export const pageSize = 20;

export function deliveryListPath(filters, page) {
  const query = new URLSearchParams({ page, limit: pageSize });
  if (filters.endpointId.trim()) query.set('endpointId', filters.endpointId.trim());
  if (filters.status) query.set('status', filters.status);
  if (filters.from) query.set('from', new Date(filters.from).toISOString());
  if (filters.to) {
    // The controls use local minutes; include the whole selected ending minute.
    const through = new Date(filters.to);
    through.setSeconds(59, 999);
    query.set('to', through.toISOString());
  }
  return '/deliveries?' + query;
}
