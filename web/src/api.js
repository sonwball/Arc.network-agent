async function request(path, options = {}) {
  const response = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Request failed: ${response.status}`);
  }
  return data;
}

export function getHealth() {
  return request('/api/health');
}

export function getCircleStatus() {
  return request('/api/circle/app-kit/status');
}

export function createOrder(payload) {
  return request('/api/orders', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function listOrders() {
  return request('/api/orders');
}

export function confirmOrder(id, txHash) {
  return request(`/api/orders/${id}/confirm`, {
    method: 'POST',
    body: JSON.stringify({ txHash }),
  });
}
