import { useCallback, useEffect, useRef, useState } from 'react';

export class ApiError extends Error {
  constructor(readonly status: number) {
    super('HTTP ' + status);
  }
}

async function request(path: string, init: RequestInit = {}) {
  const response = await fetch('/api' + path, {
    ...init, credentials: 'same-origin', cache: 'no-store', redirect: 'error',
  });
  if (!response.ok) throw new ApiError(response.status);
  return response;
}

export async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  return (await request(path, { signal })).json() as Promise<T>;
}

export async function send<T = undefined>(
  path: string, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body?: unknown,
): Promise<T> {
  const { token } = await get<{token: string}>('/identity/csrf');
  const headers: Record<string, string> = { 'X-CSRF-Token': token };
  const multipart = body instanceof FormData;
  if (body !== undefined && !multipart) headers['Content-Type'] = body instanceof Blob ? 'application/octet-stream' : 'application/json';
  const response = await request(path, {
    method, headers, body: multipart || body instanceof Blob ? body : JSON.stringify(body),
  });
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const key = encodeURIComponent;

type Resource<T> = { path: string; data?: T; error?: unknown };

export function useResource<T>(path: string | null) {
  const [state, setState] = useState<Resource<T>>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!path) return;
    const abort = new AbortController();
    void get<T>(path, abort.signal).then(
      (data) => { if (!abort.signal.aborted) setState({ path, data }); },
      (error: unknown) => { if (!abort.signal.aborted) setState({ path, error }); },
    );
    return () => abort.abort();
  }, [path, attempt]);
  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  const current = path !== null && state?.path === path ? state : undefined;
  return { data: current?.data, error: current?.error, loading: Boolean(path && !current), reload };
}

export function useUpdates(path: string | null, event: string, reload: () => void) {
  const [status, setStatus] = useState(false);
  useEffect(() => {
    if (!path) return;
    const stream = new EventSource('/api' + path);
    const onReady = () => { setStatus(true); reload(); };
    const onError = () => setStatus(false);
    stream.addEventListener('ready', onReady);
    stream.addEventListener('error', onError);
    for (const type of event.split(' ')) stream.addEventListener(type, reload);
    return () => { stream.close(); };
  }, [path, event, reload]);
  return Boolean(path && status);
}

export function useAction() {
  const lock = useRef(false);
  const [state, setState] = useState<{pending?: boolean; success?: string; error?: unknown}>({});
  async function run(action: () => Promise<unknown>, success?: string) {
    if (lock.current) return false;
    lock.current = true;
    setState({ pending: true });
    try {
      await action();
      setState({ success });
      return true;
    } catch (error) {
      setState({ error });
      return false;
    } finally {
      lock.current = false;
    }
  }
  return { ...state, run, clear: () => setState({}) };
}

export function errorMessage(error: unknown, locale: 'ro' | 'en' = 'ro') {
  const status = error instanceof ApiError ? error.status : 0;
  const en = locale === 'en';
  switch (status) {
    case 400: return en ? 'Check the fields and try again.' : 'Verifică datele introduse și încearcă din nou.';
    case 401: return en ? 'Authentication failed or the session expired.' : 'Autentificarea a eșuat sau sesiunea a expirat.';
    case 403: return en ? 'You do not have permission for this action.' : 'Nu ai permisiunea necesară pentru această acțiune.';
    case 404: return en ? 'This item is no longer available.' : 'Această înregistrare nu mai este disponibilă.';
    case 409: return en ? 'The current state prevents this action. Refresh and try again.' : 'Starea actuală împiedică această acțiune. Reîncarcă datele și încearcă din nou.';
    case 413: return en ? 'The file is too large.' : 'Fișierul este prea mare.';
    case 429: return en ? 'Too many attempts. Try again later.' : 'Prea multe încercări. Încearcă din nou mai târziu.';
    default: return en ? 'The service is unavailable. Please try again.' : 'Serviciul nu este disponibil. Încearcă din nou.';
  }
}

export function download(path: string) {
  return '/api' + path;
}
