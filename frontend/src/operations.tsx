import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { DateTimeField } from './date-time';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiError, download, key, send, useAction, useResource, useUpdates } from './api';
import { Button, Check, Feedback, form, Icon, LanguageContext, localInput, localInstant, Modal, names, number,
  optional, Page, Panel, ResourceState, Select, splitLines, Status, TextArea, TextField, useText, value, when, PresenceStatuses } from './ui';
import type { AttendancePolicy, Certificate, EventPlan, ManagedEvent, RosterRow, Timesheet } from './types';

type ArchivedReference = { archiveId: string; issueId: string; documentNumber: string };
type Archive = { id: string; archivedAt: string; contractEndedOn: string | null; retainThrough: string | null };
type Documents = {confirmed: boolean; minorChecksConfirmed: boolean; contractNumber: string | null; contractDate: string | null};
type Review = {id: string; accountId: string; coordinatorId: string | null; profileRevision: number;
  volunteer?: {firstName: string | null; lastName: string | null} | null};
type ReviewDetail = Review & {profile: {firstName: string; lastName: string; birthDate: string; locality: string | null}};
type Roster = {policy: AttendancePolicy; placements: (RosterRow & {pendingInterval?: {id: string; startsAt: string} | null})[]};

export function ArchiveDocuments({ eventId, administrator = false }: {eventId: string; administrator?: boolean}) {
  const t = useText();
  const locale = useContext(LanguageContext);
  const base = '/privacy/events/' + key(eventId) + '/archive';
  const source = useResource<ArchivedReference[]>(base + '/references');
  const metadata = useResource<Archive[]>(administrator ? base : null);
  const [selected, select] = useState('');
  const selectedInfo = metadata.data?.find((item) => item.id === selected);
  const result = useAction();
  return <Panel title={t('Documente arhivate', 'Archived documents')}>
    <ResourceState source={source} empty={source.data?.length === 0 ? t('Nu sunt documente arhivate disponibile.', 'No archived documents are available.') : undefined}>
      <ul className="rows" role="list">{source.data?.map((item) => {
        const route = base + '/' + key(item.archiveId) + '/documents/' + key(item.issueId);
        return <li className="row" key={item.issueId}><h3>{item.documentNumber}</h3>
          <div className="actions">
            <a className="button" href={download(route + '/certificate')}>{t('Certificat PDF', 'Certificate PDF')}</a>
            <a className="button" href={download(route + '/report')}>{t('Raport PDF', 'Report PDF')}</a>
          </div>
        </li>;
      })}</ul>
    </ResourceState>
    {administrator && <ResourceState source={metadata}>
      {metadata.data?.length ? <Select label={t('Înregistrare pentru retenție', 'Retention record')} value={selected} onChange={(event) => select(event.target.value)}>
        <option value="">{t('Alege o înregistrare', 'Choose a record')}</option>
        {metadata.data.map((item) => <option key={item.id} value={item.id}>{when(item.archivedAt, locale)}</option>)}
      </Select> : null}
      {selectedInfo && <form className="stack" key={selectedInfo.id} onSubmit={form((data) => result.run(async () => {
        const action = value(data, 'action');
        const hold = action === 'clear' ? null : action === 'set' ? { retainThrough: value(data, 'retainThrough'), reference: value(data, 'reference') } : undefined;
        await send(base + '/' + key(selected) + '/retention', 'PUT', { endedOn: value(data, 'endedOn'), hold });
        metadata.reload();
      }, t('Retenție salvată.', 'Retention saved.')))}>
        <TextField label={t('Data încetării contractului', 'Contract end date')} name="endedOn" type="date" defaultValue={selectedInfo.contractEndedOn?.slice(0,10) ?? ''} required/>
        <Select label={t('Păstrare legală', 'Legal hold')} name="action">
          <option value="keep">{t('Păstrează termenul actual', 'Keep current period')}</option>
          <option value="set">{t('Adaugă obligație de păstrare', 'Set legal hold')}</option>
          <option value="clear">{t('Elimină obligația de păstrare', 'Clear legal hold')}</option>
        </Select>
        <TextField label={t('Păstrează până la', 'Retain through')} name="retainThrough" type="date" defaultValue={selectedInfo.retainThrough?.slice(0,10) ?? ''}/>
        <TextField label={t('Referința obligației', 'Legal hold reference')} name="reference" maxLength={120}/>
        <div><Button primary type="submit" disabled={result.pending}>{t('Salvează retenția', 'Save retention')}</Button></div><Feedback result={result}/>
      </form>}
    </ResourceState>}
  </Panel>;
}

export function Certificates({ eventId, people, plan, administrator = false }: {
  eventId: string; people: {id: string; name: string}[]; plan: EventPlan; administrator?: boolean;
}) {
  const t = useText();
  const locale = useContext(LanguageContext);
  const source = useResource<Certificate[]>('/documents/events/' + key(eventId) + '/certificates');
  const [command, setCommand] = useState<{type: 'cancel' | 'reissue'; row: Certificate}>();
  const result = useAction();
  const attempt = useRef<{id: string; signature: string} | null>(null);
  async function issue(path: string, body: object) {
    const signature = JSON.stringify([path, body]);
    if (attempt.current?.signature !== signature) attempt.current = {id: crypto.randomUUID(), signature};
    await send(path, 'POST', { ...body, operationId: attempt.current.id });
    attempt.current = null;
  }
  const details = (data: FormData) => ({ skills: splitLines(value(data, 'skills')), coordinatorId: optional(data, 'coordinatorId') ?? undefined });
  return <>
    <Panel title={t('Certificate și rapoarte de activitate', 'Certificates and activity reports')}>
      {people.length > 0 && <form className="stack" onSubmit={form((data) => result.run(async () => {
        const account = key(value(data, 'volunteer'));
        await issue('/documents/events/' + key(eventId) + '/volunteers/' + account + '/certificates',
          { from: value(data, 'from'), to: value(data, 'to'), ...details(data) });
        source.reload();
      }, t('Document emis.', 'Document issued.')))}>
        <Select label={t('Voluntar', 'Volunteer')} name="volunteer" required>{people.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</Select>
        <div className="two-fields"><TextField label={t('De la', 'From')} name="from" type="date" required/>
          <TextField label={t('Până la', 'To')} name="to" type="date" required/></div>
        <TextArea label={t('Aptitudini dobândite · una pe rând', 'Acquired skills · one per line')} name="skills"/>
        {administrator && <Select name="coordinatorId" label={t('Coordonator desemnat', 'Assigned coordinator')}>
          <option value="">{t('Selectează coordonatorul pentru emitere oficială', 'Select coordinator for official issuance')}</option>
          {plan.coordinators.filter((item) => !item.revokedAt).map((item) => <option value={item.accountId} key={item.accountId}>{names(item.profile, t('Profil incomplet', 'Incomplete profile'))}</option>)}
        </Select>}
        <div><Button primary type="submit" disabled={result.pending}>{t('Emite documentele', 'Issue documents')}</Button></div>
      </form>}
      <ResourceState source={source} empty={source.data?.length === 0 ? t('Nu sunt documente emise.', 'No documents have been issued.') : undefined}>
        <ul className="rows" role="list">{source.data?.map((row) => <li className="row" key={row.id}>
          <div><h3>{row.documentNumber}</h3><p className="hint">{when(row.issuedAt, locale)}</p><Status value={row.status}/></div>
          <div className="actions">
            {row.status === 'ISSUED' && !administrator && <>
              <a className="button" href={download('/documents/certificates/' + key(row.id) + '/pdf/certificate')}>{t('Certificat PDF', 'Certificate PDF')}</a>
              <a className="button" href={download('/documents/certificates/' + key(row.id) + '/pdf/report')}>{t('Raport PDF', 'Report PDF')}</a>
            </>}
            {row.status === 'CANCELED' ? <Button onClick={() => { result.clear(); setCommand({type: 'reissue', row}); }}>{t('Reemite', 'Reissue')}</Button> :
              <Button onClick={() => { result.clear(); setCommand({type: 'cancel', row}); }}>{t('Anulează', 'Cancel')}</Button>}
          </div>
        </li>)}</ul>
      </ResourceState><Feedback result={result}/>
    </Panel>
    {command && <Modal title={command.type === 'cancel' ? t('Anulează documentul', 'Cancel document') : t('Reemite documentul', 'Reissue document')}
      close={() => setCommand(undefined)}>
      <form className="stack" onSubmit={form((data) => result.run(async () => {
        const base = '/documents/certificates/' + key(command.row.id);
        if (command.type === 'cancel') await send(base + '/cancellation', 'PUT', { reason: value(data, 'reason') });
        else await issue(base + '/reissue', details(data));
        source.reload();
        setCommand(undefined);
      }, t('Starea documentului a fost actualizată.', 'Document status updated.')))}>
        {command.type === 'cancel' ? <TextArea label={t('Motiv', 'Reason')} name="reason" required maxLength={1000}/> :
          <><TextArea label={t('Aptitudini dobândite · una pe rând', 'Acquired skills · one per line')} name="skills"/>
            {administrator && <Select name="coordinatorId" label={t('Coordonator desemnat', 'Assigned coordinator')}>
              <option value="">{t('Selectează pentru emitere oficială', 'Select for official issuance')}</option>
              {plan.coordinators.filter((item) => !item.revokedAt).map((item) => <option value={item.accountId} key={item.accountId}>{names(item.profile, t('Profil incomplet', 'Incomplete profile'))}</option>)}
            </Select>}</>}
        <div><Button primary type="submit" disabled={result.pending}>{t('Confirmă', 'Confirm')}</Button></div>
      </form><Feedback result={result}/>
    </Modal>}
  </>;
}

export function IdentityChecks({ plan, workAs }: {plan: EventPlan; workAs: 'ADMIN' | 'COORDINATOR'}) {
  const t = useText();
  const source = useResource<Review[]>('/documents/identity/events/' + key(plan.id) + '/requests', 5000);
  const [selected, setSelected] = useState('');
  useUpdates('/participation/updates', 'participation', source.reload);
  const claims = useResource<ReviewDetail>(selected ? '/documents/identity/requests/' + key(selected) : null);
  useUpdates('/participation/updates', 'participation', claims.reload);
  const result = useAction();
  return <Panel title={t('Verificări fizice ale identității', 'In-person identity checks')}>
    <ResourceState source={source} empty={source.data?.length === 0 ? t('Nu sunt verificări în așteptare.', 'No checks are pending.') : undefined}>
      <ul className="rows" role="list">{source.data?.map((item) => <li className="row" key={item.id}>
        <div><h3>{names(item.volunteer, t('Profil incomplet', 'Incomplete profile'))}</h3></div>
        {workAs === 'ADMIN' ? <form className="stack-small" onSubmit={form((data) => result.run(async () => {
          await send('/documents/identity/requests/' + key(item.id) + '/assignment', 'PUT', { coordinatorId: optional(data, 'coordinator') });
          source.reload();
        }, t('Desemnare actualizată.', 'Assignment updated.')))}>
          <Select label={t('Coordonator desemnat', 'Designated coordinator')} name="coordinator" key={item.coordinatorId} defaultValue={item.coordinatorId ?? ''}>
            <option value="">{t('Fără desemnare', 'Unassigned')}</option>
            {plan.coordinators.filter((row) => !row.revokedAt).map((row) => <option value={row.accountId} key={row.accountId}>{names(row.profile, t('Profil incomplet', 'Incomplete profile'))}</option>)}
          </Select>
          <Button type="submit" disabled={result.pending}>{t('Salvează desemnarea', 'Save assignment')}</Button>
        </form> : <Button onClick={() => setSelected(item.id)}>{t('Vezi profilul pentru verificare', 'View profile for verification')}</Button>}
      </li>)}</ul>
    </ResourceState>
    {selected && <Modal title={t('Verifică identitatea la locație', 'Verify identity in person')} close={() => setSelected('')}>
      <ResourceState source={claims}>{claims.data && <>
        <p>{claims.data.profile.firstName} {claims.data.profile.lastName}</p>
        <p>{claims.data.profile.birthDate.slice(0,10)} · {claims.data.profile.locality}</p>
        <form className="stack" onSubmit={form((data) => result.run(async () => {
          await send('/documents/identity/requests/' + key(selected) + '/decision', 'PUT', {
            result: value(data, 'result'), profileRevision: claims.data!.profileRevision,
          });
          setSelected('');
          source.reload();
        }, t('Rezultat înregistrat.', 'Result recorded.')))}>
          <Select label={t('Rezultat', 'Outcome')} name="result">
            <option value="VERIFIED">{t('Verificat fizic', 'Verified in person')}</option>
            <option value="REJECTED">{t('Respins', 'Rejected')}</option>
          </Select>
          <div><Button primary type="submit" disabled={result.pending}>{t('Înregistrează rezultatul', 'Record outcome')}</Button></div>
        </form>
      </>}</ResourceState>
      <Feedback result={result}/>
    </Modal>}
    <Feedback result={result}/>
  </Panel>;
}

function ShiftQr({ eventId, shiftId, policy }: {eventId: string; shiftId: string; policy?: AttendancePolicy}) {
  const t = useText();
  const [time, setTime] = useState(Date.now);
  const [code, setCode] = useState<{key: string; url: string}>();
  const source = useResource<{ code: string; expiresAt: string }>(shiftId ? '/attendance/events/' + key(eventId) + '/shifts/' + key(shiftId) + '/qr' : null);
  const { data, reload } = source;
  useEffect(() => {
    if (!data) return;
    let active = true;
    void import('qrcode').then(({default:qr}) => qr.toDataURL(data.code, { margin: 2, width: 192, errorCorrectionLevel: 'M' })).then((url) => {
      if (active) setCode({key: data.code, url});
    }).catch(() => { if (active) setCode(undefined); });
    const timer = window.setInterval(() => setTime(Date.now()), 1000);
    const rotation = window.setTimeout(reload, Math.max(250, +new Date(data.expiresAt) - Date.now() + 50));
    return () => { active = false; window.clearTimeout(rotation); window.clearInterval(timer); };
  }, [data, reload]);
  useEffect(() => {
    if (!(source.error instanceof ApiError) || source.error.status !== 409) return;
    const id = window.setTimeout(reload, 30_000);
    return () => window.clearTimeout(id);
  }, [source.error, reload]);
  const remaining = data ? Math.max(0, Math.ceil((+new Date(data.expiresAt) - time) / 1000)) : 0;
  return <Panel title={t('Cod QR pentru tură', 'Shift QR code')}>
    <ResourceState source={source}>
      <figure className="qr">
        {data && code?.key === data.code && remaining > 0 && <img src={code.url} alt={t('Cod QR pentru scanarea prezenței', 'QR code for attendance scanning')}/>}
        {remaining > 0 && <span className="status warning"><Icon name="clock"/>{t('Se reînnoiește în', 'Renews in')} {remaining} s</span>}
        <figcaption>{t('Afișează codul voluntarilor aflați la locație.', 'Show the code to volunteers at the venue.')}</figcaption>
      </figure>
    </ResourceState>
    {policy && <dl className="metric-list">
      <div><dt>{t('Check-in înainte cu', 'Check-in opens')}</dt><dd>{policy.checkInBeforeMinutes} min</dd></div>
      <div><dt>{t('Check-out după tură', 'Check-out after shift')}</dt><dd>{policy.checkOutAfterMinutes} min</dd></div>
    </dl>}
  </Panel>;
}

function AttendanceDocuments({ eventId, row }: {eventId: string; row: RosterRow}) {
  const t = useText();
  const path = '/attendance/events/' + key(eventId) + '/volunteers/' + key(row.accountId) + '/documents';
  const source = useResource<Documents>(path);
  const noRecord = source.error instanceof ApiError && source.error.status === 404;
  const result = useAction();
  return <Panel title={t('Documente de participare', 'Participation documents')}>
    <ResourceState source={{...source, error: noRecord ? undefined : source.error}}>
      {(source.data || noRecord) && <form className="stack" onSubmit={form((data) => result.run(async () => {
        await send(path, 'PUT', {
          confirmed: data.has('confirmed'), contractNumber: optional(data, 'contractNumber'), contractDate: optional(data, 'contractDate'),
          minorChecksConfirmed: data.has('minorChecksConfirmed'),
        });
        source.reload();
      }, t('Verificare înregistrată.', 'Verification recorded.')))}>
        <TextField label={t('Număr de contract', 'Contract number')} name="contractNumber" maxLength={120} defaultValue={source.data?.contractNumber ?? ''}/>
        <TextField label={t('Data contractului', 'Contract date')} name="contractDate" type="date" defaultValue={source.data?.contractDate ?? ''}/>
        <Check label={t('Documente verificate fizic', 'Documents verified in person')} name="confirmed" defaultChecked={source.data?.confirmed}/>
        <Check label={t('Condițiile aplicabile minorilor sunt confirmate', 'Applicable conditions for minors are confirmed')}
          name="minorChecksConfirmed" defaultChecked={source.data?.minorChecksConfirmed}/>
        <div><Button primary disabled={result.pending} type="submit">{t('Salvează verificarea', 'Save verification')}</Button></div>
      </form>}
    </ResourceState>
    {source.data?.contractDate && <form className="stack" onSubmit={form((data) => result.run(() => send(
      '/privacy/events/' + key(eventId) + '/volunteers/' + key(row.accountId) + '/contract-retention', 'PUT', {endedOn: value(data, 'endedOn')},
    ), t('Încetarea a fost înregistrată.', 'Contract end recorded.')))}>
      <TextField label={t('Data încetării contractului', 'Contract end date')} name="endedOn" type="date" required/>
      <div><Button type="submit" disabled={result.pending}>{t('Înregistrează încetarea', 'Record contract end')}</Button></div>
    </form>}
    <Feedback result={result}/>
  </Panel>;
}

type CorrectionSpan = { startsAt: string; endsAt: string; breaks: {startsAt: string; endsAt: string}[] };
function Correction({ row, close, changed }: {row: RosterRow; close: () => void; changed: () => void}) {
  const t = useText();
  const path = '/attendance/placements/' + key(row.placementId);
  const source = useResource<Timesheet>(path);
  const result = useAction();
  return <Modal title={t('Corectează pontajul', 'Correct time record')} close={close}>
    <ResourceState source={source}>{source.data && <CorrectionForm data={source.data} action={(reason, intervals) => result.run(async () => {
      await send(path + '/correction', 'PUT', { reason, intervals });
      changed();
      close();
    })} pending={!!result.pending}/>}</ResourceState><Feedback result={result}/>
  </Modal>;
}

function CorrectionForm({ data, action, pending }: {data: Timesheet; action: (reason: string, intervals: CorrectionSpan[]) => Promise<unknown>; pending: boolean}) {
  const t = useText();
  const previous = data.intervals.filter((interval) => interval.status !== 'REJECTED').map((interval) => ({
    startsAt: localInput(interval.startsAt), endsAt: localInput(interval.endsAt),
    breaks: interval.breaks.map((pause) => ({ startsAt: localInput(pause.startsAt), endsAt: localInput(pause.endsAt) })),
  }));
  const [intervals, set] = useState<CorrectionSpan[]>(previous);
  const [invalid, setInvalid] = useState(false);
  const change = (index: number, fields: Partial<CorrectionSpan>) => set(intervals.map((row, i) => i === index ? { ...row, ...fields } : row));
  return <form className="stack" onSubmit={form(async (fields) => {
    setInvalid(false);
    try {
      const mapTime = <T extends {startsAt: string; endsAt: string}>(row: T) => ({
        ...row, startsAt: localInstant(row.startsAt) ?? '', endsAt: localInstant(row.endsAt) ?? '',
      });
      await action(value(fields, 'reason'), intervals.map((row) => ({ ...mapTime(row), breaks: row.breaks.map(mapTime) })));
    } catch {
      setInvalid(true);
    }
  })}>
    {intervals.map((row, index) => <fieldset className="stack-small" key={index}>
      <legend>{t('Interval', 'Interval')} {index + 1}</legend>
      <DateTimeField label={t('Sosire', 'Arrival')} value={row.startsAt} onChange={(next) => change(index,{ startsAt: next })} required/>
      <DateTimeField label={t('Plecare', 'Departure')} value={row.endsAt} onChange={(next) => change(index,{ endsAt: next })} required/>
      {row.breaks.map((pause, id) => {
        const changeBreak = (fields: Partial<typeof pause>) => change(index, { breaks: row.breaks.map((item, i) => i === id ? { ...item, ...fields } : item) });
        return <fieldset className="stack-small" key={id}>
          <legend>{t('Pauză', 'Break')} {id + 1}</legend>
          <DateTimeField label={t('Începutul pauzei', 'Break start')} value={pause.startsAt} onChange={(next) => changeBreak({ startsAt: next })} required/>
          <DateTimeField label={t('Sfârșitul pauzei', 'Break end')} value={pause.endsAt} onChange={(next) => changeBreak({ endsAt: next })} required/>
          <Button onClick={() => change(index, {breaks: row.breaks.filter((_, i) => i !== id)})}>{t('Elimină pauza', 'Remove break')}</Button>
        </fieldset>;
      })}
      <div className="actions"><Button onClick={() => change(index, { breaks: [...row.breaks, {startsAt: '', endsAt: ''}] })}>{t('Adaugă pauză', 'Add break')}</Button>
        <Button onClick={() => set(intervals.filter((_, i) => i !== index))}>{t('Elimină interval', 'Remove interval')}</Button></div>
    </fieldset>)}
    <div><Button onClick={() => set([...intervals, { startsAt: '', endsAt: '', breaks: [] }])}>{t('Adaugă interval', 'Add interval')}</Button></div>
    <TextArea label={t('Motivul corecției', 'Reason for correction')} name="reason" maxLength={1000} required/>
    {invalid && <p className="notice danger" role="alert">{t('Verifică datele și orele în fusul Europe/Bucharest.', 'Check the dates and times in Europe/Bucharest.')}</p>}
    <div><Button primary type="submit" disabled={pending}>{t('Salvează corecția', 'Save correction')}</Button></div>
  </form>;
}

export function AttendanceDashboard() {
  const t = useText();
  const [params, setParams] = useSearchParams();
  const events = useResource<ManagedEvent[]>('/planning/events');
  const published = events.data?.filter((item) => item.publishedAt) ?? [];
  const id = params.get('event') ?? published[0]?.id ?? '';
  const plan = useResource<EventPlan>(id ? '/planning/events/' + key(id) : null);
  const eventControl = <Select label={t('Eveniment', 'Event')} value={id} onChange={(event) => setParams({event: event.target.value})}>
    <option value="">{t('Alege un eveniment', 'Choose an event')}</option>
    {published.map((event) => <option value={event.id} key={event.id}>{event.title}</option>)}
  </Select>;
  if (plan.data) return <EventAttendance key={id} plan={plan.data} eventControl={published.length > 1 ? eventControl : undefined}/>;
  return <Page id="DS-010" title={t('Prezență în timp real', 'Live attendance')} action={eventControl}>
    <ResourceState source={events}/>
    <ResourceState source={plan}>
      {!events.loading && !events.error && !id && <Panel><p>{t('Nu sunt evenimente publicate atribuite.', 'There are no assigned published events.')}</p></Panel>}
    </ResourceState>
  </Page>;
}

function EventAttendance({ plan, eventControl }: {plan: EventPlan; eventControl?: ReactNode}) {
  const t = useText();
  const locale = useContext(LanguageContext);
  const eventId = plan.id;
  const [shiftId, select] = useState(plan.shifts[0]?.id ?? '');
  const [section, setSection] = useState<'live' | 'documents'>('live');
  const roster = useResource<Roster>('/attendance/events/' + key(eventId) + '/live');
  const connected = useUpdates('/attendance/updates', 'attendance', roster.reload);
  const [confirm, setConfirm] = useState<Roster['placements'][number]>();
  const [correction, setCorrection] = useState<RosterRow>();
  const [document, setDocument] = useState<RosterRow>();
  const result = useAction();
  const policyResult = useAction();
  const people = [...new Map((roster.data?.placements ?? []).map((row) => [row.accountId, {
    id: row.accountId, name: names(row.volunteer, t('Profil incomplet', 'Incomplete profile')),
  }])).values()];
  const rows = roster.data?.placements.filter((row) => !shiftId || row.shiftId === shiftId) ?? [];
  const tabList = <div className="actions">
    <Button aria-pressed={section === 'live'} onClick={() => setSection('live')}>{t('Prezență', 'Attendance')}</Button>
    <Button aria-pressed={section === 'documents'} onClick={() => setSection('documents')}>{t('Documente', 'Documents')}</Button>
  </div>;
  const shiftControl = <Select label={t('Tură', 'Shift')} value={shiftId} onChange={(event) => select(event.target.value)}>
    {!plan.shifts.length && <option value="">{t('Nu sunt ture', 'No shifts')}</option>}
    {plan.shifts.map((shift) => <option value={shift.id} key={shift.id}>
      {when(shift.startsAt, locale)} · {plan.locations.find((site) => site.id === shift.locationId)?.name}
    </option>)}
  </Select>;
  return <Page id="DS-010" title={t('Prezență în timp real', 'Live attendance')}
    description={plan.title ?? t('Verifică prezența și pontajul turelor.', 'Check shift attendance and time records.')}
    action={<div className="attendance-selectors">{eventControl}{shiftControl}</div>} className="stack">
    {section === 'live' ? <div className="operations">
      <Panel>
        {tabList}
        <h2>{t('Voluntarii turei', 'Shift volunteers')}</h2>
        <span className={'status ' + (connected ? 'success' : 'warning')}>{connected ? t('Conectat', 'Connected') : t('Se reconectează…', 'Reconnecting…')}</span>
        <ResourceState source={roster} empty={roster.data && !rows.length ? t('Nu sunt voluntari repartizați în tură.', 'No volunteers are assigned to this shift.') : undefined}>
          <ul className="rows" role="list">{rows.map((row) => <li className="row" key={row.placementId}>
            <div><h3>{names(row.volunteer, t('Voluntar', 'Volunteer'))}</h3>
              <p className="hint">{row.roleName}</p>
              {row.presenceStatus ? <PresenceStatuses row={row} showShift/> :
                <Status value={row.pendingInterval ? 'WAITING_ONSITE' : row.state ?? row.placementState}/>}
              {row.pendingInterval && <p className="small">{t('Sosire înregistrată la', 'Arrival recorded at')} {when(row.pendingInterval.startsAt, locale)}</p>}
              {row.repeatedNoShow && <p className="notice warning">{t('Neprezentări repetate', 'Repeated no-shows')}</p>}
            </div>
            <div className="actions">
              {row.pendingInterval && <Button primary onClick={() => { result.clear(); setConfirm(row); }}>{t('Verifică prezența', 'Verify attendance')}</Button>}
              {row.state && <Button onClick={() => setCorrection(row)}>{t('Corectează pontajul', 'Correct time record')}</Button>}
              <Button onClick={() => { setDocument(row); setSection('documents'); }}>{t('Verifică documentele', 'Check documents')}</Button>
            </div>
          </li>)}</ul>
        </ResourceState><Feedback result={result}/>
      </Panel>
      <div className="stack">
        {shiftId && <ShiftQr key={shiftId} eventId={eventId} shiftId={shiftId} policy={roster.data?.policy}/>}
        {roster.data?.policy && <Panel><details><summary>{t('Politica de prezență', 'Attendance policy')}</summary>
          <form className="stack" onSubmit={form((data) => policyResult.run(async () => {
            await send('/attendance/events/' + key(eventId) + '/policy', 'PUT', {
              onsiteRequired: data.has('onsiteRequired'), checkInBeforeMinutes: number(data, 'checkInBeforeMinutes'),
              checkOutAfterMinutes: number(data, 'checkOutAfterMinutes'),
            });
            roster.reload();
          }, t('Politică salvată.', 'Policy saved.')))}>
            <Check label={t('Confirmare la locație', 'On-site confirmation')} name="onsiteRequired" defaultChecked={roster.data.policy.onsiteRequired}/>
            <TextField label={t('Fereastră check-in (minute înainte)', 'Check-in window (minutes before)')} name="checkInBeforeMinutes" type="number" min={0} max={1440} defaultValue={roster.data.policy.checkInBeforeMinutes} required/>
            <TextField label={t('Fereastră check-out (minute după)', 'Check-out window (minutes after)')} name="checkOutAfterMinutes" type="number" min={0} max={1440} defaultValue={roster.data.policy.checkOutAfterMinutes} required/>
            <div><Button type="submit" disabled={policyResult.pending}>{t('Salvează politica', 'Save policy')}</Button></div><Feedback result={policyResult}/>
          </form>
        </details></Panel>}
      </div>
    </div> : <div className="operations">
      <div className="stack">
        {tabList}
        <Certificates eventId={eventId} plan={plan} people={people}/>
        <ArchiveDocuments eventId={eventId}/>
      </div>
      <div className="stack">
        <Link className="button" to={'/gestionare/' + key(eventId)}>{t('Detalii eveniment', 'Event details')}</Link>
        {document && <AttendanceDocuments key={document.accountId} eventId={eventId} row={document}/>}
        <IdentityChecks plan={plan} workAs="COORDINATOR"/>
      </div>
    </div>}
    {confirm?.pendingInterval && <Modal title={t('Verifică prezența la locație', 'Verify attendance on site')} close={() => setConfirm(undefined)}>
      <p>{t('Confirmă dacă ai verificat fizic prezența voluntarului. Ora de sosire rămâne cea a scanării.',
        'Confirm that you verified the volunteer in person. The scan time remains the arrival time.')}</p>
      <form className="stack" onSubmit={form((data) => result.run(async () => {
        const confirmed = value(data, 'decision') === 'yes';
        if (!confirmed && !value(data, 'reason')) throw new ApiError(400);
        await send('/attendance/placements/' + key(confirm.placementId) + '/intervals/' + key(confirm.pendingInterval!.id) + '/confirmation',
          'PUT', {confirmed, reason: confirmed ? undefined : value(data, 'reason')});
        roster.reload();
        setConfirm(undefined);
      }, t('Prezența a fost actualizată.', 'Attendance was updated.')))}>
        <Select label={t('Decizie', 'Decision')} name="decision">
          <option value="yes">{t('Confirmă prezența', 'Confirm attendance')}</option><option value="no">{t('Respinge scanarea', 'Reject scan')}</option>
        </Select>
        <TextArea label={t('Motiv pentru respingere', 'Reason for rejection')} name="reason" maxLength={1000}/>
        <div><Button primary type="submit" disabled={result.pending}>{t('Salvează decizia', 'Save decision')}</Button></div>
      </form><Feedback result={result}/>
    </Modal>}
    {correction && <Correction row={correction} close={() => setCorrection(undefined)} changed={roster.reload}/>}
  </Page>;
}
