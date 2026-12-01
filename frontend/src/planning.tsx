import { useCallback, useContext, useEffect, useState } from 'react';
import { DateTimeField } from './date-time';
import { Link, useBlocker, useNavigate, useParams } from 'react-router-dom';
import { ApiError, conflictMessages, key, send, useAction, useResource, useUpdates } from './api';
import { EditorialImages } from './editorial';
import { ArchiveDocuments, Certificates, IdentityChecks } from './operations';
import { Button, Feedback, form, LanguageContext, localInput, localInstant, Modal, names, number,
  optional, Page, Panel, ResourceState, Select, Status, TextArea, TextField, useText, value, when } from './ui';
import type { DateSpan, EventPlan, ManagedEvent, ManagedShift, Participation, Placement, Profile, Site, VolunteerRole } from './types';

type StaffRecord = {id: string; email: string; role: string; disabledAt: string | null; activatedAt: string | null; canApprove?: boolean};
type Track = (id: string, dirty: boolean) => void;

function RemoveItem({ path, label, reload }: {path: string; label: string; reload: () => void}) {
  const t = useText();
  const result = useAction();
  const [confirm, setConfirm] = useState(false);
  return <>
    <Button className="danger" onClick={() => setConfirm(true)}>{label}</Button>
    {confirm && <Modal title={label} close={() => { setConfirm(false); result.clear(); }}>
      <p>{t('Ștergerea este permanentă. Elementele cu istoric sau date asociate sunt protejate.',
        'Deletion is permanent. Items with history or linked records are protected.')}</p>
      <div><Button className="danger" disabled={result.pending} onClick={() => void result.run(async () => {
        await send(path, 'DELETE');
        setConfirm(false);
        reload();
      })}>{t('Confirmă ștergerea', 'Confirm deletion')}</Button></div>
      <Feedback result={result}/>
    </Modal>}
  </>;
}

const planningPath = (id: string) => '/planning/events/' + key(id);

function EventForm({ item, onSave, track }: {item?: ManagedEvent; onSave: (event: ManagedEvent) => void; track?: Track}) {
  const t = useText();
  const result = useAction();
  return <form className="stack" onChange={() => track?.('event', true)} onSubmit={form((data) => result.run(async () => {
    const body = { title: optional(data, 'title'), description: optional(data, 'description') };
    const saved = await send<ManagedEvent>(item ? planningPath(item.id) : '/planning/events', item ? 'PATCH' : 'POST', body);
    track?.('event', false);
    onSave(saved);
  }, t('Eveniment salvat.', 'Event saved.')))}>
    <TextField name="title" label={t('Titlu', 'Title')} maxLength={160} defaultValue={item?.title ?? ''}/>
    <TextArea name="description" label={t('Descriere', 'Description')} maxLength={4000} defaultValue={item?.description ?? ''}/>
    <div><Button primary type="submit" disabled={result.pending}>{item ? t('Salvează evenimentul', 'Save event') : t('Creează ciorna', 'Create draft')}</Button></div>
    <Feedback result={result}/>
  </form>;
}

function LocationForm({ item, id, reload, track, locations }: {item?: Site; id: string; reload: () => void; track: Track; locations: Site[]}) {
  const t = useText();
  const result = useAction();
  const path = planningPath(id) + '/locations';
  const tracker = 'location:' + (item?.id ?? 'new');
  return <form className="stack-small" onChange={() => track(tracker, true)} onSubmit={form((data) => {
    const name = value(data, 'name');
    const address = optional(data, 'address');
    if (locations.some((row) => row.id !== item?.id && row.name.toLocaleLowerCase() === name.toLocaleLowerCase() &&
      row.address?.toLocaleLowerCase() === address?.toLocaleLowerCase()) &&
      !window.confirm(t('Există deja o locație cu această denumire și adresă. Salvezi oricum?',
        'A location already has the same name and address. Save anyway?'))) return;
    return result.run(async () => {
      await send(item ? path + '/' + key(item.id) : path, item ? 'PUT' : 'POST', { name, address });
      track(tracker, false);
      reload();
    }, t('Locație salvată.', 'Location saved.'));
  })}>
    <TextField name="name" label={t('Denumirea locației', 'Location name')} required maxLength={120} defaultValue={item?.name ?? ''}/>
    <TextField name="address" label={t('Adresă', 'Address')} maxLength={240} defaultValue={item?.address ?? ''}/>
    <div><Button type="submit" disabled={result.pending}>{item ? t('Salvează locația', 'Save location') : t('Adaugă locația', 'Add location')}</Button></div>
    <Feedback result={result}/>
  </form>;
}

function ShiftForm({ item, plan, reload, roles = [], track }: {
  item?: ManagedShift; plan: EventPlan; reload: () => void; roles?: VolunteerRole[]; track: Track;
}) {
  const t = useText();
  const result = useAction();
  const [breaks, setBreaks] = useState<DateSpan[]>((item?.breaks ?? []).map((slot) => ({
    startsAt: localInput(slot.startsAt), endsAt: localInput(slot.endsAt),
  })));
  const path = planningPath(plan.id) + '/shifts';
  const tracker = 'shift:' + (item?.id ?? 'new');
  return <form className="stack-small" onChange={() => track(tracker, true)} onSubmit={form((data) => {
    const locationId = optional(data, 'location');
    let startsAt: string | null;
    let endsAt: string | null;
    let plannedBreaks: { startsAt: string | null; endsAt: string | null }[];
    try {
      startsAt = localInstant(value(data, 'start'));
      endsAt = localInstant(value(data, 'end'));
      plannedBreaks = breaks.map((row) => ({ startsAt: localInstant(row.startsAt), endsAt: localInstant(row.endsAt) }));
    } catch {
      return result.run(async () => { throw new ApiError(409, 'INVALID_SHIFT'); });
    }
    if (startsAt && endsAt && plan.shifts.some((shift) => shift.id !== item?.id &&
      shift.startsAt && +new Date(shift.startsAt) === +new Date(startsAt) &&
      shift.endsAt && +new Date(shift.endsAt) === +new Date(endsAt) && shift.locationId === locationId) &&
      !window.confirm(t('Există deja o tură cu același interval și aceeași locație. Salvezi oricum?',
        'A shift already uses the same hours and location. Save anyway?'))) return;
    const roleId = optional(data, 'initialRole');
    return result.run(async () => {
      await send(item ? path + '/' + key(item.id) : path, item ? 'PATCH' : 'POST', {
        startsAt, endsAt, locationId, breaks: plannedBreaks,
        ...(roleId && { positions: [{ roleId, capacity: number(data, 'initialCapacity') }] }),
      });
      track(tracker, false);
      reload();
    }, t('Tură salvată.', 'Shift saved.'));
  })}>
    <Select label={t('Locație', 'Location')} name="location" defaultValue={item?.locationId ?? ''}>
      <option value="">{t('Fără locație selectată', 'No location selected')}</option>
      {plan.locations.map((site) => <option value={site.id} key={site.id}>{site.name}</option>)}
    </Select>
    <div className="two-fields">
      <DateTimeField label={t('Început (ora României)', 'Start (Romania time)')} name="start" defaultValue={localInput(item?.startsAt)}/>
      <DateTimeField label={t('Sfârșit (ora României)', 'End (Romania time)')} name="end" defaultValue={localInput(item?.endsAt)}/>
    </div>
    {breaks.map((row, index) => <fieldset className="stack-small" key={index}>
      <legend>{t('Pauză planificată', 'Planned break')} {index + 1}</legend>
      <div className="two-fields"><DateTimeField label={t('Începutul pauzei', 'Break start')} required value={row.startsAt}
        onChange={(next) => setBreaks(breaks.map((item, i) => i === index ? { ...item, startsAt: next } : item))}/>
        <DateTimeField label={t('Sfârșitul pauzei', 'Break end')} required value={row.endsAt}
          onChange={(next) => setBreaks(breaks.map((item, i) => i === index ? { ...item, endsAt: next } : item))}/></div>
      <div><Button onClick={() => { track(tracker, true); setBreaks(breaks.filter((_, i) => i !== index)); }}>{t('Elimină pauza', 'Remove break')}</Button></div>
    </fieldset>)}
    {!item && plan.publishedAt && <div className="two-fields">
      <Select label={t('Primul rol al turei', 'First shift role')} name="initialRole" required>
        <option value="">{t('Alege rolul', 'Choose role')}</option>
        {roles.map((role) => <option value={role.id} key={role.id}>{role.name}</option>)}
      </Select>
      <TextField label={t('Capacitatea rolului', 'Role capacity')} name="initialCapacity" type="number" min={1} defaultValue={1} required/>
    </div>}
    <div className="actions">
      <Button onClick={() => { track(tracker, true); setBreaks([...breaks, {startsAt: '', endsAt: ''}]); }}>{t('Adaugă pauză', 'Add break')}</Button>
      <Button type="submit" primary disabled={result.pending}>{item ? t('Salvează tura', 'Save shift') : t('Adaugă tura', 'Add shift')}</Button>
    </div><Feedback result={result}/>
  </form>;
}

function Positions({ plan, shift, roles, activeCoordinator, reload, track }: {
  plan: EventPlan; shift: ManagedShift; roles: VolunteerRole[]; activeCoordinator: boolean; reload: () => void; track: Track;
}) {
  const t = useText();
  const [roleId, select] = useState(shift.positions[0]?.roleId ?? roles[0]?.id ?? '');
  const [dirty, setDirty] = useState(false);
  const tracker = 'position:' + shift.id;
  const setTracked = (value: boolean) => { setDirty(value); track(tracker, value); };
  const entry = shift.positions.find((position) => position.roleId === roleId);
  const role = roles.find((role) => role.id === roleId);
  const result = useAction();
  const path = planningPath(plan.id) + '/shifts/' + key(shift.id) + '/positions/' + key(roleId);
  return <section className="stack-small">
    <h3>{t('Roluri și capacitate', 'Roles and capacity')}</h3>
    <p>{t('Capacitate', 'Capacity')} {shift.positions.reduce((sum, entry) => sum + entry.capacity, 0)}
      {' · '}{t('Confirmate', 'Confirmed')} {shift.positions.reduce((sum, entry) => sum + (entry.confirmed ?? 0), 0)}
      {' · '}{t('Rezervate', 'Reserved')} {shift.positions.reduce((sum, entry) => sum + (entry.reserved ?? 0), 0)}
      {' · '}{t('Disponibile', 'Available')} {shift.positions.reduce((sum, entry) => sum + (entry.availableSeats ?? 0), 0)}</p>
    <ul className="rows" role="list">{shift.positions.map((position) => <li key={position.id} className="row">
      <div><strong>{position.roleName ?? roles.find((entry) => entry.id === position.roleId)?.name}</strong>
        {position.tasks && <p className="free-text">{position.tasks}</p>}
        <p className="hint">{t('Capacitate', 'Capacity')} {position.capacity} · {t('Confirmate', 'Confirmed')} {position.confirmed ?? 0}
          {' · '}{t('Rezervate', 'Reserved')} {position.reserved ?? 0} · {t('Disponibile', 'Available')} {position.availableSeats ?? 0}
          {!!position.proposed && (' · ' + t('Propuneri în așteptare', 'Pending proposals') + ' ' + position.proposed)}</p>
      </div>
      {!position.used && <RemoveItem path={planningPath(plan.id) + '/shifts/' + key(shift.id) + '/positions/' + key(position.roleId)}
        label={t('Elimină rolul', 'Remove role')} reload={reload}/>}
    </li>)}</ul>
    {roles.length ? <>
      <Select label={t('Rol de adăugat sau editat', 'Role to add or edit')} value={roleId} onChange={(event) => {
        if (dirty && !window.confirm(t('Renunți la modificările nesalvate ale rolului?', 'Discard unsaved role changes?'))) return;
        setTracked(false);
        select(event.target.value);
      }}>
        {roles.map((role) => <option value={role.id} key={role.id}>{role.name}</option>)}
      </Select>
      <form className="stack-small" key={roleId} onChange={() => setTracked(true)} onSubmit={form((data) => result.run(async () => {
        await send(path, 'PUT', { capacity: number(data, 'capacity'), tasks: optional(data, 'tasks') });
        setTracked(false);
        reload();
      }, t('Rol de tură salvat.', 'Shift role saved.')))}>
        <TextField label={t('Număr de locuri', 'Number of places')} name="capacity" type="number" min={0} defaultValue={entry?.capacity ?? 0} required/>
        <TextArea label={t('Sarcini', 'Tasks')} name="tasks" defaultValue={entry?.tasks ?? ''} maxLength={4000}/>
        <div><Button type="submit" disabled={result.pending || !roleId}>{entry ? t('Salvează rolul', 'Save role') : t('Adaugă rolul', 'Add role')}</Button></div>
      </form>
      {activeCoordinator && role && entry && <div className="actions">
        <Button aria-pressed={!!entry.adequacy} disabled={result.pending} onClick={() => void result.run(async () => {
          await send(path + '/adequacy', 'PUT', { confirmed: !entry.adequacy }); reload();
        }, t('Adecvarea a fost actualizată.', 'Suitability updated.'))}>
          {entry.adequacy ? t('Retrage confirmarea adecvării', 'Withdraw suitability confirmation') : t('Confirmă adecvarea pentru minori', 'Confirm suitability for minors')}
        </Button>
        {role.supervisionForMinors && <Button aria-pressed={!!entry.supervision} disabled={result.pending} onClick={() => void result.run(async () => {
          await send(path + '/supervision', 'PUT', { confirmed: !entry.supervision }); reload();
        }, t('Supravegherea a fost actualizată.', 'Supervision updated.'))}>
          {entry.supervision ? t('Retrage confirmarea supravegherii', 'Withdraw supervision confirmation') : t('Confirmă supravegherea', 'Confirm supervision')}
        </Button>}
      </div>}
    </> : <p className="hint">{t('Nu sunt roluri disponibile.', 'No roles are available.')}</p>}
    <Feedback result={result}/>
  </section>;
}

function CoordinatorAssignment({ plan, reload, administrator, track }: {
  plan: EventPlan; reload: () => void; administrator: boolean; track: Track;
}) {
  const t = useText();
  const source = useResource<StaffRecord[]>(administrator ? '/identity/staff' : null);
  const result = useAction();
  useUpdates('/messaging/updates', 'account', source.reload);
  const active = source.data?.filter(({ role, activatedAt, disabledAt }) => role === 'COORDINATOR' && activatedAt && !disabledAt) ?? [];
  const assigned = plan.coordinators.filter((item) => !item.revokedAt);
  return <Panel title={t('Coordonatori desemnați', 'Assigned coordinators')}>
    {assigned.length ? <ul className="rows" role="list">{assigned.map((item) => <li className="row" key={item.accountId}>
      <strong>{names(item.profile, active.find(({ id }) => id === item.accountId)?.email ?? t('Profil incomplet', 'Incomplete profile'))}</strong>
    </li>)}</ul> : <p className="hint">{t('Nu sunt coordonatori desemnați.', 'No coordinators are assigned.')}</p>}
    {administrator && <ResourceState source={source}>{active.length > 0 && <form className="stack"
      onChange={() => track('coordinators', true)} onSubmit={form((data) => result.run(async () => {
      const coordinator = value(data, 'coordinator');
      await send(planningPath(plan.id) + '/coordinators/' + key(coordinator), data.has('revoke') ? 'DELETE' : 'PUT');
      track('coordinators', false);
      reload();
    }, t('Atribuire actualizată.', 'Assignment updated.')))}>
      <Select label={t('Coordonator', 'Coordinator')} name="coordinator">
        {active.map((item) => <option key={item.id} value={item.id}>{item.email} {plan.coordinators.some((row) => row.accountId === item.id && !row.revokedAt)
          ? item.canApprove ? t('· Organizator · Coordonator delegat', '· Organizer · Delegated coordinator') : t('· Coordonator atribuit', '· Assigned coordinator') : ''}</option>)}
      </Select>
      <label className="check"><input type="checkbox" name="revoke"/>{t('Revocă atribuirea', 'Revoke assignment')}</label>
      <div><Button type="submit" disabled={result.pending}>{t('Salvează atribuirea', 'Save assignment')}</Button></div>
      <Feedback result={result}/>
    </form>}</ResourceState>}
  </Panel>;
}

function PlanningDetail({ id, profile }: {id: string; profile: Profile}) {
  const t = useText();
  const locale = useContext(LanguageContext);
  const source = useResource<EventPlan>(planningPath(id), 5000);
  useUpdates('/participation/updates', 'participation', source.reload);
  const navigate = useNavigate();
  const roles = useResource<VolunteerRole[]>('/planning/roles');
  const result = useAction();
  const [view, setView] = useState('plan');
  const [dirty, setDirty] = useState<string[]>([]);
  const track: Track = (id, changed) => setDirty((current) => changed ? [...new Set([...current, id])] : current.filter((entry) => entry !== id));
  const blocker = useBlocker(dirty.length > 0);
  const discard = t('Ai modificări nesalvate. Vrei să renunți la ele?', 'You have unsaved changes. Discard them?');
  useEffect(() => {
    if (!dirty.length) return;
    const prompt = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', prompt);
    return () => window.removeEventListener('beforeunload', prompt);
  }, [dirty.length]);
  function changeView(next: string) {
    if (view === next || (dirty.length && !window.confirm(discard))) return;
    setDirty([]);
    setView(next);
  }
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [cancel, setCancel] = useState<ManagedShift>();
  const plan = source.data;
  return <Page id="DS-008" title={plan?.title ?? t('Planifică evenimentul', 'Plan event')}
    action={<Link className="button" to="/gestionare">{t('Înapoi la evenimente', 'Back to events')}</Link>}>
    <ResourceState source={source}>{plan && <div className="stack">
      <div className="actions">
        {(['plan', 'media', 'evidence'] as const).map((item) => <Button aria-pressed={view === item} key={item} onClick={() => changeView(item)}>
          {item === 'plan' ? t('Planificare', 'Planning') : item === 'media' ? t('Imagini', 'Images') : t('Verificări și documente', 'Checks and documents')}
        </Button>)}
        {profile.role === 'COORDINATOR' && <Link className="button" to={'/gestionare/' + key(id) + '/solicitari'}>{t('Solicitări și repartizări', 'Requests and placements')}</Link>}
      </div>
      {blocker.state === 'blocked' && <Modal title={t('Modificări nesalvate', 'Unsaved changes')} close={blocker.reset}>
        <p>{discard}</p>
        <div><Button onClick={blocker.proceed}>{t('Renunță la modificări', 'Discard changes')}</Button></div>
      </Modal>}
      {view === 'media' ? <EditorialImages eventId={id} markDirty={(changed) => track('media', changed)}/> : view === 'evidence' ? <div className="workspace">
        <div className="stack"><IdentityChecks plan={plan} workAs={profile.role === 'ADMIN' ? 'ADMIN' : 'COORDINATOR'}/>
          {profile.role === 'ADMIN' && <AdminIssuance plan={plan}/>}</div>
        <ArchiveDocuments eventId={id} administrator={profile.role === 'ADMIN'}/>
      </div> : <div className="workspace">
        <div className="stack">
          <Panel title={t('Date despre eveniment', 'Event details')}>
            <p className="hint">{t('Fiecare formular se salvează separat. Publicarea folosește datele deja salvate.',
              'Save each form separately. Publication uses the saved data.')}</p>
            <Status value={plan.publishedAt ? 'PUBLISHED' : 'DRAFT'}/>
            <EventForm item={plan} onSave={source.reload} track={track}/>
            {!plan.publishedAt ? <div className="actions">
              <Button primary disabled={dirty.length > 0} onClick={() => { result.clear(); setConfirmPublish(true); }}>{t('Publică evenimentul', 'Publish event')}</Button>
              <RemoveItem path={planningPath(id)} label={t('Șterge ciorna', 'Delete draft')} reload={() => navigate('/gestionare')}/>
            </div> :
              <Link className="link-control" to={'/evenimente/' + key(id)}>{t('Vezi pagina publică', 'View public page')}</Link>}
            <Feedback result={result}/>
          </Panel>
          <Panel title={t('Ture planificate', 'Planned shifts')}>
            {plan.shifts.map((shift, index) => <details key={shift.id}>
              <summary>{t('Tura', 'Shift')} {index + 1} · {when(shift.startsAt, locale)} – {when(shift.endsAt, locale)} · {plan.locations.find((site) => site.id === shift.locationId)?.name ?? t('Locație nesetată', 'Location missing')}
                {' · '}{shift.issues?.length ? t('Incompletă', 'Incomplete') : t('Completă', 'Complete')}</summary>
              {!!shift.issues?.length && <p className="hint">{shift.issues.map((code) => conflictMessages[code]?.[locale === 'en' ? 1 : 0]).filter(Boolean).join(' · ')}</p>}
              <div className="stack">
                <ShiftForm item={shift} plan={plan} reload={source.reload} track={track}/>
                <ResourceState source={roles}><Positions plan={plan} shift={shift} roles={roles.data ?? []}
                  activeCoordinator={profile.role === 'COORDINATOR'} reload={source.reload} track={track}/></ResourceState>
                {!shift.positions.some(({ used }) => used) && <div>
                  <RemoveItem path={planningPath(id) + '/shifts/' + key(shift.id)} label={t('Șterge tura', 'Delete shift')} reload={source.reload}/>
                </div>}
                {profile.role === 'COORDINATOR' && shift.startsAt && +new Date(shift.startsAt) > Date.now() &&
                  <div><Button onClick={() => setCancel(shift)}>{t('Anulează tura', 'Cancel shift')}</Button></div>}
              </div>
            </details>)}
            <details><summary>{t('Adaugă o tură', 'Add a shift')}</summary><ShiftForm plan={plan} roles={roles.data} reload={source.reload} track={track}/></details>
          </Panel>
        </div>
        <div className="stack">
          <Panel title={t('Locații', 'Locations')}>
            {plan.locations.map((site) => <details key={site.id}><summary>{site.name}</summary><LocationForm item={site} id={id} locations={plan.locations} reload={source.reload} track={track}/>
              {!plan.shifts.some(({ locationId }) => locationId === site.id) && <RemoveItem path={planningPath(id) + '/locations/' + key(site.id)}
                label={t('Șterge locația', 'Delete location')} reload={source.reload}/>}</details>)}
            <details><summary>{t('Adaugă o locație', 'Add a location')}</summary><LocationForm id={id} locations={plan.locations} reload={source.reload} track={track}/></details>
          </Panel>
          <CoordinatorAssignment plan={plan} reload={source.reload} administrator={profile.role === 'ADMIN'} track={track}/>
          <Reports selectedEvent={id} coordinator={profile.role === 'COORDINATOR'}/>
        </div>
      </div>}
      {confirmPublish && <Modal title={t('Publică evenimentul', 'Publish event')} close={() => setConfirmPublish(false)}>
        <p>{t('Evenimentul validat va deveni vizibil în catalog.', 'The validated event will be visible in the catalog.')}</p>
        <div><Button primary disabled={result.pending} onClick={() => void result.run(async () => {
          await send(planningPath(id) + '/publish', 'POST'); source.reload(); setConfirmPublish(false);
        }, t('Eveniment publicat.', 'Event published.'))}>{t('Confirmă publicarea', 'Confirm publication')}</Button></div>
        {result.error instanceof ApiError && result.error.code === 'EVENT_INCOMPLETE' ? <div className="notice danger" role="alert">
          <p>{t('Completează câmpurile de mai jos înainte de publicare.', 'Complete these fields before publishing.')}</p>
          <ul>
            {result.error.issues.map((code) => <li key={code}>{conflictMessages[code]?.[locale === 'en' ? 1 : 0]}</li>)}
            {result.error.shiftIssues.map(({ shiftId, issues }) => {
              const index = plan.shifts.findIndex(({ id }) => id === shiftId);
              const shift = plan.shifts[index];
              return <li key={shiftId}>{t('Tura', 'Shift')} {index < 0 ? '' : index + 1}
                {shift?.startsAt && (' · ' + when(shift.startsAt, locale))}
                {' — '}{issues.map((code) => conflictMessages[code]?.[locale === 'en' ? 1 : 0]).filter(Boolean).join(' · ')}</li>;
            })}
          </ul>
        </div> : <Feedback result={result}/>}
      </Modal>}
      {cancel && <Modal title={t('Anulează tura', 'Cancel shift')} close={() => setCancel(undefined)}>
        <form className="stack" onSubmit={form((data) => result.run(async () => {
          await send('/participation/events/' + key(id) + '/shifts/' + key(cancel.id) + '/cancel', 'POST', { reason: value(data, 'reason') });
          setCancel(undefined); source.reload();
        }, t('Tură anulată.', 'Shift cancelled.')))}>
          <TextArea label={t('Motiv', 'Reason')} name="reason" required maxLength={1000}/>
          <div><Button primary type="submit" disabled={result.pending}>{t('Confirmă anularea', 'Confirm cancellation')}</Button></div>
          <Feedback result={result}/>
        </form>
      </Modal>}
    </div>}</ResourceState>
  </Page>;
}

function AdminIssuance({ plan }: {plan: EventPlan}) {
  const t = useText();
  const result = useAction();
  const [after, page] = useState('');
  const people = useResource<{items: {id: string; firstName: string | null; lastName: string | null; status: string}[]; next: string | null}>(
    '/administration/volunteers' + (after ? '?after=' + key(after) : ''),
  );
  return <>
    <Certificates plan={plan} eventId={plan.id} people={(people.data?.items ?? []).filter(({status}) => status === 'APPROVED').map((person) => ({
      id: person.id, name: names(person, person.id),
    }))} administrator/>
    <div className="actions">
      {after && <Button onClick={() => page('')}>{t('Prima pagină de voluntari', 'First page of volunteers')}</Button>}
      {people.data?.next && <Button onClick={() => page(people.data!.next!)}>{t('Mai mulți voluntari', 'More volunteers')}</Button>}
    </div>
    <Panel title={t('Încetarea contractului', 'Contract end')}>
      <ResourceState source={people}>{people.data?.items.length ? <form className="stack" onSubmit={form((data) => result.run(() => {
        const retention = value(data, 'retention');
        return send('/privacy/events/' + key(plan.id) + '/volunteers/' + key(value(data, 'volunteer')) + '/contract-retention', 'PUT', {
          endedOn: value(data, 'endedOn'),
          hold: retention === 'clear' ? null : retention === 'set'
            ? {retainThrough: value(data, 'retainThrough'), reference: value(data, 'reference')} : undefined,
        });
      }, t('Încetarea a fost înregistrată.', 'Contract end recorded.')))}>
        <Select label={t('Voluntar', 'Volunteer')} name="volunteer">
          {people.data.items.map((item) => <option value={item.id} key={item.id}>{names(item, item.id)}</option>)}
        </Select>
        <TextField label={t('Data încetării', 'End date')} name="endedOn" type="date" required/>
        <Select label={t('Retenție legală', 'Legal retention')} name="retention">
          <option value="keep">{t('Păstrează termenul actual', 'Keep current period')}</option>
          <option value="set">{t('Adaugă obligație de păstrare', 'Set legal hold')}</option>
          <option value="clear">{t('Elimină obligația de păstrare', 'Clear legal hold')}</option>
        </Select>
        <TextField label={t('Păstrează până la', 'Retain through')} name="retainThrough" type="date"/>
        <TextField label={t('Referința obligației', 'Legal hold reference')} name="reference" maxLength={120}/>
        <div><Button type="submit" disabled={result.pending}>{t('Înregistrează încetarea', 'Record contract end')}</Button></div><Feedback result={result}/>
      </form> : null}</ResourceState>
    </Panel>
  </>;
}

export function Management({ profile }: {profile: Profile}) {
  const {id} = useParams();
  return id ? <PlanningDetail id={id} profile={profile}/> : <EventList/>;
}

function EventList() {
  const t = useText();
  const navigate = useNavigate();
  const source = useResource<ManagedEvent[]>('/planning/events', 5000);
  const [query, filter] = useState('');
  const rows = source.data?.filter((item) => item.title?.toLocaleLowerCase().includes(query.toLocaleLowerCase()) || !query) ?? [];
  return <Page id="DS-008" title={t('Evenimente gestionate', 'Managed events')} className="workspace">
    <Panel title={t('Lista evenimentelor', 'Event list')}>
      <TextField label={t('Caută evenimente', 'Search events')} value={query} type="search" onChange={(event) => filter(event.target.value)}/>
      <ResourceState source={source} empty={source.data && !rows.length ? t('Niciun eveniment găsit.', 'No events found.') : undefined}>
        <ul className="rows" role="list">{rows.map((row) => <li className="row" key={row.id}>
          <div><h3>{row.title ?? t('Ciornă fără titlu', 'Untitled draft')}</h3><Status value={row.publishedAt ? 'PUBLISHED' : 'DRAFT'}/></div>
          <Link className="button" to={'/gestionare/' + key(row.id)}>{t('Vezi detalii', 'View details')}</Link>
        </li>)}</ul>
      </ResourceState>
    </Panel>
    <Panel title={t('Eveniment nou', 'New event')}><EventForm onSave={(event) => navigate('/gestionare/' + key(event.id))}/></Panel>
  </Page>;
}

export function Applications() {
  const {id = ''} = useParams();
  const t = useText();
  const locale = useContext(LanguageContext);
  const navigate = useNavigate();
  const appList = useResource<Participation[]>('/participation/events/' + key(id) + '/roster');
  const plan = useResource<EventPlan>(planningPath(id), 5000);
  const roles = useResource<VolunteerRole[]>('/planning/roles');
  const [selected, select] = useState('');
  const [query, filter] = useState('');
  const [withdraw, setWithdraw] = useState<Placement>();
  const result = useAction();
  const current = appList.data?.find((item) => item.id === selected);
  const positions = plan.data?.shifts.filter((shift) => shift.startsAt && Date.parse(shift.startsAt) > Date.now())
    .flatMap((shift) => shift.positions.filter((item) => item.capacity > 0)
    .map((position) => ({ position, shift }))) ?? [];
  const { reload: reloadRequests } = appList;
  const { reload: reloadPlan } = plan;
  const { reload: reloadRoles } = roles;
  const refresh = useCallback(() => { reloadRequests(); reloadPlan(); reloadRoles(); }, [reloadRequests, reloadPlan, reloadRoles]);
  useUpdates('/participation/updates', 'participation', refresh);
  const rows = appList.data?.filter((item) => names(item.volunteer, item.volunteer?.email ?? '').toLowerCase().includes(query.toLowerCase())) ?? [];
  return <Page id="DS-009" title={t('Solicitări și repartizări', 'Requests and placements')} description={plan.data?.title ?? undefined}
    action={<Link className="button" to={'/gestionare/' + key(id)}>{t('Înapoi la eveniment', 'Back to event')}</Link>} className="workspace">
    <Panel title={t('Solicitări de participare', 'Participation requests')}>
      <TextField label={t('Caută voluntar', 'Search volunteer')} type="search" value={query} onChange={(event) => filter(event.target.value)}/>
      <ResourceState source={appList} empty={appList.data && !rows.length ? t('Nu sunt solicitări.', 'There are no requests.') : undefined}>
        <ul className="rows" role="list">{rows.map((item) => <li className="row" key={item.id}>
          <div><h3>{names(item.volunteer, item.volunteer?.email ?? t('Profil incomplet', 'Incomplete profile'))}</h3>
            <p className="hint">{when(item.createdAt, locale)}</p><Status value={item.closedAt ? 'WITHDRAWN' : item.placements.at(-1)?.state ?? 'PENDING'}/></div>
          <Button onClick={() => select(item.id)} aria-pressed={selected === item.id}>{t('Vezi detalii', 'View details')}</Button>
        </li>)}</ul>
      </ResourceState>
    </Panel>
    <div className="stack">
      <Panel title={t('Detalii solicitare', 'Request details')}>
        {current ? <>
          <h3>{names(current.volunteer, current.volunteer?.email ?? t('Profil incomplet', 'Incomplete profile'))}</h3>
          <ul className="rows" role="list">{current.placements.map((item) => <li className="row" key={item.id}>
            <div><strong>{item.role?.name}</strong><p>{when(item.shift?.startsAt, locale)} – {when(item.shift?.endsAt, locale)}</p><Status value={item.state}/></div>
            {item.actions?.includes('withdraw') && <Button onClick={() => setWithdraw(item)}>{t('Retrage repartizarea', 'Withdraw placement')}</Button>}
          </li>)}</ul>
          <ResourceState source={plan}/>
          <ResourceState source={roles}/>
          {!current.closedAt && plan.data && positions.length === 0 && <p className="notice" role="status">
            {t('Alege sau creează o tură viitoare cu o poziție activă pentru a propune repartizarea.',
              'Choose or create an upcoming shift with an active position to propose a placement.')}
          </p>}
          {!current.closedAt && positions.length > 0 && <form className="stack" key={current.id} onSubmit={form((data) => result.run(async () => {
            await send('/participation/requests/' + key(current.id) + '/proposals', 'POST', {
              positionId: value(data, 'position'), replacesId: optional(data, 'replacement') ?? undefined,
            });
            appList.reload();
          }, t('Repartizare propusă.', 'Placement proposed.')))}>
            <Select label={t('Rol și tură', 'Role and shift')} name="position">
              {positions.map(({position,shift}) => <option value={position.id} key={position.id}>
                {roles.data?.find((entry) => entry.id === position.roleId)?.name ?? position.roleName ?? t('Rol de voluntariat', 'Volunteer role')} · {when(shift.startsAt, locale)} – {when(shift.endsAt, locale)}
                {' · '}{position.availableSeats ?? 0}/{position.capacity} {t('disponibile', 'available')}
              </option>)}
            </Select>
            <Select label={t('Înlocuiește o repartizare', 'Replace a placement')} name="replacement">
              <option value="">{t('Repartizare nouă', 'New placement')}</option>
              {current.placements.filter((row) => row.state === 'CONFIRMED').map((row) => <option value={row.id} key={row.id}>
                {row.role?.name} · {when(row.shift?.startsAt, locale)}
              </option>)}
            </Select>
            <div><Button primary type="submit" disabled={result.pending}>{t('Propune repartizarea', 'Propose placement')}</Button></div>
          </form>}
          {current.placements.some((placed) => ['CONFIRMED','OFFERED','QUEUED','SUSPENDED'].includes(placed.state)) &&
            <div><Button disabled={result.pending} onClick={() => void result.run(async () => {
              const thread = await send<{id: string}>('/messaging/events/' + key(id) + '/threads', 'POST', { volunteerId: current.accountId });
              navigate('/mesaje?fir=' + key(thread.id));
            })}>{t('Deschide conversația', 'Open conversation')}</Button></div>}
        </> : <p className="hint">{t('Alege o solicitare din listă.', 'Select a request from the list.')}</p>}
        <Feedback result={result}/>
      </Panel>
    </div>
    {withdraw && <Modal title={t('Retrage repartizarea', 'Withdraw placement')} close={() => setWithdraw(undefined)}>
      <form className="stack" onSubmit={form((data) => result.run(async () => {
        await send('/participation/placements/' + key(withdraw.id) + '/withdraw', 'PUT', { reason: value(data, 'reason') });
        setWithdraw(undefined); appList.reload();
      }, t('Repartizare retrasă.', 'Placement withdrawn.')))}>
        <TextArea label={t('Motiv', 'Reason')} name="reason" required maxLength={1000}/>
        <div><Button primary type="submit" disabled={result.pending}>{t('Confirmă retragerea', 'Confirm withdrawal')}</Button></div>
        <Feedback result={result}/>
      </form>
    </Modal>}
  </Page>;
}

type Summary = {activeVolunteers: number; validatedMilliseconds: number; noShows: number; repeatNoShowVolunteers: number; noShowThreshold: number; noShowLookbackDays: number; from: string; to: string};
export function Reports({ selectedEvent, coordinator = false }: {selectedEvent?: string; coordinator?: boolean}) {
  const t = useText();
  const locale = useContext(LanguageContext);
  const scope = useResource<ManagedEvent[]>(selectedEvent ? null : '/planning/events');
  const [query, run] = useState('');
  const source = useResource<Summary>(query ? '/reporting/summary?' + query : null);
  return <Panel title={t('Statistici', 'Statistics')}>
    <form className="stack" onSubmit={form((data) => {
      const eventId = selectedEvent ?? value(data, 'event');
      const params = new URLSearchParams({ from: value(data, 'from'), to: value(data, 'to'), demonstration: String(data.has('demo')) });
      if (eventId) params.set('eventId', eventId);
      if (params.toString() === query) source.reload(); else run(params.toString());
    })}>
      <div className="two-fields">
        <TextField label={t('De la', 'From')} name="from" type="date" required/>
        <TextField label={t('Până la', 'To')} name="to" type="date" required/>
      </div>
      {!selectedEvent && <ResourceState source={scope}>
        <Select label={t('Eveniment', 'Event')} name="event" required={coordinator}>
          <option value="">{coordinator ? t('Alege un eveniment', 'Select an event') : t('Toate evenimentele', 'All events')}</option>
          {scope.data?.map((item) => <option value={item.id} key={item.id}>{item.title}</option>)}
        </Select>
      </ResourceState>}
      <label className="check"><input type="checkbox" name="demo"/>{t('Date demonstrative', 'Demonstration data')}</label>
      <div><Button primary type="submit">{t('Afișează statistici', 'Show statistics')}</Button></div>
    </form>
    <ResourceState source={source}>{source.data && <>
      <p className="hint">{source.data.from} – {source.data.to}</p>
      <dl className="metric-list">
        <div><dt>{t('Voluntari activi', 'Active volunteers')}</dt><dd>{source.data.activeVolunteers}</dd></div>
        <div><dt>{t('Ore validate', 'Validated hours')}</dt><dd>{new Intl.NumberFormat(locale, {maximumFractionDigits: 2}).format(source.data.validatedMilliseconds / 3600000)} h</dd></div>
        <div><dt>{t('Neprezentări', 'No-shows')}</dt><dd>{source.data.noShows}</dd></div>
        <div><dt>{t('Voluntari cu neprezentări repetate', 'Volunteers with repeated no-shows')}</dt><dd>{source.data.repeatNoShowVolunteers}</dd></div>
      </dl>
      <p className="hint">{t('Prag de repetare', 'Repeat threshold')} · {source.data.noShowThreshold} / {source.data.noShowLookbackDays} {t('zile', 'days')}</p>
    </>}</ResourceState>
  </Panel>;
}
