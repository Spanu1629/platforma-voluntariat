import { useContext, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import community from '../../docs/design/mocks/DS-003-assets/community-hero.webp';
import { ApiError, get, send, useAction, useResource } from './api';
import { Button, Check, Feedback, form, LanguageContext, Page, ResourceState, TextField, useText, value } from './ui';
import type { MediaAsset, Profile } from './types';

type Policy = { version: string; notice: string; minors: string };
const linkPages = {
  '/identity/email/verify': ['Confirmă adresa de email', 'Verify your email'],
  '/identity/password/reset': ['Alege o parolă nouă', 'Choose a new password'],
  '/identity/staff/activate': ['Activează contul', 'Activate your account'],
} as const;

export const isEmailLink = (path: string): path is keyof typeof linkPages => Object.hasOwn(linkPages, path);

function returnDestination(next: string | null) {
  if (!next || !next.startsWith('/') || next.startsWith('//')) return undefined;
  const target = new URL(next, window.location.origin);
  if (target.origin !== window.location.origin) return undefined;
  if (/^\/evenimente\/[0-9a-f-]+$/i.test(target.pathname) ||
      target.pathname === '/messages' && /^[0-9a-f-]+$/i.test(target.searchParams.get('announcement') ?? '')) {
    return target.pathname + target.search;
  }
  return undefined;
}

export function takeEmailProof() {
  if (!isEmailLink(window.location.pathname)) return '';
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '';
  if (window.location.hash || window.location.search) window.history.replaceState(null, '', window.location.pathname);
  return token;
}

export function Access({ onLogin, linkProof }: { onLogin: (profile: Profile) => void; linkProof: string }) {
  const t = useText();
  const locale = useContext(LanguageContext);
  const [params] = useSearchParams();
  const {pathname} = useLocation();
  const navigate = useNavigate();
  const linkPath = isEmailLink(pathname) ? pathname : undefined;
  const view = linkPath ? 'link' : params.get('view') ?? 'login';
  const needsNotice = view === 'register' || view === 'policy';
  const policy = useResource<Policy>(needsNotice ? '/privacy/policy' + (locale === 'en' ? '?locale=en' : '') : null);
  const platform = useResource<{image: MediaAsset | null}>(view === 'login' ? '/media/platform' : null);
  const result = useAction();
  const [done, setDone] = useState(false);
  const [acknowledged, setAcknowledged] = useState<string | null>(null);
  const submit = form((fields) => result.run(async () => {
    const email = value(fields, 'email');
    const password = String(fields.get('password') ?? '');
    if (view === 'register') {
      if (!policy.data?.version || acknowledged !== policy.data.version) throw new ApiError(400);
      try {
        await send('/identity/register', 'POST', { email, locale, privacyVersion: policy.data.version });
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) { setAcknowledged(null); policy.reload(); }
        throw error;
      }
    } else if (view === 'reset' || view === 'resend') {
      await send(view === 'reset' ? '/identity/password/request' : '/identity/email/request', 'POST', { email });
    } else if (linkPath) {
      if (!linkProof) throw new ApiError(400);
      await send(linkPath, 'POST', { token: linkProof, password });
      setDone(true);
    } else {
      const session = await send<{ role: string }>('/identity/login', 'POST', { email, password });
      onLogin(await get<Profile>('/identity/profile'));
      const target = returnDestination(params.get('next')) ?? (session.role === 'VOLUNTEER' ? '/' : '/gestionare');
      navigate(target, { replace: true });
    }
  }, view === 'register'
    ? t('Verifică mesajele primite pentru a continua înregistrarea.', 'Check your email to continue registration.')
    : view === 'reset' || view === 'resend'
      ? t('Dacă solicitarea poate fi procesată, vei primi un email.', 'You will receive an email if the request can be processed.')
      : linkPath ? t('Operațiunea a fost confirmată.', 'The operation was confirmed.') : undefined));

  return <>
    <Page id="DS-001" title={t('Contul tău VolunTrack', 'Your VolunTrack account')}
      description={t('Intră în cont sau înregistrează-te pentru a participa la evenimente.', 'Sign in or create an account to take part in events.')}
      className="access-grid">
      <div className="access-intro" data-fade={view === 'login' ? 'section' : undefined}>
        <img src={platform.data?.image ? '/api/media/assets/' + encodeURIComponent(platform.data.image.id) : community}
          alt={platform.data?.image?.altText ?? ''} width="960" height="600"/>
      </div>
      <div className="access-form stack">
        <nav className="tabs" aria-label={t('Acces la cont', 'Account access')}>
          <Link className="button" to="/login" aria-current={view === 'login' ? 'page' : undefined}>{t('Autentificare', 'Sign in')}</Link>
          <Link className="button" to="/login?view=register" aria-current={view === 'register' ? 'page' : undefined}>{t('Creează cont', 'Create account')}</Link>
        </nav>
        {view === 'policy' ? <section className="stack">
          <h2>{t('Notă de informare', 'Privacy notice')}</h2>
          <ResourceState source={policy}>{policy.data && <>
            <p className="hint small">{t('Versiune', 'Version')} {policy.data.version}</p>
            {(policy.data.notice ?? '').split('\n\n').filter(Boolean).map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
            <div className="policy-copy"><details open>
              <summary>{t('Informare pentru minori', 'Information for minors')}</summary>
              <p>{policy.data.minors}</p>
            </details></div>
          </>}</ResourceState>
          <Link className="button" to="/login?view=register">{t('Înapoi la înregistrare', 'Back to registration')}</Link>
        </section> : <form className="stack" onSubmit={submit} key={view}>
          <h2>{linkPath ? t(linkPages[linkPath][0], linkPages[linkPath][1]) : view === 'register'
            ? t('Înregistrează-te ca voluntar', 'Register as a volunteer')
            : view === 'reset' ? t('Recuperează parola', 'Recover your password')
              : view === 'resend' ? t('Retrimite emailul de verificare', 'Resend verification email') : t('Autentificare', 'Sign in')}</h2>
          {!linkPath && <TextField label={t('Adresă de email', 'Email address')} name="email" type="email"
            autoComplete={view === 'login' ? 'username' : 'email'} placeholder={view === 'register' ? 'voluntar@example.invalid' : undefined} required/>}
          {((linkPath && !done) || view === 'login') && <TextField
            label={linkPath ? t('Parolă nouă', 'New password') : t('Parolă', 'Password')}
            name="password" type="password" autoComplete={linkPath ? 'new-password' : 'current-password'} required
            minLength={linkPath ? 12 : undefined} maxLength={128}/>}
          {view === 'register' && <>
            <div className="policy-copy">
              <p>{t('Înainte de înregistrare, citește cum folosește asociația datele personale.', 'Read how the association uses personal data before you register.')}</p>
              <details><summary>{t('Informare pentru minori', 'Information for minors')}</summary>
                <p>{typeof policy.data?.minors === 'string' ? policy.data.minors : t(
                  'Asociația verifică fizic identitatea și actele necesare înaintea participării.',
                  'The association verifies identity and the required documents in person before participation.',
                )}</p>
              </details>
              <Link className="link-control" to="/login?view=policy">{t('Citește nota de informare', 'Read the privacy notice')}</Link>
              <Check name="acknowledged" label={t('Am luat la cunoștință nota de informare.', 'I have read the privacy notice.')}
                checked={!!policy.data && acknowledged === policy.data.version}
                disabled={!policy.data?.version} onChange={(event) => setAcknowledged(event.target.checked ? policy.data?.version ?? null : null)} required/>
            </div>
            <ResourceState source={policy}/>
          </>}
          {view === 'login' && <Link className="link-control" to="/login?view=reset">{t('Recuperează parola', 'Recover your password')}</Link>}
          {linkPath && !linkProof && <p className="notice danger" role="alert">{t('Deschide linkul complet din email.', 'Open the complete link from your email.')}</p>}
          {!done && <Button primary className="submit" type="submit" disabled={result.pending || (view === 'register' && !policy.data?.version) || Boolean(linkPath && !linkProof)}>
            {linkPath ? t('Confirmă', 'Confirm') : view === 'register' ? t('Trimite emailul de verificare', 'Send verification email')
              : view === 'reset' || view === 'resend' ? t('Trimite linkul', 'Send link') : t('Intră în cont', 'Sign in')}
          </Button>}
          <Feedback result={result}/>
          {(view === 'register' && result.success) && <Link className="link-control" to="/login?view=resend">{t('Retrimite emailul de verificare', 'Resend verification email')}</Link>}
        </form>}
      </div>
    </Page>
    <footer className="layout footer"><Link className="link-control" to="/login?view=policy">{t('Confidențialitate', 'Privacy')}</Link></footer>
  </>;
}
