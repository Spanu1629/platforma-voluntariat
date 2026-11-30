const { integration } = require('./eligibility-fixtures');

jest.setTimeout(30000);
const fixture = integration();

async function event(coordinator, data = {}) {
  const row = await fixture.db.planningEvent.create({ data: { organizationId: 'voluntrack', ...data } });
  if (coordinator) await fixture.db.planningCoordinator.create({
    data: { eventId: row.id, accountId: coordinator.id },
  });
  return row;
}

async function record(eventId, accountId, day, state, interval, credit) {
  const startsAt = new Date(day + 'T10:00:00Z');
  const endsAt = new Date(day + 'T12:00:00Z');
  const request = await fixture.db.participationRequest.findFirst({ where: { eventId, accountId } }) ??
    await fixture.db.participationRequest.create({ data: { eventId, accountId } });
  const shift = await fixture.db.planningShift.create({ data: { eventId, startsAt, endsAt } });
  const position = await fixture.db.planningPosition.create({ data: { shiftId: shift.id, roleId: 'ticket-checking', capacity: 1 } });
  const placement = await fixture.db.participationPlacement.create({
    data: { requestId: request.id, positionId: position.id, proposedBy: accountId, state: 'CONFIRMED' },
  });
  if (state) await fixture.db.attendanceTimesheet.create({ data: {
    placementId: placement.id, day, state, onsiteRequired: false,
    plannedStartsAt: startsAt, plannedEndsAt: endsAt, validatedMilliseconds: credit,
    ...(state === 'VALIDATED' && { creditedSpans: [] }),
    ...(interval && { intervals: { create: [{ startsAt, endsAt: new Date(+startsAt + 3600000), status: interval },
      ...(interval === 'VALIDATED' ? [{ startsAt: new Date(+startsAt + 3600000), endsAt, status: interval }] : [])] } }),
  } });
}

const report = (params = {}) => '/reporting/summary?' + new URLSearchParams({
  from: '2024-03-31', to: '2024-03-31', ...params,
});

test('aggregates scoped data and distinguishes validated presence from credited time and missing records', async () => {
  const admin = await fixture.account('ADMIN');
  const coordinator = await fixture.account('COORDINATOR');
  const other = await fixture.account('COORDINATOR');
  const volunteer = await fixture.account('VOLUNTEER');
  const absent = await fixture.account('VOLUNTEER');
  const presentUncredited = await fixture.account('VOLUNTEER');
  const own = await event(coordinator);
  const demo = await event(null, { demonstration: true });
  const foreign = await event(null, { organizationId: 'other' });
  const day = '2024-03-31';
  await record(own.id, volunteer.id, day, 'VALIDATED', 'VALIDATED', 1800000);
  await record(own.id, volunteer.id, day, 'VALIDATED', 'VALIDATED', 3600000);
  await record(own.id, presentUncredited.id, day, 'REVIEW', 'VALIDATED');
  await record(own.id, presentUncredited.id, day, 'VALIDATED', 'VALIDATED', 0);
  await record(own.id, absent.id, day, 'REVIEW', 'PENDING');
  await record(own.id, absent.id, day, 'NO_SHOW');
  await record(own.id, absent.id, '2024-03-01', 'NO_SHOW');
  await record(own.id, absent.id, '2024-01-02', 'NO_SHOW');
  await record(own.id, absent.id, day);
  await record(demo.id, absent.id, day, 'VALIDATED', 'VALIDATED', 1000);
  await record(foreign.id, absent.id, day, 'VALIDATED', 'VALIDATED', 1000);

  const scoped = report({ eventId: own.id });
  const response = await fixture.request(scoped, { actor: coordinator });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const numbers = {
    activeVolunteers: 2, validatedMilliseconds: 5400000, noShows: 1, repeatNoShowVolunteers: 1,
    noShowThreshold: 3, noShowLookbackDays: 90,
  };
  expect(await response.json()).toMatchObject(numbers);
  expect(await fixture.json(report(), { actor: admin })).toMatchObject(numbers);
  expect(await fixture.json(report({ demonstration: 'true' }), { actor: admin })).toMatchObject({
    activeVolunteers: 1, validatedMilliseconds: 1000, noShows: 0, repeatNoShowVolunteers: 0,
  });
  expect(await fixture.json(report({ from: '2024-04-01', to: '2024-04-01' }), { actor: admin }))
    .toMatchObject({ activeVolunteers: 0, noShows: 0, repeatNoShowVolunteers: 0 });
  expect((await fixture.request(report(), { actor: coordinator })).status).toBe(403);
  expect((await fixture.request(scoped, { actor: other })).status).toBe(404);
  expect((await fixture.request(scoped, { actor: volunteer })).status).toBe(403);
  expect((await fixture.request(report({ eventId: foreign.id }), { actor: admin })).status).toBe(404);
  expect((await fixture.request(report({ from: '2024-02-30' }), { actor: admin })).status).toBe(400);
  expect((await fixture.request(report({ eventId: demo.id }), { actor: admin })).status).toBe(404);

  await fixture.db.planningCoordinator.update({
    where: { eventId_accountId: { eventId: own.id, accountId: coordinator.id } }, data: { revokedAt: new Date() },
  });
  expect((await fixture.request(scoped, { actor: coordinator })).status).toBe(404);
  const spec = await fixture.json('/openapi.json');
  expect(spec.paths['/reporting/summary'].get.security).toContainEqual({ session: [] });
});
