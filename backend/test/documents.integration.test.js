const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { integration, observeTransactionQueries } = require('./eligibility-fixtures');

jest.setTimeout(30000);
const administrators = [];
const volunteerIds = [];
beforeAll(async () => {
  process.env.DOCUMENTS_DEMO = 'true';
});
afterAll(async () => {
  if (fixtures.db && volunteerIds.length) {
    await fixtures.db.eligibilityReview.deleteMany({ where: { subjectId: { in: volunteerIds } } });
  }
  if (fixtures.db && administrators.length) {
    await fixtures.db.identitySession.deleteMany({ where: { accountId: { in: administrators } } });
    await fixtures.db.identityAccount.deleteMany({ where: { id: { in: administrators } } });
  }
  delete process.env.DOCUMENTS_DEMO;
});
const fixtures = integration();
const day = '2027-02-14';
const start = new Date(day + 'T08:00:00Z');
const end = new Date(day + 'T10:00:00Z');
const issue = (data) => `/documents/events/${data.event.id}/volunteers/${data.volunteer.id}/certificates`;
const issueBody = () => ({ from: day, to: day, skills: ['Comunicare și organizare'], operationId: randomUUID() });
const certificate = (id) => '/documents/certificates/' + id;
const request = (actor, path, method, body) => fixtures.request(path, { actor, method, body });
const json = (actor, path, method, body, status) => fixtures.json(path, { actor, method, body }, status);

async function setup({ award = false, admin = false } = {}) {
  const coordinator = await fixtures.account('COORDINATOR');
  const peer = await fixtures.account('COORDINATOR');
  const volunteer = await fixtures.account('VOLUNTEER', { approvedAt: new Date() });
  volunteerIds.push(volunteer.id);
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

test('only the designated coordinator records the physical outcome for the reviewed profile revision', async () => {
  const data = await setup({ admin: true });
  const path = `/documents/identity/events/${data.event.id}/requests`;
  const oldPath = `/documents/identity/events/${data.event.id}/reviews`;
  const review = await json(data.volunteer, path, 'POST', {}, 201);
  const reviewPath = `/documents/identity/requests/${review.id}`;
  expect((await request(data.volunteer, oldPath, 'POST', {})).status).toBe(404);
  expect((await request(data.volunteer, path, 'POST', { photo: 'synthetic' })).status).toBe(400);
  await json(data.administrator, reviewPath + '/assignment', 'PUT', { coordinatorId: data.coordinator.id }, 200);
  expect((await request(data.coordinator, reviewPath + '/photo')).status).toBe(404);
  const decision = { result: 'VERIFIED', profileRevision: review.profileRevision };
  expect((await request(data.peer, reviewPath + '/decision', 'PUT', decision)).status).toBe(404);
  expect((await request(data.coordinator, reviewPath + '/decision', 'PUT', { ...decision, profileRevision: 9 })).status).toBe(409);
  expect((await request(data.coordinator, reviewPath + '/decision', 'PUT', decision)).status).toBe(204);
  expect(await json(data.volunteer, '/documents/identity/me')).toMatchObject({
    result: 'VERIFIED', verifierId: data.coordinator.id, pending: null,
  });
  expect(await fixtures.db.volunteerIdentityVerification.findUnique({ where: { accountId: data.volunteer.id } }))
    .toMatchObject({ result: 'VERIFIED', physical: true });
  expect((await request(data.volunteer, '/identity/profile', 'PATCH', { phone: '+40000000000' })).status).toBe(200);
  expect(await json(data.volunteer, '/documents/identity/me')).toMatchObject({ result: 'VERIFIED' });
  expect((await request(data.volunteer, '/identity/profile', 'PATCH', { firstName: 'Actualizat' })).status).toBe(200);
  expect(await json(data.volunteer, '/documents/identity/me')).toMatchObject({ result: 'INVALIDATED' });
});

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

test('concurrent issuers in separate events share a unique counter and a revised profile stales the issue', async () => {
  const first = await setup({ award: true });
  const second = await setup({ award: true });
  const [a, b] = await Promise.all([first, second].map((data) => json(data.coordinator, issue(data), 'POST', issueBody(), 201)));
  expect(Math.abs(a.number - b.number)).toBe(1);
  await json(first.volunteer, '/identity/profile', 'PATCH', { firstName: 'Prenume sintetic' });
  expect((await request(first.coordinator, certificate(a.id) + '/pdf/certificate')).status).toBe(409);
  expect(await json(first.volunteer, '/documents/certificates/me'))
    .toEqual([expect.objectContaining({ id: a.id, status: 'STALE' })]);
});

test('a volunteer can reverify after the participation request closes when they have attendance evidence', async () => {
  const data = await setup({ award: true, admin: true });
  await fixtures.db.participationRequest.updateMany({
    where: { eventId: data.event.id, accountId: data.volunteer.id }, data: { closedAt: end },
  });
  const path = `/documents/identity/events/${data.event.id}/requests`;
  const review = await json(data.volunteer, path, 'POST', {}, 201);
  const pending = `/documents/identity/requests/${review.id}`;
  await json(data.administrator, pending + '/assignment', 'PUT', { coordinatorId: data.coordinator.id }, 200);
  expect((await request(data.coordinator, pending + '/decision', 'PUT', {
    result: 'VERIFIED', profileRevision: review.profileRevision,
  })).status).toBe(204);
});

test('a pending historical review may be moved to a current event', async () => {
  const data = await setup({ award: true, admin: true });
  await fixtures.db.participationRequest.updateMany({
    where: { eventId: data.event.id, accountId: data.volunteer.id }, data: { closedAt: end },
  });
  const old = await json(data.volunteer, `/documents/identity/events/${data.event.id}/requests`, 'POST', {}, 201);
  const event = await fixtures.db.planningEvent.create({ data: { organizationId: 'voluntrack' } });
  await fixtures.db.participationRequest.create({ data: { accountId: data.volunteer.id, eventId: event.id } });
  const next = await json(data.volunteer, `/documents/identity/events/${event.id}/requests`, 'POST', {}, 201);
  expect(next.eventId).toBe(event.id);
  expect(await fixtures.db.identityVerificationRequest.findUnique({ where: { id: old.id } })).toBeNull();
});

test('the app cannot directly write a verification, and the dedicated photo schema is gone', async () => {
  const { Client } = require('pg');
  const app = new Client({ connectionString: process.env.TEST_APP_URL });
  await app.connect();
  try {
    const { rows } = await app.query(`
      SELECT to_regclass('public."IdentityPhotoReview"') AS photo_table,
        to_regprocedure('public.finish_document_photo_cleanup(uuid, integer)') AS photo_function,
        has_table_privilege(current_user, 'public."VolunteerIdentityVerification"', 'INSERT') AS writes_results,
        has_column_privilege(current_user, 'public."VolunteerIdentityVerification"', 'result', 'UPDATE') AS changes_result
    `);
    expect(rows).toEqual([{ photo_table: null, photo_function: null, writes_results: false, changes_result: false }]);
  } finally {
    await app.end();
  }
});

test('revoked coordinators cannot certify the physical check after revocation', async () => {
  const data = await setup({ admin: true });
  const review = await json(data.volunteer, `/documents/identity/events/${data.event.id}/requests`, 'POST', {}, 201);
  const path = `/documents/identity/requests/${review.id}`;
  await json(data.administrator, path + '/assignment', 'PUT', { coordinatorId: data.coordinator.id }, 200);
  await fixtures.db.planningCoordinator.update({
    where: { eventId_accountId: { eventId: data.event.id, accountId: data.coordinator.id } }, data: { revokedAt: new Date() },
  });
  const decision = { result: 'VERIFIED', profileRevision: review.profileRevision };
  expect((await request(data.coordinator, path + '/decision', 'PUT', decision)).status).toBe(404);
  await json(data.administrator, path + '/assignment', 'PUT', { coordinatorId: data.peer.id }, 200);
  expect((await request(data.peer, path + '/decision', 'PUT', decision)).status).toBe(204);
});

test('both documents preserve validated time below one minute', async () => {
  const data = await setup({ award: true });
  await fixtures.db.attendanceTimesheet.update({ where: { placementId: data.placement.id }, data: {
    validatedMilliseconds: 30_125, creditedSpans: [[+start, +start + 30_125]],
  } });
  const record = await json(data.coordinator, issue(data), 'POST', issueBody(), 201);
  for (const kind of ['certificate', 'report']) {
    const response = await request(data.coordinator, certificate(record.id) + '/pdf/' + kind);
    expect(response.status).toBe(200);
    expect(pdfText(Buffer.from(await response.arrayBuffer()))).toContain('30,125 s');
  }
});
