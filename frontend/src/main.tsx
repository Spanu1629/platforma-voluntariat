import { useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider, Link, Navigate, Route, Routes, useLocation, useSearchParams } from 'react-router-dom';
import { Access, takeEmailProof } from './access';
import { ApiError, send, useAction, useResource, useUpdates } from './api';
import { Catalog, EventDetail } from './events';
import { Account, Hours, Schedule } from './volunteer';
import { Messages } from './messages';
import { Management, Applications, Users, Administration } from './staff';
import { AttendanceDashboard } from './operations';
import { Button, Feedback, Header, IconDefinitions, LanguageContext, Page, Panel, ResourceState, type Locale } from './ui';
import type { Profile, Role } from './types';
import './styles.css';
import './events.css';

const transientEmailProof = takeEmailProof();

function usePreference<T extends string>(name: string, defaultValue: T, values: T[]) {
  const [state, setState] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(name);
      if (values.includes(stored as T)) return stored as T;
    } catch {
      // Storage can be disabled while retaining the current document preference.
    }
    return defaultValue;
  });
  function apply(value: T) {
    setState(value);
    try { localStorage.setItem(name, value); } catch { /* document preference only */ }
  }
  return [state, apply] as const;
}

function App() {
  const location = useLocation();
  const [search] = useSearchParams();
  const loginView = !['register', 'reset', 'resend', 'policy'].includes(search.get('view') ?? '');
  const source = useResource<Profile>('/identity/profile');
  const [localSession, setLocalSession] = useState<Profile | null>();
  const profile = localSession === undefined ? source.data : localSession ?? undefined;
  const reloadSession = source.reload;
  const applySession = (next: Profile | null) => { setLocalSession(next); reloadSession(); };
  useEffect(() => { setLocalSession(undefined); }, [source.data, source.error]);
  useUpdates(profile ? '/messaging/updates' : null, 'account', reloadSession);
  const unread = useResource<{ unread: boolean }>(profile ? '/messaging/unread' : null);
  useUpdates(profile ? '/messaging/updates' : null, 'unread', unread.reload);
  const logout = useAction();
  const [theme, setTheme] = usePreference<'light' | 'dark'>('voluntrack-theme', 'light', ['light', 'dark']);
  const [locale, setLocale] = usePreference<Locale>('voluntrack-language', 'ro', ['ro', 'en']);
  const t = (ro: string, en: string) => locale === 'ro' ? ro : en;
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => { document.documentElement.lang = locale; }, [locale]);
  useEffect(() => {
    if (!location.hash) window.scrollTo(0, 0);
  }, [location.pathname, location.hash]);

  function authenticated(roles: Role[], render: (session: Profile) => ReactNode) {
    if (profile && roles.includes(profile.role)) return render(profile);
    if (!profile && (localSession === null || (source.error instanceof ApiError && source.error.status === 401))) {
      const notificationLink = location.pathname === '/mesaje' && search.get('view') === 'notificari';
      const next = location.pathname === '/messages' || notificationLink ? '?next=' + encodeURIComponent(location.pathname + location.search) : '';
      return <Navigate replace to={'/login' + next}/>;
    }
    return <Page id="session" title={t('Acces la cont', 'Account access')}>
      {profile ? <Panel><p role="alert">{t('Nu ai acces la această pagină.', 'You do not have access to this page.')}</p>
        <Link className="link-control" to="/">{t('Înapoi la evenimente', 'Back to events')}</Link></Panel>
        : <ResourceState source={source}/>}
    </Page>;
  }

  const access = <Access key={location.pathname} onLogin={applySession} linkProof={transientEmailProof}/>;
  const staff: Role[] = ['COORDINATOR', 'ADMIN'];
  return <LanguageContext.Provider value={locale}>
    <IconDefinitions/>
    <Header profile={profile} unread={unread.data?.unread} theme={theme} toggleTheme={() => setTheme(theme === 'light' ? 'dark' : 'light')}
      toggleLanguage={() => setLocale(locale === 'ro' ? 'en' : 'ro')}
      catalog={location.pathname === '/' || location.pathname.startsWith('/evenimente/')}/>
    {profile?.role === 'VOLUNTEER' && !profile.approved && <div className="layout">
      <p className="notice warning" role="status">{t('Contul așteaptă aprobarea. Poți consulta evenimentele. Înscrierea devine disponibilă după aprobare.',
        'Your account is pending approval. You can browse events and request participation once approved.')}</p>
    </div>}
    <Routes>
      <Route path="/" element={<Catalog/>}/>
      <Route path="/evenimente/:id" element={<EventDetail key={location.pathname} profile={profile}/>}/>
      <Route path="/login" element={loginView && profile
        ? <Navigate replace to={profile.role === 'VOLUNTEER' ? '/' : '/gestionare'}/>
        : loginView && source.loading && localSession === undefined
          ? <ResourceState source={source}/>
          : <Access key={location.search} onLogin={applySession} linkProof=""/>}/>
      <Route path="/identity/email/verify" element={access}/>
      <Route path="/identity/password/reset" element={access}/>
      <Route path="/identity/staff/activate" element={access}/>
      <Route path="/profil" element={authenticated(['VOLUNTEER', ...staff], (user) =>
        <Account profile={user} onChange={applySession} onClose={() => applySession(null)}
          signOut={<>
            <Button disabled={logout.pending} onClick={() => void logout.run(async () => {
              await send('/identity/logout', 'POST');
              applySession(null);
            })}>{t('Deconectare', 'Sign out')}</Button><Feedback result={logout}/>
          </>}/>)}/>
      <Route path="/program" element={authenticated(['VOLUNTEER'], () => <Schedule/>)}/>
      <Route path="/ore" element={authenticated(['VOLUNTEER'], () => <Hours/>)}/>
      <Route path="/messages" element={authenticated(['VOLUNTEER', ...staff], (user) => <Messages profile={user}/>)}/>
      <Route path="/mesaje" element={authenticated(['VOLUNTEER', ...staff], (user) => <Messages profile={user}/>)}/>
      <Route path="/gestionare" element={authenticated(staff, (user) => <Management profile={user}/>)}/>
      <Route path="/gestionare/:id" element={authenticated(staff, (user) => <Management key={location.pathname} profile={user}/>)}/>
      <Route path="/gestionare/:id/solicitari" element={authenticated(['COORDINATOR'], () => <Applications/>)}/>
      <Route path="/prezenta" element={authenticated(['COORDINATOR'], () => <AttendanceDashboard/>)}/>
      <Route path="/utilizatori" element={authenticated(staff, (user) => <Users profile={user}/>)}/>
      <Route path="/administrare" element={authenticated(['ADMIN'], () => <Administration/>)}/>
      <Route path="*" element={<Page id="missing" title={t('Pagina nu este disponibilă', 'Page unavailable')}>
        <Panel><Link className="button" to="/">{t('Înapoi la evenimente', 'Back to events')}</Link></Panel>
      </Page>}/>
    </Routes>
  </LanguageContext.Provider>;
}

const router = createBrowserRouter([{ path: '*', element: <App/> }]);
createRoot(document.getElementById('root')!).render(<RouterProvider router={router}/>);
