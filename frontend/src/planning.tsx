import { useCallback, useContext, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { key, send, useAction, useResource, useUpdates } from './api';
import { EditorialImages } from './editorial';
import { ArchiveDocuments, Certificates, IdentityChecks } from './operations';
import { Button, Feedback, form, LanguageContext, localInput, localInstant, Modal, names, number,
  optional, Page, Panel, ResourceState, Select, Status, TextArea, TextField, useText, value, when } from './ui';
import type { DateSpan, EventPlan, ManagedEvent, ManagedShift, Participation, Placement, Profile, Site, VolunteerRole } from './types';

type StaffRecord = {id: string; email: string; role: string; disabledAt: string | null; activatedAt: string | null; canApprove?: boolean};
const planningPath = (id: string) => '/planning/events/' + key(id);

function EventForm({ item, onSave }: {item?: ManagedEvent; onSave: (event: ManagedEvent) => void}) {
  const t = useText();
  const result = useAction();
  return <form className="stack" onSubmit={form((data) => result.run(async () => {
    const body = { title: optional(data, 'title'), description: optional(data, 'description') };
    onSave(await send<ManagedEvent>(item ? planningPath(item.id) : '/planning/events', item ? 'PATCH' : 'POST', body));
  }, t('Eveniment salvat.', 'Event saved.')))}>
    <TextField name="title" label={t('Titlu', 'Title')} maxLength={160} defaultValue={item?.title ?? ''}/>
    <TextArea name="description" label={t('Descriere', 'Description')} maxLength={4000} defaultValue={item?.description ?? ''}/>
    <div><Button primary type="submit" disabled={result.pending}>{item ? t('Salvează evenimentul', 'Save event') : t('Creează ciorna', 'Create draft')}</Button></div>
    <Feedback result={result}/>
  </form>;
}

function LocationForm({ item, id, reload }: {item?: Site; id: string; reload: () => void}) {
  const t = useText();
  const result = useAction();
  const path = planningPath(id) + '/locations';
  return <form className="stack-small" onSubmit={form((data) => result.run(async () => {
    await send(item ? path + '/' + key(item.id) : path, item ? 'PUT' : 'POST', { name: value(data, 'name'), address: optional(data, 'address') });
    reload();
  }, t('Locație salvată.', 'Location saved.')))}>
    <TextField name="name" label={t('Denumirea locației', 'Location name')} required maxLength={120} defaultValue={item?.name ?? ''}/>
    <TextField name="address" label={t('Adresă', 'Address')} maxLength={240} defaultValue={item?.address ?? ''}/>
    <div><Button type="submit" disabled={result.pending}>{item ? t('Salvează locația', 'Save location') : t('Adaugă locația', 'Add location')}</Button></div>
    <Feedback result={result}/>
  </form>;
}

function ShiftForm({ item, plan, reload }: {item?: ManagedShift; plan: EventPlan; reload: () => void}) {
  const t = useText();
  const result = useAction();
  const [breaks, setBreaks] = useState<DateSpan[]>((item?.breaks ?? []).map((slot) => ({
    startsAt: localInput(slot.startsAt), endsAt: localInput(slot.endsAt),
  })));
  const path = planningPath(plan.id) + '/shifts';
  return <form className="stack-small" onSubmit={form((data) => result.run(async () => {
    await send(item ? path + '/' + key(item.id) : path, item ? 'PATCH' : 'POST', {
      startsAt: localInstant(value(data, 'start')), endsAt: localInstant(value(data, 'end')), locationId: optional(data, 'location'),
      breaks: breaks.map((row) => ({ startsAt: localInstant(row.startsAt), endsAt: localInstant(row.endsAt) })),
    });
    reload();
  }, t('Tură salvată.', 'Shift saved.')))}>
    <Select label={t('Locație', 'Location')} name="location" defaultValue={item?.locationId ?? ''}>
      <option value="">{t('Fără locație selectată', 'No location selected')}</option>
      {plan.locations.map((site) => <option value={site.id} key={site.id}>{site.name}</option>)}
    </Select>
    <div className="two-fields">
      <TextField label={t('Început (ora României)', 'Start (Romania time)')} type="datetime-local" name="start" defaultValue={localInput(item?.startsAt)}/>
      <TextField label={t('Sfârșit (ora României)', 'End (Romania time)')} type="datetime-local" name="end" defaultValue={localInput(item?.endsAt)}/>
    </div>
    {breaks.map((row, index) => <fieldset className="stack-small" key={index}>
      <legend>{t('Pauză planificată', 'Planned break')} {index + 1}</legend>
      <div className="two-fields"><TextField label={t('Începutul pauzei', 'Break start')} type="datetime-local" required value={row.startsAt}
        onChange={(event) => setBreaks(breaks.map((item, i) => i === index ? { ...item, startsAt: event.target.value } : item))}/>
        <TextField label={t('Sfârșitul pauzei', 'Break end')} type="datetime-local" required value={row.endsAt}
          onChange={(event) => setBreaks(breaks.map((item, i) => i === index ? { ...item, endsAt: event.target.value } : item))}/></div>
      <div><Button onClick={() => setBreaks(breaks.filter((_, i) => i !== index))}>{t('Elimină pauza', 'Remove break')}</Button></div>
    </fieldset>)}
    <div className="actions">
      <Button onClick={() => setBreaks([...breaks, {startsAt: '', endsAt: ''}])}>{t('Adaugă pauză', 'Add break')}</Button>
      <Button type="submit" primary disabled={result.pending}>{item ? t('Salvează tura', 'Save shift') : t('Adaugă tura', 'Add shift')}</Button>
    </div><Feedback result={result}/>
  </form>;
}

function Positions({ plan, shift, roles, activeCoordinator, reload }: {
  plan: EventPlan; shift: ManagedShift; roles: VolunteerRole[]; activeCoordinator: boolean; reload: () => void;
}) {
  const t = useText();
  const [roleId, select] = useState(shift.positions[0]?.roleId ?? roles[0]?.id ?? '');
  const entry = shift.positions.find((position) => position.roleId === roleId);
  const role = roles.find((role) => role.id === roleId);
  const result = useAction();
  const path = planningPath(plan.id) + '/shifts/' + key(shift.id) + '/positions/' + key(roleId);
  return <section className="stack-small">
    <h3>{t('Roluri și capacitate', 'Roles and capacity')}</h3>
    {roles.length ? <>
      <Select label={t('Rol', 'Role')} value={roleId} onChange={(event) => select(event.target.value)}>
        {roles.map((role) => <option value={role.id} key={role.id}>{role.name}</option>)}
      </Select>
      <form className="stack-small" key={roleId} onSubmit={form((data) => result.run(async () => {
        await send(path, 'PUT', { capacity: number(data, 'capacity'), tasks: optional(data, 'tasks') });
        reload();
      }, t('Rol de tură salvat.', 'Shift role saved.')))}>
        <TextField label={t('Număr de locuri', 'Number of places')} name="capacity" type="number" min={0} defaultValue={entry?.capacity ?? 0} required/>
        <TextArea label={t('Sarcini', 'Tasks')} name="tasks" defaultValue={entry?.tasks ?? ''} maxLength={4000}/>
        <div><Button type="submit" disabled={result.pending || !roleId}>{t('Salvează rolul', 'Save role')}</Button></div>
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

function CoordinatorAssignment({ plan, reload }: {plan: EventPlan; reload: () => void}) {
  const t = useText();
  const source = useResource<StaffRecord[]>('/identity/staff');
  const result = useAction();
  useUpdates('/messaging/updates', 'account', source.reload);
  const active = source.data?.filter(({ role, activatedAt, disabledAt }) => role === 'COORDINATOR' && activatedAt && !disabledAt) ?? [];
  return <Panel title={t('Coordonatori', 'Coordinators')}>
    <ResourceState source={source}>{active.length > 0 && <form className="stack" onSubmit={form((data) => result.run(async () => {
      const coordinator = value(data, 'coordinator');
      await send(planningPath(plan.id) + '/coordinators/' + key(coordinator), data.has('revoke') ? 'DELETE' : 'PUT');
      reload();
    }, t('Atribuire actualizată.', 'Assignment updated.')))}>
      <Select label={t('Coordonator', 'Coordinator')} name="coordinator">
        {active.map((item) => <option key={item.id} value={item.id}>{item.email} {plan.coordinators.some((row) => row.accountId === item.id && !row.revokedAt)
          ? item.canApprove ? t('· Organizator · Coordonator delegat', '· Organizer · Delegated coordinator') : t('· Coordonator atribuit', '· Assigned coordinator') : ''}</option>)}
      </Select>
      <label className="check"><input type="checkbox" name="revoke"/>{t('Revocă atribuirea', 'Revoke assignment')}</label>
      <div><Button type="submit" disabled={result.pending}>{t('Salvează atribuirea', 'Save assignment')}</Button></div>
      <Feedback result={result}/>
    </form>}</ResourceState>
  </Panel>;
}

function PlanningDetail({ id, profile }: {id: string; profile: Profile}) {
  const t = useText();
  const locale = useContext(LanguageContext);
  const source = useResource<EventPlan>(planningPath(id));
  const roles = useResource<VolunteerRole[]>('/planning/roles');
  const result = useAction();
  const [view, setView] = useState('plan');
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [cancel, setCancel] = useState<ManagedShift>();
  const plan = source.data;
  return <Page id="DS-008" title={plan?.title ?? t('Planifică evenimentul', 'Plan event')}
    action={<Link className="button" to="/gestionare">{t('Înapoi la evenimente', 'Back to events')}</Link>}>
    <ResourceState source={source}>{plan && <div className="stack">
      <div className="actions">
        {(['plan', 'media', 'evidence'] as const).map((item) => <Button aria-pressed={view === item} key={item} onClick={() => setView(item)}>
          {item === 'plan' ? t('Planificare', 'Planning') : item === 'media' ? t('Imagini', 'Images') : t('Verificări și documente', 'Checks and documents')}
        </Button>)}
        {profile.role === 'COORDINATOR' && <Link className="button" to={'/gestionare/' + key(id) + '/solicitari'}>{t('Solicitări și repartizări', 'Requests and placements')}</Link>}
      </div>
      {view === 'media' ? <EditorialImages eventId={id}/> : view === 'evidence' ? <div className="workspace">
        <div className="stack"><IdentityChecks plan={plan} workAs={profile.role === 'ADMIN' ? 'ADMIN' : 'COORDINATOR'}/>
          {profile.role === 'ADMIN' && <AdminIssuance plan={plan}/>}</div>
        <ArchiveDocuments eventId={id} administrator={profile.role === 'ADMIN'}/>
      </div> : <div className="workspace">
        <div className="stack">
          <Panel title={t('Date despre eveniment', 'Event details')}>
            <Status value={plan.publishedAt ? 'PUBLISHED' : 'DRAFT'}/>
            <EventForm item={plan} onSave={source.reload}/>
            {!plan.publishedAt ? <div><Button primary onClick={() => setConfirmPublish(true)}>{t('Publică evenimentul', 'Publish event')}</Button></div> :
              <Link className="link-control" to={'/evenimente/' + key(id)}>{t('Vezi pagina publică', 'View public page')}</Link>}
            <Feedback result={result}/>
          </Panel>
          <Panel title={t('Ture planificate', 'Planned shifts')}>
            {plan.shifts.map((shift) => <details key={shift.id}>
              <summary>{when(shift.startsAt, locale)} · {plan.locations.find((site) => site.id === shift.locationId)?.name ?? t('Tură', 'Shift')}</summary>
              <div className="stack">
                <ShiftForm item={shift} plan={plan} reload={source.reload}/>
                <ResourceState source={roles}><Positions plan={plan} shift={shift} roles={roles.data ?? []}
                  activeCoordinator={profile.role === 'COORDINATOR'} reload={source.reload}/></ResourceState>
                {profile.role === 'COORDINATOR' && shift.startsAt && +new Date(shift.startsAt) > Date.now() &&
                  <div><Button onClick={() => setCancel(shift)}>{t('Anulează tura', 'Cancel shift')}</Button></div>}
              </div>
            </details>)}
            <details><summary>{t('Adaugă o tură', 'Add a shift')}</summary><ShiftForm plan={plan} reload={source.reload}/></details>
          </Panel>
        </div>
        <div className="stack">
          <Panel title={t('Locații', 'Locations')}>
            {plan.locations.map((site) => <details key={site.id}><summary>{site.name}</summary><LocationForm item={site} id={id} reload={source.reload}/></details>)}
            <details><summary>{t('Adaugă o locație', 'Add a location')}</summary><LocationForm id={id} reload={source.reload}/></details>
          </Panel>
          {profile.role === 'ADMIN' && <CoordinatorAssignment plan={plan} reload={source.reload}/>}
          <Reports selectedEvent={id} coordinator={profile.role === 'COORDINATOR'}/>
        </div>
      </div>}
      {confirmPublish && <Modal title={t('Publică evenimentul', 'Publish event')} close={() => setConfirmPublish(false)}>
        <p>{t('Evenimentul validat va deveni vizibil în catalog.', 'The validated event will be visible in the catalog.')}</p>
        <div><Button primary disabled={result.pending} onClick={() => void result.run(async () => {
          await send(planningPath(id) + '/publish', 'POST'); source.reload(); setConfirmPublish(false);
        }, t('Eveniment publicat.', 'Event published.'))}>{t('Confirmă publicarea', 'Confirm publication')}</Button></div>
        <Feedback result={result}/>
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
  const source = useResource<ManagedEvent[]>('/planning/events');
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
  const plan = useResource<EventPlan>(planningPath(id));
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
            <div><strong>{item.role?.name}</strong><p>{when(item.shift?.startsAt, locale)}</p><Status value={item.state}/></div>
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
                {roles.data?.find((entry) => entry.id === position.roleId)?.name ?? position.roleId} · {when(shift.startsAt, locale)}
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
