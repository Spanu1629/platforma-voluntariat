const sharp = require('sharp');
const { integration } = require('./eligibility-fixtures');

jest.setTimeout(30000);
const fixture = integration();
const adminRoot = '/media/admin/';
const platform = adminRoot + 'platform';
const asset = (id) => adminRoot + 'assets/' + id;
const publish = (actor, id, body) => fixture.json(asset(id) + '/publication', { actor, method: 'PUT', body });
const raw = (actor, path, buffer, csrf) => fixture.request(path, {
  actor, csrf, method: 'POST', raw: buffer, contentType: 'application/octet-stream',
});
async function upload(actor, path, buffer) {
  const response = await raw(actor, path, buffer ?? await picture());
  expect(response.status).toBe(201);
  return response.json();
}
const picture = () => sharp({ create: { width: 40, height: 20, channels: 3, background: '#153b26' } })
  .jpeg().withMetadata({ orientation: 6 }).withExif({ IFD0: { Artist: 'Synthetic test data' } }).toBuffer();

async function draft(actor) {
  return fixture.json('/planning/events', { actor, method: 'POST',
    body: { title: 'Imagini sintetice', description: 'Eveniment de test' } }, 201);
}

test('platform uploads are private drafts and public bytes have stripped metadata and corrected orientation', async () => {
  const admin = await fixture.account('ADMIN');
  const volunteer = await fixture.account('VOLUNTEER');
  const coordinator = await fixture.account('COORDINATOR');
  expect((await raw(coordinator, platform, await picture())).status).toBe(403);
  expect((await raw(admin, platform, await picture(), false)).status).toBe(403);
  expect((await raw(admin, platform, Buffer.from('not an image'))).status).toBe(400);
  const pending = await upload(admin, platform);
  expect(pending).toMatchObject({ state: 'DRAFT', kind: 'PLATFORM', width: 20, height: 40 });
  expect(await fixture.json('/media/platform')).toEqual({ image: null });
  expect((await fixture.request('/media/assets/' + pending.id)).status).toBe(404);
  expect((await fixture.request(asset(pending.id), { actor: volunteer })).status).toBe(403);
  expect((await fixture.request(asset(pending.id), { actor: admin })).status).toBe(200);
  expect((await fixture.request(asset(pending.id) + '/publication', {
    actor: admin, method: 'PUT', body: { rightsConfirmed: false },
  })).status).toBe(400);
  await publish(admin, pending.id, { rightsConfirmed: true, altText: 'Imagine de test' });
  const { image } = await fixture.json('/media/platform');
  expect(image).toEqual({ id: pending.id, width: 20, height: 40, altText: 'Imagine de test', url: '/media/assets/' + pending.id });

  await fixture.restart();
  const response = await fixture.request(image.url);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('image/webp');
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  const output = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
  expect(output).toMatchObject({ format: 'webp', width: 20, height: 40 });
  expect(output.exif).toBeUndefined();

  const replacement = await upload(admin, platform);
  await publish(admin, replacement.id, { rightsConfirmed: true });
  expect((await fixture.request(image.url)).status).toBe(404);
  const removed = await fixture.request(asset(replacement.id), { actor: admin, method: 'DELETE' });
  expect(removed.status).toBe(204);
  expect(await fixture.json('/media/platform')).toEqual({ image: null });

  const openapi = await fixture.json('/openapi.json');
  expect(openapi.paths['/media/admin/platform'].post.requestBody.content['application/octet-stream']).toBeDefined();
  expect(openapi.paths['/media/admin/assets/{id}/publication'].put.security).toContainEqual({ session: [] });
  expect(openapi.paths['/media/assets/{id}'].get.responses['200'].content['image/webp']).toBeDefined();
});

test('event images require assignment, explicit publication and a published event', async () => {
  const admin = await fixture.account('ADMIN');
  const owner = await fixture.account('COORDINATOR');
  const other = await fixture.account('COORDINATOR');
  const foreign = await fixture.account('ADMIN', { organizationId: 'foreign-media' });
  const event = await draft(owner);
  const root = adminRoot + 'events/' + event.id;
  const publicPath = '/media/events/' + event.id;
  expect((await raw(other, root + '/gallery', await picture())).status).toBe(404);
  expect((await raw(foreign, root + '/cover', await picture())).status).toBe(404);
  const gallery = await upload(owner, root + '/gallery');
  expect((await fixture.request(asset(gallery.id) + '/publication', {
    actor: owner, method: 'PUT', body: { rightsConfirmed: true },
  })).status).toBe(400);
  await publish(owner, gallery.id, { rightsConfirmed: true, altText: 'Prima fotografie' });
  const cover = await upload(admin, root + '/cover');
  await publish(admin, cover.id, { rightsConfirmed: true });
  expect((await fixture.request(publicPath)).status).toBe(404);
  expect((await fixture.request('/media/assets/' + gallery.id)).status).toBe(404);

  await fixture.db.planningEvent.update({ where: { id: event.id }, data: { publishedAt: new Date() } });
  expect(await fixture.json(publicPath)).toMatchObject({
    cover: { id: cover.id }, gallery: [{ id: gallery.id, altText: 'Prima fotografie' }],
  });
  expect(await fixture.json('/media/catalog?eventIds=' + event.id)).toEqual({
    covers: [expect.objectContaining({ eventId: event.id, image: expect.objectContaining({ id: cover.id }) })],
  });
  expect((await fixture.request('/planning/events/' + event.id + '/coordinators/' + owner.id, {
    actor: admin, method: 'DELETE',
  })).status).toBe(204);
  expect((await fixture.request(root, { actor: owner })).status).toBe(404);
  expect((await fixture.request(asset(gallery.id), { actor: owner, method: 'DELETE' })).status).toBe(404);
  await fixture.db.planningEvent.update({ where: { id: event.id }, data: { publishedAt: null } });
  expect((await fixture.request('/media/assets/' + cover.id)).status).toBe(404);
  expect(await fixture.json('/media/catalog?eventIds=' + event.id)).toEqual({ covers: [] });
});

test('concurrent drafts and published images respect collection limits', async () => {
  const owner = await fixture.account('COORDINATOR');
  const event = await draft(owner);
  const image = await picture();
  const endpoint = adminRoot + 'events/' + event.id + '/gallery';
  const results = await Promise.all(Array.from({ length: 5 }, () => raw(owner, endpoint, image)));
  expect(results.map(({ status }) => status).sort()).toEqual([201, 201, 201, 201, 409]);
  const [left, right] = await Promise.all(results.filter(({ status }) => status === 201).slice(0, 2).map((r) => r.json()));
  await fixture.db.mediaAsset.createMany({ data: Array.from({ length: 11 }, () => ({
    eventId: event.id, organizationId: 'voluntrack', kind: 'GALLERY', state: 'PUBLISHED',
    altText: 'Fotografie sintetică', bytes: 1, width: 1, height: 1, publishedAt: new Date(),
  })) });
  const statuses = await Promise.all([left.id, right.id].map((id) => fixture.request(asset(id) + '/publication', {
    actor: owner, method: 'PUT', body: { rightsConfirmed: true, altText: 'Fotografie' },
  })));
  expect(statuses.map(({ status }) => status).sort()).toEqual([200, 409]);
});

test('failed upload attempts are limited and oversized images are rejected', async () => {
  const actor = await fixture.account('ADMIN');
  expect((await raw(actor, platform, Buffer.alloc(10 * 1024 * 1024 + 1))).status).toBe(413);
  const large = await sharp({ create: { width: 5000, height: 5000, channels: 3, background: '#000000' } }).jpeg().toBuffer();
  expect((await raw(actor, platform, large)).status).toBe(400);
  for (let attempt = 0; attempt < 8; attempt++) {
    expect((await raw(actor, platform, Buffer.from('invalid'))).status).toBe(400);
  }
  expect((await raw(actor, platform, await picture())).status).toBe(429);
});

test('inaccessible objects from an ambiguous write and expired drafts are deleted after restart', async () => {
  const owner = await fixture.account('COORDINATOR');
  const event = await draft(owner);
  const endpoint = adminRoot + 'events/' + event.id + '/cover';
  const ready = await upload(owner, endpoint);
  const { MediaStorage } = require('../dist/media/media-storage');
  const { MediaCleanup } = require('../dist/media/media-cleanup');
  const storage = fixture.app.get(MediaStorage);
  const put = storage.put.bind(storage);
  const ambiguous = jest.spyOn(storage, 'put').mockImplementationOnce(async (...arguments_) => {
    await put(...arguments_);
    throw new Error('Synthetic ambiguous result');
  });
  try {
    expect((await raw(owner, endpoint, await picture())).status).toBe(503);
  } finally {
    ambiguous.mockRestore();
  }
  const failed = await fixture.db.mediaAsset.findFirstOrThrow({ where: { eventId: event.id, state: 'DELETING' } });
  expect((await fixture.request('/media/assets/' + failed.id)).status).toBe(404);
  await fixture.db.mediaAsset.updateMany({
    where: { id: { in: [ready.id, failed.id] } }, data: { cleanupAt: new Date(0) },
  });
  await fixture.restart();
  const retry = fixture.app.get(MediaStorage);
  const remove = retry.remove.bind(retry);
  const failOnce = jest.spyOn(retry, 'remove').mockImplementation(async (id) => {
    if (id === failed.id) throw new Error('Synthetic delete failure');
    return remove(id);
  });
  try {
    await fixture.app.get(MediaCleanup).tick();
    expect(await fixture.db.mediaAsset.findUnique({ where: { id: ready.id } })).toBeNull();
    expect(await fixture.db.mediaAsset.findUnique({ where: { id: failed.id } })).toMatchObject({ state: 'DELETING' });
  } finally {
    failOnce.mockRestore();
  }
  await fixture.db.mediaAsset.update({ where: { id: failed.id }, data: { cleanupAt: new Date(0) } });
  await fixture.app.get(MediaCleanup).tick();
  expect(await fixture.db.mediaAsset.findUnique({ where: { id: failed.id } })).toBeNull();
  await expect(retry.get(failed.id)).rejects.toThrow();
});

test('gallery order follows publication even when two publication timestamps coincide', async () => {
  const owner = await fixture.account('COORDINATOR');
  const event = await draft(owner);
  const endpoint = adminRoot + 'events/' + event.id + '/gallery';
  const first = await upload(owner, endpoint);
  const second = await upload(owner, endpoint);
  const images = [first, second].sort((a, b) => b.id.localeCompare(a.id));
  const clock = require('../dist/participation/participation-store');
  const frozen = jest.spyOn(clock, 'nowInDatabase').mockResolvedValue(new Date());
  try {
    for (const image of images) await publish(owner, image.id, { rightsConfirmed: true, altText: 'Fotografie sintetică' });
  } finally {
    frozen.mockRestore();
  }
  await fixture.db.planningEvent.update({ where: { id: event.id }, data: { publishedAt: new Date() } });
  expect((await fixture.json('/media/events/' + event.id)).gallery.map(({ id }) => id)).toEqual(images.map(({ id }) => id));
});

test('withdrawals are journaled for replay and pending deletion still consumes the organization quota', async () => {
  const owner = await fixture.account('COORDINATOR');
  const admin = await fixture.account('ADMIN');
  const event = await draft(owner);
  const ready = await upload(owner, adminRoot + 'events/' + event.id + '/cover');
  await publish(owner, ready.id, { rightsConfirmed: true });
  expect((await fixture.request(asset(ready.id), { actor: owner, method: 'DELETE' })).status).toBe(204);
  const erased = await fixture.db.privacyErasure.findFirstOrThrow({ where: { scope: 'MEDIA', subjectId: ready.id } });
  await fixture.db.mediaAsset.update({ where: { id: ready.id },
    data: { state: 'PUBLISHED', cleanupAt: null, publishedAt: new Date() } });
  await fixture.db.$executeRaw`
    SELECT public.privacy_replay_erasure('MEDIA', ${erased.subjectId}::uuid, ${event.id}::uuid, ${erased.erasedAt})
  `;
  expect(await fixture.db.mediaAsset.findUnique({ where: { id: ready.id } })).toBeNull();

  const another = await draft(owner);
  try {
    await fixture.db.mediaAsset.createMany({ data: Array.from({ length: 1024 }, () => ({
      eventId: another.id, organizationId: 'voluntrack', kind: 'GALLERY', state: 'DELETING',
      width: 2048, height: 2048, bytes: 2 * 1024 * 1024, cleanupAt: new Date(),
    })) });
    expect(await fixture.json(adminRoot + 'usage', { actor: admin })).toMatchObject({
      warning: true, maxBytes: 2 * 1024 ** 3,
    });
    expect((await raw(owner, adminRoot + 'events/' + event.id + '/gallery', await picture())).status).toBe(409);
  } finally {
    await fixture.db.mediaAsset.deleteMany({ where: { eventId: another.id } });
  }
});
