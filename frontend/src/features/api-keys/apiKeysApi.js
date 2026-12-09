import { apiRequest } from '../../lib/apiClient.js';

export const listApiKeys = (auth) => apiRequest('/api-keys', { ...auth });

export const createApiKey = (body, auth) => apiRequest('/api-keys', {
  ...auth,
  method: 'POST',
  body,
});

export const revokeApiKey = (id, auth) => apiRequest(`/api-keys/${encodeURIComponent(id)}`, {
  ...auth,
  method: 'DELETE',
});
