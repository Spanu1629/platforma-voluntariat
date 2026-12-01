import { expect, test, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';

test.skip(process.env.FRONTEND_REAL_API !== '1', 'Run frontend/test/run-e2e.sh for isolated PostgreSQL fixtures.');

const eventTitle = 'Eveniment sintetic de integrare';

async function login(page: Page, name: string) {
  const password = process.env.FRONTEND_TEST_PASSWORD;
  if (!password) throw new Error('Missing disposable test account setup.');
  await page.goto('/login');
  await page.getByLabel('Adresă de email').fill(name + '@example.invalid');
  await page.getByLabel('Parolă', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Intră în cont' }).click();
  await expect(page.getByRole('link', { name: 'Profil', exact: true })).toBeVisible();
}

test('anonymous registration sends the published privacy version to the real backend', async ({ page }) => {
  await page.goto('/login?view=register');
  await page.getByLabel('Adresă de email').fill('signup-' + randomBytes(8).toString('hex') + '@example.invalid');
  await page.getByRole('checkbox').check();
  const completion = page.waitForResponse((response) => response.url().endsWith('/api/identity/register'));
  await page.getByRole('button', {name:'Trimite emailul de verificare'}).click();
  expect((await completion).status()).toBe(202);
  await expect(page.getByText('Verifică mesajele primite pentru a continua înregistrarea.')).toBeVisible();
});

test('volunteer and coordinator complete a placement and exchange a message against PostgreSQL', async ({ page, browser }) => {
  await login(page, 'volunteer');
  const cookie = (await page.context().cookies()).find(({name}) => name === '__Host-voluntrack-session');
  expect(cookie?.secure).toBe(true);
  expect(cookie?.httpOnly).toBe(true);
  await page.getByRole('link', {name:'Vezi detalii despre ' + eventTitle}).click();
  await page.getByRole('button', {name:'Solicită participarea'}).click();
  await expect(page.getByText('Solicitarea a fost trimisă.')).toBeVisible();
  const staff = await browser.newContext({ignoreHTTPSErrors:true, baseURL: 'https://localhost:3443'});
  try {
    const other = await staff.newPage();
    await login(other, 'coordinator');
    const event = other.getByRole('listitem').filter({hasText: eventTitle});
    await event.getByRole('link', {name:'Vezi detalii'}).click();
    await other.getByRole('link', {name:'Solicitări și repartizări'}).click();
    await other.getByRole('listitem').filter({hasText:'Test volunteer'}).getByRole('button', {name:'Vezi detalii'}).click();
    await other.getByRole('button', {name:'Propune repartizarea'}).click();
    await expect(other.getByText('Repartizare propusă.', {exact:true})).toBeVisible();
    await page.getByRole('link', {name:'Programul meu', exact:true}).click();
    await page.getByRole('button', {name:'Acceptă repartizarea'}).click();
    await expect(page.getByText('Confirmat', {exact:true})).toBeVisible();
    await page.getByRole('link', {name:'Mesaje', exact:true}).click();
    await page.getByRole('button', {name:'Deschide conversația'}).click();
    await page.getByRole('textbox', {name:'Mesaj'}).fill('Mesaj sintetic de integrare');
    await page.getByRole('button', {name:'Trimite mesajul'}).click();
    await expect(page.getByText('Mesaj sintetic de integrare')).toBeVisible();
    await other.getByRole('link', {name:'Mesaje', exact:true}).click();
    await other.getByRole('link', {name:new RegExp(eventTitle)}).click();
    await expect(other.getByText('Mesaj sintetic de integrare')).toBeVisible();
    await expect(page.getByText('Văzut', {exact:true})).toBeVisible();
  } finally {
    await staff.close();
  }
});

test('approval updates a second session and its notifications without a page reload', async ({ page, browser }) => {
  await login(page, 'unapproved');
  const pending = page.getByText('Contul așteaptă aprobarea.', {exact: false});
  await expect(pending).toBeVisible();
  await page.getByRole('link', {name:'Vezi detalii despre ' + eventTitle}).click();
  await expect(page.getByRole('button', {name:'Solicită participarea'})).toHaveCount(0);
  await page.goto('/mesaje?view=notificari');
  await expect(page.getByText('Nu ai notificări.')).toBeVisible();
  const staff = await browser.newContext({ignoreHTTPSErrors:true, baseURL:'https://localhost:3443'});
  try {
    const other = await staff.newPage();
    await login(other, 'administrator');
    await other.goto('/utilizatori');
    const account = other.getByRole('listitem').filter({hasText:'unapproved@example.invalid', has:other.getByRole('button', {name:'Aprobă contul'})});
    await account.getByRole('button', {name:'Aprobă contul'}).click();
    await expect(account).toHaveCount(0);
    await expect(pending).toHaveCount(0);
    await expect(page.getByRole('link', {name:/^Contul tău VolunTrack a fost aprobat/})).toBeVisible();
  } finally {
    await staff.close();
  }
});

test('administrator reads aggregated statistics with a real role-scoped session', async ({ page }) => {
  await login(page, 'administrator');
  await page.getByRole('link', {name:'Administrare', exact:true}).click();
  await page.getByRole('button', {name:'Statistici'}).click();
  await page.getByLabel('De la', {exact:true}).fill('2026-01-01');
  await page.getByLabel('Până la', {exact:true}).fill('2026-01-31');
  const received = page.waitForResponse((response) => response.url().includes('/api/reporting/summary?'));
  await page.getByRole('button', {name:'Afișează statistici'}).click();
  expect((await received).status()).toBe(200);
  await expect(page.getByText('Voluntari activi', {exact:true})).toBeVisible();
});


test('scanner decodes a signed QR from camera frames and the coordinator confirms the recorded arrival', async ({ page, browser }) => {
  const staff = await browser.newContext({ignoreHTTPSErrors: true, baseURL: 'https://localhost:3443'});
  try {
    const other = await staff.newPage();
    await login(other, 'coordinator');
    const plans = await other.request.get('/api/planning/events');
    const selected = (await plans.json() as {id:string;title:string}[]).find((row) => row.title === 'Prezență sintetică de integrare')!;
    expect(selected).toBeDefined();
    const plan = await (await other.request.get('/api/planning/events/' + selected.id)).json() as {shifts:{id:string}[]};
    await other.goto('/prezenta?event=' + selected.id);
    await expect(other.getByRole('img', {name:'Cod QR pentru scanarea prezenței'})).toBeVisible();
    await login(page,'scanner');
    expect((await page.request.get('/api/attendance/events/' + selected.id + '/live')).status()).toBe(403);
    await page.getByRole('link', {name:'Programul meu',exact:true}).click();
    await page.getByRole('button', {name:'Scanează codul QR'}).click();

    // The browser receives video frames from a virtual camera, derived from the current server-signed QR.
    const qr = await other.request.get('/api/attendance/events/' + selected.id + '/shifts/' + plan.shifts[0].id + '/qr');
    expect(qr.ok()).toBe(true);
    const {code} = await qr.json() as {code:string};
    const image = await QRCode.toDataURL(code, {width:320});
    await page.evaluate((image) => {
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable:true, value:async () => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 320;
        const graphic = new Image();
        graphic.src = image;
        await graphic.decode();
        const context = canvas.getContext('2d')!;
        const stream = canvas.captureStream(8);
        const render = () => {
          if (!stream.active) return;
          context.drawImage(graphic,0,0,320,320);
          requestAnimationFrame(render);
        };
        render();
        return stream;
      }});
    }, image);

    await page.getByRole('button', {name:'Pornește camera'}).click();
    await expect(page.getByText('Cod QR scanat',{exact:true})).toBeVisible();
    await page.getByRole('button', {name:'Înregistrează scanarea'}).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await other.getByRole('button', {name:'Verifică prezența',exact:true}).click();
    await other.getByRole('button', {name:'Salvează decizia'}).click();
    await expect(other.getByText('Prezența a fost actualizată.',{exact:true})).toBeVisible();
    await expect(page.getByText('Prezență la locație confirmată', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Începe pauza' }).click();
    await expect(page.getByText('În pauză', { exact: true })).toBeVisible();
    await expect(other.getByText('În pauză', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Încheie pauza' }).click();
    await expect(page.getByText('Prezent', { exact: true })).toBeVisible();
    const [sheet] = await (await page.request.get('/api/attendance/schedule')).json() as {placementId:string}[];
    const proof = await (await page.request.get('/api/identity/csrf')).json() as {token:string};
    const checkout = await (await other.request.get('/api/attendance/events/' + selected.id + '/shifts/' + plan.shifts[0].id + '/qr')).json() as {code:string};
    const departure = await page.request.post('/api/attendance/placements/' + sheet.placementId + '/actions', {
      headers: { Origin: new URL(page.url()).origin, 'X-CSRF-Token': proof.token },
      data: { action: 'CHECK_OUT', code: checkout.code, operationId: crypto.randomUUID() },
    });
    expect(departure.ok()).toBe(true);
    await expect(other.getByText('Plecare înregistrată', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText('Plecare înregistrată', { exact: true })).toBeVisible();
    await expect(page.getByText('Prezență la locație confirmată', { exact: true })).toBeVisible();
  } finally {
    await staff.close();
  }
});

test('an editorial image requires publication before anonymous access', async ({page, browser}) => {
  await login(page, 'administrator');
  await page.getByRole('link', {name:'Administrare',exact:true}).click();
  await page.getByRole('button', {name:'Imaginea platformei',exact:true}).click();
  await page.getByLabel('Fișier imagine (maximum 10 MiB)').setInputFiles(fileURLToPath(
    new URL('../../docs/design/mocks/DS-003-assets/community-hero.webp', import.meta.url),
  ));
  const uploaded = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().endsWith('/api/media/admin/platform'));
  await page.getByRole('button', {name:'Încarcă imaginea'}).click();
  const draft = await uploaded;
  expect(draft.status()).toBe(201);
  await expect(page.getByText('Imagine încărcată ca ciornă.')).toBeVisible();
  const list = await page.request.get('/api/media/admin/platform');
  expect(list.ok()).toBe(true);
  const {items} = await list.json() as {items:{id:string;state:string}[]};
  const id = items.find((item) => item.state === 'DRAFT')!.id;
  const publicPage = await browser.newContext({ignoreHTTPSErrors:true,baseURL:'https://localhost:3443'});
  try {
    expect((await publicPage.request.get('/api/media/assets/' + id)).status()).toBe(404);
    await page.getByRole('button', {name:'Publică',exact:true}).click();
    await page.getByLabel('Text alternativ').fill('Ilustrație sintetică de verificare');
    await page.getByRole('checkbox').check();
    await page.getByRole('button', {name:'Confirmă',exact:true}).click();
    await expect(page.getByText('Imagine actualizată.')).toBeVisible();
    expect((await publicPage.request.get('/api/media/assets/' + id)).status()).toBe(200);
    const globe = await publicPage.newPage();
    await globe.goto('/');
    await expect(globe.getByRole('img', {name:'Ilustrație sintetică de verificare'})).toBeVisible();
  } finally {
    await publicPage.close();
  }
});
