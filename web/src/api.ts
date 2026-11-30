export interface ApiError extends Error {
  code?: string;
  status: number;
  body?: unknown;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const res = await fetch(`/api/v1${path}`, {
    ...init,
    headers,
    credentials: 'same-origin',
  });
  const payload = (await res.json().catch(() => null)) as
    | (T & { code?: string; message?: string })
    | null;
  if (!res.ok) {
    const err = new Error(payload?.message ?? '请求失败') as ApiError;
    err.code = payload?.code;
    err.status = res.status;
    err.body = payload;
    throw err;
  }
  return payload as T;
}
