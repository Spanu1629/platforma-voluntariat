import { expect, test } from '@playwright/test';

test('catalog renders availability and filters real response projections by location', async ({ page }) => {
  await page.route('/api/identity/profile', (route) => route.fulfill({ status: 401 }));
  await page.route('/api/media/platform', (route) => route.fulfill({ json: [] }));
  await page.route('/api/media/catalog**', (route) => route.fulfill({ json: [] }));
  await page.route('/api/events/catalog', (route) => route.fulfill({ json: [
    { id: 'open', title: 'Eveniment sintetic A', description: 'Descriere', available: true,
      shifts: [{ id: 'a', startsAt: '2027-02-14T11:00:00Z', endsAt: '2027-02-14T14:00:00Z', available: true, location: { id: 'a', name: 'Sibiu' }, roles: [] }] },
    { id: 'full', title: 'Eveniment sintetic B', description: 'Descriere', available: false,
      shifts: [{ id: 'b', startsAt: '2027-02-14T11:00:00Z', endsAt: '2027-02-14T14:00:00Z', available: false, location: { id: 'b', name: 'Mediaș' }, roles: [] }] },
  ] }));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Eveniment sintetic A' })).toBeVisible();
  await expect(page.getByText('Locuri disponibile', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Filtre', exact: true }).click();
  await page.getByRole('combobox', { name: 'Locație' }).selectOption({ label: 'Mediaș' });
  await expect(page.getByRole('heading', { name: 'Eveniment sintetic A' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Eveniment sintetic B' })).toBeVisible();
});

test('email link token is removed from the URL and consumed only after confirmation', async ({ page }) => {
  const posts: unknown[] = [];
  await page.route('/api/identity/profile', (route) => route.fulfill({ status: 401 }));
  await page.route('/api/identity/csrf', (route) => route.fulfill({ json: { token: 'browser-test-proof' } }));
  await page.route('/api/identity/link/status', (route) => route.fulfill({ json: { status: 'valid' } }));
  await page.route('/api/identity/email/verify', (route) => {
    posts.push(route.request().postDataJSON());
    return route.fulfill({ status: 204 });
  });
  await page.goto('/identity/email/verify#token=browser-test-token');
  await expect(page.getByRole('heading', { name: 'Confirmă adresa de email' })).toBeVisible();
  await expect(page).toHaveURL(/\/identity\/email\/verify$/);
  expect(posts).toHaveLength(0);
  await page.getByLabel('Parolă nouă').fill('Synthetic-Password-45');
  await page.getByLabel('Confirmă parola', { exact: true }).fill('Synthetic-Password-45');
  await page.getByRole('button', { name: 'Confirmă' }).click();
  await expect(page.getByText('Operațiunea a fost confirmată.')).toBeVisible();
  expect(posts).toEqual([{ token: 'browser-test-token', password: 'Synthetic-Password-45' }]);
});
