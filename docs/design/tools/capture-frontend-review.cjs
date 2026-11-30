/* NODE_PATH must include playwright@1.65.1 and axe-core. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');
const axe = require('axe-core');

const root = path.resolve(__dirname, '..');
const loginOnly = process.argv.includes('--login');
const output = path.join(root, 'screens/review', loginOnly ? 'frontend-login' : 'frontend');
const contentTypes = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2',
};
const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost');
  const resolved = path.resolve(root, '.' + url.pathname);
  if (!resolved.startsWith(root + path.sep)) {
    response.writeHead(404).end();
    return;
  }
  try {
    const body = await fs.readFile(resolved);
    response.writeHead(200, { 'Content-Type': contentTypes[path.extname(resolved)] ?? 'application/octet-stream' }).end(body);
  } catch {
    response.writeHead(404).end();
  }
});

const newMock = '/mocks/review/frontend/';
const approved = '/mocks/approved/';
const matrix = [
  { id: 'DS-001', title: 'Acces', file: newMock + 'DS-001.html', state: 'înregistrare', slug: 'inregistrare' },
  { id: 'DS-001', title: 'Acces', file: newMock + 'DS-001.html', view: 'policy', state: 'informare', slug: 'informare' },
  { id: 'DS-007', title: 'Mesaje', file: newMock + 'DS-007.html', state: 'conversații', slug: 'conversatii' },
  { id: 'DS-007', title: 'Mesaje', file: newMock + 'DS-007.html', view: 'detail', mobileOnly: true, state: 'fir deschis', slug: 'fir' },
  { id: 'DS-007', title: 'Mesaje', file: newMock + 'DS-007.html', view: 'publish', state: 'publicare anunț', slug: 'anunt' },
  { id: 'DS-010', title: 'Prezență în timp real', file: newMock + 'DS-010.html', state: 'tablou live și QR', slug: 'live' },
  { id: 'DS-010', title: 'Prezență în timp real', file: newMock + 'DS-010.html', state: 'confirmare la locație', slug: 'confirmare',
    setup: (page) => page.getByRole('button', { name: 'Verifică prezența' }).click() },
  { id: 'DS-013', title: 'Compoziție comună', file: newMock + 'compozitii.html', state: 'listă și detaliu', slug: 'lista' },
  { id: 'DS-013', title: 'Compoziție comună', file: newMock + 'compozitii.html', view: 'states', state: 'stări comune', slug: 'stari',
    setup: async (page) => {
      await page.keyboard.press('Tab');
      await page.locator('#state-secondary').focus();
      await page.locator('#state-primary').hover();
    } },
  { id: 'DS-003', title: 'Evenimente disponibile', file: approved + 'DS-003.html', delta: true, state: 'filtre și disponibilitate', slug: 'filtre' },
  { id: 'DS-004', title: 'Detalii eveniment', file: approved + 'DS-004.html', delta: true, state: 'solicitare și locuri', slug: 'solicitare' },
  { id: 'DS-005', title: 'Programul meu', file: approved + 'DS-005.html', scenario: 'scan', delta: true, state: 'scanare cu camera', slug: 'camera',
    setup: (page) => page.getByRole('button', { name: /Scanează codul QR/ }).click() },
];
const widths = [
  { mode: 'mobil', size: { width: 320, height: 720 } },
  { mode: 'desktop', size: { width: 1440, height: 900 } },
];

async function render(browser, origin, entry, theme, { mode, size }) {
  const context = await browser.newContext({ viewport: size, locale: 'ro-RO', timezoneId: 'Europe/Bucharest',
    deviceScaleFactor: 1, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('response', (response) => {
    if (response.status() >= 400 && response.url().startsWith(origin)) errors.push(String(response.status()) + ' ' + response.url());
  });
  try {
    const params = new URLSearchParams({ theme });
    if (entry.view) params.set('view', entry.view);
    if (entry.scenario) params.set('state', entry.scenario);
    await page.goto(origin + entry.file + '?' + params, { waitUntil: 'networkidle' });
    if (entry.delta) await page.addScriptTag({ url: origin + newMock + 'api-delta.js' });
    await entry.setup?.(page);
    const details = await page.evaluate(async () => {
      await document.fonts.ready;
      return {
        width: document.documentElement.scrollWidth,
        height: Math.max(document.documentElement.scrollHeight, innerHeight),
        theme: document.documentElement.dataset.theme,
        fonts: document.fonts.check('600 32px Fraunces') && document.fonts.check('400 16px "DM Sans"'),
      };
    });
    assert.deepEqual(errors, [], entry.id + ' page errors');
    assert.equal(details.theme, theme, entry.id + ' theme');
    assert.equal(details.width, size.width, entry.id + ' horizontal overflow');
    assert.ok(details.fonts, entry.id + ' fonts');
    const file = [entry.id, entry.slug, mode, theme].join('.') + '.png';
    await page.screenshot({ path: path.join(output, file), fullPage: true, animations: 'disabled' });
    await page.addScriptTag({ content: axe.source });
    const audit = await page.evaluate(() => axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] }));
    if (audit.violations.length) {
      throw new Error(file + ': ' + JSON.stringify(audit.violations.map(({ id, nodes }) => [id, nodes.map(({ target }) => target)])));
    }
    return {
      id: entry.id, title: entry.title, state: entry.state, mode, theme,
      viewport: size, width: details.width, height: details.height,
      file, frameName: [entry.id, entry.title, mode, theme, entry.state].join(' · '),
    };
  } finally {
    await context.close();
  }
}

async function main() {
  await fs.mkdir(output, { recursive: true });
  await new Promise((resolve, reject) => server.on('error', reject).listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch();
  try {
    const entries = [];
    const scenarios = loginOnly ? [{ ...matrix[0], view: 'login', state: 'autentificare', slug: 'login' }] : matrix;
    for (const entry of scenarios) {
      const jobs = widths.filter(({ mode }) => !entry.mobileOnly || mode === 'mobil')
        .flatMap((size) => ['light', 'dark'].map((theme) => render(browser, origin, entry, theme, size)));
      entries.push(...await Promise.all(jobs));
    }
    await fs.writeFile(path.join(output, 'manifest.json'), JSON.stringify({
      chromium: browser.version(), frames: entries,
    }, null, 2) + '\n');
    console.log(entries.length + ' screenshots, no horizontal overflow or axe WCAG A/AA violations.');
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => server.close());
