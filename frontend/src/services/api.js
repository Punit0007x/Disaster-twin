const API_BASE = '/api';

export async function apiRequest(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...options.headers },
    ...options,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `Request failed (${res.status})`);
  }
  return res.json();
}

export const zonesApi = {
  list: () => apiRequest('/zones'),
  get: (id) => apiRequest(`/zones/${id}`),
};

export const hazardsApi = {
  list: () => apiRequest('/hazards'),
};

export const regionApi = {
  load: (payload) => apiRequest('/region/load', { method: 'POST', body: JSON.stringify(payload) }),
};

export const simulateApi = {
  run: (payload) => apiRequest('/simulate', { method: 'POST', body: JSON.stringify(payload) }),
  compare: (payload) => apiRequest('/compare', { method: 'POST', body: JSON.stringify(payload) }),
  optimize: (payload) => apiRequest('/optimize', { method: 'POST', body: JSON.stringify(payload) }),
};

export const liveApi = {
  weather: (lat, lon) => apiRequest(`/live/weather?lat=${lat || 13.0827}&lon=${lon || 80.2707}`),
  fires: () => apiRequest('/live/fires'),
  earthquakes: () => apiRequest('/live/earthquakes'),
  riverGauges: () => apiRequest('/live/river-gauges'),
};

export const reportApi = {
  broadcast: (payload) => apiRequest('/report/broadcast', { method: 'POST', body: JSON.stringify(payload) }),
  iap: (payload) => apiRequest('/report/iap', { method: 'POST', body: JSON.stringify(payload) }),
};

export const healthApi = {
  check: () => apiRequest('/health'),
};
