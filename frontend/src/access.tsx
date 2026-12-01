import { useContext, useEffect, useState, type ComponentProps } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import community from '../../docs/design/mocks/DS-003-assets/community-hero.webp';
import { ApiError, get, send, useAction, useResource } from './api';
import { Button, Check, Feedback, form, LanguageContext, Page, ResourceState, TextField, useText, value } from './ui';
import type { MediaAsset, Profile } from './types';

type Policy = { version: string; notice: string; minors: string };
type LinkStatus = 'valid' | 'used' | 'expired' | 'invalid';
const purposes = {
  '/identity/email/verify': 'VERIFY_EMAIL',
  '/identity/password/reset': 'RESET_PASSWORD',
  '/identity/staff/activate': 'ACTIVATE_STAFF',
} as const;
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
  if (target.pathname === '/mesaje' && target.searchParams.get('view') === 'notificari') return '/mesaje?view=notificari';
  return undefined;
}

export function takeEmailProof() {
  if (!isEmailLink(window.location.pathname)) return '';
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '';
  if (window.location.hash || window.location.search) window.history.replaceState(null, '', window.location.pathname);
  return token;
}

function PasswordField(props: Omit<ComponentProps<typeof TextField>, 'type'>) {
  const t = useText();
  const [visible, setVisible] = useState(false);
  const primary = props.name === 'password';
  const label = visible ? t('Ascunde parola', 'Hide password') : t('Afișează parola', 'Show password');
  return <div className="password-field">
    <TextField {...props} type={visible ? 'text' : 'password'}/>
    <Button className="password-visibility" aria-label={primary ? label : visible ? t('Ascunde a doua parolă', 'Hide the second password') : t('Afișează a doua parolă', 'Show the second password')}
      aria-pressed={visible} onClick={() => setVisible((previous) => !previous)}>
      <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2"/>
        {visible && <path d="m3 3 18 18"/>}
      </svg>
    </Button>
  </div>;
}

export function Access({ onLogin, linkProof }: { onLogin: (profile: Profile) => void; linkProof: string }) {
  const t = useText();
  const locale = useContext(LanguageContext);
  const [params] = useSearchParams();
  const {pathname} = useLocation();
  const navigate = useNavigate();
  const linkPath = isEmailLink(pathname) ? pathname : undefined;
  const requested = params.get('view') ?? '';
  const view = linkPath ? 'link' : ['register', 'reset', 'resend', 'policy'].includes(requested) ? requested : 'login';
  const needsNotice = view === 'register' || view === 'policy';
  const policy = useResource<Policy>(needsNotice ? '/privacy/policy' + (locale === 'en' ? '?locale=en' : '') : null);
  const platform = useResource<{image: MediaAsset | null}>(view === 'login' ? '/media/platform' : null);
  const result = useAction();
  const [done, setDone] = useState(false);
  const [linkStatus, setLinkStatus] = useState<LinkStatus>();
  const [checkFailed, setCheckFailed] = useState(false);
  const [checkAttempt, setCheckAttempt] = useState(0);
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [mismatch, setMismatch] = useState(false);
  useEffect(() => {
    if (!linkPath || !linkProof) return;
    let active = true;
    void send<{ status: LinkStatus }>('/identity/link/status', 'POST', { purpose: purposes[linkPath], token: linkProof }).then(
      ({ status }) => { if (active) setLinkStatus(status); },
      () => { if (active) setCheckFailed(true); },
    );
    return () => { active = false; };
  }, [linkPath, linkProof, checkAttempt]);
  const passwordRules = [
    { met: newPassword.length >= 10, label: t('Minimum 10 caractere', 'At least 10 characters') },
    { met: /[A-Z]/.test(newPassword), label: t('Cel puțin o majusculă (A–Z)', 'At least one uppercase letter (A–Z)') },
    { met: /[0-9]/.test(newPassword), label: t('Cel puțin o cifră', 'At least one digit') },
  ];
  const validLink = !linkPath || Boolean(linkProof && linkStatus === 'valid' && !done);
  const AccessForm = validLink ? 'form' : 'section';
  const [acknowledged, setAcknowledged] = useState<string | null>(null);
  const submit = form(async (fields) => {
    if (linkPath && newPassword !== confirmation) { setMismatch(true); return; }
    await result.run(async () => {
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
        if (!validLink || !passwordRules.every(({ met }) => met)) throw new ApiError(400);
        try {
          await send(linkPath, 'POST', { token: linkProof, password });
        } catch (error) {
          if (error instanceof ApiError) {
            const status = { LINK_USED: 'used', LINK_EXPIRED: 'expired', LINK_INVALID: 'invalid' }[error.code ?? ''];
            if (status) { setLinkStatus(status as LinkStatus); return; }
          }
          throw error;
        }
        setNewPassword('');
        setConfirmation('');
        setDone(true);
      } else {
        const session = await send<{ role: string }>('/identity/login', 'POST', { email, password, rememberMe: fields.has('rememberMe') });
        onLogin(await get<Profile>('/identity/profile'));
        const target = returnDestination(params.get('next')) ?? (session.role === 'VOLUNTEER' ? '/' : '/gestionare');
        navigate(target, { replace: true });
      }
    }, view === 'register'
      ? t('Verifică mesajele primite pentru a continua înregistrarea.', 'Check your email to continue registration.')
      : view === 'reset' || view === 'resend'
        ? t('Dacă solicitarea poate fi procesată, vei primi un email.', 'You will receive an email if the request can be processed.') : undefined);
  });

  return <>
    <Page id="DS-001" title={t('Contul tău VolunTrack', 'Your VolunTrack account')}
      description={t('Intră în cont sau înregistrează-te pentru a participa la evenimente.', 'Sign in or create an account to take part in events.')}
      className="access-grid">
      <div className="access-intro" data-fade="section">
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
        </section> : <AccessForm className="stack" onSubmit={validLink ? submit : undefined} key={view}>
          <h2>{linkPath ? t(linkPages[linkPath][0], linkPages[linkPath][1]) : view === 'register'
            ? t('Înregistrează-te ca voluntar', 'Register as a volunteer')
            : view === 'reset' ? t('Recuperează parola', 'Recover your password')
              : view === 'resend' ? t('Retrimite emailul de verificare', 'Resend verification email') : t('Autentificare', 'Sign in')}</h2>
          {!linkPath && <TextField label={t('Adresă de email', 'Email address')} name="email" type="email"
            autoComplete={view === 'login' ? 'username' : 'email'} placeholder={view === 'register' ? 'voluntar@example.invalid' : undefined} required/>}
          {view === 'login' && <>
            <PasswordField label={t('Parolă', 'Password')} name="password" autoComplete="current-password" required maxLength={128}/>
            <Check name="rememberMe" label={t('Ține-mă minte', 'Remember me')}/>
          </>}
          {linkPath && validLink && <>
            <PasswordField label={t('Parolă nouă', 'New password')} name="password" autoComplete="new-password"
              value={newPassword} onChange={(event) => { setNewPassword(event.target.value); setMismatch(false); }}
              required minLength={10} maxLength={128} aria-describedby="password-requirements"/>
            <ul id="password-requirements" className="stack-small password-requirements" aria-live="polite">
              {passwordRules.map(({ met, label }) => <li key={label}>
                {met ? '✓ ' : '○ '}{label}<span className="sr-only"> {met ? t('Îndeplinită', 'Met') : t('Neîndeplinită', 'Unmet')}</span>
              </li>)}
              <li>{t('Caracterele speciale sunt opționale.', 'Special characters are optional.')}</li>
            </ul>
            <PasswordField label={t('Confirmă parola', 'Confirm password')} name="confirmation" autoComplete="new-password"
              value={confirmation} onChange={(event) => { setConfirmation(event.target.value); setMismatch(false); }}
              required maxLength={128} aria-invalid={mismatch}/>
            {mismatch && <p className="notice danger" role="alert">{t('Parolele nu coincid.', 'The passwords do not match.')}</p>}
          </>}
          {linkPath && !validLink && <>
            {done ? <p className="notice" role="status">{t('Operațiunea a fost confirmată.', 'The operation was confirmed.')}</p>
              : checkFailed ? <div className="stack-small">
                <p className="notice danger" role="alert">{t('Linkul nu a putut fi verificat.', 'We could not verify the link.')}</p>
                <Button onClick={() => { setCheckFailed(false); setCheckAttempt((last) => last + 1); }}>{t('Reîncearcă', 'Try again')}</Button>
              </div> : !linkProof || linkStatus ? <p className="notice danger" role="alert">
                {linkStatus === 'used' ? t('Linkul a fost deja folosit.', 'This link has already been used.')
                  : linkStatus === 'expired' ? t('Linkul a expirat.', 'This link has expired.')
                    : t('Linkul nu este valid.', 'This link is invalid.')}
              </p> : <p role="status">{t('Verificăm linkul…', 'Checking the link…')}</p>}
          </>}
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
          {validLink && <Button primary className="submit" type="submit" disabled={result.pending || (view === 'register' && !policy.data?.version) || Boolean(linkPath && !passwordRules.every(({ met }) => met))}>
            {linkPath ? t('Confirmă', 'Confirm') : view === 'register' ? t('Trimite emailul de verificare', 'Send verification email')
              : view === 'reset' || view === 'resend' ? t('Trimite linkul', 'Send link') : t('Intră în cont', 'Sign in')}
          </Button>}
          <Feedback result={result}/>
          {(view === 'register' && result.success) && <Link className="link-control" to="/login?view=resend">{t('Retrimite emailul de verificare', 'Resend verification email')}</Link>}
        </AccessForm>}
      </div>
    </Page>
    <footer className="layout footer"><Link className="link-control" to="/login?view=policy">{t('Confidențialitate', 'Privacy')}</Link></footer>
  </>;
}
