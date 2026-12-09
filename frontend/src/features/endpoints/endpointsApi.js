import { apiRequest } from '../../lib/apiClient.js';

export const listEndpoints = (options) => apiRequest('/endpoints', options);
export const getEndpoint = (id, options) => apiRequest(`/endpoints/${encodeURIComponent(id)}`, options);
export const createEndpoint = (body, options) => apiRequest('/endpoints', { ...options, method: 'POST', body });
export const updateEndpoint = (id, body, options) => apiRequest(`/endpoints/${encodeURIComponent(id)}`, { ...options, method: 'PATCH', body });
export const rotateSecret = (id, options) => apiRequest(`/endpoints/${encodeURIComponent(id)}/rotate-secret`, { ...options, method: 'POST' });
export const replayFailed = (id, options) => apiRequest(`/endpoints/${encodeURIComponent(id)}/replay-failed`, { ...options, method: 'POST' });
export const deleteEndpoint = (id, options) => apiRequest(`/endpoints/${encodeURIComponent(id)}`, { ...options, method: 'DELETE' });
