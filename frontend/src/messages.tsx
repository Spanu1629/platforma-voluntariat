import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { key, send, useAction, useResource, useUpdates } from './api';
import { Button, Feedback, form, Icon, LanguageContext, Page, Panel, ResourceState, Select, Status, TextArea, TextField, useText, value, when } from './ui';
import type { ManagedEvent, Participation, Profile } from './types';

type Thread = { id: string; eventId: string; volunteerId: string; updatedAt: string; writable?: boolean };
type Message = { id: string; senderId: string; sender: 'VOLUNTEER' | 'STAFF'; text: string; createdAt: string; seen: boolean };
type Notice = { id: string; eventId?: string; announcementId: string | null; title: string; text: string; publishedAt: string; readAt: string | null };
type Announcement = { id: string; eventTitle: string | null; eventId: string | null; publishedAt: string; recipientCount: number };
type Delivery = { id: string; accountId: string; state: string; attempts: number; reviewedAt: string | null };
type Batch<T> = {items: T[]; nextAfter: string | null};

export const nextPage = (base: string, after: string) => after ? base + (base.includes('?') ? '&' : '?') + 'after=' + key(after) : base;

function Pager({ next, after, choose }: {next?: string | null; after: string; choose: (after: string) => void}) {
  const t = useText();
  if (!next && !after) return null;
  return <div className="actions">
    {after && <Button onClick={() => choose('')}>{t('Prima pagină', 'First page')}</Button>}
    {next && <Button onClick={() => choose(next)}>{t('Pagina următoare', 'Next page')}</Button>}
  </div>;
}

function Conversation({ profile, threadId, title, ready }: {profile: Profile; threadId: string; title: string; ready: number}) {
  const t = useText();
  const locale = useContext(LanguageContext);
  const base = '/messaging/threads/' + key(threadId);
  const [before, setBefore] = useState('');
  const messages = useResource<{thread: Thread; items: Message[]; nextBefore: string | null}>(base + '/messages' + (before ? '?before=' + key(before) : ''));
  const {reload} = messages;
  const result = useAction();
  const [draft, setDraft] = useState('');
  const lastReceipt = useRef<string | undefined>(undefined);
  const attempt = useRef<{id: string; text: string} | null>(null);
  const last = messages.data?.items.at(-1)?.id;
  useEffect(() => { if (ready) reload(); }, [ready, reload]);
  useEffect(() => {
    if (!last || profile.role === 'ADMIN' || lastReceipt.current === last) return;
    lastReceipt.current = last;
    void send(base + '/read', 'PUT', {through: last}).catch(() => {
      if (lastReceipt.current === last) lastReceipt.current = undefined;
    });
  }, [base, last, profile.role]);
  return <Panel className="conversation" title={title}>
    <Link className="link-control mobile-only" to="/mesaje">{t('Înapoi la conversații', 'Back to conversations')}</Link>
    <ResourceState source={messages}>
      {messages.data && <>
        <p className="hint small">{t('Echipa de coordonare', 'Coordination team')}</p>
        <hr className="divider"/>
        <div className="actions">
          {before && <Button onClick={() => setBefore('')}>{t('Mesaje recente', 'Recent messages')}</Button>}
          {messages.data.nextBefore && <Button onClick={() => setBefore(messages.data!.nextBefore!)}>{t('Mesaje mai vechi', 'Older messages')}</Button>}
        </div>
        <div className="message-log" role="log" aria-label={t('Mesaje', 'Messages')}>
          {messages.data.items.length === 0 && <p className="muted">{t('Nu sunt mesaje în această conversație.', 'There are no messages in this conversation.')}</p>}
          {messages.data.items.map((item) => <article className={'message' + (item.senderId === profile.id ? ' own' : '')} key={item.id}>
            <p className="free-text">{item.text}</p><time dateTime={item.createdAt}>{when(item.createdAt, locale)}</time>
            {item.senderId === profile.id && <p className="receipt">{item.seen ? t('Văzut', 'Seen') : t('Trimis', 'Sent')}</p>}
          </article>)}
        </div>
        {messages.data.thread.writable ? <form className="stack-small message-form" onSubmit={form(() => result.run(async () => {
          const text = draft.trim();
          if (!text) return;
          if (attempt.current?.text !== text) attempt.current = {id: crypto.randomUUID(), text};
          await send(base + '/messages', 'POST', { operationId: attempt.current.id, text });
          attempt.current = null;
          setDraft('');
          if (before) setBefore(''); else reload();
        }))}>
          <TextArea label={t('Mesaj', 'Message')} name="message" required maxLength={4000} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={t('Scrie un mesaj', 'Write a message')}/>
          <div className="actions"><Button primary type="submit" disabled={result.pending || !draft.trim()}>
            {t('Trimite mesajul', 'Send message')}<Icon name="icon-arrow-right"/></Button></div>
          <Feedback result={result}/>
        </form> : <p className="notice warning">{t('Conversația este disponibilă pentru citire.', 'The conversation is available for reading.')}</p>}
      </>}
    </ResourceState>
  </Panel>;
}

const audienceLabels = [
  ['CONFIRMED', 'Voluntari cu repartizare confirmată', 'Volunteers with confirmed placements'],
  ['OFFERED', 'Voluntari cu ofertă activă', 'Volunteers with an active offer'],
  ['WAITLIST', 'Voluntari pe lista de așteptare', 'Volunteers on the waiting list'],
  ['ORGANIZATION', 'Voluntari aprobați din organizație', 'Approved volunteers in the organization'],
] as const;

function Publish({ events, admin, published }: {events: ManagedEvent[]; admin: boolean; published: (id: string) => void}) {
  const t = useText();
  const [template, select] = useState('');
  const [event, setEvent] = useState('');
  const result = useAction();
  const attempt = useRef<{id: string; signature: string} | null>(null);
  return <Panel title={t('Publică un anunț', 'Publish an announcement')} className="conversation">
    <Link className="link-control mobile-only" to="/mesaje">{t('Înapoi la conversații', 'Back to conversations')}</Link>
    <form className="stack" onSubmit={form((data) => result.run(async () => {
      const audiences = data.getAll('audiences');
      const body = { eventId: event || undefined, audiences,
        ...(template ? { template } : { title: value(data, 'title') }), text: value(data, 'text') };
      const signature = JSON.stringify(body);
      if (attempt.current?.signature !== signature) attempt.current = {id: crypto.randomUUID(), signature};
      const notice = await send<Announcement>('/messaging/announcements', 'POST', { ...body, operationId: attempt.current.id });
      attempt.current = null;
      published(notice.id);
    }))}>
      <Select label={t('Eveniment', 'Event')} name="event" value={event} required={!admin} onChange={(change) => setEvent(change.target.value)}>
        <option value="">{admin ? t('Întreaga organizație', 'Whole organization') : t('Alege un eveniment', 'Choose an event')}</option>
        {events.map((item) => <option value={item.id} key={item.id}>{item.title}</option>)}
      </Select>
      <fieldset className="stack-small"><legend>{t('Destinatari', 'Recipients')}</legend>
        {audienceLabels.filter(([id]) => id === 'ORGANIZATION' ? admin : !!event).map(([id, ro, en]) =>
          <label className="check" key={id}><input name="audiences" type="checkbox" value={id} defaultChecked={id === 'CONFIRMED' || !event}/><span>{t(ro,en)}</span></label>)}
      </fieldset>
      <Select label={t('Șablon', 'Template')} value={template} onChange={(event) => select(event.target.value)}>
        <option value="">{t('Text propriu', 'Custom text')}</option>
        <option value="EVENT_INFO">{t('Informații despre eveniment', 'Event information')}</option>
        <option value="SCHEDULE_UPDATE">{t('Actualizare de program', 'Schedule update')}</option>
      </Select>
      {!template && <TextField label={t('Titlu', 'Title')} name="title" maxLength={120} required/>}
      <TextArea label={t('Mesaj', 'Message')} name="text" maxLength={4000} required/>
      <div><Button primary type="submit" disabled={result.pending}>{t('Publică anunțul', 'Publish')}</Button></div><Feedback result={result}/>
    </form>
  </Panel>;
}

function Deliveries({ id }: {id: string}) {
  const t = useText();
  const [after, setAfter] = useState('');
  const base = '/messaging/announcements/' + key(id) + '/deliveries';
  const deliveries = useResource<Batch<Delivery>>(nextPage(base, after));
  const result = useAction();
  return <Panel title={t('Starea livrărilor', 'Delivery status')} className="conversation">
    <Link className="link-control mobile-only" to="/mesaje?view=publicatii">{t('Înapoi la anunțuri', 'Back to announcements')}</Link>
    <ResourceState source={deliveries} empty={deliveries.data?.items.length === 0 ? t('Nu sunt livrări.', 'There are no deliveries.') : undefined}>
      <ul className="rows" role="list">{deliveries.data?.items.map((item, index) => <li className="row" key={item.id}>
        <div><h3>{t('Livrare', 'Delivery')} {index + 1}</h3><Status value={item.state}/><p className="hint">{item.attempts} {t('încercări', 'attempts')}</p></div>
        {item.state === 'REVIEW' && <form className="stack-small" onSubmit={form((data) => result.run(async () => {
          await send(base + '/' + key(item.id) + '/review', 'PUT', {outcome: value(data, 'outcome'), reference: value(data, 'reference')});
          deliveries.reload();
        }, t('Rezultat salvat.', 'Outcome saved.')))}>
          <Select label={t('Rezultat verificat', 'Verified outcome')} name="outcome">
            <option value="SENT">{t('Trimis', 'Sent')}</option><option value="NOT_SENT">{t('Netrimis', 'Not sent')}</option>
          </Select>
          <TextField label={t('Referința verificării', 'Review reference')} name="reference" maxLength={120} required/>
          <Button type="submit" disabled={result.pending}>{t('Salvează verificarea', 'Save review')}</Button>
        </form>}
      </li>)}</ul>
      <Pager next={deliveries.data?.nextAfter} after={after} choose={setAfter}/>
    </ResourceState><Feedback result={result}/>
  </Panel>;
}

export function Messages({ profile }: {profile: Profile}) {
  const t = useText();
  const locale = useContext(LanguageContext);
  const [params, navigate] = useSearchParams();
  const volunteer = profile.role === 'VOLUNTEER';
  const [after, setAfter] = useState('');
  const [revision, setRevision] = useState(0);
  const announcementLink = params.get('announcement');
  const view = announcementLink ? 'notificari' : params.get('view') ?? 'conversatii';
  const threadId = params.get('fir');
  const noticeId = params.get('notificare');
  const publicationId = params.get('anunt');
  const threads = useResource<Batch<Thread>>(view === 'conversatii' ? nextPage('/messaging/threads', after) : null);
  const inbox = useResource<Batch<Notice>>(view === 'notificari' ? nextPage('/messaging/inbox', after) : null);
  const announcements = useResource<Batch<Announcement>>(!volunteer && view === 'publicatii' ? nextPage('/messaging/announcements', after) : null);
  const staffEvents = useResource<ManagedEvent[]>(volunteer ? null : '/planning/events');
  const volunteerRequests = useResource<Participation[]>(volunteer ? '/participation/program' : null);
  useUpdates(volunteer ? '/participation/updates' : null, 'participation', volunteerRequests.reload);
  const {reload: reloadThreads} = threads;
  const {reload: reloadInbox} = inbox;
  const refresh = useCallback(() => {
    reloadThreads();
    reloadInbox();
    setRevision((previous) => previous + 1);
  }, [reloadThreads, reloadInbox]);
  useUpdates('/messaging/updates', 'conversation announcement approval operational-notice refresh', refresh);
  const result = useAction();
  const available = volunteerRequests.data?.filter((request) => request.placements.some((item) =>
    ['CONFIRMED', 'OFFERED', 'QUEUED', 'SUSPENDED'].includes(item.state))) ?? [];
  const knownThreads = new Set(threads.data?.items.map((item) => item.eventId));
  const newConversations = available.filter((item) => !knownThreads.has(item.eventId));
  const activeNotice = inbox.data?.items.find((item) => announcementLink ? item.announcementId === announcementLink : item.id === noticeId);
  const advance = inbox.data?.nextAfter;
  useEffect(() => {
    if (announcementLink && !activeNotice && advance && advance !== after) setAfter(advance);
  }, [activeNotice, advance, after, announcementLink]);
  const events = new Map([
    ...(staffEvents.data ?? []).map(({id, title}) => [id, title] as const),
    ...(volunteerRequests.data ?? []).map(({eventId, event}) => [eventId, event?.title] as const),
  ]);
  const title = (thread: Thread) => events.get(thread.eventId) ?? t('Conversație de eveniment', 'Event conversation');
  const selected = threads.data?.items.find((item) => item.id === threadId);
  const detail = !!(threadId || noticeId || announcementLink || publicationId || view === 'publica');
  const listTitle = view === 'notificari' ? t('Notificări', 'Notifications') : view === 'publicatii' ? t('Anunțuri publicate', 'Published announcements') : t('Conversații', 'Conversations');
  return <Page id="DS-007" title={t('Mesaje', 'Messages')}
    description={t('Conversații și notificări despre evenimentele tale.', 'Conversations and notifications about your events.')}
    action={!volunteer && <Link className="button primary" to="/mesaje?view=publica" onClick={() => setAfter('')}>{t('Publică un anunț', 'Publish an announcement')}</Link>}>
    <div className="mail-layout" data-pane={detail ? 'detail' : 'list'}>
      <Panel className="inbox">
        <nav className="tabs" aria-label={t('Mesagerie', 'Messaging')}>
          <Link className="button" to="/mesaje" aria-current={view === 'conversatii' ? 'page' : undefined} onClick={() => setAfter('')}>{t('Conversații', 'Conversations')}</Link>
          <Link className="button" to="/mesaje?view=notificari" aria-current={view === 'notificari' ? 'page' : undefined} onClick={() => setAfter('')}>{t('Notificări', 'Notifications')}</Link>
          {!volunteer && <Link className="button" to="/mesaje?view=publicatii" aria-current={view === 'publicatii' ? 'page' : undefined} onClick={() => setAfter('')}>{t('Anunțuri', 'Announcements')}</Link>}
        </nav>
        <h2>{listTitle}</h2>
        {view === 'notificari' ? <ResourceState source={inbox} empty={inbox.data?.items.length === 0 ? t('Nu ai notificări.', 'You have no notifications.') : undefined}>
          <ul className="thread-list" role="list">{inbox.data?.items.map((item) => <li key={item.id}>
            <Link className="thread" to={'/mesaje?view=notificari&notificare=' + key(item.id)} aria-current={item.id === noticeId ? 'page' : undefined}>
              <span className="badge-tile"><Icon name="calendar"/></span><div><strong>{item.title}</strong><p className="hint">{item.readAt ? when(item.publishedAt, locale) : t('Necitit', 'Unread')}</p></div>
            </Link></li>)}</ul><Pager next={inbox.data?.nextAfter} after={after} choose={setAfter}/>
        </ResourceState> : view === 'publicatii' ? <ResourceState source={announcements}>
          <ul className="thread-list" role="list">{announcements.data?.items.map((item) => <li key={item.id}>
            <Link className="thread" to={'/mesaje?view=publicatii&anunt=' + key(item.id)}>
              <span className="badge-tile"><Icon name="calendar"/></span>
              <div><strong>{item.eventTitle ?? t('Anunț pentru organizație', 'Organization announcement')}</strong><p>{when(item.publishedAt, locale)} · {item.recipientCount}</p></div>
            </Link></li>)}</ul><Pager next={announcements.data?.nextAfter} after={after} choose={setAfter}/>
        </ResourceState> : <>
          <ResourceState source={threads} empty={threads.data?.items.length === 0 ? t('Nu ai conversații.', 'You have no conversations.') : undefined}>
            <ul className="thread-list" role="list">{threads.data?.items.map((item) => <li key={item.id}>
              <Link className="thread" to={'/mesaje?fir=' + key(item.id)} aria-current={item.id === threadId ? 'page' : undefined}>
                <span className="badge-tile"><Icon name="heart"/></span><div><strong>{title(item)}</strong><p className="hint">{when(item.updatedAt, locale)}</p></div>
              </Link></li>)}</ul><Pager next={threads.data?.nextAfter} after={after} choose={setAfter}/>
          </ResourceState>
          {newConversations.length > 0 && <form className="stack-small" onSubmit={form((data) => result.run(async () => {
            const thread = await send<Thread>('/messaging/events/' + key(value(data, 'event')) + '/threads', 'POST', {});
            reloadThreads();
            navigate({ fir: thread.id });
          }))}>
            <Select label={t('Conversație nouă · Eveniment', 'New conversation · Event')} name="event">
              {newConversations.map((item) => <option value={item.eventId} key={item.id}>{item.event?.title}</option>)}
            </Select>
            <Button type="submit" disabled={result.pending}>{t('Deschide conversația', 'Open conversation')}</Button><Feedback result={result}/>
          </form>}
        </>}
      </Panel>
      {threadId ? <Conversation key={threadId} profile={profile} threadId={threadId} title={selected ? title(selected) : t('Conversație', 'Conversation')} ready={revision}/> :
        !volunteer && view === 'publica' ? <Publish events={staffEvents.data ?? []} admin={profile.role === 'ADMIN'} published={(id) => {
          setAfter(''); navigate({view: 'publicatii', anunt: id});
          announcements.reload();
        }}/> :
        !volunteer && publicationId ? <Deliveries key={publicationId} id={publicationId}/> :
        noticeId || announcementLink ? <Panel className="conversation" title={activeNotice?.title ?? t('Notificare', 'Notification')}>
          <Link className="link-control mobile-only" to="/mesaje?view=notificari">{t('Înapoi la notificări', 'Back to notifications')}</Link>
          <ResourceState source={inbox} empty={inbox.data && !activeNotice && (!announcementLink || !advance)
            ? t('Notificarea nu este disponibilă.', 'This notification is unavailable.') : undefined}>{activeNotice && <>
            <p className="free-text">{activeNotice.text}</p>
            {activeNotice.eventId && <Link className="link-control" to={volunteer
              ? '/program' : '/gestionare/' + key(activeNotice.eventId)}>{volunteer
                ? t('Vezi programul meu', 'View my schedule') : t('Vezi evenimentul gestionat', 'View managed event')}</Link>}
            {!activeNotice.readAt && <Button onClick={() => void result.run(async () => {
              await send('/messaging/inbox/' + key(activeNotice.id) + '/read', 'PUT');
              reloadInbox();
            })} disabled={result.pending}>{t('Marchează ca citit', 'Mark read')}</Button>}
            <Feedback result={result}/>
          </>}</ResourceState>
        </Panel> : <Panel className="conversation" title={t('Mesaje', 'Messages')}><p>{t('Alege o conversație sau o notificare.', 'Choose a conversation or notification.')}</p></Panel>}
    </div>
  </Page>;
}
