const { randomUUID } = require('node:crypto');
const { integration, observeTransactionQueries } = require('./eligibility-fixtures');
const { ParticipationJobs } = require('../dist/participation/participation-jobs');
const { ParticipationService } = require('../dist/participation/participation.service');
const { PrismaService } = require('../dist/prisma.service');
const store = require('../dist/participation/participation-store');

jest.setTimeout(30000);
const reviewSubjects = new Set();
const adminAccounts = new Set();

// All integration suites share the synthetic database, and Jest can run them in a different order.
afterAll(async () => {
  if (!fixtures.db) return;
  await fixtures.app?.get(ParticipationJobs).onModuleDestroy();
  await fixtures.db.eligibilityReview.deleteMany({ where: { subjectId: { in: [...reviewSubjects] } } });
  const accountIds = [...adminAccounts];
  await fixtures.db.identitySession.deleteMany({ where: { accountId: { in: accountIds } } });
  await fixtures.db.identityAccount.deleteMany({ where: { id: { in: accountIds } } });
});

const fixtures = integration();
const start = new Date();
start.setUTCDate(start.getUTCDate() + 10);
start.setUTCHours(8, 0, 0, 0);
const at = (minutes) => new Date(+start + minutes * 60_000);
const path = (placement) => `/attendance/placements/${placement.id}`;
let now;

beforeEach(() => {
  now = at(-60);
  jest.spyOn(store, 'nowInDatabase').mockImplementation(async () => now);
});
afterEach(() => jest.restoreAllMocks());

const request = (actor, url, method, body) => fixtures.request(url, { actor, method, body });
const json = (actor, url, method, body, status) => fixtures.json(url, { actor, method, body }, status);
const docs = (event, volunteer) => `/attendance/events/${event.id}/volunteers/${volunteer.id}/documents`;
const qr = (event, shift) => `/attendance/events/${event.id}/shifts/${shift.id}/qr`;
const tick = () => fixtures.app.get(ParticipationJobs).tick();

async function setup({
  onsite = false, duration = 120, confirmDocuments = true, second = false,
  base = start, plannedBreakMinutes = 30, existingVolunteer, coordinatorId, volunteerId,
  birthDate = new Date('1995-01-01'), adequateForMinors = false,
} = {}) {
  const fromStart = (minutes) => new Date(+base + minutes * 60_000);
  const coordinator = await fixtures.account('COORDINATOR', { id: coordinatorId });
  const event = await fixtures.db.planningEvent.create({ data: {
    organizationId: 'voluntrack', title: 'Prezență sintetică', description: 'Test', publishedAt: new Date(),
  } });
  await fixtures.db.planningCoordinator.create({ data: { eventId: event.id, accountId: coordinator.id } });
  const location = await fixtures.db.planningLocation.create({ data: { eventId: event.id, name: 'Loc sintetic' } });
  const shift = await fixtures.db.planningShift.create({ data: {
    eventId: event.id, locationId: location.id, startsAt: base, endsAt: fromStart(duration),
  } });
  reviewSubjects.add(shift.id);
  if (duration >= 240) await fixtures.db.planningBreak.create({ data: {
    shiftId: shift.id, startsAt: fromStart(90), endsAt: fromStart(90 + plannedBreakMinutes),
  } });
  const position = await fixtures.db.planningPosition.create({ data: {
    shiftId: shift.id, roleId: 'ticket-checking', capacity: second ? 2 : 1,
    ...(adequateForMinors && { adequacyConfirmedAt: new Date(), adequacyConfirmedBy: coordinator.id }),
  } });
  const participants = [];
  for (let index = 0; index < (second ? 2 : 1); index++) {
    const volunteer = existingVolunteer ?? await fixtures.account('VOLUNTEER', { id: volunteerId, approvedAt: new Date() });
    reviewSubjects.add(volunteer.id);
    if (!existingVolunteer) {
      const data = { accountId: volunteer.id };
      await fixtures.db.identityProfile.create({ data: { ...data, birthDate } });
      await fixtures.db.volunteerAvailability.create({ data: {
        ...data, weekly: Array.from({ length: 7 }, (_, day) => ({
          weekday: day + 1, intervals: [{ startMinute: 0, endMinute: 1440 }],
        })), exceptions: [],
      } });
      await fixtures.db.volunteerIdentityVerification.create({ data: {
        ...data, result: 'VERIFIED', physical: true, verifiedAt: new Date(), verifierId: coordinator.id,
      } });
      await fixtures.db.trainingRecord.create({ data: {
        ...data, type: 'GENERAL', domain: 'Sintetic', trainer: 'Formator',
        completedOn: new Date('2020-01-01'), confirmedBy: coordinator.id, confirmedAt: new Date(),
      } });
    }
    const participation = await json(volunteer, `/participation/events/${event.id}/requests`, 'POST', undefined, 201);
    const proposal = await json(coordinator, `/participation/requests/${participation.id}/proposals`, 'POST', { positionId: position.id }, 201);
    const placement = await json(volunteer, `/participation/placements/${proposal.id}/response`, 'PUT', { accept: true });
    expect(placement.state).toBe('CONFIRMED');
    participants.push({ volunteer, placement });
  }
  if (onsite) await json(coordinator, `/attendance/events/${event.id}/policy`, 'PUT', {
    onsiteRequired: true, checkInBeforeMinutes: 15, checkOutAfterMinutes: 30,
  });
  if (confirmDocuments) {
    for (const { volunteer } of participants) {
      await json(coordinator, docs(event, volunteer), 'PUT', {
        confirmed: true, contractNumber: 'TEST-1', contractDate: '2026-01-01', minorChecksConfirmed: false,
      });
    }
  }
  return { coordinator, event, shift, ...participants[0], participants };
}

async function codeFor({ coordinator, event, shift }) {
  return (await json(coordinator, qr(event, shift))).code;
}

const command = (action, code) => ({ operationId: randomUUID(), action, ...(code ? { code } : {}) });
const scan = ({ volunteer, placement }, body) => request(volunteer, path(placement) + '/actions', 'POST', body);
const read = ({ volunteer, placement }) => json(volunteer, path(placement));

test('a shared signed code rotates and only assigned staff and eligible documented volunteers can use it', async () => {
  const data = await setup({ confirmDocuments: false, second: true });
  const { coordinator, event, shift, placement, volunteer } = data;
  const unrelated = await fixtures.account('COORDINATOR');
  const outsider = await fixtures.account('VOLUNTEER', { organizationId: 'other' });
  now = at(-15);
  const first = await codeFor(data);
  expect((await request(unrelated, qr(event, shift))).status).toBe(404);
  expect((await request(outsider, path(placement))).status).toBe(404);
  expect((await scan(data, command('CHECK_IN', first))).status).toBe(409);
  expect((await fixtures.request(path(placement) + '/actions', {
    actor: volunteer, method: 'POST', csrf: false, body: command('CHECK_IN', first),
  })).status).toBe(403);
  for (const actor of data.participants) {
    await json(coordinator, docs(event, actor.volunteer), 'PUT', {
      confirmed: true, contractNumber: 'TEST-2', contractDate: '2026-01-01', minorChecksConfirmed: false,
    });
  }
  now = at(-14);
  const current = await codeFor(data);
  expect(current).not.toBe(first);
  expect((await scan(data, command('CHECK_IN', first))).status).toBe(409);
  expect((await scan(data, command('CHECK_IN', current + 'x'))).status).toBe(409);
  const requestBody = command('CHECK_IN', current);
  const { result, transactions } = await observeTransactionQueries(() => Promise.all([
    scan(data, requestBody), scan(data, requestBody), scan(data.participants[1], command('CHECK_IN', current)),
  ]));
  expect(result.map(({ status }) => status)).toEqual([200, 200, 200]);
  expect(transactions.some(({ queries }) => queries > 5)).toBe(true);
  expect(transactions.every(({ overlaps }) => overlaps === 0)).toBe(true);
  const [firstReply, concurrentReply] = await Promise.all(result.slice(0, 2).map((reply) => reply.json()));
  expect(concurrentReply).toEqual(firstReply);
  now = at(-13);
  expect(await (await scan(data, requestBody)).json()).toEqual(firstReply);
  expect((await scan(data, { ...requestBody, action: 'CHECK_OUT' })).status).toBe(409);
  expect((await read(data)).intervals).toHaveLength(1);
});

test('a minor with verified identity cannot check in until staff confirm the physical participation documents', async () => {
  const birthDate = new Date(start);
  birthDate.setUTCFullYear(birthDate.getUTCFullYear() - 17);
  const data = await setup({ birthDate, adequateForMinors: true });
  now = at(0);
  expect((await scan(data, command('CHECK_IN', await codeFor(data)))).status).toBe(409);
  await json(data.coordinator, docs(data.event, data.volunteer), 'PUT', {
    confirmed: true, contractNumber: 'TEST-MINOR', contractDate: '2026-01-01', minorChecksConfirmed: true,
  });
  expect((await scan(data, command('CHECK_IN', await codeFor(data)))).status).toBe(200);
});

test('on-site rejection allows a new scan, confirmation preserves the scan time, and checkout closes an open pause', async () => {
  const data = await setup({ onsite: true, duration: 300 });
  const { coordinator, placement } = data;
  now = at(-10);
  const first = await (await scan(data, command('CHECK_IN', await codeFor(data)))).json();
  expect((await read(data)).intervals[0].status).toBe('PENDING');
  now = at(-5);
  expect((await scan(data, command('CHECK_OUT', await codeFor(data)))).status).toBe(200);
  expect((await scan(data, command('CHECK_IN', await codeFor(data)))).status).toBe(409);
  await json(coordinator, path(placement) + `/intervals/${first.intervalId}/confirmation`, 'PUT', {
    confirmed: false, reason: 'Voluntarul nu a fost identificat la locație.',
  });
  now = at(0);
  const second = await (await scan(data, command('CHECK_IN', await codeFor(data)))).json();
  now = at(3);
  await json(coordinator, path(placement) + `/intervals/${second.intervalId}/confirmation`, 'PUT', { confirmed: true });
  expect((await read(data)).intervals[1]).toMatchObject({ status: 'VALIDATED', startsAt: at(0).toISOString() });
  now = at(270);
  expect((await scan(data, command('BREAK_START'))).status).toBe(200);
  now = at(310);
  expect((await scan(data, command('CHECK_OUT', await codeFor(data)))).status).toBe(200);
  expect((await read(data)).intervals[1].breaks[0].endsAt).toBe(at(310).toISOString());
  now = at(331);
  await tick();
  expect(await read(data)).toMatchObject({ state: 'VALIDATED', validatedMilliseconds: 270 * 60_000 });
});

test('eligibility loss only permits closure and an audited review', async () => {
  const data = await setup();
  now = at(0);
  expect((await scan(data, command('CHECK_IN', await codeFor(data)))).status).toBe(200);
  await fixtures.db.volunteerIdentityVerification.update({
    where: { accountId: data.volunteer.id }, data: { invalidatedAt: at(10) },
  });
  now = at(15);
  expect((await scan(data, command('BREAK_START'))).status).toBe(409);
  expect((await scan(data, command('CHECK_OUT', await codeFor(data)))).status).toBe(200);
  expect(await read(data)).toMatchObject({ state: 'REVIEW', validatedMilliseconds: null });
  expect((await read(data)).intervals[0].endsAt).toBe(at(15).toISOString());
  expect((await scan(data, command('CHECK_IN', await codeFor(data)))).status).toBe(409);
});

test('pre-start cancellation rejects further scans but preserves the open interval for review', async () => {
  const data = await setup();
  const { coordinator, event, shift } = data;
  now = at(-12);
  const code = await codeFor(data);
  expect((await scan(data, command('CHECK_IN', code))).status).toBe(200);
  expect((await request(coordinator, `/participation/events/${event.id}/shifts/${shift.id}/cancel`, 'POST', {
    reason: 'Locație indisponibilă',
  })).status).toBe(204);
  expect((await scan(data, command('CHECK_OUT', code))).status).toBe(409);
  const sheet = await read(data);
  expect(sheet).toMatchObject({ state: 'REVIEW', validatedMilliseconds: null });
  expect(sheet.intervals[0]).toMatchObject({ startsAt: at(-12).toISOString(), endsAt: null });
});

test('persistent jobs mark a no-show once and leave missing exits for correction with the scan history unchanged', async () => {
  const missing = await setup();
  const present = await setup();
  now = at(0);
  expect((await scan(present, command('CHECK_IN', await codeFor(present)))).status).toBe(200);
  const worker = new ParticipationJobs(fixtures.app.get(PrismaService), fixtures.app.get(ParticipationService));
  now = at(120);
  await Promise.all([worker.tick(), tick()]);
  expect(await read(missing)).toMatchObject({ state: 'NO_SHOW', validatedMilliseconds: null });
  expect(await read(present)).toMatchObject({ state: 'OPEN' });
  now = at(151);
  await Promise.all([worker.tick(), tick()]);
  const sheet = await read(present);
  expect(sheet).toMatchObject({ state: 'REVIEW', validatedMilliseconds: null });
  const correction = await json(present.coordinator, path(present.placement) + '/correction', 'PUT', {
    reason: 'Ora plecării verificată cu registrul de la locație.',
    intervals: [{ startsAt: at(0).toISOString(), endsAt: at(60).toISOString(), breaks: [] }],
  });
  expect(correction).toMatchObject({ state: 'VALIDATED', validatedMilliseconds: 60 * 60_000 });
  expect(correction.intervals).toEqual(sheet.intervals);
  expect(correction.revisions).toHaveLength(1);
  expect((await json(missing.volunteer, '/participation/notifications')).every(({ kind }) => !kind.startsWith('ATTENDANCE_'))).toBe(true);
});

test('replacing a contract clears the former contract cutoff and respects an existing legal hold', async () => {
  const data = await setup();
  const { coordinator, event, volunteer } = data;
  const admin = await fixtures.account('ADMIN');
  adminAccounts.add(admin.id);
  const contract = `/privacy/events/${event.id}/volunteers/${volunteer.id}/contract-retention`;
  const evaluated = now.toISOString().slice(0, 10);
  await json(coordinator, contract, 'PUT', { endedOn: evaluated });
  const body = { confirmed: true, contractNumber: 'TEST-NEW', contractDate: '2026-02-01', minorChecksConfirmed: false };
  await json(coordinator, docs(event, volunteer), 'PUT', body);
  const where = { eventId_accountId: { eventId: event.id, accountId: volunteer.id } };
  expect((await fixtures.db.attendanceDocument.findUniqueOrThrow({ where })).contractEndedOn).toBeNull();
  await json(admin, contract, 'PUT', { endedOn: evaluated, hold: { retainThrough: evaluated, reference: 'SINT-17' } });
  expect((await request(coordinator, docs(event, volunteer), 'PUT', { ...body, contractNumber: 'TEST-THIRD' })).status).toBe(409);
  await json(coordinator, docs(event, volunteer), 'PUT', { confirmed: false, minorChecksConfirmed: false });
  expect(await fixtures.db.attendanceDocument.findUniqueOrThrow({ where })).toMatchObject({
    confirmed: false, contractNumber: 'TEST-NEW', retentionReference: 'SINT-17',
  });
  now = new Date(+now + 86_400_000);
  await json(coordinator, docs(event, volunteer), 'PUT', { ...body, contractNumber: 'TEST-THIRD' });
  expect(await fixtures.db.attendanceDocument.findUniqueOrThrow({ where })).toMatchObject({
    contractNumber: 'TEST-THIRD', contractEndedOn: null, retainThrough: null, retentionReference: null,
  });
});

test('a replacement cannot hide attendance already due for erasure', async () => {
  const data = await setup();
  const { coordinator, event, volunteer } = data;
  const where = { eventId_accountId: { eventId: event.id, accountId: volunteer.id } };
  await fixtures.db.attendanceDocument.update({ where, data: {
    contractDate: new Date('2019-02-01'), contractEndedOn: new Date('2020-02-01'),
    retainThrough: new Date('2025-01-02'), retentionReference: 'SINT-EXPIRED',
  } });
  const path = docs(event, volunteer);
  const replacement = { confirmed: true, contractNumber: 'REPLACEMENT', contractDate: '2026-01-01', minorChecksConfirmed: false };
  expect((await request(coordinator, path, 'PUT', replacement)).status).toBe(409);
  expect((await fixtures.db.attendanceDocument.findUniqueOrThrow({ where })).contractEndedOn).toEqual(new Date('2020-02-01'));
  const { PrivacyRetention } = require('../dist/privacy/privacy-retention');
  await fixtures.app.get(PrivacyRetention).tick();
  await json(coordinator, path, 'PUT', replacement);
  expect((await fixtures.db.attendanceDocument.findUniqueOrThrow({ where })).contractNumber).toBe('REPLACEMENT');
});

test('an invalidation during active attendance is recorded before documents are restored', async () => {
  const data = await setup();
  const { coordinator, event, volunteer } = data;
  const documentPath = docs(event, volunteer);
  expect((await request(volunteer, documentPath)).status).toBe(403);
  expect(await json(coordinator, documentPath)).toMatchObject({ verifiedBy: coordinator.id, confirmed: true });
  now = at(0);
  expect((await scan(data, command('CHECK_IN', await codeFor(data)))).status).toBe(200);
  now = at(1);
  await json(coordinator, documentPath, 'PUT', { confirmed: false, minorChecksConfirmed: false });
  expect(await read(data)).toMatchObject({ state: 'REVIEW', issues: ['ELIGIBILITY_LOST'] });
  await json(coordinator, documentPath, 'PUT', {
    confirmed: true, contractNumber: 'TEST-3', contractDate: '2026-01-01', minorChecksConfirmed: false,
  });
  now = at(40);
  expect((await scan(data, command('CHECK_OUT', await codeFor(data)))).status).toBe(200);
  now = at(151);
  await tick();
  expect(await read(data)).toMatchObject({ state: 'REVIEW', validatedMilliseconds: null, issues: ['ELIGIBILITY_LOST'] });
});

test('an eligibility change is recorded while the shift is in progress', async () => {
  const data = await setup();
  now = at(0);
  expect((await scan(data, command('CHECK_IN', await codeFor(data)))).status).toBe(200);
  now = at(1);
  await json(data.volunteer, '/eligibility/availability', 'PUT', { weekly: [], exceptions: [] });
  expect(await read(data)).toMatchObject({ state: 'REVIEW', issues: ['ELIGIBILITY_LOST'] });
});

test('a code for another shift fails and revoking the assignment removes coordinator access immediately', async () => {
  const data = await setup({ onsite: true });
  const another = await setup();
  now = at(-10);
  expect((await scan(data, command('CHECK_IN', await codeFor(another)))).status).toBe(409);
  const result = await (await scan(data, command('CHECK_IN', await codeFor(data)))).json();
  const admin = await fixtures.account('ADMIN');
  adminAccounts.add(admin.id);
  const { coordinator, event, shift, placement } = data;
  expect((await request(admin, `/planning/events/${event.id}/coordinators/${coordinator.id}`, 'DELETE')).status).toBe(204);
  expect((await request(coordinator, qr(event, shift))).status).toBe(404);
  expect((await request(coordinator, path(placement))).status).toBe(404);
  expect((await request(coordinator, path(placement) + `/intervals/${result.intervalId}/confirmation`, 'PUT',
    { confirmed: true })).status).toBe(404);
  expect((await read(data)).intervals[0].status).toBe('PENDING');
});

test('a job that fails after writing effects is still due and a restarted worker applies it once', async () => {
  const data = await setup();
  const worker = fixtures.app.get(ParticipationJobs);
  await worker.onModuleDestroy();
  const attendanceStore = require('../dist/attendance/attendance-store');
  const realRun = attendanceStore.runAttendanceJob;
  const fail = jest.spyOn(attendanceStore, 'runAttendanceJob').mockImplementation(async (tx, id) => {
    await realRun(tx, id);
    if (id === data.placement.id) throw new Error('Simulated worker interruption');
  });
  now = at(120);
  await worker.tick();
  expect((await read(data)).state).toBeNull();
  expect(await fixtures.db.participationJob.findUnique({ where: {
    kind_targetId: { kind: 'ATTENDANCE', targetId: data.placement.id },
  } })).not.toBeNull();
  fail.mockRestore();
  const restarted = new ParticipationJobs(fixtures.app.get(PrismaService), fixtures.app.get(ParticipationService));
  const { transactions } = await observeTransactionQueries(() => Promise.all([restarted.tick(), worker.tick()]));
  expect(transactions.some(({ queries }) => queries > 5)).toBe(true);
  expect(transactions.every(({ overlaps }) => overlaps === 0)).toBe(true);
  expect((await read(data)).state).toBe('NO_SHOW');
  expect(await fixtures.db.participationNotice.count({ where: {
    accountId: data.volunteer.id, subjectId: data.placement.id, kind: 'ATTENDANCE_NO_SHOW',
  } })).toBe(1);
});

test('a moved assignment uses its own eligibility and preserves the previous interval', async () => {
  const data = await setup();
  const { coordinator, placement, shift, volunteer } = data;
  const newPosition = await fixtures.db.planningPosition.create({
    data: { shiftId: shift.id, roleId: 'materials-distribution', capacity: 1 },
  });
  const proposal = await json(coordinator, `/participation/requests/${placement.requestId}/proposals`, 'POST', {
    positionId: newPosition.id, replacesId: placement.id,
  }, 201);
  now = at(-10);
  const code = await codeFor(data);
  expect((await scan(data, command('CHECK_IN', code))).status).toBe(200);
  const moved = await json(volunteer, `/participation/placements/${proposal.id}/response`, 'PUT', { accept: true });
  expect(moved.state).toBe('CONFIRMED');
  expect((await scan(data, command('CHECK_OUT', code))).status).toBe(409);
  expect((await read(data)).issues).toEqual(['PLACEMENT_ENDED']);
  expect((await scan({ ...data, placement: moved }, command('CHECK_IN', code))).status).toBe(200);
});

test('the daily cap uses actual credited time across events even when both planned shifts fit', async () => {
  const first = await setup({ duration: 300, plannedBreakMinutes: 60 });
  const next = await setup({ base: at(330), duration: 300, plannedBreakMinutes: 60, existingVolunteer: first.volunteer });
  for (const [offset, data] of [[0, first], [330, next]]) {
    now = at(offset);
    expect((await scan(data, command('CHECK_IN', await codeFor(data)))).status).toBe(200);
    now = at(offset + 90);
    expect((await scan(data, command('BREAK_START'))).status).toBe(200);
    now = at(offset + 120);
    expect((await scan(data, command('BREAK_END'))).status).toBe(200);
    now = at(offset + 300);
    expect((await scan(data, command('CHECK_OUT', await codeFor(data)))).status).toBe(200);
    now = at(offset + 331);
    await tick();
  }
  expect(await read(first)).toMatchObject({ state: 'VALIDATED', validatedMilliseconds: 270 * 60_000 });
  expect(await read(next)).toMatchObject({ state: 'REVIEW', validatedMilliseconds: null, issues: ['DAILY_HOURS_EXCEEDED'] });
});

test('attendance streams a committed hint without QR data and without extending session inactivity', async () => {
  const data = await setup();
  const { coordinator, event, placement } = data;
  now = at(0);
  const code = await codeFor(data);
  const lastSeenAt = new Date(Date.now() - 60000);
  await fixtures.db.identitySession.updateMany({ where: { accountId: coordinator.id }, data: { lastSeenAt } });
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]);
  const response = await fixtures.request('/attendance/updates', { actor: coordinator, signal });
  try {
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body.getReader();
    const decode = new TextDecoder();
    let events = '';
    const readUntil = async (marker) => {
      while (!events.includes(marker)) {
        const { done, value } = await reader.read();
        if (done) throw new Error('Attendance stream closed before delivering the event.');
        events += decode.decode(value, { stream: true });
      }
    };
    await readUntil('event: ready');
    expect((await scan(data, command('CHECK_IN', code))).status).toBe(200);
    await readUntil(placement.id);
    expect(events).toContain('ATTENDANCE_CHANGED');
    expect(events).not.toContain(code);
    expect(events).not.toContain('TEST-1');
    const session = await fixtures.db.identitySession.findFirst({ where: { accountId: coordinator.id } });
    expect(session.lastSeenAt).toEqual(lastSeenAt);
    const { result, transactions } = await observeTransactionQueries(() => json(coordinator, `/attendance/events/${event.id}`));
    expect(transactions.every(({ overlaps }) => overlaps === 0)).toBe(true);
    expect(result.placements).toEqual([expect.objectContaining({ placementId: placement.id, state: 'OPEN' })]);
    expect(await json(coordinator, path(placement))).toMatchObject({ state: 'OPEN' });
    expect(await json(coordinator, `/planning/events/${event.id}`)).not.toHaveProperty('onsiteRequired');
  } finally {
    controller.abort();
  }
});

test('an unconfirmed replacement does not prevent attendance on the retained placement', async () => {
  const data = await setup({ second: true });
  const { coordinator, shift, participants: [source, occupant] } = data;
  const alternate = await fixtures.db.planningPosition.create({
    data: { shiftId: shift.id, roleId: 'materials-distribution', capacity: 1 },
  });
  const move = async ({ volunteer, placement }) => {
    const proposal = await json(coordinator, `/participation/requests/${placement.requestId}/proposals`, 'POST', {
      positionId: alternate.id, replacesId: placement.id,
    }, 201);
    return json(volunteer, `/participation/placements/${proposal.id}/response`, 'PUT', { accept: true });
  };
  const occupied = await move(occupant);
  expect(occupied.state).toBe('CONFIRMED');
  expect((await move(source)).state).toBe('QUEUED');
  now = at(-10);
  expect((await scan(source, command('CHECK_IN', await codeFor(data)))).status).toBe(200);
  expect((await request(coordinator, `/participation/placements/${occupied.id}/withdraw`, 'PUT', {
    reason: 'Loc eliberat',
  })).status).toBe(204);
  await tick();
  expect((await json(source.volunteer, '/participation/me')).flatMap(({ placements }) => placements)
    .some(({ state }) => state === 'OFFERED')).toBe(true);
  now = at(1);
  expect((await scan(source, command('CHECK_OUT', await codeFor(data)))).status).toBe(200);
});

const correctionBody = (from, to) => ({
  reason: 'Intervalul verificat la locație.',
  intervals: [{ startsAt: from.toISOString(), endsAt: to.toISOString(), breaks: [] }],
});

test('an open invalidated visit can still use the checkout grace and only then be corrected', async () => {
  const data = await setup();
  now = at(0);
  expect((await scan(data, command('CHECK_IN', await codeFor(data)))).status).toBe(200);
  now = at(1);
  await json(data.coordinator, docs(data.event, data.volunteer), 'PUT', { confirmed: false, minorChecksConfirmed: false });
  now = at(121);
  const url = path(data.placement) + '/correction';
  expect((await request(data.coordinator, url, 'PUT', correctionBody(at(0), at(30)))).status).toBe(409);
  expect((await scan(data, command('CHECK_OUT', await codeFor(data)))).status).toBe(200);
  now = at(151);
  expect(await json(data.coordinator, url, 'PUT', correctionBody(at(0), at(30))))
    .toMatchObject({ state: 'VALIDATED', validatedMilliseconds: 30 * 60_000 });
});

test('a no-show without verified participation prerequisites cannot be turned into credited hours', async () => {
  const data = await setup({ confirmDocuments: false });
  now = at(151);
  await tick();
  expect((await read(data)).state).toBe('NO_SHOW');
  expect((await request(data.coordinator, path(data.placement) + '/correction', 'PUT',
    correctionBody(at(0), at(60)))).status).toBe(409);
  expect((await read(data)).validatedMilliseconds).toBeNull();
});

test('availability restored before the next worker tick still leaves an affected visit for review', async () => {
  const data = await setup();
  await fixtures.app.get(ParticipationJobs).onModuleDestroy();
  now = at(0);
  expect((await scan(data, command('CHECK_IN', await codeFor(data)))).status).toBe(200);
  const url = '/eligibility/availability';
  const current = await json(data.volunteer, url);
  now = at(5);
  await json(data.volunteer, url, 'PUT', { weekly: [], exceptions: [] });
  now = at(6);
  await json(data.volunteer, url, 'PUT', current);
  await tick();
  expect(await read(data)).toMatchObject({ state: 'REVIEW', issues: ['ELIGIBILITY_LOST'] });
});

test('withdrawal followed by replanning preserves the original window for timesheet corrections', async () => {
  const data = await setup();
  const { coordinator, placement, shift, event } = data;
  now = at(0);
  expect((await scan(data, command('CHECK_IN', await codeFor(data)))).status).toBe(200);
  now = at(45);
  expect((await request(coordinator, `/participation/placements/${placement.id}/withdraw`, 'PUT', {
    reason: 'Reorganizare',
  })).status).toBe(204);
  await json(coordinator, `/planning/events/${event.id}/shifts/${shift.id}`, 'PATCH', {
    startsAt: at(1440).toISOString(), endsAt: at(1560).toISOString(),
  });
  now = at(151);
  expect(await json(coordinator, path(placement) + '/correction', 'PUT', correctionBody(at(0), at(45))))
    .toMatchObject({ state: 'VALIDATED', validatedMilliseconds: 45 * 60_000 });
});

test('a coordinator does not learn the no-show threshold from unassigned events', async () => {
  const data = await setup();
  const earlier = [-1440, -2880, -4320];
  for (const offset of earlier) {
    now = at(offset - 60);
    await setup({ base: at(offset), existingVolunteer: data.volunteer });
    now = at(offset + 120);
    await tick();
  }
  now = at(0);
  const mine = await json(data.volunteer, '/attendance/me');
  expect(mine.find(({ placementId }) => placementId === data.placement.id).repeatedNoShow).toBe(true);
  const staff = await json(data.coordinator, `/attendance/events/${data.event.id}`);
  expect(staff.placements).toEqual([expect.objectContaining({ placementId: data.placement.id, repeatedNoShow: false })]);
});

test('training writes acquire the volunteer first when its UUID sorts before the coordinator', async () => {
  const data = await setup({
    volunteerId: randomUUID().replace(/^.{8}/, '00000000'),
    coordinatorId: randomUUID().replace(/^.{8}/, 'ffffffff'),
  });
  const { coordinator, volunteer, event } = data;
  await fixtures.db.trainingPermission.create({ data: { accountId: coordinator.id } });
  const record = await fixtures.db.trainingRecord.findFirstOrThrow({ where: { accountId: volunteer.id } });
  now = at(0);
  expect((await scan(data, command('CHECK_IN', await codeFor(data)))).status).toBe(200);
  // While the ordered training lock waits on the volunteer, the coordinator must still be available.
  const { Client } = require('pg');
  const query = Client.prototype.query;
  let notify;
  const attempted = new Promise((resolve) => { notify = resolve; });
  const spy = jest.spyOn(Client.prototype, 'query').mockImplementation(function (config, ...args) {
    const result = query.call(this, config, ...args);
    if (config?.text?.includes('ORDER BY id FOR UPDATE') && config.values?.includes(volunteer.id)) notify();
    return result;
  });
  let write;
  try {
    await fixtures.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "IdentityAccount" WHERE id = ${volunteer.id}::uuid FOR UPDATE`;
      write = request(coordinator, `/eligibility/volunteers/${volunteer.id}/trainings/${record.id}/cancel`,
        'PUT', { reason: 'Instruire anulată la verificare.' });
      const signal = AbortSignal.timeout(2500);
      await Promise.race([attempted, new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))]);
      const read = await fixtures.request(`/attendance/events/${event.id}`, { actor: coordinator, signal });
      expect(read.status).toBe(200);
      await read.json();
    });
    expect((await write).status).toBe(204);
    expect(await read(data)).toMatchObject({ state: 'REVIEW', issues: ['ELIGIBILITY_LOST'] });
  } finally {
    spy.mockRestore();
    await write?.catch(() => undefined);
  }
});

test.each([false, true])('an on-site visit must be validated before a correction can credit time (rejected %s)', async (rejected) => {
  const data = await setup({ onsite: true });
  now = at(0);
  const first = await (await scan(data, command('CHECK_IN', await codeFor(data)))).json();
  now = at(90);
  expect((await scan(data, command('CHECK_OUT', await codeFor(data)))).status).toBe(200);
  const confirmPath = path(data.placement) + `/intervals/${first.intervalId}/confirmation`;
  if (rejected) await json(data.coordinator, confirmPath, 'PUT', { confirmed: false, reason: 'Prezență neconfirmată' });
  now = at(151);
  await tick();
  expect((await request(data.coordinator, path(data.placement) + '/correction', 'PUT',
    correctionBody(at(0), at(60)))).status).toBe(409);
  expect((await read(data)).validatedMilliseconds).toBeNull();
  if (!rejected) {
    expect(await json(data.coordinator, confirmPath, 'PUT', { confirmed: true }))
      .toMatchObject({ state: 'VALIDATED', validatedMilliseconds: 90 * 60_000 });
  }
});

test('a recorded early scan cannot create hours for the canceled shift', async () => {
  const data = await setup();
  await fixtures.app.get(ParticipationJobs).onModuleDestroy();
  now = at(-10);
  expect((await scan(data, command('CHECK_IN', await codeFor(data)))).status).toBe(200);
  const { coordinator, event, shift, placement } = data;
  now = at(-5);
  // Bulk cancellation can finish after the turn starts, but its decision was pre-start.
  store.nowInDatabase.mockResolvedValueOnce(at(-5)).mockResolvedValueOnce(at(5));
  expect((await request(coordinator, `/participation/events/${event.id}/shifts/${shift.id}/cancel`, 'POST',
    { reason: 'Locație indisponibilă' })).status).toBe(204);
  now = at(151);
  expect((await request(coordinator, path(placement) + '/correction', 'PUT', correctionBody(at(0), at(2)))).status).toBe(409);
  expect((await read(data)).intervals).toHaveLength(1);
});
