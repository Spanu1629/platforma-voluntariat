const { randomUUID } = require('node:crypto');
const { integration, observeTransactionQueries } = require('./eligibility-fixtures');

const fixtures = integration();
jest.setTimeout(30000);
const HOUR = 3600000;
const DAY = 24 * HOUR;
const body = (text) => ({ operationId: randomUUID(), text });
const headers = (actor, method, values) => ({ actor, method, body: values });

async function eventWith(state = 'CONFIRMED') {
  const coordinator = await fixtures.account('COORDINATOR');
  const admin = await fixtures.account('ADMIN');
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
