const { randomBytes, randomUUID } = require('node:crypto');
const { mkdtemp, readdir, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const { integration, observeTransactionQueries } = require('./eligibility-fixtures');

jest.setTimeout(30000);
let photoDir;
const administrators = [];
beforeAll(async () => {
  photoDir = await mkdtemp(join(tmpdir(), 'voluntrack-synthetic-photos-'));
  process.env.DOCUMENTS_DEMO = 'true';
  process.env.DOCUMENTS_PHOTO_DIR = photoDir;
  process.env.DOCUMENTS_PHOTO_KEY = randomBytes(32).toString('hex');
});
afterAll(async () => {
  if (fixtures.db && administrators.length) {
    await fixtures.db.identitySession.deleteMany({ where: { accountId: { in: administrators } } });
    await fixtures.db.identityAccount.deleteMany({ where: { id: { in: administrators } } });
  }
  if (photoDir) await rm(photoDir, { recursive: true, force: true });
  delete process.env.DOCUMENTS_DEMO;
  delete process.env.DOCUMENTS_PHOTO_DIR;
  delete process.env.DOCUMENTS_PHOTO_KEY;
});
const fixtures = integration();
const day = '2027-02-14';
const start = new Date(day + 'T08:00:00Z');
const end = new Date(day + 'T10:00:00Z');
const jpeg = async () => require('sharp')({ create: { width: 12, height: 8, channels: 3, background: 'white' } }).jpeg().toBuffer();
const review = (id) => '/documents/identity/reviews/' + id;
const certificate = (id) => '/documents/certificates/' + id;
const request = (actor, path, method, body) => fixtures.request(path, { actor, method, body });
const json = (actor, path, method, body, status) => fixtures.json(path, { actor, method, body }, status);

async function setup({ award = false, admin = false } = {}) {
  const coordinator = await fixtures.account('COORDINATOR');
  const peer = await fixtures.account('COORDINATOR');
  const volunteer = await fixtures.account('VOLUNTEER', { approvedAt: new Date() });
  const administrator = admin ? await fixtures.account('ADMIN') : null;
  if (administrator) administrators.push(administrator.id);
  await fixtures.db.identityProfile.create({ data: {
    accountId: volunteer.id, firstName: 'Ștefan', lastName: 'Țest', birthDate: new Date('1995-01-01'),
  } });
  const event = await fixtures.db.planningEvent.create({ data: {
    organizationId: 'voluntrack', title: 'Eveniment sintetic', description: 'Test', publishedAt: new Date(),
  } });
  await fixtures.db.planningCoordinator.createMany({ data: [coordinator, peer].map((actor) => ({
    accountId: actor.id, eventId: event.id,
  })) });
  const participation = await fixtures.db.participationRequest.create({ data: { accountId: volunteer.id, eventId: event.id } });
  const result = { coordinator, peer, volunteer, administrator, event };
  if (!award) return result;
  const location = await fixtures.db.planningLocation.create({ data: { eventId: event.id, name: 'Loc sintetic' } });
  const shift = await fixtures.db.planningShift.create({ data: { eventId: event.id, locationId: location.id, startsAt: start, endsAt: end } });
  const position = await fixtures.db.planningPosition.create({ data: {
    shiftId: shift.id, roleId: 'ticket-checking', capacity: 1, tasks: 'Verifică biletele.',
  } });
  const placement = await fixtures.db.participationPlacement.create({ data: {
    requestId: participation.id, positionId: position.id, proposedBy: coordinator.id, state: 'CONFIRMED',
  } });
  await fixtures.db.attendanceDocument.create({ data: {
    eventId: event.id, accountId: volunteer.id, confirmed: true, contractNumber: 'SINT-43',
    contractDate: new Date(day), minorChecksConfirmed: false, verifiedAt: start, verifiedBy: coordinator.id,
  } });
  await fixtures.db.attendanceTimesheet.create({ data: {
    placementId: placement.id, state: 'VALIDATED', day, plannedStartsAt: start, plannedEndsAt: end,
    onsiteRequired: false, validatedMilliseconds: 7200000, creditedSpans: [[+start, +end]],
  } });
  return { ...result, placement };
}

async function upload(data, raw, contentType = 'image/jpeg') {
  return fixtures.request(`/documents/identity/events/${data.event.id}/reviews`,
    { actor: data.volunteer, method: 'POST', raw: raw ?? await jpeg(), contentType });
}

async function assign(data, id) {
  return json(data.administrator, review(id) + '/assignment', 'PUT', { coordinatorId: data.coordinator.id });
}

test('only the designated coordinator reads an image, and approval publishes the constrained verified result after deletion', async () => {
  expect((await request(undefined, '/documents/identity/me')).status).toBe(401);
  const data = await setup({ admin: true });
  const response = await upload(data);
  expect(response.status).toBe(201);
  const { id } = await response.json();
  expect((await upload(data)).status).toBe(409);
  expect((await request(data.coordinator, review(id) + '/photo')).status).toBe(404);
  await assign(data, id);
  for (const actor of [data.volunteer, data.peer, data.administrator]) {
    expect((await request(actor, review(id) + '/photo')).status).toBe(404);
  }
  const image = await request(data.coordinator, review(id) + '/photo');
  expect(image.status).toBe(200);
  expect(image.headers.get('cache-control')).toBe('no-store');
  expect(image.headers.get('content-type')).toContain('image/jpeg');
  expect(Buffer.from(await image.arrayBuffer()).subarray(0, 2)).toEqual(Buffer.from([255,216]));
  expect((await request(data.peer, review(id) + '/decision', 'PUT', { result: 'VERIFIED' })).status).toBe(404);
  expect((await request(data.coordinator, review(id) + '/decision', 'PUT', { result: 'VERIFIED' })).status).toBe(202);
  expect((await request(data.coordinator, review(id) + '/photo')).status).toBe(404);
  const { IdentityPhotoWorker } = require('../dist/documents/identity-photo-worker');
  await fixtures.app.get(IdentityPhotoWorker).tick();
  expect(await json(data.volunteer, '/documents/identity/me')).toMatchObject({ result: 'VERIFIED', pending: null });
  expect(await fixtures.db.volunteerIdentityVerification.findUnique({ where: { accountId: data.volunteer.id } }))
    .toMatchObject({ result: 'VERIFIED', verifierId: data.coordinator.id });
  expect(await readdir(photoDir)).not.toContain(id);
});

test('photo limits and profile mutation invalidate the pending review while contact edits preserve it', async () => {
  expect((await request(undefined, '/documents/identity/me')).status).toBe(401);
  const data = await setup({ admin: true });
  expect((await upload(data, Buffer.from('not an image'))).status).toBe(400);
  const tooWide = await require('sharp')({ create: { width: 4100, height: 4100, channels: 3, background: 'white' } }).jpeg().toBuffer();
  expect((await upload(data, tooWide)).status).toBe(400);
  expect((await upload(data, Buffer.alloc(5 * 1024 * 1024 + 1))).status).toBe(413);
  const { id } = await (await upload(data)).json();
  await assign(data, id);
  await json(data.volunteer, '/identity/profile', 'PATCH', { phone: '0700000000' });
  expect((await request(data.coordinator, review(id) + '/photo')).status).toBe(200);
  await json(data.volunteer, '/identity/profile', 'PATCH', { firstName: 'Alt nume sintetic' });
  expect((await request(data.coordinator, review(id) + '/photo')).status).toBe(404);
  expect((await request(data.coordinator, review(id) + '/decision', 'PUT', { result: 'VERIFIED' })).status).toBe(404);
});

const issue = (data, body) => `/documents/events/${data.event.id}/volunteers/${data.volunteer.id}/certificates`;
const issueBody = () => ({ from: day, to: day, skills: ['Comunicare și organizare'], operationId: randomUUID() });
function pdfText(pdf) {
  const result = spawnSync('pdftotext', ['-', '-'], { input: pdf, encoding: 'utf8' });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(0);
  return result.stdout.replace(/\s+/g, ' ');
}

test('issuance snapshots validated time, both demo PDFs open privately, and corrected sources require a new number', async () => {
  const data = await setup({ award: true, admin: true });
  const body = issueBody();
  const { result, transactions } = await observeTransactionQueries(async () =>
    Promise.all([json(data.coordinator, issue(data), 'POST', body, 201), json(data.coordinator, issue(data), 'POST', body, 201)]));
  expect(result[0]).toEqual(result[1]);
  expect(transactions.every(({ overlaps }) => overlaps === 0)).toBe(true);
  const issued = result[0];
  expect(issued).toMatchObject({ series: 'DEMO', status: 'ISSUED', validatedMilliseconds: 7200000 });
  const status = await json(data.volunteer, '/documents/certificates/me');
  expect(status).toEqual([expect.objectContaining({ id: issued.id })]);
  for (const kind of ['certificate', 'report']) {
    const url = certificate(issued.id) + '/pdf/' + kind;
    expect((await request(data.volunteer, url)).status).toBe(404);
    const download = await request(data.peer, url);
    expect(download.status).toBe(200);
    expect(download.headers.get('cache-control')).toBe('no-store');
    const text = pdfText(Buffer.from(await download.arrayBuffer()));
    expect(text).toContain('DEMONSTRAȚIE — nu atestă activitate de voluntariat');
    expect(text).toContain('Ștefan Țest');
    if (kind === 'report') expect(text).toContain('Comunicare și organizare');
  }
  await fixtures.db.attendanceRevision.create({ data: {
    placementId: data.placement.id, actorId: data.coordinator.id, reason: 'Corecție sintetică',
    occurredAt: new Date(), intervals: [], validatedMilliseconds: 7200000, issues: [],
  } });
  const download = certificate(issued.id) + '/pdf/certificate';
  expect((await request(data.coordinator, download)).status).toBe(409);
  await json(data.coordinator, certificate(issued.id) + '/cancellation', 'PUT', { reason: 'Pontaj corectat.' });
  const next = await json(data.administrator, certificate(issued.id) + '/reissue', 'POST',
    { operationId: randomUUID(), skills: body.skills }, 201);
  expect(next).toMatchObject({ replacesId: issued.id, series: issued.series, validatedMilliseconds: 7200000 });
  expect(next.number).toBeGreaterThan(issued.number);
  expect((await request(data.coordinator, download)).status).toBe(409);
});

test('certificate writes reject unauthorized issuers, review timesheets and requests for official output', async () => {
  const data = await setup({ award: true });
  const other = await fixtures.account('COORDINATOR', { organizationId: 'other' });
  expect((await request(other, issue(data), 'POST', issueBody())).status).toBe(404);
  expect((await request(data.coordinator, issue(data), 'POST', { ...issueBody(), official: true })).status).toBe(400);
  await fixtures.db.attendanceTimesheet.update({ where: { placementId: data.placement.id }, data: {
    state: 'REVIEW', validatedMilliseconds: null, creditedSpans: require('../dist/generated/prisma/client').Prisma.DbNull,
  } });
  expect((await request(data.coordinator, issue(data), 'POST', issueBody())).status).toBe(409);
});
