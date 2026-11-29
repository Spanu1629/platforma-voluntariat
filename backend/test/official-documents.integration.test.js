const { createHash, randomUUID } = require('node:crypto');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const { integration } = require('./eligibility-fixtures');

jest.setTimeout(30000);
let directory;
let bundleFile;
const bundle = JSON.stringify({
  approvalReference: 'APROBARE-SINTETICĂ-1',
  rendererVersion: 2,
  organizationId: 'voluntrack',
  certificateTitle: 'Certificat de voluntariat aprobat',
  reportTitle: 'Raport de activitate aprobat',
});

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'voluntrack-official-test-'));
  bundleFile = join(directory, 'approved.json');
  await writeFile(bundleFile, bundle, { mode: 0o600 });
  process.env.DOCUMENTS_OFFICIAL_TEMPLATE_FILE = bundleFile;
  process.env.DOCUMENTS_OFFICIAL_TEMPLATE_SHA256 = createHash('sha256').update(bundle).digest('hex');
});

afterAll(async () => {
  delete process.env.DOCUMENTS_OFFICIAL_TEMPLATE_FILE;
  delete process.env.DOCUMENTS_OFFICIAL_TEMPLATE_SHA256;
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
    accountId: volunteer.id, firstName: 'Ana', lastName: 'Sintetică', birthDate: new Date('1990-01-01'), locality: 'Localitate sintetică',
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

test('official issuance rejects unapproved template bytes and missing verified profile data, then fills both unsigned PDFs', async () => {
  const data = await setup();
  const options = { actor: data.coordinator, method: 'POST', body: data.body };
  await writeFile(bundleFile, bundle.replace('aprobat', 'nevalidat'));
  try {
    expect((await fixtures.request(data.issuePath, options)).status).toBe(503);
  } finally {
    await writeFile(bundleFile, bundle);
  }
  expect((await fixtures.request(data.issuePath, options)).status).toBe(409);
  await fixtures.db.identityProfile.create({ data: {
    accountId: data.coordinator.id, firstName: 'Coordonator', lastName: 'Sintetic',
  } });
  await fixtures.db.volunteerIdentityVerification.create({ data: {
    accountId: data.volunteer.id, result: 'VERIFIED', verifiedAt: new Date(), verifierId: data.coordinator.id,
    physical: true, locality: 'Localitate sintetică',
  } });
  await fixtures.db.planningEvent.update({ where: { id: data.event.id }, data: { demonstration: true } });
  expect((await fixtures.request(data.issuePath, options)).status).toBe(409);
  await fixtures.db.planningEvent.update({ where: { id: data.event.id }, data: { demonstration: false } });
  const clock = jest.spyOn(require('../dist/participation/participation-store'), 'nowInDatabase')
    .mockResolvedValueOnce(new Date('2027-02-17T22:30:00Z'));
  let issue;
  try {
    issue = await fixtures.json(data.issuePath, options, 201);
  } finally {
    clock.mockRestore();
  }
  expect(issue).toMatchObject({ mode: 'OFFICIAL', series: 'VT', documentNumber: 'VT-0001', status: 'ISSUED', validatedMilliseconds: 3600000 });
  const stored = await fixtures.db.certificateIssue.findUniqueOrThrow({ where: { id: issue.id } });
  expect(JSON.stringify(stored.snapshot)).not.toContain('CNP');
  await fixtures.restart();
  for (const [kind, title] of [['certificate', 'Certificat de voluntariat aprobat'], ['report', 'Raport de activitate aprobat']]) {
    const response = await fixtures.request(`/documents/certificates/${issue.id}/pdf/${kind}`, { actor: data.coordinator });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toContain('attachment');
    const parsed = spawnSync('pdftotext', ['-', '-'], { input: Buffer.from(await response.arrayBuffer()), encoding: 'utf8' });
    expect(parsed.status).toBe(0);
    const text = parsed.stdout.replace(/\s+/g, ' ');
    for (const expected of [title, 'Asociația Mâini Mici Suflete Mari', 'CIF 47925402', 'VT-0001', 'Ana Sintetică',
      '2027-02-18', '1990-01-01', 'SINTETIC-17', 'Coordonator Sintetic', 'Manu Roxana', 'Semnătură', 'CNP: _________________________']) {
      expect(text).toContain(expected);
    }
    expect(text).not.toContain('DEMONSTRAȚIE');
    if (kind === 'certificate') expect(text).toContain('Voluntarul şi organizaţia emitentă sunt responsabili pentru veridicitatea datelor şi informaţiilor cuprinse în acest certificat');
    if (kind === 'report') expect(text).toContain('Verificarea biletelor');
    if (kind === 'report') expect(text).toContain('Relaționare');
  }
  await fixtures.db.identityProfile.update({ where: { accountId: data.volunteer.id }, data: { locality: 'Altă localitate' } });
  expect((await fixtures.request(`/documents/certificates/${issue.id}/pdf/certificate`, { actor: data.coordinator })).status).toBe(409);
  expect((await fixtures.request('/identity/account', { actor: data.volunteer, method: 'DELETE' })).status).toBe(204);
  await fixtures.db.$executeRaw`
    UPDATE "IdentityAccount" SET "closedAt" = CURRENT_TIMESTAMP - INTERVAL '31 days',
      "disabledAt" = CURRENT_TIMESTAMP - INTERVAL '31 days' WHERE id = ${data.volunteer.id}::uuid
  `;
  const { PrivacyRetention } = require('../dist/privacy/privacy-retention');
  await fixtures.app.get(PrivacyRetention).tick();
  const [{ id: archivedId }] = await fixtures.db.$queryRaw`
    SELECT id FROM "PrivacyArchive" WHERE "eventId" = ${data.event.id}::uuid
  `;
  const archivePdf = `/privacy/events/${data.event.id}/archive/${archivedId}/documents/${issue.id}/certificate`;
  const outsider = await fixtures.account('COORDINATOR');
  expect((await fixtures.request(archivePdf, { actor: outsider })).status).toBe(404);
  const recovered = await fixtures.request(archivePdf, { actor: data.coordinator });
  expect(recovered.status).toBe(200);
  expect(recovered.headers.get('cache-control')).toContain('no-store');
  const archived = spawnSync('pdftotext', ['-', '-'], { input: Buffer.from(await recovered.arrayBuffer()), encoding: 'utf8' });
  expect(archived.stdout).toContain('Localitate sintetică');
  expect(archived.stdout).not.toContain('Altă localitate');

});

test('original version-one PDF bytes remain retrievable after upgrade and erasure', async () => {
  const data = await setup();
  const from = new Date(data.body.from);
  const { certificateContext, certificateCredits } = require('../dist/documents/certificate-source');
  const PDFDocument = require('pdfkit');
  const original = await new Promise((resolve) => {
    const doc = new PDFDocument();
    const parts = [];
    doc.on('data', (part) => parts.push(part));
    doc.on('end', () => resolve(Buffer.concat(parts)));
    doc.text('Certificat sintetic, versiunea anterioară');
    doc.end();
  });
  const context = await certificateContext(fixtures.db, data.event.id, data.volunteer.id);
  const activities = await certificateCredits(fixtures.db, data.event.id, data.volunteer.id, { from, to: from });
  const row = await fixtures.db.certificateIssue.create({ data: {
    organizationId: 'voluntrack', eventId: data.event.id, accountId: data.volunteer.id, mode: 'OFFICIAL',
    series: 'LEGACY', number: 1, operationId: randomUUID(), issuedAt: new Date(), issuedBy: data.coordinator.id, from, to: from,
    templateVersion: 1, snapshot: { ...context, activities, skills: [], milliseconds: 3600000, officialFingerprint: 'synthetic',
      legacyPdfs: { certificate: original.toString('base64'), report: original.toString('base64') } },
  } });
  const live = await fixtures.request(`/documents/certificates/${row.id}/pdf/certificate`, { actor: data.coordinator });
  expect(live.status).toBe(200);
  expect(live.headers.get('content-disposition')).toContain('certificate-LEGACY-1.pdf');
  expect(Buffer.from(await live.arrayBuffer())).toEqual(original);
  expect((await fixtures.request('/identity/account', { actor: data.volunteer, method: 'DELETE' })).status).toBe(204);
  await fixtures.db.$executeRaw`
    UPDATE "IdentityAccount" SET "closedAt" = CURRENT_TIMESTAMP - INTERVAL '31 days',
      "disabledAt" = CURRENT_TIMESTAMP - INTERVAL '31 days' WHERE id = ${data.volunteer.id}::uuid
  `;
  const { PrivacyRetention } = require('../dist/privacy/privacy-retention');
  await fixtures.app.get(PrivacyRetention).tick();
  const [{ id: archivedId }] = await fixtures.db.$queryRaw`
    SELECT id FROM "PrivacyArchive" WHERE "eventId" = ${data.event.id}::uuid
  `;
  const archive = await fixtures.request(`/privacy/events/${data.event.id}/archive/${archivedId}/documents/${row.id}/certificate`, {
    actor: data.coordinator,
  });
  expect(archive.status).toBe(200);
  expect(Buffer.from(await archive.arrayBuffer())).toEqual(original);
});
