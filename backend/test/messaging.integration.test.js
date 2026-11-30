const { randomUUID } = require('node:crypto');
const { integration, observeTransactionQueries } = require('./eligibility-fixtures');

const administrators = [];
afterAll(async () => {
  const where = { id: { in: administrators } };
  await fixtures.db.identitySession.deleteMany({ where: { accountId: { in: administrators } } });
  await fixtures.db.identityAccount.deleteMany({ where });
});
const fixtures = integration();
jest.setTimeout(30000);
const HOUR = 3600000;
const DAY = 24 * HOUR;
const body = (text) => ({ operationId: randomUUID(), text });
const headers = (actor, method, values) => ({ actor, method, body: values });

async function eventWith(state = 'CONFIRMED') {
  const coordinator = await fixtures.account('COORDINATOR');
  const admin = await fixtures.account('ADMIN');
  administrators.push(admin.id);
  const volunteer = await fixtures.account('VOLUNTEER', { approvedAt: new Date(), locale: 'en' });
  const event = await fixtures.db.planningEvent.create({ data: {
    organizationId: 'voluntrack', title: 'Eveniment sintetic', publishedAt: new Date(),
  } });
  await fixtures.db.planningCoordinator.create({ data: { eventId: event.id, accountId: coordinator.id } });
  const location = await fixtures.db.planningLocation.create({ data: { eventId: event.id, name: 'Loc sintetic' } });
  const shift = await fixtures.db.planningShift.create({ data: {
    eventId: event.id, locationId: location.id, startsAt: new Date(Date.now() + DAY), endsAt: new Date(Date.now() + DAY + HOUR),
  } });
  const position = await fixtures.db.planningPosition.create({ data: { shiftId: shift.id, capacity: 2, roleId: 'ticket-checking' } });
  const request = await fixtures.db.participationRequest.create({ data: { eventId: event.id, accountId: volunteer.id } });
  const placement = await fixtures.db.participationPlacement.create({ data: {
    requestId: request.id, positionId: position.id, proposedBy: coordinator.id, state,
    queueOrder: state === 'CONFIRMED' ? null : 1n, expiresAt: state === 'OFFERED' ? new Date(Date.now() + HOUR) : null,
  } });
  return { coordinator, admin, volunteer, event, shift, request, placement };
}

function openPath(event) { return `/messaging/events/${event.id}/threads`; }
function threadPath(thread) { return `/messaging/threads/${thread.id}`; }
async function open(data) { return fixtures.json(openPath(data.event), headers(data.volunteer, 'POST', {}), 201); }

test('suspended queue grants a private thread, without granting access to unassigned staff or foreign organizations', async () => {
  const data = await eventWith('SUSPENDED');
  const thread = await open(data);
  const path = threadPath(thread);
  const unrelated = await fixtures.account('COORDINATOR');
  const outsider = await fixtures.account('ADMIN', { organizationId: 'message-fixture-outside' });
  administrators.push(outsider.id);
  for (const actor of [unrelated, outsider]) {
    expect((await fixtures.request(path + '/messages', { actor })).status).toBe(404);
  }
  const command = body('Text privat sintetic');
  const { result, transactions } = await observeTransactionQueries(async () => Promise.all([1, 2].map(() =>
    fixtures.json(path + '/messages', headers(data.volunteer, 'POST', command), 201))));
  expect(result[0]).toEqual(result[1]);
  expect(transactions.every(({ overlaps }) => overlaps === 0)).toBe(true);
  expect((await fixtures.request(path + '/messages', headers(data.volunteer, 'POST', { ...command, text: 'Alt text' }))).status).toBe(409);
  await fixtures.db.participationPlacement.update({ where: { id: data.placement.id }, data: { state: 'WITHDRAWN' } });
  expect((await fixtures.request(path + '/messages', headers(data.volunteer, 'POST', body('S-a închis')))).status).toBe(409);
  const page = await fixtures.json(path + '/messages', { actor: data.coordinator });
  expect(page.items).toHaveLength(1);
  expect(page.items[0]).toMatchObject({ text: command.text, seen: false });
});

test('only explicit recipient reading advances the cursor, which survives coordinator revocation', async () => {
  const data = await eventWith();
  const thread = await open(data);
  const path = threadPath(thread);
  const first = await fixtures.json(path + '/messages', headers(data.volunteer, 'POST', body('Primul')), 201);
  const second = await fixtures.json(path + '/messages', headers(data.volunteer, 'POST', body('Al doilea')), 201);
  const reply = await fixtures.json(path + '/messages', headers(data.coordinator, 'POST', body('Răspuns')), 201);
  const read = (actor, through) => fixtures.json(path + '/read', headers(actor, 'PUT', { through }));
  await fixtures.json(path + '/messages', { actor: data.coordinator });
  await read(data.admin, second.id);
  expect((await fixtures.json(path + '/messages', { actor: data.volunteer })).items.map(({ seen }) => seen)).toEqual([false, false, false]);
  await read(data.coordinator, second.id);
  await read(data.coordinator, first.id);
  await read(data.volunteer, reply.id);
  const firstPage = await fixtures.json(path + '/messages?limit=1', { actor: data.volunteer });
  expect(firstPage).toMatchObject({ items: [expect.objectContaining({ id: reply.id, seen: true })], nextBefore: reply.id });
  await fixtures.db.planningCoordinator.update({
    where: { eventId_accountId: { eventId: data.event.id, accountId: data.coordinator.id } }, data: { revokedAt: new Date() },
  });
  expect((await fixtures.request(path + '/read', headers(data.coordinator, 'PUT', { through: second.id }))).status).toBe(404);
  const older = await fixtures.json(path + '/messages?before=' + reply.id, { actor: data.volunteer });
  expect(older.items.map(({ seen }) => seen)).toEqual([true, true]);
});

test('private messages expire from the recorded actual event end and erasure cascades at account closure', async () => {
  const overdue = await eventWith();
  const recent = await eventWith();
  const erased = await eventWith();
  const cutoff = new Date(Date.now() - 367 * DAY);
  const targets = [overdue, recent, erased];
  const threads = [];
  for (const data of targets) {
    const thread = await open(data);
    threads.push(thread);
    await fixtures.json(threadPath(thread) + '/messages', headers(data.volunteer, 'POST', body('Mesaj sintetic')), 201);
  }
  await fixtures.db.$executeRaw`UPDATE "PlanningEvent" SET "messagingEndedAt" = ${cutoff} WHERE id = ${overdue.event.id}::uuid`;
  await fixtures.db.$executeRaw`UPDATE "PlanningEvent" SET "messagingEndedAt" = CURRENT_TIMESTAMP - INTERVAL '11 months' WHERE id = ${recent.event.id}::uuid`;
  await fixtures.db.$queryRaw`SELECT public.messaging_retention_tick()`;
  expect((await fixtures.request(threadPath(threads[0]) + '/messages', { actor: overdue.volunteer })).status).toBe(404);
  expect((await fixtures.request(threadPath(threads[1]) + '/messages', { actor: recent.volunteer })).status).toBe(200);
  expect((await fixtures.request('/identity/account', headers(erased.volunteer, 'DELETE'))).status).toBe(204);
  await fixtures.db.$executeRaw`
    UPDATE "IdentityAccount" SET "closedAt" = CURRENT_TIMESTAMP - INTERVAL '31 days',
      "disabledAt" = CURRENT_TIMESTAMP - INTERVAL '31 days' WHERE id = ${erased.volunteer.id}::uuid
  `;
  const { PrivacyRetention } = require('../dist/privacy/privacy-retention');
  await fixtures.app.get(PrivacyRetention).tick();
  expect((await fixtures.request(threadPath(threads[2]) + '/messages', { actor: erased.coordinator })).status).toBe(404);
});

test('publication freezes a deduplicated audience and localized content and rereads it after restart', async () => {
  const data = await eventWith();
  const path = '/messaging/announcements';
  const post = (actor, command) => fixtures.request(path, headers(actor, 'POST', command));
  const outsider = await fixtures.account('COORDINATOR');
  const command = { operationId: randomUUID(), eventId: data.event.id, audiences: ['CONFIRMED', 'WAITLIST'],
    template: 'EVENT_INFO', text: 'Detaliu sintetic' };
  expect((await post(outsider, command)).status).toBe(404);
  expect((await post(data.coordinator, { ...command, eventId: undefined, audiences: ['ORGANIZATION'] })).status).toBe(403);
  const replies = await Promise.all([post(data.coordinator, command), post(data.coordinator, command)]);
  expect(replies.map(({ status }) => status)).toEqual([201, 201]);
  const published = await replies[0].json();
  expect(await replies[1].json()).toEqual(published);
  expect(published.recipientCount).toBe(1);
  expect((await post(data.coordinator, { ...command, text: 'Corecție separată' })).status).toBe(409);
  await fixtures.restart();
  const inbox = await fixtures.json('/messaging/inbox', { actor: data.volunteer });
  expect(inbox.items).toEqual([expect.objectContaining({ announcementId: published.id, title: 'Event information',
    text: expect.stringContaining(command.text), readAt: null })]);
  expect((await fixtures.request(`/messaging/inbox/${inbox.items[0].id}/read`, headers(outsider, 'PUT', {}))).status).toBe(404);
  await fixtures.json(`/messaging/inbox/${inbox.items[0].id}/read`, headers(data.volunteer, 'PUT', {}));
  expect((await fixtures.json('/messaging/inbox', { actor: data.volunteer })).items[0].readAt).toBeTruthy();
});

test('the final elapsed shift records the effective event end and closes writes', async () => {
  const data = await eventWith();
  const thread = await open(data);
  const endedAt = new Date(Date.now() - HOUR);
  await fixtures.db.planningShift.update({
    where: { id: data.shift.id }, data: { startsAt: new Date(+endedAt - HOUR), endsAt: endedAt },
  });
  await fixtures.db.participationJob.create({ data: { kind: 'EVENT', targetId: data.event.id, dueAt: new Date(0) } });
  const { ParticipationJobs } = require('../dist/participation/participation-jobs');
  await fixtures.app.get(ParticipationJobs).tick();
  expect((await fixtures.db.planningEvent.findUniqueOrThrow({ where: { id: data.event.id } })).messagingEndedAt).toEqual(endedAt);
  expect((await fixtures.request(threadPath(thread) + '/messages', headers(data.volunteer, 'POST', body('Închis')))).status).toBe(409);
});

test('committed SSE changes expose identifiers and leave private text in REST', async () => {
  const data = await eventWith();
  const thread = await open(data);
  const abort = new AbortController();
  const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(8000)]);
  const response = await fixtures.request('/messaging/updates', { actor: data.coordinator, signal });
  expect(response.headers.get('content-type')).toContain('text/event-stream');
  expect(response.headers.get('cache-control')).toContain('no-store');
  const reader = response.body.getReader();
  let accumulated = '';
  const waitFor = async (pattern) => {
    while (!pattern.test(accumulated)) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error('The change stream ended too early.');
      accumulated += Buffer.from(chunk.value).toString();
    }
  };
  try {
    await waitFor(/event: ready/);
    await fixtures.json(threadPath(thread) + '/messages', headers(data.volunteer, 'POST', body('Text sintetic pentru REST')), 201);
    await waitFor(new RegExp(thread.id));
    expect(accumulated).toContain('event: conversation');
    expect(accumulated).not.toContain('Text sintetic pentru REST');
    expect((await fixtures.json(threadPath(thread) + '/messages', { actor: data.coordinator })).items).toHaveLength(1);
    accumulated = '';
    await fixtures.db.participationPlacement.update({ where: { id: data.placement.id }, data: { state: 'WITHDRAWN' } });
    await waitFor(new RegExp(thread.id));
    expect((await fixtures.json(threadPath(thread) + '/messages', { actor: data.coordinator })).thread.writable).toBe(false);
  } finally {
    abort.abort();
    await reader.cancel().catch(() => undefined);
  }
});

test('delivery retries keep the original payload and route unsafe retries to manual review', async () => {
  const { AnnouncementDelivery, SimulatedAnnouncementDelivery } = require('../dist/messaging/announcement-delivery');
  const data = await eventWith();
  process.env.IDENTITY_MAIL_TRANSPORT = 'simulated';
  await fixtures.restart();
  const create = (actor, eventId) => fixtures.json('/messaging/announcements', headers(actor, 'POST', {
    operationId: randomUUID(), eventId, audiences: ['CONFIRMED'], template: 'SCHEDULE_UPDATE', text: 'Detaliu numai în aplicație',
  }), 201);
  const publication = await create(data.coordinator, data.event.id);
  const where = { announcementId_accountId: { announcementId: publication.id, accountId: data.volunteer.id } };
  const row = await fixtures.db.announcementRecipient.findUniqueOrThrow({ where });
  await fixtures.db.announcementRecipient.updateMany({
    where: { announcementId: { not: publication.id }, emailState: 'PENDING' },
    data: { availableAt: new Date(Date.now() + DAY) },
  });
  try {
    const worker = fixtures.app.get(AnnouncementDelivery);
    const simulator = fixtures.app.get(SimulatedAnnouncementDelivery);
    const actual = [];
    jest.spyOn(simulator, 'send').mockImplementationOnce(async (message) => {
      actual.push(message);
      throw new Error('The transport acknowledged the request but no local receipt was saved.');
    });
    // Publication uses the PostgreSQL clock, which can lead the container clock.
    const now = new Date(Math.max(Date.now(), +row.availableAt));
    await Promise.all([worker.deliverNext(now), worker.deliverNext(now)]);
    expect(actual).toHaveLength(1);
    expect((await fixtures.db.announcementRecipient.findUniqueOrThrow({ where })).emailState).toBe('PENDING');
    await fixtures.restart();
    await fixtures.app.get(AnnouncementDelivery).deliverNext(new Date(+now + 30_000));
    expect(fixtures.app.get(SimulatedAnnouncementDelivery).messages).toEqual(actual);
    expect(actual[0]).toMatchObject({ idempotencyKey: 'voluntrack-announcement/' + row.id, subject: 'Schedule update' });
    expect(actual[0].text).not.toContain('Detaliu numai în aplicație');
    expect((await fixtures.db.announcementRecipient.findUniqueOrThrow({ where })).emailState).toBe('SENT');

    const uncertain = await create(data.coordinator, data.event.id);
    const uncertainWhere = { announcementId_accountId: { announcementId: uncertain.id, accountId: data.volunteer.id } };
    const waiting = await fixtures.db.announcementRecipient.update({
      where: uncertainWhere, data: { firstAttemptAt: new Date(+now - DAY), attempts: 1 },
    });
    await fixtures.app.get(AnnouncementDelivery).deliverNext(new Date(+now + 30_000));
    expect(fixtures.app.get(SimulatedAnnouncementDelivery).messages).toHaveLength(1);
    const deliveryPath = `/messaging/announcements/${uncertain.id}/deliveries/${waiting.id}/review`;
    expect((await fixtures.request(deliveryPath, headers(data.volunteer, 'PUT', { outcome: 'SENT', reference: 'SINT-1' }))).status).toBe(404);
    expect(await fixtures.json(deliveryPath, headers(data.coordinator, 'PUT', {
      outcome: 'NOT_SENT', reference: 'SINT-1',
    }))).toMatchObject({ state: 'NOT_SENT', reference: 'SINT-1' });

    const skipped = await create(data.coordinator, data.event.id);
    await fixtures.db.participationPlacement.update({ where: { id: data.placement.id }, data: { state: 'WITHDRAWN' } });
    await fixtures.app.get(AnnouncementDelivery).deliverNext(new Date(+now + 60_000));
    expect((await fixtures.db.announcementRecipient.findFirstOrThrow({
      where: { announcementId: skipped.id },
    })).emailState).toBe('SKIPPED');

    const elapsed = await eventWith();
    const end = new Date(Date.now() - HOUR);
    const overdue = await create(elapsed.coordinator, elapsed.event.id);
    await fixtures.db.planningShift.update({
      where: { id: elapsed.shift.id }, data: { startsAt: new Date(+end - 2 * HOUR), endsAt: end },
    });
    const staleTime = new Date(+end - HOUR);
    await fixtures.db.announcementRecipient.updateMany({
      where: { announcementId: overdue.id }, data: { createdAt: staleTime, availableAt: staleTime },
    });
    await fixtures.app.get(AnnouncementDelivery).deliverNext(staleTime);
    expect((await fixtures.db.announcementRecipient.findFirstOrThrow({
      where: { announcementId: overdue.id },
    })).emailState).toBe('SKIPPED');
    expect(fixtures.app.get(SimulatedAnnouncementDelivery).messages).toHaveLength(1);

    const ending = await eventWith();
    const finishing = await create(ending.coordinator, ending.event.id);
    const { PrismaService } = require('../dist/prisma.service');
    const connection = fixtures.app.get(PrismaService);
    const transaction = connection.$transaction.bind(connection);
    const pauseAfterClaim = jest.spyOn(connection, '$transaction').mockImplementationOnce(async (...args) => {
      const claim = await transaction(...args);
      const ended = new Date(Date.now() - 1000);
      await fixtures.db.planningShift.update({
        where: { id: ending.shift.id }, data: { startsAt: new Date(+ended - HOUR), endsAt: ended },
      });
      return claim;
    });
    try {
      await fixtures.app.get(AnnouncementDelivery).deliverNext(new Date(+now + 90_000));
    } finally {
      pauseAfterClaim.mockRestore();
    }
    expect((await fixtures.db.announcementRecipient.findFirstOrThrow({
      where: { announcementId: finishing.id },
    }))).toMatchObject({ emailState: 'SKIPPED', attempts: 1 });
    expect(fixtures.app.get(SimulatedAnnouncementDelivery).messages).toHaveLength(1);

    const skewed = await eventWith();
    const live = await create(skewed.coordinator, skewed.event.id);
    const databaseTime = new Date(Date.now() + 2 * HOUR);
    await fixtures.db.planningShift.update({
      where: { id: skewed.shift.id }, data: { startsAt: new Date(+databaseTime - HOUR), endsAt: new Date(+databaseTime + 1000) },
    });
    const clock = require('../dist/participation/participation-store');
    const savedClock = jest.spyOn(clock, 'nowInDatabase')
      .mockResolvedValueOnce(databaseTime)
      .mockResolvedValueOnce(databaseTime)
      .mockResolvedValueOnce(new Date(+databaseTime + 1100));
    const dispatchWorker = fixtures.app.get(AnnouncementDelivery);
    try {
      await dispatchWorker.deliverNext(new Date());
      expect(savedClock).toHaveBeenCalledTimes(3);
    } finally {
      savedClock.mockRestore();
    }
    expect((await fixtures.db.announcementRecipient.findFirstOrThrow({
      where: { announcementId: live.id },
    }))).toMatchObject({ emailState: 'SKIPPED', attempts: 1 });
    expect(fixtures.app.get(SimulatedAnnouncementDelivery).messages).toHaveLength(1);

    const stillEligible = await create(skewed.coordinator, skewed.event.id);
    const slowClock = jest.spyOn(clock, 'nowInDatabase')
      .mockResolvedValue(databaseTime)
      .mockResolvedValueOnce(databaseTime)
      .mockImplementationOnce(async () => {
        // Simulate time spent reaching PostgreSQL before it takes its sample.
        await new Promise((resolve) => setTimeout(resolve, 1100));
        return databaseTime;
      });
    try {
      await dispatchWorker.deliverNext(new Date());
    } finally {
      slowClock.mockRestore();
    }
    expect((await fixtures.db.announcementRecipient.findFirstOrThrow({
      where: { announcementId: stillEligible.id },
    }))).toMatchObject({ emailState: 'SENT', attempts: 1 });
    expect(fixtures.app.get(SimulatedAnnouncementDelivery).messages).toHaveLength(2);
  } finally {
    process.env.IDENTITY_MAIL_TRANSPORT = 'disabled';
  }
});

test('organization announcements exclude unapproved and foreign accounts and expire after 90 days', async () => {
  const data = await eventWith();
  const unapproved = await fixtures.account('VOLUNTEER');
  const elsewhere = await fixtures.account('VOLUNTEER', { organizationId: 'organization-announcement-synthetic-other', approvedAt: new Date() });
  const publication = await fixtures.json('/messaging/announcements', headers(data.admin, 'POST', {
    operationId: randomUUID(), eventId: data.event.id, audiences: ['CONFIRMED', 'ORGANIZATION'], title: 'Text propriu',
    text: 'Conținut neschimbat',
  }), 201);
  for (const actor of [unapproved, elsewhere]) {
    expect((await fixtures.json('/messaging/inbox', { actor })).items).toEqual([]);
  }
  const queue = `/messaging/announcements/${publication.id}/deliveries`;
  expect((await fixtures.request(queue, { actor: data.coordinator })).status).toBe(404);
  expect((await fixtures.request('/messaging/announcements', { actor: data.volunteer })).status).toBe(403);
  const visibleToAdmin = await fixtures.json('/messaging/announcements', { actor: data.admin });
  const visibleToCoordinator = await fixtures.json('/messaging/announcements', { actor: data.coordinator });
  expect(visibleToAdmin.items.some(({ id }) => id === publication.id)).toBe(true);
  expect(visibleToCoordinator.items.some(({ id }) => id === publication.id)).toBe(false);

  const inbox = await fixtures.json('/messaging/inbox', { actor: data.volunteer });
  expect(inbox.items).toEqual([expect.objectContaining({ title: 'Text propriu', text: 'Conținut neschimbat' })]);
  const expired = new Date(Date.now() - 91 * DAY);
  await fixtures.db.announcement.update({ where: { id: publication.id }, data: { publishedAt: expired } });
  await fixtures.db.announcementRecipient.updateMany({ where: { announcementId: publication.id }, data: { createdAt: expired } });
  await fixtures.db.$queryRaw`SELECT public.messaging_retention_tick()`;
  expect(await fixtures.db.announcement.findUnique({ where: { id: publication.id } })).toBeNull();
  expect((await fixtures.json('/messaging/inbox', { actor: data.volunteer })).items).toEqual([]);
});

test('a new draft shift does not extend the retention clock of a withdrawn event', async () => {
  const data = await eventWith();
  const thread = await open(data);
  const endedAt = new Date(Date.now() - 11 * 30 * DAY);
  await fixtures.db.planningEvent.update({
    where: { id: data.event.id }, data: { publishedAt: null, messagingEndedAt: endedAt },
  });
  await fixtures.db.planningShift.update({
    where: { id: data.shift.id }, data: { canceledAt: endedAt },
  });
  const start = new Date(Date.now() + 3 * DAY);
  start.setUTCHours(9, 0, 0, 0);
  const draft = await fixtures.json(`/planning/events/${data.event.id}/shifts`, headers(data.coordinator, 'POST', {
    locationId: data.shift.locationId, startsAt: start.toISOString(), endsAt: new Date(+start + HOUR).toISOString(),
  }), 201);
  expect((await fixtures.db.planningEvent.findUniqueOrThrow({ where: { id: data.event.id } })).messagingEndedAt).toEqual(endedAt);
  const canceled = await fixtures.request(`/participation/events/${data.event.id}/shifts/${draft.id}/cancel`,
    headers(data.coordinator, 'POST', { reason: 'Renunțare la ciornă' }));
  expect(canceled.status).toBe(204);
  expect((await fixtures.db.planningEvent.findUniqueOrThrow({ where: { id: data.event.id } })).messagingEndedAt).toEqual(endedAt);
  expect((await fixtures.request(threadPath(thread) + '/messages', { actor: data.coordinator })).status).toBe(200);
});


test('canceling the final upcoming shift closes a published messaging timeline at cancellation', async () => {
  const data = await eventWith();
  await open(data);
  const finished = new Date(Date.now() - 2 * HOUR);
  await fixtures.db.planningShift.create({ data: {
    eventId: data.event.id, locationId: data.shift.locationId, startsAt: new Date(+finished - HOUR), endsAt: finished,
  } });
  const result = await fixtures.request(`/participation/events/${data.event.id}/shifts/${data.shift.id}/cancel`,
    headers(data.coordinator, 'POST', { reason: 'Ultima tură viitoare a fost anulată' }));
  expect(result.status).toBe(204);
  const canceled = await fixtures.db.planningShift.findUniqueOrThrow({ where: { id: data.shift.id } });
  const updated = await fixtures.db.planningEvent.findUniqueOrThrow({ where: { id: data.event.id } });
  expect(updated.messagingEndedAt).toEqual(canceled.canceledAt);
  expect(+updated.messagingEndedAt).toBeGreaterThan(+finished);
});
