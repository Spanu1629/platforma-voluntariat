import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ClockField } from './date-time';
import { key, send, useAction, useResource, useUpdates } from './api';
import { Button, Feedback, form, Icon, LanguageContext, Modal, optional, Page, Panel, ResourceState,
  Select, Status, TextArea, TextField, useText, value, when, PresenceStatuses } from './ui';
import type { AttendanceAction, Certificate, Participation, Placement, Profile, RosterRow, Timesheet } from './types';

type TimeRange = {startMinute: number; endMinute: number};
type AvailabilityData = {weekly: {weekday: number; intervals: TimeRange[]}[]; exceptions: {date: string; intervals: TimeRange[]}[]};
type Training = {id: string; type: string; domain: string; completedOn: string; canceledAt?: string | null; supersededById?: string | null};
const days = [['Luni','Monday'], ['Marți','Tuesday'], ['Miercuri','Wednesday'], ['Joi','Thursday'], ['Vineri','Friday'], ['Sâmbătă','Saturday'], ['Duminică','Sunday']] as const;
const time = (minute: number) => [Math.floor(minute / 60), minute % 60].map((part) => String(part).padStart(2, '0')).join(':');
const minute = (input: string) => { const [hour, minute] = input.split(':').map(Number); return hour * 60 + minute; };
type EditorRange = {start: string; end: string};
type EditorAvailability = {weekly: {weekday: number; intervals: EditorRange[]}[]; exceptions: {date: string; intervals: EditorRange[]}[]};
const newRange = {start: '09:00', end: '17:00'};
const toEditor = ({startMinute, endMinute}: TimeRange): EditorRange => ({start: time(startMinute), end: time(endMinute)});
const toMinutes = ({start, end}: EditorRange): TimeRange => ({startMinute: minute(start), endMinute: minute(end)});

function Ranges({ intervals, set }: { intervals: EditorRange[]; set: (items: EditorRange[]) => void }) {
  const t = useText();
  const change = (index: number, fields: Partial<EditorRange>) => set(intervals.map((item, i) => i === index ? { ...item, ...fields } : item));
  return <>
    {intervals.map((range, index) => <div className="two-fields" key={index}>
      <ClockField label={t('De la', 'From')} value={range.start} required onChange={(start) => change(index, { start })}/>
      <ClockField label={t('Până la', 'Until')} value={range.end} midnight required onChange={(end) => change(index, { end })}/>
      <Button onClick={() => set(intervals.filter((_, i) => i !== index))}>{t('Elimină intervalul', 'Remove slot')}</Button>
    </div>)}
    <div><Button onClick={() => set([...intervals, { ...newRange }])}>{t('Adaugă interval', 'Add slot')}</Button></div>
  </>;
}

function AvailabilityForm({ initial, reload }: {initial: AvailabilityData; reload: () => void}) {
  const t = useText();
  const [data, set] = useState<EditorAvailability>({
    weekly: initial.weekly.map((row) => ({ ...row, intervals: row.intervals.map(toEditor) })),
    exceptions: initial.exceptions.map((row) => ({ ...row, intervals: row.intervals.map(toEditor) })),
  });
  const result = useAction();
  return <form className="stack" onSubmit={(event) => {
    event.preventDefault();
    void result.run(async () => {
      await send('/eligibility/availability', 'PUT', {
        weekly: data.weekly.map((row) => ({ ...row, intervals: row.intervals.map(toMinutes) })),
        exceptions: data.exceptions.map((row) => ({ ...row, intervals: row.intervals.map(toMinutes) })),
      });
      reload();
    }, t('Disponibilitatea a fost salvată.', 'Availability saved.'));
  }}>
    <div className="stack">
      {days.map(([ro, en], index) => {
        const weekday = index + 1;
        const intervals = data.weekly.find((item) => item.weekday === weekday)?.intervals ?? [];
        return <details key={ro}>
          <summary>{t(ro,en)} · {intervals.length}</summary>
          <Ranges intervals={intervals} set={(next) => set({ ...data,
            weekly: [...data.weekly.filter((item) => item.weekday !== weekday), { weekday, intervals: next }],
          })}/>
        </details>;
      })}
    </div>
    <h3>{t('Excepții de disponibilitate', 'Availability exceptions')}</h3>
    <p className="hint">{t('O excepție înlocuiește programul zilei. Fără intervale, ziua este indisponibilă.',
      'An exception replaces the day’s schedule. With no slots, the day is unavailable.')}</p>
    {data.exceptions.map((exception, index) => {
      const change = (fields: Partial<typeof exception>) => set({ ...data, exceptions: data.exceptions.map((item, i) => i === index ? { ...item, ...fields } : item) });
      return <fieldset className="stack-small" key={index}>
        <legend>{t('Excepție', 'Exception')} {index + 1}</legend>
        <TextField label={t('Dată', 'Date')} type="date" value={exception.date} required onChange={(event) => change({ date: event.target.value })}/>
        <Ranges intervals={exception.intervals} set={(intervals) => change({ intervals })}/>
        <div><Button onClick={() => set({ ...data, exceptions: data.exceptions.filter((_, i) => i !== index) })}>{t('Elimină excepția', 'Remove exception')}</Button></div>
      </fieldset>;
    })}
    <div className="actions">
      <Button onClick={() => set({ ...data, exceptions: [...data.exceptions, { date: '', intervals: [] }] })}>{t('Adaugă excepție', 'Add exception')}</Button>
      <Button primary type="submit" disabled={result.pending}>{t('Salvează disponibilitatea', 'Save availability')}</Button>
    </div>
    <Feedback result={result}/>
  </form>;
}

type IdentityCheck = {
  result: string | null;
  verifiedAt: string | null;
  pending: { eventId: string } | null;
  eligibleEvents: { id: string; title: string | null }[];
  canRequest: boolean;
};

function useIdentityCheck(enabled = true) {
  const identity = useResource<IdentityCheck>(enabled ? '/documents/identity/me' : null, 5000);
  useUpdates(enabled ? '/participation/updates' : null, 'participation', identity.reload);
  return identity;
}

function IdentityRequest({ check, eventId, reload }: {
  check: IdentityCheck; eventId?: string; reload: () => void;
}) {
  const t = useText();
  const result = useAction();
  const locale = useContext(LanguageContext);
  const events = (check.eligibleEvents ?? []).filter(({ id }) => !eventId || id === eventId);
  return <div className="stack-small">
    <Status value={check.result}/>
    {check.result === 'VERIFIED' && check.verifiedAt && <p className="hint">{when(check.verifiedAt, locale)}</p>}
    {check.pending && <p className="hint" role="status">{t('Solicitare de verificare în așteptare.', 'Identity check request pending.')}</p>}
    {check.canRequest && events.length > 0 && <form className="stack-small" onSubmit={form((data) => result.run(async () => {
      await send('/documents/identity/events/' + key(eventId ?? value(data, 'event')) + '/requests', 'POST', {});
      reload();
    }, t('Solicitarea de verificare a fost trimisă.', 'Identity check requested.')))}>
      {!eventId && <Select label={t('Eveniment pentru verificare', 'Event for identity check')} name="event">
        {events.map(({ id, title }) => <option key={id} value={id}>{title ?? t('Eveniment', 'Event')}</option>)}
      </Select>}
      <div><Button type="submit" disabled={result.pending}>{t('Solicită verificarea identității', 'Request identity verification')}</Button></div>
    </form>}
    <Feedback result={result}/>
  </div>;
}

export function Account({ profile, onChange, onClose, signOut }: {
  profile: Profile; onChange: (profile: Profile) => void; onClose: () => void; signOut: ReactNode;
}) {
  const t = useText();
  const volunteer = profile.role === 'VOLUNTEER';
  const availability = useResource<AvailabilityData>(volunteer ? '/eligibility/availability' : null);
  const skillSet = useResource<{skills: string[]}>(volunteer ? '/identity/profile/skills' : null);
  const trainings = useResource<Training[]>(volunteer ? '/eligibility/trainings/me' : null);
  const identity = useIdentityCheck(volunteer);
  const profileEdit = useAction();
  const skillEdit = useAction();
  const closure = useAction();
  const [close, setClose] = useState(false);
  const canEdit = profile.role !== 'ADMIN';
  return <Page id="DS-002" title={t('Profilul meu', 'My profile')} description={t('Datele de cont și pregătirea pentru voluntariat.', 'Your account and volunteering preparation.')} className="workspace">
    <div className="stack">
      <Panel title={t('Date de profil', 'Profile details')}>
        <p>{profile.email}</p>
        <p>{t('Rol', 'Role')} <strong>{profile.role === 'ADMIN' ? t('Administrator', 'Administrator')
          : profile.role === 'COORDINATOR' ? t('Coordonator', 'Coordinator') : t('Voluntar', 'Volunteer')}</strong></p>
        <form className="stack" onSubmit={form((data) => profileEdit.run(async () => {
          const basic = { firstName: optional(data, 'firstName'), lastName: optional(data, 'lastName') };
          const profile = await send<Profile>('/identity/profile', 'PATCH', volunteer ? { ...basic,
            phone: optional(data, 'phone'), birthDate: optional(data, 'birthDate'), locality: optional(data, 'locality'),
          } : basic);
          onChange(profile);
          if (volunteer) identity.reload();
        }, t('Profil salvat.', 'Profile saved.')))}>
          <div className="two-fields">
            <TextField label={t('Prenume', 'First name')} name="firstName" defaultValue={profile.firstName ?? ''} maxLength={120} disabled={!canEdit} autoComplete="given-name"/>
            <TextField label={t('Nume', 'Last name')} name="lastName" defaultValue={profile.lastName ?? ''} maxLength={120} disabled={!canEdit} autoComplete="family-name"/>
          </div>
          {volunteer && <div className="two-fields">
            <TextField label={t('Localitate', 'Town')} name="locality" defaultValue={profile.locality ?? ''} maxLength={120} autoComplete="address-level2"/>
            <TextField label={t('Telefon', 'Phone')} name="phone" type="tel" defaultValue={profile.phone ?? ''} maxLength={32} autoComplete="tel"/>
            <TextField label={t('Data nașterii', 'Date of birth')} name="birthDate" type="date" defaultValue={profile.birthDate ?? ''}/>
          </div>}
          {canEdit && <div><Button primary type="submit" disabled={profileEdit.pending}>{t('Salvează profilul', 'Save profile')}</Button></div>}
          <Feedback result={profileEdit}/>
        </form>
      </Panel>
      {volunteer && <>
        <Panel title={t('Disponibilitate', 'Availability')}><ResourceState source={availability}>{availability.data &&
          <AvailabilityForm initial={availability.data} reload={availability.reload}/>}</ResourceState></Panel>
        <Panel title={t('Competențe declarate', 'Declared skills')}><ResourceState source={skillSet}>{skillSet.data &&
          <form className="stack" onSubmit={form((data) => skillEdit.run(async () => {
            await send('/identity/profile/skills', 'PUT', { skills: value(data, 'skills').split('\n').map((item) => item.trim()).filter(Boolean) });
            skillSet.reload();
          }, t('Competențe salvate.', 'Skills saved.')))}>
            <TextArea label={t('O competență pe rând', 'One skill per line')} name="skills" defaultValue={skillSet.data.skills.join('\n')}/>
            <div><Button primary type="submit" disabled={skillEdit.pending}>{t('Salvează competențele', 'Save skills')}</Button></div><Feedback result={skillEdit}/>
          </form>}</ResourceState></Panel>
      </>}
    </div>
    <div className="stack">
      <Panel title={t('Starea contului', 'Account status')}>
        <Status value={volunteer ? profile.approved ? 'APPROVED' : 'PENDING_APPROVAL' : 'ACTIVE'}/>
        {volunteer && <ResourceState source={identity}>
          {identity.data && <><p>{t('Verificarea fizică a identității', 'In-person identity check')}</p><IdentityRequest check={identity.data} reload={identity.reload}/></>}
        </ResourceState>}
      </Panel>
      {volunteer && <Panel title={t('Instruirile mele', 'My trainings')}>
        <ResourceState source={trainings} empty={trainings.data?.length === 0 ? t('Nu sunt instruiri înregistrate.', 'There are no recorded trainings.') : undefined}>
          <ul className="rows" role="list">{trainings.data?.map((item) => <li className="row" key={item.id}>
            <div><h3>{item.domain}</h3><p>{item.completedOn.slice(0, 10)}</p></div>
            <Status value={item.canceledAt ? 'CANCELED' : item.supersededById ? 'REPLACED' : item.type}/>
          </li>)}</ul>
        </ResourceState>
      </Panel>}
      <Panel title={t('Acces și confidențialitate', 'Access and privacy')}>
        <Link className="link-control" to="/login?view=policy">{t('Notă de informare', 'Privacy notice')}</Link>
        <div className="actions">{signOut}<Button className="danger" onClick={() => setClose(true)}>{t('Închide contul', 'Close account')}</Button></div>
      </Panel>
    </div>
    {close && <Modal title={t('Închide contul', 'Close account')} close={() => setClose(false)}>
      <p>{t('Accesul la cont va fi revocat imediat.', 'Access to your account will be revoked immediately.')}</p>
      <div><Button className="danger" disabled={closure.pending} onClick={() => void closure.run(async () => {
        await send('/identity/account', 'DELETE');
        onClose();
      })}>{t('Confirmă închiderea', 'Confirm closure')}</Button></div>
      <Feedback result={closure}/>
    </Modal>}
  </Page>;
}

const actionNames: Record<AttendanceAction, [string, string]> = {
  CHECK_IN: ['Check-in (sosire)', 'Check-in'], CHECK_OUT: ['Check-out (plecare)', 'Check-out'],
  BREAK_START: ['Începe pauza', 'Start break'], BREAK_END: ['Încheie pauza', 'End break'],
};

function Scanner({ placement, actions, close, refresh }: {
  placement: string; actions: AttendanceAction[]; close: () => void; refresh: () => void;
}) {
  const t = useText();
  const [action, select] = useState(actions[0]);
  const [camera, setCamera] = useState(false);
  const [error, setError] = useState(false);
  const [code, setCode] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  const attempt = useRef<{id: string; code: string; action: AttendanceAction} | null>(null);
  const result = useAction();

  useEffect(() => {
    if (!camera) return;
    let active = true;
    let stream: MediaStream | undefined;
    let frame = 0;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', {willReadFrequently: true});
    async function start() {
      try {
        const {default:decodeQr} = await import('jsqr');
        if (!active) return;
        stream = await navigator.mediaDevices.getUserMedia({video: {facingMode: { ideal: 'environment' }}, audio: false});
        if (!active) { stream.getTracks().forEach((track) => track.stop()); return; }
        if (!video.current || !context) throw new Error('Camera preview unavailable');
        video.current.srcObject = stream;
        await video.current.play();
        function scan() {
          if (!active || !context) return;
          const preview = video.current;
          if (preview && preview.readyState >= 2 && preview.videoWidth) {
            canvas.width = Math.min(640, preview.videoWidth);
            canvas.height = Math.round(preview.videoHeight * canvas.width / preview.videoWidth);
            context.drawImage(preview, 0, 0, canvas.width, canvas.height);
            const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
            const qr = decodeQr(pixels.data, pixels.width, pixels.height, {inversionAttempts: 'dontInvert'});
            if (qr?.data && qr.data.length <= 100) {
              setCode(qr.data);
              setCamera(false);
              return;
            }
          }
          frame = requestAnimationFrame(scan);
        }
        frame = requestAnimationFrame(scan);
      } catch {
        if (active) { setError(true); setCamera(false); }
      }
    }
    void start();
    return () => { active = false; cancelAnimationFrame(frame); stream?.getTracks().forEach((track) => track.stop()); };
  }, [camera]);

  return <Modal title={t('Scanează codul QR', 'Scan the QR code')} className="agenda-dialog" close={close}>
    <p>{t('Permite accesul la cameră și scanează codul afișat la locație.', 'Allow camera access and scan the code shown at the venue.')}</p>
    <div className="camera-preview">
      <video ref={video} muted playsInline hidden={!camera} aria-label={t('Previzualizarea camerei', 'Camera preview')}/>
      {!camera && <span>{code ? t('Cod QR scanat', 'QR code scanned') : t('Încadrează codul QR al turei', 'Frame the shift QR code')}</span>}
    </div>
    <Select label={t('Acțiune de prezență', 'Attendance action')} value={action}
      onChange={(event) => select(event.target.value as AttendanceAction)}>
      {actions.map((item) => <option value={item} key={item}>{t(...actionNames[item])}</option>)}
    </Select>
    <p className="hint">{t('Codul afișat la locație se reînnoiește periodic.', 'The code displayed at the venue renews periodically.')}</p>
    {error && <p className="notice danger" role="alert">{t('Camera este indisponibilă. Verifică permisiunea și reîncearcă.', 'Camera unavailable. Check permission and try again.')}</p>}
    <div className="actions">
      {camera ? <Button onClick={() => setCamera(false)}>{t('Oprește camera', 'Stop camera')}</Button> :
        <Button primary={!code} onClick={() => { setCode(''); setError(false); setCamera(true); }}>{t('Pornește camera', 'Start camera')}</Button>}
      {code && <Button primary disabled={result.pending} onClick={() => void result.run(async () => {
        if (attempt.current?.code !== code || attempt.current?.action !== action) attempt.current = { id: crypto.randomUUID(), code, action };
        const receipt = await send<{reviewRequired: boolean}>('/attendance/placements/' + key(placement) + '/actions', 'POST',
          { operationId: attempt.current.id, action, code });
        if (receipt.reviewRequired) setError(false);
        refresh();
        close();
      })}>{t('Înregistrează scanarea', 'Record scan')}</Button>}
    </div>
    <Feedback result={result}/>
  </Modal>;
}

export function Schedule() {
  const t = useText();
  const locale = useContext(LanguageContext);
  const program = useResource<Participation[]>('/participation/program', 5000);
  const timesheets = useResource<RosterRow[]>('/attendance/schedule');
  const identity = useIdentityCheck();
  const { reload: reloadProgram } = program;
  const { reload: reloadAttendance } = timesheets;
  const refresh = useCallback(() => { reloadProgram(); reloadAttendance(); }, [reloadAttendance, reloadProgram]);
  useUpdates('/participation/updates', 'participation', refresh);
  useUpdates('/attendance/updates', 'attendance', reloadAttendance);
  const result = useAction();
  const [showHistory, setHistory] = useState(false);
  const [scanRow, setScanRow] = useState<RosterRow>();
  const [details, setDetails] = useState<{ title: string; run: () => Promise<unknown> }>();
  const attempts = useRef(new Map<string, string>());
  const sheets = new Map((timesheets.data ?? []).map((sheet) => [sheet.placementId, sheet]));
  const rows = (program.data ?? []).flatMap((request) => request.placements.map((item) =>
    ({ item, request, sheet: sheets.get(item.id) })));
  const active = rows.filter((row) => row.sheet?.actions?.length);
  const offers = rows.filter(({item}) => item.actions?.includes('respond'));
  const rest = rows.filter(({item, sheet}) => !active.some((row) => row.item.id === item.id) &&
    !offers.some((row) => row.item.id === item.id) &&
    (showHistory === (!!item.shift?.endsAt && +new Date(item.shift.endsAt) < Date.now() ||
      ['CANCELED','DECLINED','EXPIRED','REPLACED','WITHDRAWN'].includes(item.state) && !item.actions?.length)) &&
    (showHistory || sheet?.state !== 'NO_SHOW'));
  const pending = program.data?.filter(({closedAt, placements}) => !closedAt && placements.length === 0) ?? [];
  const dateKey = (date: string | null | undefined) => date ? new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Bucharest'}).format(new Date(date)) : '';
  const label = (value: string) => new Intl.DateTimeFormat(locale === 'ro' ? 'ro-RO' : 'en-GB', {dateStyle:'full',timeZone:'Europe/Bucharest'}).format(new Date(value + 'T12:00:00Z'));
  const dayGroups = new Map<string, typeof rest>();
  for (const row of rest) {
    const date = dateKey(row.item.shift?.startsAt);
    dayGroups.set(date, [...(dayGroups.get(date) ?? []), row]);
  }


  const mutate = (action: () => Promise<unknown>) => result.run(async () => {
    await action();
    refresh();
    setDetails(undefined);
  }, t('Modificare salvată.', 'Change saved.'));

  function card({ item, request, sheet }: {item: Placement; request: Participation; sheet?: RosterRow}) {
    const path = '/participation/placements/' + key(item.id);
    const qrActions = (sheet?.actions ?? []).filter((action) => action.startsWith('CHECK_'));
    const pause = sheet?.actions?.find((action) => action.startsWith('BREAK_'));
    const canRespond = item.actions?.includes('respond');
    const needsIdentity = identity.data?.result !== 'VERIFIED';
    return <li key={item.id}><article className="panel stack-small agenda-card">
      <div className="shift-opening"><span className="badge-tile"><Icon name="calendar"/></span><Status value={item.state}/></div>
      <div className="stack-small">
        <h3>{item.role?.name ?? t('Tură de voluntariat', 'Volunteer shift')}</h3>
        <p>{request.event?.title}</p>
        {sheet && <PresenceStatuses row={sheet} showShift/>}
        {item.shift?.startsAt && <p className="small"><time dateTime={item.shift.startsAt}>{when(item.shift.startsAt, locale)}</time> – {when(item.shift.endsAt, locale)}</p>}
        {item.shift?.location && <p className="location"><Icon name="pin"/>{item.shift.location.name}</p>}
        {item.expiresAt && item.state === 'OFFERED' && <p className="hint">{t('Răspunde până la', 'Respond before')} {when(item.expiresAt, locale)}</p>}
        {(sheet?.issues.length ?? 0) > 0 && <Status value="REVIEW"/>}
      </div>
      {canRespond && needsIdentity && identity.data && <div className="stack-small">
        <p className="notice warning">{t('Verificarea fizică a identității este necesară pentru a accepta repartizarea.',
          'An in-person identity check is required to accept the placement.')}</p>
        <IdentityRequest check={identity.data} eventId={request.eventId} reload={identity.reload}/>
      </div>}
      <div className="actions">
        {canRespond && <>
          <Button primary disabled={result.pending || needsIdentity} onClick={() => void mutate(() => send(path + '/response', 'PUT', { accept: true }))}>{t('Acceptă repartizarea', 'Accept placement')}</Button>
          <Button disabled={result.pending} onClick={() => setDetails({ title: t('Refuză repartizarea', 'Decline placement'), run: () => send(path + '/response', 'PUT', { accept: false }) })}>{t('Refuză', 'Decline')}</Button>
        </>}
        {item.actions?.includes('rejoin') && <Button disabled={result.pending} onClick={() => void mutate(() => send(path + '/rejoin', 'POST'))}>{t('Reintră pe lista de așteptare', 'Rejoin the waiting list')}</Button>}
        {item.actions?.includes('withdraw') && <Button disabled={result.pending} onClick={() => setDetails({
          title: t('Retrage repartizarea', 'Withdraw placement'), run: () => send(path + '/withdraw', 'PUT'),
        })}>{t('Retrage înscrierea', 'Withdraw')}</Button>}
        {sheet && qrActions.length > 0 && <Button primary onClick={() => setScanRow(sheet)}>{t('Scanează codul QR', 'Scan QR code')}</Button>}
        {pause && <Button disabled={result.pending} onClick={() => void mutate(async () => {
          const target = item.id + ':' + pause;
          const operationId = attempts.current.get(target) ?? crypto.randomUUID();
          attempts.current.set(target, operationId);
          await send('/attendance/placements/' + key(item.id) + '/actions', 'POST', { operationId, action: pause });
          attempts.current.delete(target);
        })}>{t(...actionNames[pause])}</Button>}
      </div>
    </article></li>;
  }

  return <Page id="DS-005" title={t('Programul meu', 'My schedule')} description={t('Urmărește turele, ofertele și pontajul.', 'Track shifts, offers and attendance.')}
    action={<Link className="button" to="/ore">{t('Orele și adeverințele mele', 'My hours and certificates')}</Link>} className="agenda stack">
    <Feedback result={result}/>
    <ResourceState source={program}>
      <ResourceState source={timesheets}/>
      {!!active.length && <section className="stack"><h2>{t('Tura curentă', 'Current shift')}</h2><ul className="rows agenda-list" role="list">{active.map(card)}</ul></section>}
      {!!offers.length && <section className="stack"><h2>{t('Oferte de răspuns', 'Offers awaiting response')}</h2><ul className="rows agenda-list" role="list">{offers.map(card)}</ul></section>}
      {!offers.length && !pending.length && identity.data?.eligibleEvents?.length && identity.data.result !== 'VERIFIED'
        ? <Panel title={t('Verificarea fizică a identității', 'In-person identity check')}>
          <IdentityRequest check={identity.data} reload={identity.reload}/>
        </Panel> : null}
      <section className="stack">
        <div className="agenda-heading"><h2>{t('Turele mele', 'My shifts')}</h2>
          <div className="tabs" role="group" aria-label={t('Perioada programului', 'Schedule period')}>
            <Button aria-pressed={!showHistory} onClick={() => setHistory(false)}>{t('Viitoare', 'Upcoming')}</Button>
            <Button aria-pressed={showHistory} onClick={() => setHistory(true)}>{t('Istoric', 'History')}</Button>
          </div>
        </div>
        <ul className="rows agenda-list" role="list">
          {!showHistory && pending.map((request) => <li key={request.id}><article className="panel stack">
            <h3>{request.event?.title ?? t('Solicitare de participare', 'Participation request')}</h3>
            <Status value="PENDING"/>
            <div className="actions">
              <Link className="button" to={'/evenimente/' + key(request.eventId)}>{t('Vezi evenimentul', 'View event')}</Link>
              <Button onClick={() => setDetails({ title: t('Retrage solicitarea', 'Withdraw request'),
                run: () => send('/participation/requests/' + key(request.id), 'DELETE') })}>{t('Retrage solicitarea', 'Withdraw request')}</Button>
            </div>
            {identity.data && <IdentityRequest check={identity.data} eventId={request.eventId} reload={identity.reload}/>}
          </article></li>)}
        </ul>
        {[...dayGroups].sort(([left], [right]) => showHistory ? right.localeCompare(left) : left.localeCompare(right)).map(([day, items]) =>
          <section className="stack-small" key={day}>
            {day && <h3 className="hint small agenda-date">{label(day)}</h3>}
            <ul className="rows agenda-list" role="list">{items.map(card)}</ul>
          </section>)}
        {!rest.length && (showHistory || !pending.length) && <Panel><p className="hint">{t('Nu sunt ture pentru această perioadă.', 'There are no shifts for this period.')}</p></Panel>}
      </section>
    </ResourceState>
    {details && <Modal title={details.title} close={() => setDetails(undefined)}>
      <div><Button primary disabled={result.pending} onClick={() => void mutate(details.run)}>{t('Confirmă', 'Confirm')}</Button></div>
      <Feedback result={result}/>
    </Modal>}
    {scanRow && <Scanner placement={scanRow.placementId} actions={(scanRow.actions ?? []).filter((item) => item.startsWith('CHECK_'))}
      close={() => setScanRow(undefined)} refresh={refresh}/>}
  </Page>;
}

function hours(milliseconds: number | null, locale: 'ro' | 'en') {
  return milliseconds === null ? '–' : new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(milliseconds / 3600000) + ' h';
}

export function Hours() {
  const t = useText();
  const locale = useContext(LanguageContext);
  const attendance = useResource<RosterRow[]>('/attendance/schedule');
  useUpdates('/attendance/updates', 'attendance', attendance.reload);
  const documents = useResource<Certificate[]>('/documents/certificates/me', 5000);
  const [selected, select] = useState('');
  const sheet = useResource<Timesheet>(selected ? '/attendance/placements/' + key(selected) : null);
  useUpdates('/attendance/updates', 'attendance', sheet.reload);
  return <Page id="DS-006" title={t('Orele și adeverințele mele', 'My hours and certificates')} className="workspace">
    <div className="stack">
      <Panel title={t('Istoricul orelor', 'Hours history')}>
        <ResourceState source={attendance} empty={attendance.data?.length === 0 ? t('Nu există pontaje.', 'There are no time records.') : undefined}>
          <ul className="rows" role="list">{attendance.data?.map((row) => <li className="row" key={row.placementId}>
            <div><h3>{row.eventTitle ?? row.roleName}</h3><p>{when(row.shift?.startsAt, locale)} · {hours(row.validatedMilliseconds, locale)}</p><Status value={row.state}/></div>
            <Button onClick={() => select(row.placementId)}>{t('Vezi pontajul', 'View time record')}</Button>
          </li>)}</ul>
        </ResourceState>
      </Panel>
      {selected && <Panel title={t('Detalii pontaj', 'Time record details')}><ResourceState source={sheet}>{sheet.data && <>
        <Status value={sheet.data.state}/>
        <p>{t('Ore validate', 'Validated hours')} · {hours(sheet.data.validatedMilliseconds, locale)}</p>
        <ul className="rows" role="list">{sheet.data.intervals.map((interval) => <li className="row" key={interval.id}>
          <p>{when(interval.startsAt, locale)} – {when(interval.endsAt, locale)}</p><Status value={interval.status}/>
        </li>)}</ul>
      </>}</ResourceState></Panel>}
    </div>
    <Panel title={t('Documentele mele', 'My documents')}>
      <ResourceState source={documents} empty={documents.data?.length === 0 ? t('Nu există documente emise.', 'No documents have been issued.') : undefined}>
        <ul className="rows" role="list">{documents.data?.map((document) => <li className="row" key={document.id}>
          <div><h3>{document.documentNumber}</h3><p>{when(document.issuedAt, locale)}</p></div><Status value={document.status}/>
        </li>)}</ul>
      </ResourceState>
    </Panel>
  </Page>;
}
