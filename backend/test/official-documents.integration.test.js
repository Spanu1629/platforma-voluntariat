const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const { integration } = require('./eligibility-fixtures');

jest.setTimeout(30000);
let directory;
let bundleFile;
let registerFile;
const bundle = JSON.stringify({
  approvalReference: 'APROBARE-SINTETICĂ-1',
  rendererVersion: 1,
  organizationId: 'voluntrack',
  series: 'CERT',
  hostName: 'Asociația Sintetică',
  hostIdentification: 'Registru sintetic 123',
  legalRepresentative: 'Reprezentant Sintetic',
  responsibilityStatement: 'Organizația își asumă răspunderea pentru informațiile consemnate.',
  certificateTitle: 'Certificat de voluntariat aprobat',
  reportTitle: 'Raport de activitate aprobat',
});

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'voluntrack-official-test-'));
  bundleFile = join(directory, 'approved.json');
  registerFile = join(directory, 'register.json');
  await writeFile(bundleFile, bundle, { mode: 0o600 });
  await writeFile(registerFile, '{}', { mode: 0o600 });
  process.env.DOCUMENTS_OFFICIAL_TEMPLATE_FILE = bundleFile;
  process.env.DOCUMENTS_OFFICIAL_TEMPLATE_SHA256 = createHash('sha256').update(bundle).digest('hex');
  process.env.DOCUMENTS_OFFICIAL_REGISTER_FILE = registerFile;
  process.env.DOCUMENTS_OFFICIAL_FINGERPRINT_KEY = randomBytes(32).toString('hex');
});

afterAll(async () => {
  delete process.env.DOCUMENTS_OFFICIAL_TEMPLATE_FILE;
  delete process.env.DOCUMENTS_OFFICIAL_TEMPLATE_SHA256;
  delete process.env.DOCUMENTS_OFFICIAL_REGISTER_FILE;
  delete process.env.DOCUMENTS_OFFICIAL_FINGERPRINT_KEY;
  if (directory) await rm(directory, { recursive: true, force: true });
});
const fixtures = integration();

async function setup() {
  const volunteer = await fixtures.account('VOLUNTEER');
  const coordinator = await fixtures.account('COORDINATOR');
  const day = '2027-02-16';
  const from = new Date(day + 'T08:00:00Z');
  const to = new Date(day + 'T09:00:00Z');
  await fixtures.db.identityProfile.create({ data: {
    accountId: volunteer.id, firstName: 'Ana', lastName: 'Sintetică', birthDate: new Date('1990-01-01'),
  } });
  const event = await fixtures.db.planningEvent.create({ data: {
    organizationId: 'voluntrack', title: 'Activitate sintetică', description: 'Date fictive', publishedAt: new Date(),
  } });
  await fixtures.db.planningCoordinator.create({ data: { eventId: event.id, accountId: coordinator.id } });
  const req = await fixtures.db.participationRequest.create({ data: { accountId: volunteer.id, eventId: event.id } });
  const location = await fixtures.db.planningLocation.create({ data: { eventId: event.id, name: 'Loc sintetic' } });
  const shift = await fixtures.db.planningShift.create({ data: { eventId: event.id, locationId: location.id, startsAt: from, endsAt: to } });
  const position = await fixtures.db.planningPosition.create({ data: { shiftId: shift.id, capacity: 1,
    roleId: 'ticket-checking', tasks: 'Verificarea biletelor' } });
  const placement = await fixtures.db.participationPlacement.create({ data: { requestId: req.id, positionId: position.id,
    proposedBy: coordinator.id, state: 'CONFIRMED' } });
  await fixtures.db.attendanceDocument.create({ data: { eventId: event.id, accountId: volunteer.id,
    verifiedBy: coordinator.id, verifiedAt: from, confirmed: true, minorChecksConfirmed: false,
    contractNumber: 'SINTETIC-17', contractDate: new Date(day) } });
  await fixtures.db.attendanceTimesheet.create({ data: {
    placementId: placement.id, state: 'VALIDATED', day, plannedStartsAt: from, plannedEndsAt: to, onsiteRequired: false,
    validatedMilliseconds: 3600000, creditedSpans: [[+from, +to]],
  } });
  const issuePath = `/documents/events/${event.id}/volunteers/${volunteer.id}/certificates`;
  const body = { from: day, to: day, operationId: randomUUID(), skills: ['Relaționare'] };
  return { volunteer, coordinator, event, issuePath, body };
}

function register(data, identification = 'ID-SINTETIC-99') {
  return writeFile(registerFile, JSON.stringify({
    volunteers: { [data.volunteer.id]: { identification } },
    coordinators: { [data.event.id]: { accountId: data.coordinator.id, name: 'Coordonator Sintetic' } },
  }), { mode: 0o600 });
}

test('official issuance rejects unapproved template bytes and missing register fields, then fills both unsigned PDFs', async () => {
  const data = await setup();
  const options = { actor: data.coordinator, method: 'POST', body: data.body };
  await writeFile(bundleFile, bundle.replace('aprobat', 'nevalidat'));
  try {
    expect((await fixtures.request(data.issuePath, options)).status).toBe(503);
  } finally {
    await writeFile(bundleFile, bundle);
  }
  expect((await fixtures.request(data.issuePath, options)).status).toBe(409);
  await register(data);
  await fixtures.app.get(require('../dist/participation/participation-jobs').ParticipationJobs).onModuleDestroy();
  const clock = jest.spyOn(require('../dist/participation/participation-store'), 'nowInDatabase')
    .mockResolvedValueOnce(new Date('2027-02-17T22:30:00Z'));
  let issue;
  try {
    issue = await fixtures.json(data.issuePath, options, 201);
  } finally {
    clock.mockRestore();
  }
  expect(issue).toMatchObject({ mode: 'OFFICIAL', series: 'CERT', status: 'ISSUED', validatedMilliseconds: 3600000 });
  const stored = await fixtures.db.certificateIssue.findUniqueOrThrow({ where: { id: issue.id } });
  expect(JSON.stringify(stored.snapshot)).not.toContain('ID-SINTETIC-99');
  process.env.IDENTITY_SECRET = randomBytes(32).toString('hex');
  await fixtures.restart();
  for (const [kind, title] of [['certificate', 'Certificat de voluntariat aprobat'], ['report', 'Raport de activitate aprobat']]) {
    const response = await fixtures.request(`/documents/certificates/${issue.id}/pdf/${kind}`, { actor: data.coordinator });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toContain('attachment');
    const parsed = spawnSync('pdftotext', ['-', '-'], { input: Buffer.from(await response.arrayBuffer()), encoding: 'utf8' });
    expect(parsed.status).toBe(0);
    const text = parsed.stdout.replace(/\s+/g, ' ');
    for (const expected of [title, 'Asociația Sintetică', 'Registru sintetic 123', 'Ana Sintetică',
      '2027-02-18', 'ID-SINTETIC-99', 'SINTETIC-17', 'Coordonator Sintetic', 'Reprezentant Sintetic', 'Semnătură']) {
      expect(text).toContain(expected);
    }
    expect(text).not.toContain('DEMONSTRAȚIE');
    if (kind === 'report') expect(text).toContain('Verificarea biletelor');
    if (kind === 'report') expect(text).toContain('Relaționare');
  }
  await register(data, 'IDENTIFICATOR-CORECTAT');
  expect((await fixtures.request(`/documents/certificates/${issue.id}/pdf/certificate`, { actor: data.coordinator })).status).toBe(409);
});
