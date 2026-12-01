import { useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import community from '../../docs/design/mocks/DS-003-assets/community-hero.webp';
import { key, send, useAction, useResource, useUpdates } from './api';
import { Button, Feedback, Icon, LanguageContext, Panel, ResourceState, Select, Status, Wave, useText, when } from './ui';
import type { MediaAsset, Participation, Profile, PublicEvent, Shift } from './types';

const asset = (image: MediaAsset) => '/api/media/assets/' + key(image.id);
const normalize = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

export function Carousel({ titleId, className = '', items }: {titleId: string; className?: string; items: ReactNode[]}) {
  const t = useText();
  const id = useId();
  const list = useRef<HTMLUListElement>(null);
  const [active, setActive] = useState(0);
  const [mobile, setMobile] = useState(() => window.matchMedia('(width < 768px)').matches);
  useEffect(() => {
    const rule = window.matchMedia('(width < 768px)');
    const toggle = () => setMobile(rule.matches);
    rule.addEventListener('change', toggle);
    return () => rule.removeEventListener('change', toggle);
  }, []);

  const position = (index: number) => {
    const children = list.current?.children;
    const item = children?.item(index);
    const first = children?.item(0);
    return item instanceof HTMLElement && first instanceof HTMLElement ? item.offsetLeft - first.offsetLeft : 0;
  };
  function go(index: number) {
    if (!list.current || index < 0 || index >= items.length) return;
    list.current.scrollTo({ left: position(index), behavior: 'instant' });
    setActive(index);
  }
  if (items.length < 2) return <ul className={className} role="list" aria-labelledby={titleId}>{items}</ul>;
  return <div className="card-carousel">
    <div className="card-carousel-controls" role="group" aria-labelledby={titleId}>
      <p className="card-carousel-position" role="status" aria-atomic="true">{active + 1} {t('din', 'of')} {items.length}</p>
      <Button className="card-carousel-back" aria-label={t('Cardul anterior', 'Previous card')} aria-controls={id}
        aria-disabled={active === 0} onClick={() => go(active - 1)}><Icon name="icon-arrow-right"/></Button>
      <Button aria-label={t('Cardul următor', 'Next card')} aria-controls={id}
        aria-disabled={active + 1 === items.length} onClick={() => go(active + 1)}><Icon name="icon-arrow-right"/></Button>
    </div>
    <ul id={id} ref={list} className={'card-carousel-list ' + className} role="list" aria-labelledby={titleId} tabIndex={mobile ? 0 : undefined}
      onKeyDown={(event) => {
        if (mobile && event.target === event.currentTarget && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
          event.preventDefault();
          go(active + (event.key === 'ArrowRight' ? 1 : -1));
        }
      }}
      onFocus={(event) => {
        if (!mobile || event.target === event.currentTarget || !event.target.matches(':focus-visible')) return;
        const index = Array.from(event.currentTarget.children).findIndex((child) => child.contains(event.target));
        go(index);
      }}
      onScroll={(event) => {
        const offset = event.currentTarget.scrollLeft;
        let nearest = 0;
        for (let index = 1; index < items.length; index++) {
          if (Math.abs(position(index) - offset) < Math.abs(position(nearest) - offset)) nearest = index;
        }
        setActive(nearest);
      }}>{items}</ul>
  </div>;
}

const eventEnd = (event: PublicEvent) => event.shifts.reduce<string | undefined>((end, shift) =>
  !end || +new Date(shift.endsAt) > +new Date(end) ? shift.endsAt : end, undefined);

function Availability({ available }: {available: boolean}) {
  const t = useText();
  return <p className={'status availability ' + (available ? 'success' : 'warning')}>
    <Icon name={available ? 'check' : 'clock'}/>{available ? t('Locuri disponibile', 'Places available') : t('Locuri indisponibile', 'No places available')}
  </p>;
}

function EventMetadata({ shift, until }: {shift?: Shift; until?: string}) {
  const locale = useContext(LanguageContext);
  if (!shift) return null;
  return <div className="event-meta">
    <p className="event-date"><Icon name="calendar"/><time dateTime={shift.startsAt}>{when(shift.startsAt, locale)}</time>{' – '}<time dateTime={until ?? shift.endsAt}>{when(until ?? shift.endsAt, locale)}</time></p>
    <p className="location"><Icon name="pin"/><span>{shift.location.name}{shift.location.address ? ' · ' + shift.location.address : ''}</span></p>
  </div>;
}

export function Catalog() {
  const t = useText();
  const events = useResource<PublicEvent[]>('/events/catalog', 5000);
  const hero = useResource<{image: MediaAsset | null}>('/media/platform', 15000);
  const [search, setSearch] = useState('');
  const [location, setLocation] = useState('');
  const [available, setAvailable] = useState('');
  const [expand, setExpand] = useState(false);
  const all = events.data ?? [];
  const locations = [...new Set(all.flatMap((event) => event.shifts.map((shift) => shift.location.name)))].sort((a, b) => a.localeCompare(b));
  const filtered = all.filter((event) => {
    const places = event.shifts.map((shift) => shift.location.name);
    return (!location || places.includes(location)) &&
      (!available || event.available === (available === 'true')) &&
      normalize(event.title + ' ' + places.join(' ')).includes(normalize(search));
  });
  const ids = filtered.slice(0, 50).map((event) => event.id).join(',');
  const gallery = useResource<{covers: {eventId: string; image: MediaAsset}[]}>(ids ? '/media/catalog?eventIds=' + key(ids) : null, 15000);
  const covers = new Map((gallery.data?.covers ?? []).map((cover) => [cover.eventId, cover.image]));
  const clear = () => { setLocation(''); setSearch(''); setAvailable(''); };
  return <main data-screen="DS-003" className="events-design">
    <section className="layout hero events-hero" aria-labelledby="page-title">
      <div className="hero-content">
        {all.length > 0 && all.every((event) => event.demonstration) && <span className="demo-label"><Icon name="spark"/>{t('Evenimente demonstrative · Date fictive', 'Demo events · Fictional data')}</span>}
        <h1 id="page-title" tabIndex={-1}>{t('Găsește un loc', 'Find a place')} <span>{t('unde poți ajuta.', 'where you can help.')}</span></h1>
        <p>{t('Alege un eveniment și descoperă cum poți contribui, de la pregătirea atelierelor la întâmpinarea familiilor.',
          'Choose an event and discover how you can help, from preparing workshops to welcoming families.')}</p>
        <a className="button primary" href="#event-list-title">{t('Explorează evenimentele', 'Explore events')}<Icon name="arrow-down"/></a>
      </div>
      <div className="hero-media"><img className="hero-art" src={hero.data?.image ? asset(hero.data.image) : community} alt={hero.data?.image?.altText ?? ''}/></div>
    </section>
    <Wave/>
    <section className="catalog body-band" aria-labelledby="event-list-title">
      <div className="layout stack">
        <h2 id="event-list-title" tabIndex={-1}>{t('Evenimente disponibile', 'Available events')}</h2>
        <form className="filter-form" role="search" aria-label={t('Caută și filtrează evenimente', 'Search and filter events')}
          onSubmit={(event) => event.preventDefault()} onReset={clear}>
          <div className="search-controls">
            <div className="search-field"><Icon name="magnifier"/><input type="search" value={search}
              onChange={(event) => setSearch(event.target.value)} aria-label={t('Caută după nume sau locație', 'Search by name or location')}
              placeholder={t('Caută evenimente', 'Search events')}/></div>
            <Button aria-expanded={expand} aria-controls="catalog-filters" onClick={() => setExpand(!expand)}>
              <Icon name="sliders"/>{t('Filtre', 'Filters')}{(location || available) && <span aria-hidden="true">{Number(!!location) + Number(!!available)}</span>}
            </Button>
          </div>
          <div className="filter-panel" inert={!expand} aria-hidden={!expand} id="catalog-filters">
            <div className="filter-panel-clip"><div className="filter-options">
              <Select label={t('Locație', 'Location')} value={location} onChange={(event) => setLocation(event.target.value)}>
                <option value="">{t('Toate locațiile', 'All locations')}</option>
                {locations.map((place) => <option key={place}>{place}</option>)}
              </Select>
              <Select label={t('Disponibilitate', 'Availability')} value={available} onChange={(event) => setAvailable(event.target.value)}>
                <option value="">{t('Orice disponibilitate', 'Any availability')}</option>
                <option value="true">{t('Cu locuri libere', 'With vacancies')}</option>
                <option value="false">{t('Fără locuri libere', 'Without vacancies')}</option>
              </Select>
              <Button type="reset">{t('Resetează filtrele', 'Reset filters')}</Button>
            </div></div>
          </div>
        </form>
        <ResourceState source={events}>
          {!filtered.length ? <Panel title={t('Niciun eveniment', 'No events')}>
            <p>{(search || location || available) ? t('Schimbă criteriile pentru a vedea alte rezultate.', 'Change the criteria to see other results.')
              : t('Evenimentele publicate vor apărea aici.', 'Published events will appear here.')}</p>
            {(search || location || available) && <div><Button onClick={clear}>{t('Resetează filtrele', 'Reset filters')}</Button></div>}
          </Panel> : <>
            <p className="hint" role="status">{filtered.length} {filtered.length === 1 ? t('eveniment afișat', 'event shown') : t('evenimente afișate', 'events shown')}</p>
            <Carousel key={ids} titleId="event-list-title" className="event-grid" items={filtered.map((event) => {
              const image = covers.get(event.id);
              return <li key={event.id}><article className="event-card" data-availability={event.available ? 'available' : 'waiting'}>
                <div className="event-media">{image && <img className="event-cover" src={asset(image)} alt={image.altText ?? ''} loading="lazy"/>}</div>
                <div className="event-body">
                  <h3>{event.title}</h3><EventMetadata shift={event.shifts[0]} until={eventEnd(event)}/>
                  <p className="description">{event.description}</p><Availability available={event.available}/>
                </div>
                <Link className="button primary event-action" to={'/evenimente/' + key(event.id)}
                  aria-label={t('Vezi detalii despre ' + event.title, 'See details about ' + event.title)}>
                  {t('Vezi detalii', 'View details')}<Icon name="icon-arrow-right"/>
                </Link>
              </article></li>;
            })}/>
          </>}
        </ResourceState>
      </div>
    </section>
    <Wave end/>
  </main>;
}

export function EventDetail({ profile }: {profile?: Profile}) {
  const { id = '' } = useParams();
  const t = useText();
  const source = useResource<PublicEvent>('/events/catalog/' + key(id), 5000);
  const imagery = useResource<{cover: MediaAsset | null; gallery: MediaAsset[]}>('/media/events/' + key(id), 15000);
  const requests = useResource<Participation[]>(profile?.role === 'VOLUNTEER' ? '/participation/me' : null);
  useUpdates(profile ? '/participation/updates' : null, 'participation', requests.reload);
  useUpdates(profile ? '/participation/updates' : null, 'participation', source.reload);
  const result = useAction();
  const current = requests.data?.find((row) => row.eventId === id && !row.closedAt);
  const event = source.data;
  const cover = imagery.data?.cover;
  const gallery = imagery.data?.gallery ?? [];
  const end = event?.shifts.reduce((max, shift) => Math.max(max, +new Date(shift.endsAt)), 0) ?? 0;
  return <main data-screen="DS-004" className="events-design">
    {!event && <section className="layout headline"><h1 id="page-title" tabIndex={-1}>{t('Detalii eveniment', 'Event details')}</h1></section>}
    <ResourceState source={source}>
      {event && <>
        <section className="layout hero events-hero detail-hero">
          <div className="hero-content">
            {event.demonstration && <span className="demo-label"><Icon name="spark"/>{t('Eveniment demonstrativ · Date fictive', 'Demo event · Fictional data')}</span>}
            <h1 id="page-title" tabIndex={-1}>{event.title}</h1>
            <p className="free-text">{event.description}</p>
            <EventMetadata shift={event.shifts[0]} until={eventEnd(event)}/>
            {current && <p className="status success">{t('Solicitare trimisă', 'Request sent')}</p>}
            {end > Date.now() && <div className="actions">
              {!profile ? <Link className="button primary" to={'/login?next=/evenimente/' + key(id)}>{t('Intră în cont pentru a participa', 'Sign in to join')}</Link> :
                profile.role === 'VOLUNTEER' && (current
                  ? <Link className="button primary" to="/program">{t('Vezi solicitarea', 'View request')}</Link>
                  : <Button primary disabled={!profile.approved || requests.loading || !!requests.error || result.pending} onClick={() => {
                    void result.run(async () => {
                      await send('/participation/events/' + key(id) + '/requests', 'POST');
                      requests.reload();
                    }, t('Solicitarea a fost trimisă.', 'Your request was sent.'));
                  }}>{t('Solicită participarea', 'Request to join')}</Button>)}
              <a className="button" href="#event-shifts">{t('Vezi turele', 'View shifts')}</a>
            </div>}
            {profile?.role === 'VOLUNTEER' && !profile.approved && <p className="hint">{t(
              'Contul trebuie aprobat înainte de a solicita participarea.', 'Your account must be approved before you can request to join.',
            )}</p>}
            <ResourceState source={requests}/>
            <Feedback result={result}/>
          </div>
          <div className="hero-media">{cover && <img className="hero-art" src={asset(cover)} alt={cover.altText ?? ''}/>}</div>
        </section>
        <Wave/>
        <section className="body-band catalog"><div className="layout stack">
          <div className="stack-small">
            <h2 id="event-shifts" tabIndex={-1}>{t('Ture și roluri', 'Shifts and roles')}</h2>
            <p className="hint">{t('Locurile sunt afișate pentru fiecare rol din tură. Orele sunt locale (Europe/Bucharest).',
              'Availability is shown for each role in the shift. Times use Europe/Bucharest.')}</p>
          </div>
          {!event.shifts.length ? <p role="status">{t('Nu sunt ture publicate.', 'There are no published shifts.')}</p> :
            <Carousel titleId="event-shifts" className="event-grid" items={event.shifts.flatMap((shift) =>
              shift.roles.length ? shift.roles.map((role) => <li key={shift.id + role.id}>
                <article className="panel stack shift-card">
                  <div className="shift-opening"><span className="badge-tile"><Icon name="calendar"/></span><Availability available={role.available ?? shift.available}/></div>
                  <h3>{role.name}</h3>
                  {role.availableSeats !== undefined && <p>{t('Locuri disponibile pentru rol', 'Role places available')} <strong>{role.availableSeats}/{role.capacity}</strong></p>}
                  {shift.capacity !== undefined && <p className="hint">{t('Locuri disponibile în tură', 'Shift places available')} {shift.availableSeats}/{shift.capacity}</p>}
                  <EventMetadata shift={shift}/>{role.tasks && <p>{role.tasks}</p>}
                </article>
              </li>) : [<li key={shift.id}><article className="panel stack shift-card"><EventMetadata shift={shift}/><Status value={null}/></article></li>]
            )}/>}
          {gallery.length > 0 && <><h2 id="gallery-title">{t('Galerie', 'Gallery')}</h2><Carousel titleId="gallery-title" className="event-grid"
            items={gallery.map((image) => <li key={image.id}><img className="gallery-art" loading="lazy" src={asset(image)} alt={image.altText ?? ''}/></li>)}/></>}
        </div></section>
        <Wave end/>
        <section className="layout detail-rules" aria-labelledby="participation-title">
          <h2 id="participation-title">{t('Cum participi?', 'How do I join?')}</h2>
          <ol className="steps" role="list">
            <li className="step"><span className="step-number" aria-hidden="true">1</span>
              <h3>{t('Verifică ce îți trebuie', 'Check the requirements')}</h3>
              <p className="hint">{t('Ai nevoie de un cont aprobat și de instruirile aplicabile rolului.', 'You need an approved account and the applicable training.')}</p>
            </li>
            <li className="step"><span className="step-number" aria-hidden="true">2</span>
              <h3>{t('Solicită participarea', 'Request to join')}</h3>
              <p className="hint">{t('Trimite o solicitare pentru eveniment.', 'Send a request for the event.')}</p>
            </li>
            <li className="step"><span className="step-number" aria-hidden="true">3</span>
              <h3>{t('Răspunde la repartizare', 'Respond to your placement')}</h3>
              <p className="hint">{t('Coordonatorul îți propune un rol și o tură. Confirmarea depinde de eligibilitate și locuri.',
                'The coordinator proposes a role and shift. Confirmation follows eligibility and capacity checks.')}</p>
            </li>
          </ol>
          <div className="rules">
            <h3>{t('Condiții de înscriere', 'Participation requirements')}</h3>
            <details><summary>{t('Cont și instruire', 'Account and training')}<Icon name="arrow-down"/></summary>
              <p className="hint">{t('Participarea necesită un cont aprobat și instruirile aplicabile rolului.', 'An approved account and the applicable training are required.')}</p></details>
            <details><summary>{t('Disponibilitate și program', 'Availability and schedule')}<Icon name="arrow-down"/></summary>
              <p className="hint">{t('Coordonatorul verifică disponibilitatea pentru întreaga tură.', 'The coordinator checks availability for the whole shift.')}</p></details>
            <details><summary>{t('Locuri și lista de așteptare', 'Places and waiting list')}<Icon name="arrow-down"/></summary>
              <p className="hint">{t('După acceptare, o tură plină poate avea o listă de așteptare.', 'After acceptance, a full shift may have a waiting list.')}</p></details>
          </div>
        </section>
      </>}
    </ResourceState>
  </main>;
}
