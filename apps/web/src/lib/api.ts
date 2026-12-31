// Typed API client with same-origin cookies, CSRF header, and unified error handling

export class ApiError extends Error {
  status: number;
  code: string;
  fields?: Array<{ name: string; problem: string }>;
  requestId?: string;

  constructor(status: number, code: string, message: string, fields?: Array<{ name: string; problem: string }>, requestId?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.requestId = requestId;
  }
}

let csrfTokenCache = '';

export function setCsrfToken(token: string) {
  csrfTokenCache = token;
}

function getCsrfFromCookie(): string {
  if (csrfTokenCache) return csrfTokenCache;
  const match = document.cookie.match(/(?:^|; )ai_csrf=([^;]*)/);
  return match ? decodeURIComponent(match[1]!) : '';
}

export async function apiFetch<T = any>(
  url: string,
  options: RequestInit & { idempotencyKey?: string } = {}
): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase();
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    const csrf = getCsrfFromCookie();
    if (csrf) headers.set('X-CSRF-Token', csrf);
  }
  if (options.idempotencyKey) {
    headers.set('Idempotency-Key', options.idempotencyKey);
  }

  const resp = await fetch(url, {
    ...options,
    headers,
    credentials: 'include'
  });

  if (resp.headers.get('content-type')?.includes('text/csv')) {
    if (!resp.ok) throw new ApiError(resp.status, 'CSV_ERROR', 'Failed to download CSV.');
    return (await resp.text()) as unknown as T;
  }

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = data?.error ?? {};
    throw new ApiError(
      resp.status,
      err.code ?? 'REQUEST_FAILED',
      err.message ?? `Request failed (${resp.status})`,
      err.fields,
      err.request_id
    );
  }
  return data as T;
}
