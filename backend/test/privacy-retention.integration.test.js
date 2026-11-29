const { randomUUID } = require('node:crypto');
const { integration } = require('./eligibility-fixtures');

const fixtures = integration();

async function eventFor(account, coordinator, contractNumber) {
  const event = await fixtures.db.planningEvent.create({ data: {
    organizationId: 'voluntrack', title: 'Eveniment de test', description: 'Date fictive',
  } });
  await fixtures.db.planningCoordinator.create({ data: { eventId: event.id, accountId: coordinator.id } });
  await fixtures.db.attendanceDocument.create({ data: {
    eventId: event.id, accountId: account.id, contractNumber, contractDate: new Date('2020-01-02'),
    confirmed: true, minorChecksConfirmed: false, verifiedAt: new Date(), verifiedBy: coordinator.id,
  } });
  return event.id;
}

async function runRetention() {
  const { PrivacyRetention } = require('../dist/privacy/privacy-retention');
  await fixtures.app.get(PrivacyRetention).tick();
}

test('closed accounts are erased and lawful documents are preserved with independent contract deadlines', async () => {
  const account = await fixtures.account('VOLUNTEER');
  const coordinator = await fixtures.account('COORDINATOR');
  const peer = await fixtures.account('COORDINATOR');
  const oldEvent = await eventFor(account, coordinator, 'SINT-EXPIRAT');
  const currentEvent = await eventFor(account, coordinator, 'SINT-PĂSTRAT');
  const path = (eventId) => `/privacy/events/${eventId}/volunteers/${account.id}/contract-retention`;
  await fixtures.json(path(oldEvent), {
    actor: coordinator, method: 'PUT', body: { endedOn: '2020-02-01' },
  }, 200);
  expect((await fixtures.request(path(currentEvent), {
    actor: peer, method: 'PUT', body: { endedOn: '2020-02-01' },
  })).status).toBe(404);
  await fixtures.db.identityProfile.create({ data: { accountId: account.id, firstName: 'Sintetic' } });
  const { id: noticeId } = await fixtures.db.participationNotice.create({ data: {
    accountId: account.id, eventId: currentEvent, subjectId: randomUUID(), kind: 'TEST',
  } });
  expect((await fixtures.request('/identity/account', { actor: account, method: 'DELETE' })).status).toBe(204);
  await fixtures.db.$executeRaw`
    UPDATE "IdentityAccount" SET "closedAt" = CURRENT_TIMESTAMP - INTERVAL '31 days',
      "disabledAt" = CURRENT_TIMESTAMP - INTERVAL '31 days' WHERE id = ${account.id}::uuid
  `;
  const { PrivacyRetention } = require('../dist/privacy/privacy-retention');
  const { PrismaService } = require('../dist/prisma.service');
  const secondWorker = new PrivacyRetention(fixtures.app.get(PrismaService));
  await Promise.all([runRetention(), secondWorker.tick()]);
  expect(await fixtures.db.identityAccount.findUnique({ where: { id: account.id } })).toBeNull();
  expect(await fixtures.db.identityProfile.findUnique({ where: { accountId: account.id } })).toBeNull();
  expect(await fixtures.db.participationNotice.findUnique({ where: { id: noticeId } })).toBeNull();
  const archived = await fixtures.db.$queryRaw`
    SELECT "eventId", "evidence" FROM "PrivacyArchive" WHERE "eventId" IN (${oldEvent}::uuid, ${currentEvent}::uuid)
  `;
  expect(archived).toEqual([{ eventId: currentEvent, evidence: expect.objectContaining({
    contract: expect.objectContaining({ contractNumber: 'SINT-PĂSTRAT' }),
  }) }]);
  expect(JSON.stringify(archived)).not.toContain('@example.invalid');
  await fixtures.restart();
  await runRetention();
  expect(await fixtures.db.$queryRaw`SELECT count(*) FROM "PrivacyArchive" WHERE "eventId" = ${currentEvent}::uuid`)
    .toEqual([{ count: 1n }]);
});

test('retention removes only due notices and security audit rows', async () => {
  const account = await fixtures.account('VOLUNTEER');
  const eventId = randomUUID();
  const notice = (createdAt) => fixtures.db.participationNotice.create({ data: {
    accountId: account.id, eventId, subjectId: randomUUID(), kind: 'TEST', createdAt,
  } });
  const recent = await notice(new Date(Date.now() - 89 * 86_400_000));
  const expired = await notice(new Date(Date.now() - 91 * 86_400_000));
  const audit = (occurredAt) => fixtures.db.identityAudit.create({ data: {
    actorId: account.id, targetId: account.id, action: 'TEST', occurredAt,
  } });
  const recentLog = await audit(new Date(Date.now() - 363 * 86_400_000));
  const expiredLog = await audit(new Date(Date.now() - 367 * 86_400_000));
  await runRetention();
  expect(await fixtures.db.participationNotice.findUnique({ where: { id: recent.id } })).not.toBeNull();
  expect(await fixtures.db.participationNotice.findUnique({ where: { id: expired.id } })).toBeNull();
  expect(await fixtures.db.identityAudit.findUnique({ where: { id: recentLog.id } })).not.toBeNull();
  expect(await fixtures.db.identityAudit.findUnique({ where: { id: expiredLog.id } })).toBeNull();
});

test('an administrator can preserve only the evidence covered by a legal hold and release it', async () => {
  const account = await fixtures.account('VOLUNTEER');
  const coordinator = await fixtures.account('COORDINATOR');
  const admin = await fixtures.account('ADMIN');
  const eventId = await eventFor(account, coordinator, 'SINT-HOLD');
  const contract = `/privacy/events/${eventId}/volunteers/${account.id}/contract-retention`;
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + 30);
  const hold = { reference: 'SINT ART 17-3', retainThrough: date.toISOString().slice(0, 10) };
  expect((await fixtures.request(contract, {
    actor: coordinator, method: 'PUT', body: { endedOn: '2020-03-01', hold },
  })).status).toBe(400);
  await fixtures.json(contract, { actor: admin, method: 'PUT', body: { endedOn: '2020-03-01', hold } });
  expect((await fixtures.request('/identity/account', { actor: account, method: 'DELETE' })).status).toBe(204);
  await fixtures.db.$executeRaw`
    UPDATE "IdentityAccount" SET "closedAt" = CURRENT_TIMESTAMP - INTERVAL '31 days',
      "disabledAt" = CURRENT_TIMESTAMP - INTERVAL '31 days' WHERE id = ${account.id}::uuid
  `;
  await runRetention();
  const archive = `/privacy/events/${eventId}/archive`;
  const [{ id }] = await fixtures.json(archive, { actor: admin });
  expect((await fixtures.request(archive + '/' + id + '/evidence', { actor: coordinator })).status).toBe(404);
  expect(await fixtures.json(archive + '/' + id + '/evidence', { actor: admin })).toMatchObject({
    contract: { contractNumber: 'SINT-HOLD' },
  });
  const revised = await fixtures.json(archive + '/' + id + '/retention', {
    actor: admin, method: 'PUT', body: { endedOn: '2020-03-01' },
  });
  expect(revised.retainThrough).toBe(hold.retainThrough);
  await runRetention();
  expect(await fixtures.json(archive, { actor: admin })).toHaveLength(1);
  await fixtures.json(archive + '/' + id + '/retention', {
    actor: admin, method: 'PUT', body: { endedOn: '2020-03-01', hold: null },
  });
  await runRetention();
  expect(await fixtures.json(archive, { actor: admin })).toEqual([]);
});

test('the association can close an unactivated account after verifying a rights request', async () => {
  const subject = await fixtures.account('VOLUNTEER', { activatedAt: null });
  const coordinator = await fixtures.account('COORDINATOR');
  const admin = await fixtures.account('ADMIN');
  const path = `/privacy/accounts/${subject.id}/closure`;
  const body = { reference: 'SINT-GDPR-1' };
  expect((await fixtures.request(path, { actor: coordinator, method: 'PUT', body })).status).toBe(403);
  expect((await fixtures.request(path, { actor: admin, method: 'PUT', body })).status).toBe(204);
  expect((await fixtures.request(path, { actor: admin, method: 'PUT', body })).status).toBe(204);
  expect(await fixtures.db.identityAudit.count({
    where: { actorId: admin.id, targetId: subject.id, action: 'ACCOUNT_CLOSED_ON_REQUEST' },
  })).toBe(1);
});

test('the last active administrator cannot close their account', async () => {
  const admin = await fixtures.account('ADMIN', { organizationId: 'privacy-last-admin-fixture' });
  expect((await fixtures.request('/identity/account', { actor: admin, method: 'DELETE' })).status).toBe(409);
  expect((await fixtures.request('/identity/profile', { actor: admin })).status).toBe(200);
});

test('erasure preserves a review timesheet and its original attendance intervals and breaks', async () => {
  const account = await fixtures.account('VOLUNTEER');
  const coordinator = await fixtures.account('COORDINATOR');
  const eventId = await eventFor(account, coordinator, 'SINT-REVIEW');
  await fixtures.db.attendanceDocument.update({
    where: { eventId_accountId: { eventId, accountId: account.id } }, data: { confirmed: false, contractNumber: null, contractDate: null },
  });
  const from = new Date('2026-02-10T10:00:00.000Z');
  const until = new Date('2026-02-10T12:00:00.000Z');
  const location = await fixtures.db.planningLocation.create({ data: { eventId, name: 'Loc sintetic' } });
  const shift = await fixtures.db.planningShift.create({ data: { eventId, locationId: location.id, startsAt: from, endsAt: until } });
  const position = await fixtures.db.planningPosition.create({ data: { shiftId: shift.id, capacity: 1, roleId: 'ticket-checking' } });
  const registration = await fixtures.db.participationRequest.create({ data: { eventId, accountId: account.id } });
  const placement = await fixtures.db.participationPlacement.create({ data: {
    requestId: registration.id, positionId: position.id, proposedBy: coordinator.id, state: 'CONFIRMED',
  } });
  const result = await fixtures.db.attendanceTimesheet.create({ data: {
    placementId: placement.id, day: '2026-02-10', state: 'REVIEW', plannedStartsAt: from, plannedEndsAt: until,
    onsiteRequired: false, issues: ['ELIGIBILITY_LOST'],
  } });
  const interval = await fixtures.db.attendanceInterval.create({ data: {
    placementId: result.placementId, startsAt: from, endsAt: until, status: 'VALIDATED',
  } });
  await fixtures.db.attendanceBreak.create({ data: { intervalId: interval.id, startsAt: from, endsAt: new Date(+from + 1800000) } });
  expect((await fixtures.request('/identity/account', { actor: account, method: 'DELETE' })).status).toBe(204);
  await fixtures.db.$executeRaw`
    UPDATE "IdentityAccount" SET "closedAt" = CURRENT_TIMESTAMP - INTERVAL '31 days',
      "disabledAt" = CURRENT_TIMESTAMP - INTERVAL '31 days' WHERE id = ${account.id}::uuid
  `;
  await runRetention();
  const [{ evidence }] = await fixtures.db.$queryRaw`
    SELECT evidence FROM "PrivacyArchive" WHERE "eventId" = ${eventId}::uuid
  `;
  expect(evidence.contract).toMatchObject({ contractNumber: null, confirmed: false, verifiedBy: coordinator.id });
  expect(evidence.timesheets).toEqual([expect.objectContaining({ state: 'REVIEW', validatedMilliseconds: null,
    intervals: [expect.objectContaining({ status: 'VALIDATED', breaks: [expect.objectContaining({ startsAt: expect.any(String) })] })],
  })]);
});
