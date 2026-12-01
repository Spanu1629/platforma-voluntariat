import { useState } from 'react';
import { key, send, useAction, useResource, useUpdates } from './api';
import { EditorialImages } from './editorial';
import { Reports } from './planning';
import { Button, Check, Feedback, form, Modal, names, number, Page, Panel, ResourceState, Select,
  Status, TextArea, TextField, useText, value } from './ui';
import type { ManagedEvent, Participation, Profile, VolunteerRole } from './types';

export { Applications, Management } from './planning';

type PageData<T> = {items: T[]; next: string | null};
type Volunteer = {id: string; email?: string; firstName: string | null; lastName: string | null; status: string; skills: string[]};
type Permission = {canApprove: boolean; canManageTraining: boolean};
type Coordinator = Permission & {id: string};
type StaffRecord = {
  id: string; email: string; role: 'ADMIN' | 'COORDINATOR'; disabledAt: string | null; activatedAt: string | null; canApprove: boolean;
};
type Training = {
  id: string; type: string; domain: string; completedOn: string; canceledAt: string | null;
  renewalRequestedAt: string | null; supersededById: string | null;
};

function PageButtons({ next, after, go }: {next?: string | null; after: string; go: (cursor: string) => void}) {
  const t = useText();
  if (!after && !next) return null;
  return <div className="actions">
    {after && <Button onClick={() => go('')}>{t('Prima pagină', 'First page')}</Button>}
    {next && <Button onClick={() => go(next)}>{t('Pagina următoare', 'Next page')}</Button>}
  </div>;
}

function ApprovalQueue() {
  const t = useText();
  const source = useResource<{id: string; email: string}[]>('/identity/accounts/pending');
  useUpdates('/messaging/updates', 'account', source.reload);
  const result = useAction();
  return <Panel title={t('Conturi în așteptare', 'Pending accounts')}>
    <ResourceState source={source} empty={source.data?.length === 0 ? t('Nu sunt conturi în așteptare.', 'There are no pending accounts.') : undefined}>
      <ul className="rows" role="list">{source.data?.map((item) => <li key={item.id} className="row">
        <p>{item.email}</p><Button primary disabled={result.pending} onClick={() => void result.run(async () => {
          await send('/identity/accounts/' + key(item.id) + '/approve', 'POST'); source.reload();
        }, t('Contul a fost aprobat.', 'Account approved.'))}>{t('Aprobă contul', 'Approve account')}</Button>
      </li>)}</ul>
    </ResourceState><Feedback result={result}/>
  </Panel>;
}

function Directory({ profile, permissions }: {profile: Profile; permissions?: Permission}) {
  const t = useText();
  const admin = profile.role === 'ADMIN';
  const [event, setEvent] = useState('');
  const [after, page] = useState('');
  const [selected, choose] = useState('');
  const [query, search] = useState('');
  const events = useResource<ManagedEvent[]>(admin ? null : '/planning/events');
  const participants = useResource<Participation[]>(!admin && event ? '/participation/events/' + key(event) + '/roster' : null);
  const source = useResource<PageData<Volunteer>>(admin ? '/administration/volunteers?includeEmail=1' + (after ? '&after=' + key(after) : '') : null);
  useUpdates(admin ? '/messaging/updates' : null, 'account', source.reload);
  useUpdates(!admin && event ? '/participation/updates' : null, 'participation', participants.reload);
  const rows = admin ? source.data?.items ?? [] : [...new Map((participants.data ?? []).map((item) => [
    item.accountId, {id: item.accountId, ...item.volunteer, status: 'APPROVED'},
  ])).values()];
  const filtered = rows.filter((item) => !query || names({firstName: item.firstName ?? null, lastName: item.lastName ?? null}, item.email ?? '').toLowerCase().includes(query.toLowerCase()));
  return <div className="workspace">
    <Panel title={t('Lista voluntarilor', 'Volunteer list')}>
      {!admin && <ResourceState source={events}>
        <Select label={t('Eveniment atribuit', 'Assigned event')} value={event} onChange={(change) => { setEvent(change.target.value); choose(''); }}>
          <option value="">{t('Alege un eveniment', 'Choose an event')}</option>
          {events.data?.map((item) => <option value={item.id} key={item.id}>{item.title}</option>)}
        </Select>
      </ResourceState>}
      <TextField label={t('Caută voluntar', 'Search volunteer')} type="search" value={query} onChange={(change) => search(change.target.value)}/>
      <ResourceState source={admin ? source : participants}
        empty={(admin ? source.data : participants.data) && !filtered.length ? t('Niciun rezultat.', 'No results.') : undefined}>
        <ul className="rows" role="list">{filtered.map((item) => <li key={item.id} className="row">
          <div><h3>{names({firstName: item.firstName ?? null, lastName: item.lastName ?? null}, item.email ?? t('Profil incomplet', 'Incomplete profile'))}</h3>
            {admin && <Status value={item.status}/>}</div>
          {(admin || permissions?.canApprove || permissions?.canManageTraining) &&
            <Button onClick={() => choose(item.id)} aria-pressed={selected === item.id}>{t('Vezi profilul', 'View profile')}</Button>}
        </li>)}</ul>
      </ResourceState>
      <PageButtons next={source.data?.next} after={after} go={page}/>
    </Panel>
    {selected ? <VolunteerDetail key={selected + ':' + event} id={selected} event={event} admin={admin} permissions={permissions}/> :
      <Panel title={t('Profil voluntar', 'Volunteer profile')}><p className="hint">{t('Alege un voluntar din listă.', 'Choose a volunteer from the list.')}</p></Panel>}
  </div>;
}

function VolunteerDetail({ id, event, admin, permissions }: {id: string; event: string; admin: boolean; permissions?: Permission}) {
  const t = useText();
  const result = useAction();
  const [close, setClose] = useState(false);
  const url = '/administration/volunteers/' + key(id);
  const info = useResource<Volunteer>(admin || permissions?.canApprove ? url + '?includeEmail=1' + (event ? '&eventId=' + key(event) : '') : null);
  useUpdates('/messaging/updates', 'account', info.reload);
  return <div className="stack">
    {(admin || permissions?.canApprove) && <Panel title={t('Profil voluntar', 'Volunteer profile')}>
      <ResourceState source={info}>{info.data && <>
        <h3>{names(info.data, info.data.email ?? t('Profil incomplet', 'Incomplete profile'))}</h3>
        {info.data.email && <p>{info.data.email}</p>}
        <Status value={info.data.status}/>
        <h3>{t('Competențe declarate', 'Declared skills')}</h3>
        {info.data.skills.length ? <ul>{info.data.skills.map((item) => <li key={item}>{item}</li>)}</ul> :
          <p className="hint">{t('Voluntarul nu a declarat competențe.', 'No declared skills.')}</p>}
        {info.data.status === 'PENDING' && <div><Button primary onClick={() => void result.run(async () => {
          await send('/identity/accounts/' + key(id) + '/approve', 'POST');
          info.reload();
        }, t('Cont aprobat.', 'Account approved.'))}>{t('Aprobă contul', 'Approve account')}</Button></div>}
        {admin && <div><Button className="danger" onClick={() => setClose(true)}>{t('Închide contul la cerere', 'Close account on request')}</Button></div>}
        <Feedback result={result}/>
      </>}</ResourceState>
    </Panel>}
    {(admin || permissions?.canManageTraining) && <TrainingHistory id={id} event={event} manage={!!permissions?.canManageTraining && !admin}/>}
    {close && <Modal title={t('Închide contul la cerere', 'Close account on request')} close={() => setClose(false)}>
      <form className="stack" onSubmit={form((data) => result.run(async () => {
        await send('/privacy/accounts/' + key(id) + '/closure', 'PUT', { reference: value(data, 'reference') });
        setClose(false); info.reload();
      }, t('Cererea a fost înregistrată.', 'Request recorded.')))}>
        <TextField label={t('Referința cererii verificate', 'Verified request reference')} name="reference" required maxLength={120}/>
        <div><Button primary type="submit" disabled={result.pending}>{t('Confirmă închiderea', 'Confirm closure')}</Button></div><Feedback result={result}/>
      </form>
    </Modal>}
  </div>;
}

function TrainingHistory({ id, event, manage }: {id: string; event: string; manage: boolean}) {
  const t = useText();
  const [after, page] = useState('');
  const params = new URLSearchParams();
  if (event) params.set('eventId', event);
  if (after) params.set('after', after);
  const source = useResource<PageData<Training>>('/administration/volunteers/' + key(id) + '/trainings' + (params.size ? '?' + params : ''));
  const roles = useResource<VolunteerRole[]>(manage ? '/planning/roles' : null);
  const [renewal, setRenewal] = useState<Training>();
  const [cancel, setCancel] = useState<Training>();
  const [type, setType] = useState('GENERAL');
  const result = useAction();
  const base = '/eligibility/volunteers/' + key(id) + '/trainings';
  return <Panel title={t('Instruiri', 'Trainings')}>
    <ResourceState source={source} empty={source.data?.items.length === 0 ? t('Nu sunt instruiri înregistrate.', 'There are no recorded trainings.') : undefined}>
      <ul className="rows" role="list">{source.data?.items.map((item) => <li className="row" key={item.id}>
        <div><h3>{item.domain}</h3><p>{item.completedOn}</p><Status value={item.canceledAt ? 'CANCELED' : item.supersededById ? 'REPLACED' : item.type}/></div>
        {manage && !item.canceledAt && !item.supersededById && <div className="actions">
          {item.renewalRequestedAt ? <Button onClick={() => { setRenewal(item); setType(item.type); }}>{t('Confirmă reînnoirea', 'Confirm renewal')}</Button> :
            <Button disabled={result.pending} onClick={() => void result.run(async () => {
              await send(base + '/' + key(item.id) + '/renewal', 'PUT'); source.reload();
            }, t('Reînnoire solicitată.', 'Renewal requested.'))}>{t('Solicită reînnoirea', 'Request renewal')}</Button>}
          <Button onClick={() => setCancel(item)}>{t('Anulează instruirea', 'Cancel training')}</Button>
        </div>}
      </li>)}</ul>
    </ResourceState>
    <PageButtons next={source.data?.next} after={after} go={page}/>
    {manage && <form className="stack" onSubmit={form((data) => result.run(async () => {
      await send(base, 'POST', {
        type, domain: value(data, 'domain'), trainer: value(data, 'trainer'), completedOn: value(data, 'date'),
        roleIds: data.getAll('roles'), renewsRecordId: renewal?.id,
      });
      source.reload(); setRenewal(undefined);
    }, t('Instruire confirmată.', 'Training confirmed.')))}>
      <h3>{renewal ? t('Reînnoiește instruirea', 'Renew training') : t('Confirmă instruirea', 'Confirm training')}</h3>
      <Select label={t('Tip de instruire', 'Training type')} value={type} disabled={!!renewal} onChange={(event) => setType(event.target.value)}>
        <option value="GENERAL">{t('Instruire generală', 'General training')}</option>
        <option value="SPECIALIZED">{t('Instruire specializată', 'Specialized training')}</option>
      </Select>
      <TextField label={t('Domeniu', 'Area')} name="domain" required maxLength={250}/>
      <TextField label={t('Persoana care a instruit', 'Trainer')} name="trainer" required maxLength={200}/>
      <TextField label={t('Data finalizării', 'Completion date')} name="date" type="date" required/>
      {type === 'SPECIALIZED' && <ResourceState source={roles}><Select label={t('Roluri aplicabile', 'Applicable roles')} name="roles" multiple required>
        {roles.data?.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
      </Select></ResourceState>}
      <div className="actions"><Button primary type="submit" disabled={result.pending}>{t('Confirmă instruirea', 'Confirm training')}</Button>
        {renewal && <Button onClick={() => setRenewal(undefined)}>{t('Renunță la reînnoire', 'Leave renewal')}</Button>}</div>
    </form>}
    <Feedback result={result}/>
    {cancel && <Modal title={t('Anulează instruirea', 'Cancel training')} close={() => setCancel(undefined)}>
      <form className="stack" onSubmit={form((data) => result.run(async () => {
        await send(base + '/' + key(cancel.id) + '/cancel', 'PUT', {reason: value(data, 'reason')});
        setCancel(undefined); source.reload();
      }, t('Instruire anulată.', 'Training cancelled.')))}>
        <TextArea label={t('Motiv', 'Reason')} name="reason" required maxLength={1000}/>
        <div><Button primary type="submit" disabled={result.pending}>{t('Confirmă anularea', 'Confirm cancellation')}</Button></div>
        <Feedback result={result}/>
      </form>
    </Modal>}
  </Panel>;
}

function StaffAccounts() {
  const t = useText();
  const [after, page] = useState('');
  const source = useResource<StaffRecord[]>('/identity/staff');
  useUpdates('/messaging/updates', 'account', source.reload);
  const permissions = useResource<PageData<Coordinator>>('/administration/coordinators' + (after ? '?after=' + key(after) : ''));
  const [selected, select] = useState('');
  const [confirmation, confirm] = useState<{path: string; body: {role: string} | {disabled: boolean}}>();
  const result = useAction();
  const row = source.data?.find((item) => item.id === selected);
  const delegated = permissions.data?.items.find((item) => item.id === selected);
  const staffPath = '/identity/staff/' + key(selected);
  const refresh = () => { source.reload(); permissions.reload(); };
  return <div className="workspace">
    <Panel title={t('Conturi de personal', 'Staff accounts')}>
      <ResourceState source={source}>
        <ul className="rows" role="list">{source.data?.map((item) => <li className="row" key={item.id}>
          <div><h3>{item.email}</h3><p>{item.role === 'ADMIN' ? t('Administrator', 'Administrator') : t('Coordonator', 'Coordinator')}</p>
            <Status value={item.disabledAt ? 'DISABLED' : item.activatedAt ? 'ACTIVE' : 'PENDING'}/></div>
          <Button onClick={() => select(item.id)}>{t('Vezi detalii', 'View details')}</Button>
        </li>)}</ul>
      </ResourceState>
    </Panel>
    <div className="stack">
      <Panel title={t('Invită un membru al personalului', 'Invite a staff member')}>
        <form className="stack" onSubmit={form((data) => result.run(async () => {
          await send('/identity/staff', 'POST', { email: value(data, 'email'), locale: value(data, 'locale'), role: value(data, 'role') });
          refresh();
        }, t('Invitație înregistrată.', 'Invitation recorded.')))}>
          <TextField label={t('Adresă de email', 'Email address')} name="email" type="email" required/>
          <Select label={t('Rol', 'Role')} name="role"><option value="COORDINATOR">{t('Coordonator', 'Coordinator')}</option><option value="ADMIN">{t('Administrator', 'Administrator')}</option></Select>
          <Select label={t('Limba emailului', 'Email language')} name="locale"><option value="ro">Română</option><option value="en">English</option></Select>
          <div><Button primary disabled={result.pending} type="submit">{t('Trimite invitația', 'Send invitation')}</Button></div>
        </form>
      </Panel>
      {row && <Panel title={t('Rol și permisiuni', 'Role and permissions')}>
        <p>{row.email}</p>
        <form className="stack-small" key={row.id + row.role} onSubmit={form((data) => confirm({path: staffPath, body: {role: value(data,'role')}}))}>
          <Select label={t('Rol', 'Role')} name="role" defaultValue={row.role}><option value="COORDINATOR">{t('Coordonator', 'Coordinator')}</option><option value="ADMIN">{t('Administrator', 'Administrator')}</option></Select>
          <div><Button disabled={result.pending} type="submit">{t('Schimbă rolul', 'Change role')}</Button></div>
        </form>
        <div><Button onClick={() => confirm({path: staffPath, body: {disabled: !row.disabledAt}})}>
          {row.disabledAt ? t('Reactivează contul', 'Reactivate account') : t('Dezactivează contul', 'Deactivate account')}
        </Button></div>
        {row.role === 'COORDINATOR' && <ResourceState source={permissions}>
          <div className="stack-small">
            <div><Button aria-pressed={row.canApprove} disabled={result.pending} onClick={() => void result.run(async () => {
              await send('/identity/delegations/' + key(row.id), row.canApprove ? 'DELETE' : 'PUT');
              refresh();
            }, t('Delegare actualizată.', 'Delegation updated.'))}>
              {row.canApprove ? t('Revocă dreptul de aprobare', 'Revoke approval authority') : t('Deleagă aprobarea conturilor', 'Delegate account approval')}
            </Button></div>
            {delegated && <div><Button aria-pressed={delegated.canManageTraining} disabled={result.pending} onClick={() => void result.run(async () => {
              await send('/eligibility/training-permissions/' + key(row.id), 'PUT', {granted: !delegated.canManageTraining});
              refresh();
            }, t('Permisiune actualizată.', 'Permission updated.'))}>
              {delegated.canManageTraining ? t('Revocă dreptul de instruire', 'Revoke training authority') : t('Acordă dreptul de instruire', 'Grant training authority')}
            </Button></div>}
            <PageButtons after={after} next={permissions.data?.next} go={page}/>
          </div>
        </ResourceState>}
      </Panel>}
      <Feedback result={result}/>
    </div>
    {confirmation && <Modal title={t('Confirmă schimbarea de acces', 'Confirm access change')} close={() => confirm(undefined)}>
      <div><Button primary disabled={result.pending} onClick={() => void result.run(async () => {
        await send(confirmation.path, 'PATCH', confirmation.body);
        confirm(undefined); refresh();
      }, t('Acces actualizat.', 'Access updated.'))}>{t('Confirmă', 'Confirm')}</Button></div><Feedback result={result}/>
    </Modal>}
  </div>;
}

export function Users({ profile }: {profile: Profile}) {
  const t = useText();
  const permissions = useResource<Permission>('/identity/permissions');
  useUpdates('/messaging/updates', 'account', permissions.reload);
  const [mode, setMode] = useState<'volunteers' | 'staff'>('volunteers');
  return <Page id="DS-011" title={t('Utilizatori', 'Users')}
    description={t('Consultă profilurile și gestionează aprobările și permisiunile.', 'View profiles and manage approvals and permissions.')}>
    <div className="stack">
      {profile.role === 'ADMIN' && <div className="actions">
        <Button aria-pressed={mode === 'volunteers'} onClick={() => setMode('volunteers')}>{t('Voluntari', 'Volunteers')}</Button>
        <Button aria-pressed={mode === 'staff'} onClick={() => setMode('staff')}>{t('Personal', 'Staff')}</Button>
      </div>}
      {mode === 'staff' && profile.role === 'ADMIN' ? <StaffAccounts/> : <>
        <Directory profile={profile} permissions={permissions.data}/>
        {profile.role === 'ADMIN' || permissions.data?.canApprove ? <ApprovalQueue/> : <ResourceState source={permissions}/>}
      </>}
    </div>
  </Page>;
}

const policyOptions = [
  ['breakThresholdMinutes', 'Pragul pentru pauză (minute)', 'Break threshold (minutes)', 60, 240],
  ['minimumBreakMinutes', 'Pauza minimă (minute)', 'Minimum break (minutes)', 30, 120],
  ['offerDurationMinutes', 'Durata ofertei (minute)', 'Offer duration (minutes)', 1, 1440],
  ['noShowThreshold', 'Prag de neprezentări repetate', 'Repeated no-show threshold', 1, 100],
  ['noShowLookbackDays', 'Perioada de neprezentări (zile)', 'No-show period (days)', 1, 365],
] as const;

function Policies() {
  const t = useText();
  const source = useResource<Record<typeof policyOptions[number][0], number>>('/administration/policy');
  const result = useAction();
  return <Panel title={t('Politica organizației', 'Organization policy')}>
    <ResourceState source={source}>{source.data && <form className="stack" onSubmit={form((data) => result.run(async () => {
      const settings = Object.fromEntries(policyOptions.map(([name]) => [name, number(data, name)]));
      await send('/administration/policy', 'PATCH', settings);
      source.reload();
    }, t('Politică salvată.', 'Policy saved.')))}>
      {policyOptions.map(([id, ro, en, min, max]) => <TextField key={id} name={id} label={t(ro,en)} type="number" min={min} max={max} defaultValue={source.data?.[id]} required/>)}
      <div><Button primary type="submit" disabled={result.pending}>{t('Salvează politica', 'Save policy')}</Button></div><Feedback result={result}/>
    </form>}</ResourceState>
  </Panel>;
}

function Roles() {
  const t = useText();
  const source = useResource<(VolunteerRole & {used: boolean})[]>('/administration/roles');
  const result = useAction();
  const [editing, edit] = useState<VolunteerRole>();
  const [retire, setRetire] = useState<VolunteerRole>();
  return <Panel title={t('Roluri de voluntariat', 'Volunteer roles')}>
    <ResourceState source={source}><ul className="rows" role="list">{source.data?.map((item) => <li className="row" key={item.id}>
      <div><h3>{item.name}</h3><p className="hint">{t('Vârstă minimă', 'Minimum age')} · {item.minimumAge}</p><Status value={item.retiredAt ? 'RETIRED' : 'ACTIVE'}/></div>
      {item.custom && !item.retiredAt && <div className="actions">
        {!item.used && <Button onClick={() => edit(item)}>{t('Editează', 'Edit')}</Button>}
        <Button onClick={() => setRetire(item)}>{t('Retrage rolul', 'Retire role')}</Button>
      </div>}
    </li>)}</ul></ResourceState>
    <form className="stack" key={editing?.id ?? 'new'} onSubmit={form((data) => result.run(async () => {
      await send('/administration/roles' + (editing ? '/' + key(editing.id) : ''), editing ? 'PATCH' : 'POST', {
        name: value(data, 'name'), minimumAge: number(data, 'minimumAge'), specializedTraining: data.has('training'), supervisionForMinors: data.has('supervision'),
      });
      edit(undefined); source.reload();
    }, t('Rol salvat.', 'Role saved.')))}>
      <h3>{editing ? t('Editează rolul', 'Edit role') : t('Rol personalizat nou', 'New custom role')}</h3>
      <TextField label={t('Denumire', 'Name')} name="name" defaultValue={editing?.name ?? ''} required maxLength={120}/>
      <TextField label={t('Vârstă minimă', 'Minimum age')} name="minimumAge" type="number" min={15} max={120} defaultValue={editing?.minimumAge ?? 18} required/>
      <Check label={t('Necesită instruire specializată', 'Requires specialized training')} name="training" defaultChecked={editing?.specializedTraining}/>
      <Check label={t('Necesită supravegherea minorilor', 'Requires minor supervision')} name="supervision" defaultChecked={editing?.supervisionForMinors}/>
      <div className="actions"><Button primary type="submit" disabled={result.pending}>{t('Salvează rolul', 'Save role')}</Button>
        {editing && <Button onClick={() => edit(undefined)}>{t('Renunță la editare', 'Discard changes')}</Button>}</div>
    </form>
    <Feedback result={result}/>
    {retire && <Modal title={t('Retrage rolul', 'Retire role')} close={() => setRetire(undefined)}>
      <p>{retire.name}</p>
      <div><Button primary disabled={result.pending} onClick={() => void result.run(async () => {
        await send('/administration/roles/' + key(retire.id), 'DELETE'); setRetire(undefined); source.reload();
      }, t('Rol retras.', 'Role retired.'))}>{t('Confirmă retragerea', 'Confirm retirement')}</Button></div><Feedback result={result}/>
    </Modal>}
  </Panel>;
}

export function Administration() {
  const t = useText();
  const [view, choose] = useState('policy');
  return <Page id="DS-012" title={t('Administrarea organizației', 'Organization administration')}>
    <div className="stack">
      <div className="actions" role="group" aria-label={t('Secțiuni de administrare', 'Administration sections')}>
        {([['policy', 'Politică', 'Policy'], ['roles', 'Roluri', 'Roles'], ['reports', 'Statistici', 'Statistics'], ['media', 'Imaginea platformei', 'Platform image']] as const)
          .map(([id, ro, en]) => <Button key={id} aria-pressed={view === id} onClick={() => choose(id)}>{t(ro,en)}</Button>)}
      </div>
      <div className="workspace">
        {view === 'policy' ? <Policies/> : view === 'roles' ? <Roles/> : view === 'reports' ? <Reports/> : <EditorialImages/>}
      </div>
    </div>
  </Page>;
}
