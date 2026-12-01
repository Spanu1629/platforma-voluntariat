import { expect, test } from '@playwright/test';

test('opens the login form and switches the approved fade to the correct theme background', async ({ page }) => {
  await page.route('/api/identity/profile', (route) => route.fulfill({ status: 401 }));
  await page.route('/api/media/platform', (route) => route.fulfill({ json: { image: null } }));
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Autentificare' })).toBeVisible();
  const artwork = page.locator('.access-intro');
  const fade = () => artwork.evaluate((element) => getComputedStyle(element, '::after').backgroundImage);
  expect(await fade()).toContain('rgb(244, 234, 219)');
  await page.getByRole('button', { name: 'Temă întunecată' }).click();
  expect(await fade()).toContain('rgb(23, 29, 25)');
});

test('registration uses the current privacy version and the CSRF response', async ({ page }) => {
  await page.route('/api/identity/profile', (route) => route.fulfill({ status: 401 }));
  await page.route('/api/privacy/policy', (route) => route.fulfill({ json: {
    version: 'test-current', sections: [], minors: [], controller: 'VolunTrack',
  } }));
  await page.route('/api/identity/csrf', (route) => route.fulfill({ json: { token: 'browser-test-proof' } }));
  await page.route('/api/identity/register', async (route) => {
    expect(route.request().headers()['x-csrf-token']).toBe('browser-test-proof');
    expect(route.request().postDataJSON()).toEqual({
      email: 'synthetic@example.invalid', locale: 'ro', privacyVersion: 'test-current',
    });
    await route.fulfill({ status: 202 });
  });

  await page.goto('/login?view=register');
  await page.getByLabel('Adresă de email').fill('synthetic@example.invalid');
  await page.getByRole('checkbox', { name: 'Am luat la cunoștință nota de informare.' }).check();
  await page.getByRole('button', { name: 'Trimite emailul de verificare' }).click();
  await expect(page.getByText('Verifică mesajele primite pentru a continua înregistrarea.')).toBeVisible();
});

test('a delayed privacy response keeps the typed email and requires versioned acknowledgement', async ({page}) => {
  await page.route('/api/identity/profile', (route) => route.fulfill({status:401}));
  let release!: () => void;
  const permission = new Promise<void>((resolve) => { release = resolve; });
  await page.route('/api/privacy/policy', async (route) => {
    await permission;
    await route.fulfill({json:{version:'test-current',notice:'Informare de probă',minors:'Informare pentru minori'}});
  });
  await page.goto('/login?view=register');
  const email = page.getByLabel('Adresă de email');
  const acknowledgement = page.getByRole('checkbox');
  await email.fill('synthetic@example.invalid');
  await expect(acknowledgement).toBeDisabled();
  release();
  await expect(acknowledgement).toBeEnabled();
  await expect(email).toHaveValue('synthetic@example.invalid');
  await expect(acknowledgement).not.toBeChecked();
});

test('a used activation link gives a useful message without rendering a password form', async ({ page }) => {
  await page.route('/api/identity/profile', (route) => route.fulfill({ status: 401 }));
  await page.route('/api/identity/csrf', (route) => route.fulfill({ json: { token: 'browser-test-proof' } }));
  await page.route('/api/identity/link/status', (route) => route.fulfill({ json: { status: 'used' } }));
  await page.goto('/identity/staff/activate#token=synthetic-link');
  await expect(page.getByText('Linkul a fost deja folosit.')).toBeVisible();
  await expect(page.locator('input[name=password]')).toHaveCount(0);
  expect(new URL(page.url()).hash).toBe('');
});

test('login offers password visibility and opt-in session persistence', async ({ page }) => {
  await page.route('/api/identity/profile', (route) => route.fulfill({ status: 401 }));
  await page.route('/api/media/platform', (route) => route.fulfill({ json: { image: null } }));
  await page.goto('/login');
  await expect(page.getByRole('checkbox', { name: 'Ține-mă minte' })).not.toBeChecked();
  const password = page.getByLabel('Parolă', { exact: true });
  await expect(password).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Afișează parola' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Ascunde parola' }).click();
  await expect(password).toHaveAttribute('type', 'password');
});

test('authenticated people leave login while an expired reset link stays on its own route', async ({ page }) => {
  await page.route('/api/identity/profile', (route) => route.fulfill({ json: { role: 'VOLUNTEER', approved: false } }));
  await page.route('/api/events/catalog', (route) => route.fulfill({ json: [] }));
  await page.route('/api/messaging/updates', (route) => route.fulfill({ status: 204 }));
  await page.goto('/login?view=login');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText(/Contul așteaptă aprobarea/)).toBeVisible();
  await page.route('/api/identity/csrf', (route) => route.fulfill({ json: { token: 'browser-test-proof' } }));
  await page.route('/api/identity/link/status', (route) => route.fulfill({ json: { status: 'expired' } }));
  await page.goto('/identity/password/reset#token=synthetic-link');
  await expect(page.getByText('Linkul a expirat.')).toBeVisible();
  await expect(page.locator('input[name=password]')).toHaveCount(0);
});

test('applying a valid activation password requires the same confirmation', async ({ page }) => {
  await page.route('/api/identity/profile', (route) => route.fulfill({ status: 401 }));
  await page.route('/api/identity/csrf', (route) => route.fulfill({ json: { token: 'browser-test-proof' } }));
  await page.route('/api/identity/link/status', (route) => route.fulfill({ json: { status: 'valid' } }));
  let submissions = 0;
  await page.route('/api/identity/staff/activate', (route) => {
    submissions++;
    return route.fulfill({ status: 204 });
  });
  await page.goto('/identity/staff/activate#token=synthetic-link');
  await page.getByLabel('Parolă nouă', { exact: true }).fill('SinteticA1');
  await page.getByLabel('Confirmă parola', { exact: true }).fill('SinteticB2');
  await page.getByRole('button', { name: 'Confirmă', exact: true }).click();
  await expect(page.getByText('Parolele nu coincid.')).toBeVisible();
  expect(submissions).toBe(0);
  await page.getByLabel('Confirmă parola', { exact: true }).fill('SinteticA1');
  await page.getByRole('button', { name: 'Confirmă', exact: true }).click();
  await expect(page.getByText('Operațiunea a fost confirmată.')).toBeVisible();
  expect(submissions).toBe(1);
});

test('both availability times use the same keyboard-free 24-hour controls in a narrow viewport', async ({page}) => {
  await page.setViewportSize({width:320,height:720});
  await page.route('/api/identity/profile', (route) => route.fulfill({ json: {
    id:'test', role:'VOLUNTEER', approved:true, firstName:'Test', lastName:'Sintetic', email:'test@example.invalid',
  } }));
  await page.route('/api/eligibility/availability', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({json:{weekly:[],exceptions:[]}});
    expect(route.request().postDataJSON().weekly).toEqual([{weekday:1,intervals:[{startMinute:1090,endMinute:1440}]}]);
    return route.fulfill({status:204});
  });
  await page.route('/api/identity/csrf', (route) => route.fulfill({json:{token:'test-proof'}}));
  await page.goto('/profil');
  await page.getByText('Luni · 0').click();
  await page.getByRole('button', {name:'Adaugă interval'}).click();
  const start = page.getByRole('group', {name:'De la', exact:true});
  const end = page.getByRole('group', {name:'Până la', exact:true});
  await start.getByLabel('Oră').selectOption('18');
  await start.getByLabel('Minute').selectOption('10');
  await end.getByLabel('Oră').selectOption('24');
  await expect(end.getByLabel('Minute')).toHaveValue('00');
  const save = page.waitForResponse((response) =>
    response.request().method() === 'PUT' && response.url().endsWith('/eligibility/availability'));
  await page.getByRole('button', {name:'Salvează disponibilitatea'}).click();
  expect((await save).status()).toBe(204);
});
