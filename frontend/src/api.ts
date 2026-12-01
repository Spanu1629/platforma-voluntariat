import { useCallback, useEffect, useRef, useState } from 'react';

export class ApiError extends Error {
  constructor(readonly status: number, readonly code?: string, readonly issues: string[] = [],
    readonly shiftIssues: {shiftId: string; issues: string[]}[] = []) {
    super('HTTP ' + status);
  }
}

async function request(path: string, init: RequestInit = {}) {
  const response = await fetch('/api' + path, {
    ...init, credentials: 'same-origin', cache: 'no-store', redirect: 'error',
  });
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => undefined);
    const error = body && typeof body === 'object' ? body as {code?: unknown; issues?: unknown; shiftIssues?: unknown} : {};
    const validCode = (value: unknown): value is string => typeof value === 'string' && /^[A-Z][A-Z_]{1,63}$/.test(value);
    throw new ApiError(response.status, validCode(error.code) ? error.code : undefined,
      Array.isArray(error.issues) ? error.issues.slice(0, 20).filter(validCode) : [],
      Array.isArray(error.shiftIssues) ? error.shiftIssues.flatMap((row) =>
        row && typeof row.shiftId === 'string' && Array.isArray(row.issues)
          ? [{ shiftId: row.shiftId as string, issues: row.issues.filter(validCode) }] : []) : []);
  }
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

export function useResource<T>(path: string | null, refreshEvery?: number) {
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
  useEffect(() => {
    if (!path || !refreshEvery) return;
    const id = setInterval(() => { if (!document.hidden) reload(); }, refreshEvery);
    const onVisible = () => { if (!document.hidden) reload(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVisible); };
  }, [path, refreshEvery, reload]);
  const current = path !== null && state?.path === path ? state : undefined;
  return { data: current?.data, error: current?.error, loading: Boolean(path && !current), reload };
}

const streams = new Map<string, { source: EventSource; listeners: number }>();

export function useUpdates(path: string | null, event: string, reload: () => void) {
  const [status, setStatus] = useState(false);
  useEffect(() => {
    if (!path) return;
    let shared = streams.get(path);
    if (!shared) {
      shared = { source: new EventSource('/api' + path), listeners: 0 };
      streams.set(path, shared);
    }
    const { source } = shared;
    shared.listeners++;
    let scheduled: ReturnType<typeof setTimeout> | undefined;
    let connected = source.readyState === EventSource.OPEN;
    const invalidate = () => {
      if (scheduled !== undefined) return;
      scheduled = setTimeout(() => { scheduled = undefined; reload(); }, 25);
    };
    const onOpen = () => { connected = true; setStatus(true); invalidate(); };
    const onError = () => {
      if (connected) invalidate();
      connected = false;
      setStatus(false);
    };
    setStatus(connected);
    if (connected) invalidate();
    source.addEventListener('open', onOpen);
    source.addEventListener('ready', onOpen);
    source.addEventListener('error', onError);
    const types = event.split(' ');
    for (const type of types) source.addEventListener(type, invalidate);
    return () => {
      clearTimeout(scheduled);
      source.removeEventListener('open', onOpen);
      source.removeEventListener('ready', onOpen);
      source.removeEventListener('error', onError);
      for (const type of types) source.removeEventListener(type, invalidate);
      if (--shared.listeners === 0) { source.close(); streams.delete(path); }
    };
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

export const conflictMessages: Record<string, [string, string]> = {
  EVENT_INCOMPLETE: ['Configurarea evenimentului este incompletă.', 'The event setup is incomplete.'],
  EVENT_TITLE_REQUIRED: ['Titlu', 'Title'],
  EVENT_DESCRIPTION_REQUIRED: ['Descriere', 'Description'],
  EVENT_SHIFT_REQUIRED: ['Cel puțin o tură', 'At least one shift'],
  SHIFT_START_REQUIRED: ['Data și ora de început', 'Start date and time'],
  SHIFT_END_REQUIRED: ['Data și ora de sfârșit', 'End date and time'],
  SHIFT_LOCATION_REQUIRED: ['Locație', 'Location'],
  SHIFT_POSITION_REQUIRED: ['Cel puțin un rol cu capacitate pozitivă', 'At least one role with positive capacity'],
  SHIFT_RECREATE_REQUIRED: ['Anulează motivat și recreează turele afectate pentru a schimba locația, orele sau pauzele.',
    'Cancel the affected shifts with a reason and recreate them to change their location, times or breaks.'],
  CAPACITY_BELOW_OCCUPANCY: ['Capacitatea nu poate fi mai mică decât suma locurilor confirmate și rezervate.',
    'Capacity must cover confirmed and reserved places.'],
  PLANNING_HISTORY_EXISTS: ['Elementul are date asociate sau istoric operațional și nu poate fi șters.',
    'This item has linked records or operational history and cannot be deleted.'],
  SHIFT_STARTED: ["Tura a început deja. Alege o tură viitoare.", "The shift has already started. Choose an upcoming shift."],
  SHIFT_CANCELED: ["Tura a fost anulată.", "The shift was cancelled."],
  REQUEST_CLOSED: ["Solicitarea de participare este închisă.", "The participation request is closed."],
  POSITION_CLOSED: ["Poziția nu mai este deschisă repartizărilor.", "The position is closed to placements."],
  EVENT_NOT_PUBLISHED: ["Evenimentul nu este publicat.", "The event is not published."],
  EVENT_ENDED: ["Evenimentul s-a încheiat.", "The event has ended."],
  PLACEMENT_EXISTS: ["Există deja o repartizare pentru această poziție.", "A placement already exists for this position."],
  INVALID_REPLACEMENT: ["Repartizarea selectată nu poate fi înlocuită.", "The selected placement cannot be replaced."],
  SOURCE_SHIFT_ENDED: ["Tura repartizării anterioare s-a încheiat.", "The shift of the previous placement has ended."],
  MOVE_PENDING: ["Există deja o mutare în așteptare.", "A move is already pending."],
  RESPONSE_CLOSED: ["Repartizarea nu mai așteaptă un răspuns.", "This placement is no longer awaiting a response."],
  OFFER_UNAVAILABLE: ["Locul oferit nu mai este disponibil.", "The offered seat is no longer available."],
  SOURCE_PLACEMENT_CHANGED: ["Repartizarea anterioară nu mai este confirmată.", "The previous placement is no longer confirmed."],
  QUEUE_CLOSED: ["Această intrare nu mai poate fi redeschisă.", "This waiting-list entry cannot be reopened."],
  QUEUE_CHANGED: ["Lista de așteptare s-a modificat. Încearcă din nou.", "The waiting list changed. Try again."],
  REASON_REQUIRED: ["Introdu motivul pentru această acțiune.", "Enter a reason for this action."],
  PLACEMENT_INACTIVE: ["Repartizarea nu mai este activă.", "This placement is no longer active."],
  WITHDRAWAL_CLOSED: ["Termenul de retragere a trecut.", "The withdrawal deadline has passed."],
  VOLUNTEER_INELIGIBLE: ["Condițiile de eligibilitate nu sunt îndeplinite.", "Eligibility requirements are not met."],
  ACCOUNT_NOT_APPROVED: ["Contul voluntarului trebuie aprobat.", "The volunteer account must be approved."],
  IDENTITY_VERIFICATION_REQUIRED: ["Este necesară verificarea fizică a identității.", "An in-person identity check is required."],
  INVALID_SHIFT: ["Data, intervalul sau pauzele turei sunt invalide.", "The shift date, times or breaks are invalid."],
  AVAILABILITY_REQUIRED: ["Disponibilitatea voluntarului trebuie să acopere întreaga tură.", "The volunteer’s availability must cover the whole shift."],
  BIRTH_DATE_REQUIRED: ["Voluntarul trebuie să completeze data nașterii în profil.", "The volunteer must enter a birth date in their profile."],
  GENERAL_TRAINING_REQUIRED: ["Instruirea generală trebuie confirmată.", "General training must be confirmed."],
  SPECIALIZED_TRAINING_REQUIRED: ["Rolul cere instruire specializată confirmată.", "This role requires confirmed specialized training."],
  AGE_BELOW_MINIMUM: ["Voluntarul nu îndeplinește vârsta minimă pentru rol.", "The volunteer does not meet the minimum age for the role."],
  POSITION_NOT_CONFIRMED_FOR_MINORS: ["Adecvarea sarcinilor pentru minori trebuie confirmată.", "The tasks must be confirmed suitable for minors."],
  SUPERVISION_NOT_CONFIRMED: ["Supravegherea pentru minori trebuie confirmată.", "Supervision for minors must be confirmed."],
  SHIFT_OVERLAP: ["Tura se suprapune cu o altă tură a voluntarului.", "This shift overlaps another shift for the volunteer."],
  SHIFT_GAP: ["Între ture trebuie să fie cel puțin 30 de minute.", "There must be at least 30 minutes between shifts."],
  DAILY_LIMIT: ["Repartizarea ar depăși limita zilnică de ore.", "The placement would exceed the daily hours limit."],
};

export function errorMessage(error: unknown, locale: 'ro' | 'en' = 'ro') {
  const status = error instanceof ApiError ? error.status : 0;
  const en = locale === 'en';
  if (status === 409 && error instanceof ApiError) {
    const reasons = error.issues.flatMap((issue) => Object.hasOwn(conflictMessages, issue) ? [conflictMessages[issue][en ? 1 : 0]] : []);
    if (reasons.length) return reasons.join(' ');
    if (error.code && Object.hasOwn(conflictMessages, error.code)) return conflictMessages[error.code][en ? 1 : 0];
  }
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
