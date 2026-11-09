// Thin fetch wrapper. Cookies carry the session (httpOnly, so JS never sees the token).
// The custom header is required by the backend's CSRF guard on every write.
export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || 'Something went wrong. Please try again.');
    this.status = status;
    this.code = body?.error?.code;
    this.details = body?.error?.details || {};
    this.requestId = body?.error?.requestId;
  }
}

async function request(method, path, body, extraHeaders = {}) {
  let res;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'tssa-web', ...extraHeaders },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, { error: { message: 'Cannot reach the server. Check your connection and try again.' } });
  }
  let json = null;
  try { json = await res.json(); } catch { /* empty body */ }
  if (!res.ok) throw new ApiError(res.status, json);
  return json;
}

export const api = {
  get: (p) => request('GET', p),
  post: (p, b = {}, headers) => request('POST', p, b, headers),
  patch: (p, b) => request('PATCH', p, b),
  del: (p) => request('DELETE', p),
  delete: (p) => request('DELETE', p),
};

export const money = (value, currency = 'INR') =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(Number(value));

export const when = (iso) =>
  iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';

// One key per submit attempt: if the user double-clicks or the network retries, the server creates ONE record.
export const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`);

export const dateOnly = (d) =>
  d ? new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';

// <input type="datetime-local"> works in local time; the API wants UTC ISO strings.
export const toIso = (local) => (local ? new Date(local).toISOString() : undefined);
export const toLocalInput = (iso) => {
  if (!iso) return '';
  const d = new Date(iso); const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const todayStr = () => new Date().toISOString().slice(0, 10);
export const addDaysStr = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

export const cartChanged = () => window.dispatchEvent(new Event('tssa:cart'));
