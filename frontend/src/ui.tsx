import { createContext, useContext, useEffect, useRef, type ComponentProps, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import iconSource from '../../docs/design/mocks/review/frontend/icons.svg?raw';
import { errorMessage, type useAction } from './api';
import type { Profile } from './types';

export type Locale = 'ro' | 'en';
export const LanguageContext = createContext<Locale>('ro');
export function useText() {
  const locale = useContext(LanguageContext);
  return (ro: string, en: string) => locale === 'en' ? en : ro;
}

export function IconDefinitions() {
  // This is the reviewed, bundled symbol library. API and user content never enter the sprite.
  return <div hidden aria-hidden="true" dangerouslySetInnerHTML={{__html:iconSource}}/>;
}

export function Icon({ name }: { name: string }) {
  return <svg className="icon" aria-hidden="true"><use href={'#' + name}/></svg>;
}

export function Header({ profile, theme, toggleTheme, toggleLanguage, catalog, unread }: {
  profile?: Profile; theme: 'light' | 'dark'; toggleTheme: () => void; toggleLanguage: () => void; catalog: boolean; unread?: boolean;
}) {
  const locale = useContext(LanguageContext);
  const t = useText();
  const dark = theme === 'dark';
  const themeLabel = dark ? t('Temă luminoasă', 'Light theme') : t('Temă întunecată', 'Dark theme');
  return <>
    <a className="skip" href="#page-title">{t('Sari la conținut', 'Skip to content')}</a>
    <header className={'site-header' + (catalog ? ' catalog-header' : '')}>
      <div className="layout topbar">
        <Link className="brand" to="/"><span className="brand-icon"><Icon name="heart"/></span>VolunTrack</Link>
        {profile && <nav aria-label={t('Navigare', 'Navigation')}>
          {profile.role === 'VOLUNTEER' ? <>
            <NavLink end to="/">{t('Evenimente', 'Events')}</NavLink>
            <NavLink to="/program">{t('Programul meu', 'My schedule')}</NavLink>
          </> : <>
            <NavLink to="/gestionare">{t('Evenimente gestionate', 'Managed events')}</NavLink>
            {profile.role === 'COORDINATOR' && <NavLink to="/prezenta">{t('Prezență', 'Attendance')}</NavLink>}
            <NavLink to="/utilizatori">{t('Utilizatori', 'Users')}</NavLink>
            {profile.role === 'ADMIN' && <NavLink to="/administrare">{t('Administrare', 'Administration')}</NavLink>}
          </>}
          <NavLink to="/mesaje" aria-label={t('Mesaje', 'Messages')} aria-describedby={unread ? 'unread-messages' : undefined}>{t('Mesaje', 'Messages')}
            {unread && <span id="unread-messages" className="unread-dot" role="img" aria-label={t('Mesaje sau notificări necitite', 'Unread messages or notifications')}/>}
          </NavLink>
          <NavLink to="/profil">{t('Profil', 'Profile')}</NavLink>
        </nav>}
        <div className="topbar-controls">
          {catalog && !profile && <Link className="button" to="/login">{t('Autentificare', 'Sign in')}</Link>}
          <button type="button" className="button" onClick={toggleLanguage} aria-label={locale === 'ro' ? 'EN · English' : 'RO · Română'}>
            {locale === 'ro' ? 'EN' : 'RO'}
          </button>
          <button type="button" className="button" onClick={toggleTheme} aria-label={themeLabel}>
            <Icon name={dark ? 'sun' : 'moon'}/><span className="control-label">{themeLabel}</span>
          </button>
        </div>
      </div>
    </header>
  </>;
}

export function Wave({ end = false }: { end?: boolean }) {
  const path = end
    ? 'M0 37 C166 46 265 17 430 19 S669 44 808 39 1034 14 1161 18 1351 44 1440 30 V64 H0 Z'
    : 'M0 24 C140 12 248 39 390 40 S630 16 750 20 968 44 1100 37 1310 13 1440 26 V64 H0 Z';
  return <div className={'wave' + (end ? ' end' : '')} aria-hidden="true">
    <svg viewBox="0 0 1440 64" preserveAspectRatio="none" focusable="false"><path d={path}/></svg>
  </div>;
}

export function Page({ id, title, description, action, children, className = '' }: {
  id: string; title: string; description?: string; action?: ReactNode; children: ReactNode; className?: string;
}) {
  return <main data-screen={id}>
    <section className="layout headline">
      <div><h1 id="page-title" tabIndex={-1}>{title}</h1>{description && <p className="muted">{description}</p>}</div>
      {action}
    </section>
    <Wave/>
    <section className="body-band"><div className={'layout ' + className}>{children}</div></section>
    <Wave end/>
  </main>;
}

export function Panel({ children, title, className = '' }: { children: ReactNode; title?: string; className?: string }) {
  return <section className={'panel stack ' + className}>{title && <h2>{title}</h2>}{children}</section>;
}

export function Button({ primary, className = '', ...props }: ComponentProps<'button'> & {primary?: boolean}) {
  return <button type="button" {...props} className={'button' + (primary ? ' primary ' : ' ') + className}/>;
}

export function TextField({ label, ...props }: ComponentProps<'input'> & {label: string}) {
  return <label className="field"><span>{label}</span><input {...props}/></label>;
}

export function TextArea({ label, ...props }: ComponentProps<'textarea'> & {label: string}) {
  return <label className="field"><span>{label}</span><textarea rows={3} {...props}/></label>;
}

export function Select({ label, children, ...props }: ComponentProps<'select'> & {label: string}) {
  return <label className="field"><span>{label}</span><select {...props}>{children}</select></label>;
}

export function Check({ label, ...props }: Omit<ComponentProps<'input'>, 'type'> & {label: string}) {
  return <label className="check"><input type="checkbox" {...props}/><span>{label}</span></label>;
}

export function Feedback({ result }: {result: ReturnType<typeof useAction>}) {
  const locale = useContext(LanguageContext);
  if (result.error) return <p className="notice danger" role="alert">{errorMessage(result.error, locale)}</p>;
  return result.success ? <p className="notice success" role="status">{result.success}</p> : null;
}

export function ResourceState({ source, empty, children }: {
  source: {loading: boolean; error?: unknown; reload: () => void}; empty?: string; children?: ReactNode;
}) {
  const locale = useContext(LanguageContext);
  const t = useText();
  if (source.loading) return <div role="status"><div aria-hidden="true" className="skeleton"/><div aria-hidden="true" className="skeleton short"/>{t('Se încarcă…', 'Loading…')}</div>;
  if (source.error) return <div className="stack-small">
    <p className="notice danger" role="alert">{errorMessage(source.error, locale)}</p>
    <Button onClick={source.reload}>{t('Reîncearcă', 'Try again')}</Button>
  </div>;
  return empty ? <p role="status" className="muted">{empty}</p> : children;
}

const statusOptions: Record<string, [string, string, string]> = {
  ACTIVE: ['Activ', 'Active', 'success'], APPROVED: ['Aprobat', 'Approved', 'success'],
  PENDING_APPROVAL: ['În așteptarea aprobării', 'Pending approval', 'warning'],
  PROPOSED: ['Repartizare propusă', 'Proposed placement', 'warning'],
  OFFERED: ['Loc oferit', 'Place offered', 'warning'], QUEUED: ['Pe lista de așteptare', 'On the waiting list', 'warning'],
  SUSPENDED: ['În așteptare · eligibilitate de verificat', 'Waiting · eligibility under review', 'warning'],
  CONFIRMED: ['Confirmat', 'Confirmed', 'success'], DECLINED: ['Refuzat', 'Declined', ''],
  UPCOMING: ['Viitoare', 'Upcoming', ''], FINISHED: ['Încheiată', 'Finished', ''],
  UNSCHEDULED: ['Neprogramată', 'Unscheduled', ''], NOT_ARRIVED: ['Nesosit', 'Not arrived', ''],
  PRESENT: ['Prezent', 'Present', 'success'], ON_BREAK: ['În pauză', 'On break', 'warning'],
  CHECKED_OUT: ['Plecare înregistrată', 'Checked out', 'success'],
  WAITING_ONSITE: ['Așteaptă confirmarea la locație', 'Awaiting on-site confirmation', 'warning'],
  EXPIRED: ['Expirat', 'Expired', ''], WITHDRAWN: ['Retras', 'Withdrawn', ''],
  CANCELED: ['Anulat', 'Cancelled', 'danger'], CANCELLED: ['Anulat', 'Cancelled', 'danger'],
  REPLACED: ['Înlocuit', 'Replaced', ''], OPEN: ['În curs', 'In progress', 'warning'],
  PENDING: ['În așteptare', 'Pending', 'warning'], REVIEW: ['Necesită verificare', 'Needs review', 'warning'],
  VALIDATED: ['Validat', 'Validated', 'success'], NO_SHOW: ['Neprezentare', 'No-show', 'danger'],
  ISSUED: ['Emis', 'Issued', 'success'], VERIFIED: ['Verificat', 'Verified', 'success'],
  RETIRED: ['Retras', 'Retired', ''], DISABLED: ['Dezactivat', 'Disabled', 'warning'],
  UNVERIFIED: ['Adresă neverificată', 'Unverified email', 'warning'],
  REJECTED: ['Respins', 'Rejected', 'danger'], DRAFT: ['Ciornă', 'Draft', ''], PUBLISHED: ['Publicat', 'Published', 'success'],
  GENERAL: ['Instruire generală', 'General training', ''], SPECIALIZED: ['Instruire specializată', 'Specialized training', ''],
  SENT: ['Trimis', 'Sent', 'success'], DELIVERED: ['Livrat', 'Delivered', 'success'],
  FAILED: ['Eșuat', 'Failed', 'danger'], UNCERTAIN: ['Livrare incertă', 'Uncertain delivery', 'warning'],
};

export function Status({ value }: {value: string | null | undefined}) {
  const t = useText();
  const row = value ? statusOptions[value] : undefined;
  return <span className={'status ' + (row?.[2] ?? '')}>{row ? t(row[0], row[1]) : value ?? t('Neînregistrat', 'Unrecorded')}</span>;
}

export function PresenceStatuses({ row, showShift = false }: {
  row: Pick<import('./types').RosterRow, 'shiftStatus' | 'presenceStatus' | 'presenceConfirmed' | 'presenceAwaitingConfirmation' | 'state'>;
  showShift?: boolean;
}) {
  const t = useText();
  return <div className="stack-small" aria-live="polite">
    {showShift && row.shiftStatus && <p className="small">{t('Tură', 'Shift')} <Status value={row.shiftStatus}/></p>}
    {row.presenceStatus && <p className="small">{t('Prezență', 'Attendance')} <Status
      value={row.presenceStatus === 'PENDING' ? 'WAITING_ONSITE' : row.presenceStatus}/></p>}
    {row.presenceConfirmed && <p className="small">{t('Prezență la locație confirmată', 'On-site attendance confirmed')}</p>}
    {row.presenceAwaitingConfirmation && row.presenceStatus !== 'PENDING' && <Status value="WAITING_ONSITE"/>}
    {row.state && <p className="small">{t('Pontaj', 'Time record')} <Status value={row.state}/></p>}
  </div>;
}

export function Modal({ title, close, children, className }: {title: string; close: () => void; children: ReactNode; className?: string}) {
  const ref = useRef<HTMLDialogElement>(null);
  const t = useText();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className={className} aria-label={title} onCancel={(event) => { event.preventDefault(); close(); }}>
    <div className="stack"><h2>{title}</h2>{children}<div className="actions"><Button onClick={close}>{t('Înapoi', 'Back')}</Button></div></div>
  </dialog>;
}

export function when(value: string | null | undefined, locale: Locale = 'ro') {
  if (!value) return '–';
  const date = new Date(value);
  if (!Number.isFinite(+date)) return '–';
  return new Intl.DateTimeFormat(locale === 'ro' ? 'ro-RO' : 'en-GB', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Bucharest',
  }).format(date);
}

export function names(row: {firstName: string | null; lastName: string | null} | null | undefined, fallback: string) {
  return [row?.firstName, row?.lastName].filter(Boolean).join(' ') || fallback;
}

export const value = (data: FormData, name: string) => String(data.get(name) ?? '').trim();
export const optional = (data: FormData, name: string) => value(data, name) || null;
export const number = (data: FormData, name: string) => Number(value(data, name));
export const checked = (data: FormData, name: string) => data.has(name);

export function form(action: (data: FormData) => void | Promise<unknown>) {
  return (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void action(new FormData(event.currentTarget));
  };
}

const bucharestClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Bucharest', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function localInput(instant: string | null | undefined) {
  return instant ? bucharestClock.format(new Date(instant)).replace(' ', 'T') : '';
}

export function localInstant(local: string) {
  // Read the time as local to the organization, including the DST offset.
  if (!local) return null;
  const wall = Date.parse(local + ':00Z');
  for (const offset of [120, 180]) {
    const candidate = new Date(wall - offset * 60_000);
    if (localInput(candidate.toISOString()) === local) return candidate.toISOString();
  }
  throw new Error('Invalid Europe/Bucharest local time');
}

export function splitLines(text: string) {
  return text.split('\n').map((item) => item.trim()).filter(Boolean);
}
