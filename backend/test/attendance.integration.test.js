const { randomUUID } = require('node:crypto');
const { integration, observeTransactionQueries } = require('./eligibility-fixtures');
const { ParticipationJobs } = require('../dist/participation/participation-jobs');
const { ParticipationService } = require('../dist/participation/participation.service');
const { PrismaService } = require('../dist/prisma.service');
const store = require('../dist/participation/participation-store');

jest.setTimeout(30000);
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

async function setup({ onsite = false, duration = 120, confirmDocuments = true, second = false } = {}) {
  const coordinator = await fixtures.account('COORDINATOR');
  const event = await fixtures.db.planningEvent.create({ data: {
    organizationId: 'voluntrack', title: 'Prezență sintetică', description: 'Test', publishedAt: new Date(),
  } });
  await fixtures.db.planningCoordinator.create({ data: { eventId: event.id, accountId: coordinator.id } });
  const location = await fixtures.db.planningLocation.create({ data: { eventId: event.id, name: 'Loc sintetic' } });
  const shift = await fixtures.db.planningShift.create({ data: {
    eventId: event.id, locationId: location.id, startsAt: start, endsAt: at(duration),
  } });
  if (duration >= 240) await fixtures.db.planningBreak.create({ data: {
    shiftId: shift.id, startsAt: at(90), endsAt: at(120),
  } });
  const position = await fixtures.db.planningPosition.create({ data: {
    shiftId: shift.id, roleId: 'ticket-checking', capacity: second ? 2 : 1,
  } });
  const participants = [];
  for (let index = 0; index < (second ? 2 : 1); index++) {
    const volunteer = await fixtures.account('VOLUNTEER', { approvedAt: new Date() });
    const data = { accountId: volunteer.id };
    await fixtures.db.identityProfile.create({ data: { ...data, birthDate: new Date('1995-01-01') } });
    await fixtures.db.volunteerAvailability.create({ data: {
      ...data, weekly: Array.from({ length: 7 }, (_, day) => ({
        weekday: day + 1, intervals: [{ startMinute: 0, endMinute: 1440 }],
      })), exceptions: [],
    } });
    await fixtures.db.volunteerIdentityVerification.create({ data: {
      ...data, result: 'VERIFIED', verifiedAt: new Date(), verifierId: coordinator.id,
    } });
    await fixtures.db.trainingRecord.create({ data: {
      ...data, type: 'GENERAL', domain: 'Sintetic', trainer: 'Formator',
      completedOn: new Date('2020-01-01'), confirmedBy: coordinator.id, confirmedAt: new Date(),
    } });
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
