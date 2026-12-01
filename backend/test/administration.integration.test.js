const { randomUUID } = require('node:crypto');
const { integration } = require('./eligibility-fixtures');

jest.setTimeout(30000);
const fixture = integration();
const request = (actor, path, method, body, csrf) => fixture.request(path, { actor, method, body, csrf });
const json = (actor, path, method, body, status) => fixture.json(path, { actor, method, body }, status);
const policyPath = '/administration/policy';
const rolesPath = '/administration/roles';
const start = new Date();
start.setUTCDate(start.getUTCDate() + 10);
start.setUTCHours(8, 0, 0, 0);
const end = new Date(+start + 4 * 3600000);

async function draft(coordinator) {
  const event = await json(coordinator, '/planning/events', 'POST',
    { title: 'Eveniment sintetic', description: 'Descriere sintetică' }, 201);
  const root = '/planning/events/' + event.id;
  const location = await json(coordinator, root + '/locations', 'POST', { name: 'Loc sintetic' }, 201);
  const shift = await json(coordinator, root + '/shifts', 'POST', {
    startsAt: start, endsAt: end, locationId: location.id,
    breaks: [{ startsAt: new Date(+start + 3600000), endsAt: new Date(+start + 5400000) }],
  }, 201);
  return { event, root, shift: root + '/shifts/' + shift.id };
}

test('organization policy is private, audited, and cannot invalidate a current published shift', async () => {
  const admin = await fixture.account('ADMIN');
  const coordinator = await fixture.account('COORDINATOR');
  const outsider = await fixture.account('ADMIN', { organizationId: 'foreign-policy' });
  const defaults = {
    breakThresholdMinutes: 240, minimumBreakMinutes: 30, offerDurationMinutes: 720,
    noShowThreshold: 3, noShowLookbackDays: 90,
  };
  expect(await json(admin, policyPath)).toEqual(defaults);
  expect((await request(coordinator, policyPath)).status).toBe(403);
  expect((await request(outsider, policyPath, 'PATCH', { noShowThreshold: 8 })).status).toBe(404);
  expect((await request(admin, policyPath, 'PATCH', { noShowThreshold: 8 }, false)).status).toBe(403);
  expect((await request(admin, policyPath, 'PATCH', { minimumBreakMinutes: 29 })).status).toBe(400);
  expect((await request(admin, policyPath, 'PATCH', { breakThresholdMinutes: 200, minimumBreakMinutes: 121 })).status).toBe(400);

  const { root, shift } = await draft(coordinator);
  await json(coordinator, shift + '/positions/ticket-checking', 'PUT', { capacity: 2 });
  expect((await request(coordinator, root + '/publish', 'POST', {})).status).toBe(204);
  expect((await request(admin, policyPath, 'PATCH', { minimumBreakMinutes: 31 })).status).toBe(409);
  try {
    await Promise.all([
      json(admin, policyPath, 'PATCH', { noShowThreshold: 5 }),
      json(admin, policyPath, 'PATCH', { offerDurationMinutes: 900 }),
    ]);
    expect(await json(admin, policyPath)).toEqual({ ...defaults, noShowThreshold: 5, offerDurationMinutes: 900 });
    const audit = await fixture.db.organizationAudit.findMany({ where: { actorId: admin.id } });
    expect(audit.map(({ action }) => action)).toEqual(['POLICY_UPDATED', 'POLICY_UPDATED']);
    expect(audit.every(({ organizationId }) => organizationId === 'voluntrack')).toBe(true);
  } finally {
    await fixture.db.planningPolicy.update({ where: { organizationId: 'voluntrack' }, data: defaults });
  }
});

test('administrators maintain custom roles while seeded and already-linked eligibility rules are protected', async () => {
  const admin = await fixture.account('ADMIN');
  const coordinator = await fixture.account('COORDINATOR');
  const { shift } = await draft(coordinator);
  const newRole = { name: 'Rol sintetic ' + randomUUID(), minimumAge: 16, specializedTraining: false, supervisionForMinors: true };
  expect((await request(coordinator, rolesPath, 'POST', newRole)).status).toBe(403);
  expect((await request(admin, rolesPath, 'POST', { ...newRole, minimumAge: 14 })).status).toBe(400);
  const role = await json(admin, rolesPath, 'POST', newRole, 201);
  expect((await request(admin, rolesPath, 'POST', newRole)).status).toBe(409);
  const path = rolesPath + '/' + role.id;
  const renamed = await json(admin, path, 'PATCH', { name: 'Rol corectat ' + randomUUID() });
  expect(renamed.name).not.toBe(role.name);
  const pos = await json(coordinator, shift + '/positions/' + role.id, 'PUT', { capacity: 1 });
  expect((await request(admin, path, 'PATCH', { minimumAge: 17 })).status).toBe(409);
  expect((await request(admin, rolesPath + '/ticket-checking', 'DELETE')).status).toBe(409);
  expect((await request(admin, path, 'DELETE')).status).toBe(204);
  expect(await json(coordinator, '/planning/roles')).not.toContainEqual(expect.objectContaining({ id: role.id }));
  expect((await json(coordinator, shift + '/positions/' + role.id, 'PUT', { capacity: 2 })).id).toBe(pos.id);
  const another = await draft(coordinator);
  expect((await request(coordinator, another.shift + '/positions/' + role.id, 'PUT', { capacity: 1 })).status).toBe(404);
});

test('volunteer views minimize fields and recheck event scope and distinct permissions', async () => {
  const admin = await fixture.account('ADMIN');
  const coordinator = await fixture.account('COORDINATOR');
  const volunteer = await fixture.account('VOLUNTEER', { approvedAt: new Date() });
  const { event } = await draft(coordinator);
  await fixture.db.identityProfile.create({ data: {
    accountId: volunteer.id, firstName: 'Sintetic', lastName: 'Test', phone: '0000000000', birthDate: new Date('2000-01-01'),
  } });
  await fixture.db.participationRequest.create({ data: { eventId: event.id, accountId: volunteer.id } });
  await fixture.db.trainingRecord.create({ data: {
    accountId: volunteer.id, type: 'GENERAL', domain: 'Test', trainer: 'Sintetic',
    completedOn: new Date('2020-01-01'), confirmedBy: coordinator.id, confirmedAt: new Date(),
  } });
  const skills = '/identity/profile/skills';
  expect(await json(volunteer, skills, 'PUT', { skills: ['Organizare'] })).toEqual({ skills: ['Organizare'] });
  expect(await json(volunteer, skills)).toEqual({ skills: ['Organizare'] });
  expect((await request(admin, skills, 'PUT', { skills: [] })).status).toBe(403);
  expect((await request(volunteer, skills, 'PUT', { skills: ['A', 'A'] })).status).toBe(400);
  const person = '/administration/volunteers/' + volunteer.id;
  const scope = '?eventId=' + event.id;
  expect((await request(coordinator, person + scope)).status).toBe(403);
  expect((await request(admin, '/identity/delegations/' + coordinator.id, 'PUT', {})).status).toBe(204);
  expect(await json(coordinator, person + scope)).toEqual({
    id: volunteer.id, firstName: 'Sintetic', lastName: 'Test', status: 'APPROVED', skills: ['Organizare'],
  });
  const contact = await json(coordinator, person + scope + '&includeEmail=1');
  const { email } = await fixture.db.identityAccount.findUniqueOrThrow({ where: { id: volunteer.id }, select: { email: true } });
  expect(contact.email === email).toBe(true);
  expect((await request(coordinator, person + '/trainings' + scope)).status).toBe(403);
  expect((await request(admin, '/eligibility/training-permissions/' + coordinator.id, 'PUT', { granted: true })).status).toBe(204);
  expect((await json(coordinator, person + '/trainings' + scope)).items).toEqual([
    expect.objectContaining({ type: 'GENERAL', domain: 'Test' }),
  ]);
  expect((await json(admin, '/administration/volunteers?limit=1')).items).toHaveLength(1);
  const permissions = [];
  let after = '';
  do {
    const { items, next } = await json(admin, '/administration/coordinators?limit=10' + after);
    permissions.push(...items);
    after = next ? '&after=' + next : '';
  } while (after);
  expect(permissions).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: coordinator.id, canApprove: true, canManageTraining: true })]),
  );
  expect((await request(admin, '/planning/events/' + event.id + '/coordinators/' + coordinator.id, 'DELETE')).status).toBe(204);
  expect((await request(coordinator, person + '/trainings' + scope)).status).toBe(404);
  const spec = await fixture.json('/openapi.json');
  expect(spec.paths['/administration/policy'].patch.security).toContainEqual({ session: [] });
  expect(spec.paths['/identity/profile/skills'].put.security).toContainEqual({ session: [] });
});

test('a stricter planned-break policy leaves a completed shift valid when editing a published event', async () => {
  const organizationId = 'synthetic-policy-' + randomUUID();
  const admin = await fixture.account('ADMIN', { organizationId });
  await fixture.db.planningPolicy.create({ data: { organizationId, breakThresholdMinutes: 240, minimumBreakMinutes: 30 } });
  const role = await json(admin, rolesPath, 'POST', {
    name: 'Rol sintetic izolat', minimumAge: 18, specializedTraining: false, supervisionForMinors: false,
  }, 201);
  const event = await json(admin, '/planning/events', 'POST', { title: 'Test', description: 'Eveniment sintetic' }, 201);
  const root = '/planning/events/' + event.id;
  const { id: locationId } = await json(admin, root + '/locations', 'POST', { name: 'Loc sintetic' }, 201);
  const past = new Date(+start - 20 * 86400000);
  const makeShift = (begin, pause) => json(admin, root + '/shifts', 'POST', {
    locationId, startsAt: begin, endsAt: new Date(+begin + 4 * 3600000),
    breaks: [{ startsAt: new Date(+begin + 3600000), endsAt: new Date(+begin + (60 + pause) * 60000) }],
    positions: [{ roleId: role.id, capacity: 2 }],
  }, 201);
  await makeShift(past, 30);
  const future = await makeShift(start, 35);
  expect((await request(admin, root + '/publish', 'POST', {})).status).toBe(204);
  expect(await json(admin, policyPath, 'PATCH', { minimumBreakMinutes: 32 }))
    .toMatchObject({ minimumBreakMinutes: 32 });
  expect((await json(admin, root + '/shifts/' + future.id, 'PATCH', { endsAt: new Date(+end - 300000) })).id)
    .toBe(future.id);
});
