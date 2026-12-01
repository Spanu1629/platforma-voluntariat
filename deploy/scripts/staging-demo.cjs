const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');

const minute = 60_000;
const organizationId = 'voluntrack';
const title = 'Atelier comunitar · demonstrație Staging';
const participants = {
  organizer: 'COORDINATOR', coordinator: 'COORDINATOR',
  scanner: 'VOLUNTEER', longShift: 'VOLUNTEER', history: 'VOLUNTEER',
  applicant: 'VOLUNTEER', unverified: 'VOLUNTEER', pending: 'VOLUNTEER', occupied: 'VOLUNTEER',
};
const roleNames = {
  organizer: 'Organizator', coordinator: 'Coordonator', scanner: 'Scanare QR', longShift: 'Tură lungă',
  history: 'Istoric', applicant: 'Solicitant', unverified: 'Identitate în așteptare', pending: 'Aprobare în așteptare',
  occupied: 'Loc confirmat',
};

function assertStaging(env) {
  if (env.IDENTITY_PUBLIC_URL !== 'https://staging.voluntrack.dev' ||
      env.DOCUMENTS_DEMO !== 'true' || env.PROVIDER_QUOTA_SCOPE !== 'stage') {
    throw new Error('Demonstration preparation requires the staging origin, scope and document mode.');
  }
}

function demoId(name, round = 'baseline') {
  const hash = createHash('sha256').update('voluntrack-staging-demo/' + round + '/' + name).digest('hex');
  return hash.slice(0, 8) + '-' + hash.slice(8, 12) + '-4' + hash.slice(13, 16) +
    '-8' + hash.slice(17, 20) + '-' + hash.slice(20, 32);
}

function buildWindows(now, policy) {
  const originalZone = process.env.TZ;
  process.env.TZ = 'Europe/Bucharest';
  try {
    const day = new Date(now);
    day.setHours(0, 0, 0, 0);
    const tomorrow = new Date(day);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const wall = (offset, hour, minutes = 0) => {
      const value = new Date(day);
      value.setDate(value.getDate() + offset);
      value.setHours(hour, minutes, 0, 0);
      return value;
    };
    const longMinutes = Math.max(240, policy.minimumBreakMinutes + 60);
    const active = (length) => {
      const startsAt = new Date(Math.min(+tomorrow - length * minute, Math.max(+day, +now - 15 * minute)));
      return { startsAt, endsAt: new Date(+startsAt + length * minute) };
    };
    const record = (name, roleId, times, long = false) => {
      const { startsAt, endsAt } = times;
      const duration = (+endsAt - +startsAt) / minute;
      const pause = long || duration >= policy.breakThresholdMinutes ? {
        startsAt: new Date(+startsAt + Math.floor((duration - policy.minimumBreakMinutes) / 2) * minute),
        endsAt: new Date(+startsAt + (Math.floor((duration - policy.minimumBreakMinutes) / 2) + policy.minimumBreakMinutes) * minute),
      } : undefined;
      if (pause && (+pause.startsAt < +startsAt || +pause.endsAt >= +endsAt)) throw new Error('Demo shift cannot satisfy the active break policy.');
      return { name, roleId, startsAt, endsAt, pause };
    };
    return [
      record('history-document', 'materials-distribution', { startsAt: wall(-1, 8), endsAt: new Date(+wall(-1, 8) + longMinutes * minute) }, true),
      record('history-review', 'ticket-checking', { startsAt: wall(-1, 17), endsAt: wall(-1, 19) }),
      record('active-qr', 'materials-distribution', active(120)),
      record('active-long', 'artistic-support', active(longMinutes), true),
      record('future-open', 'ticket-checking', { startsAt: wall(1, 9), endsAt: wall(1, 11) }),
      record('future-overlap', 'charity-promotion', { startsAt: wall(1, 10), endsAt: wall(1, 12) }),
      record('future-sequence', 'artistic-support', { startsAt: wall(1, 11, 30), endsAt: wall(1, 13, 30) }),
    ];
  } finally {
    if (originalZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalZone;
  }
}

async function ensureCover(db, eventId, image, now) {
  if (await db.mediaAsset.findFirst({ where: { eventId, kind: 'COVER', state: 'PUBLISHED' }, select: { id: true } })) return;
  if (!image) throw new Error('The active frontend must provide the approved demonstration cover.');
  const { optimizeImage } = require('./dist/media/media-processing');
  const { MediaStorage } = require('./dist/media/media-storage');
  const { ProviderQuota } = require('./dist/provider-quota');
  const { data, width, height } = await optimizeImage(Buffer.from(image, 'base64'));
  const id = demoId('cover');
  const draft = await db.mediaAsset.upsert({ where: { id }, update: {}, create: {
    id, organizationId, eventId, kind: 'COVER', state: 'WRITING', width, height, bytes: data.length,
    altText: 'Atelier comunitar demonstrativ', cleanupAt: new Date(+now + 30 * minute),
  } });
  if (draft.eventId !== eventId || draft.bytes !== data.length || draft.state !== 'WRITING') {
    throw new Error('Review the incomplete demonstration cover before retrying.');
  }
  const quota = new ProviderQuota();
  const storage = new MediaStorage(quota);
  try {
    await storage.put(id, data);
    await db.mediaAsset.update({ where: { id }, data: { state: 'PUBLISHED', cleanupAt: null, publishedAt: now } });
  } finally {
    storage.onModuleDestroy();
    await quota.onModuleDestroy();
  }
}

async function prepare(db, now, windows, round, credentials) {
  const { hash } = require('argon2');
  const { localDate, shiftTiming } = require('./dist/eligibility/eligibility-rules');
  const eventId = demoId('event');
  const locationId = demoId('location');
  const ids = Object.fromEntries(Object.keys(participants).map((name) => [name, demoId('account/' + name, round)]));
  const existing = await db.identityAccount.findMany({ where: { id: { in: Object.values(ids) } }, select: { id: true } });
  const existingIds = new Set(existing.map(({ id }) => id));
  const hashes = {};
  for (const name of Object.keys(participants)) {
    const value = credentials[name];
    if (value?.email !== 'demo-' + round + '-' + name.toLowerCase() + '@example.invalid' || typeof value.password !== 'string' || value.password.length < 24) {
      throw new Error('Invalid demonstration credential set.');
    }
    if (!existingIds.has(ids[name])) hashes[name] = await hash(value.password);
  }
  return db.$transaction(async (tx) => {
    const policy = await tx.planningPolicy.findUniqueOrThrow({ where: { organizationId } });
    for (const { startsAt, endsAt, pause } of windows) {
      if (!shiftTiming({ startsAt, endsAt, breaks: pause ? [pause] : [] }, policy).valid) throw new Error('A planned demonstration shift is invalid.');
    }
    const event = await tx.planningEvent.upsert({ where: { id: eventId }, update: {}, create: {
      id: eventId, organizationId, title, demonstration: true, publishedAt: now,
      description: 'Atelier sintetic de pregătire a unui eveniment comunitar. Echipele primesc participanții, distribuie materiale, sprijină activitățile și comunică programul. Turele acoperă înscrieri, prezență la locație, pauze, pontaj și documente demonstrative.',
    } });
    if (!event.demonstration || event.organizationId !== organizationId) throw new Error('Demonstration event identifier collision.');
    const birthDate = new Date('1991-04-04T00:00:00Z');
    for (const [name, role] of Object.entries(participants)) {
      if (existingIds.has(ids[name])) continue;
      const activeVolunteer = role === 'VOLUNTEER' && name !== 'pending';
      await tx.identityAccount.create({ data: {
        id: ids[name], email: credentials[name].email, role, organizationId, locale: 'ro',
        passwordHash: hashes[name], emailVerifiedAt: now, activatedAt: now, approvedAt: activeVolunteer ? now : undefined,
        canApprove: name === 'organizer',
        profile: { create: { firstName: 'Test', lastName: roleNames[name], locality: 'Sibiu', birthDate } },
      } });
      if (name === 'organizer') await tx.trainingPermission.create({ data: { accountId: ids[name] } });
      if (!activeVolunteer) continue;
      await tx.volunteerAvailability.create({ data: {
        accountId: ids[name], weekly: Array.from({ length: 7 }, (_, index) => ({ weekday: index + 1,
          intervals: [{ startMinute: 0, endMinute: 1440 }] })), exceptions: [],
      } });
      await tx.trainingRecord.create({ data: {
        accountId: ids[name], type: 'GENERAL', domain: 'Orientare demonstrativă', trainer: 'Formator sintetic',
        completedOn: new Date('2026-01-01T00:00:00Z'), confirmedAt: now, confirmedBy: ids.organizer,
      } });
      if (name !== 'unverified') await tx.volunteerIdentityVerification.create({ data: {
        accountId: ids[name], result: 'VERIFIED', verifiedAt: now, verifierId: ids.coordinator, physical: true, locality: 'Sibiu',
      } });
    }
    await tx.planningCoordinator.createMany({ skipDuplicates: true, data: [ids.organizer, ids.coordinator].map((accountId) => ({ accountId, eventId })) });
    await tx.planningLocation.upsert({ where: { id: locationId }, update: {}, create: { id: locationId, eventId, name: 'Sala demonstrativă', address: 'Sibiu · locație sintetică' } });
    await tx.attendancePolicy.upsert({ where: { eventId }, update: {}, create: {
      eventId, onsiteRequired: true, checkInBeforeMinutes: 15, checkOutAfterMinutes: 30,
    } });
    const shiftIds = new Map(windows.map(({ name }) => [name, demoId('shift/' + name, round)]));
    if (await tx.planningShift.count({ where: { id: { in: [...shiftIds.values()] } } })) return eventId;

    const accountRequests = new Map();
    const request = async (name) => {
      if (accountRequests.has(name)) return accountRequests.get(name);
      const accountId = ids[name];
      const row = await tx.participationRequest.findFirst({ where: { accountId, eventId, closedAt: null }, select: { id: true } })
        ?? await tx.participationRequest.create({ data: { accountId, eventId }, select: { id: true } });
      accountRequests.set(name, row.id);
      return row.id;
    };
    for (const { name, roleId, startsAt, endsAt, pause } of windows) {
      const shiftId = shiftIds.get(name);
      await tx.planningShift.create({ data: { id: shiftId, eventId, locationId, startsAt, endsAt } });
      if (pause) await tx.planningBreak.create({ data: { shiftId, ...pause } });
      await tx.planningPosition.create({ data: {
        id: demoId('position/' + name, round), shiftId, roleId, capacity: name === 'future-overlap' ? 1 : 3,
        tasks: 'Sarcini sintetice pentru proba de organizare a atelierului.',
      } });
    }
    async function place(name, shift, state) {
      const id = demoId('placement/' + name + '/' + shift, round);
      await tx.participationPlacement.create({ data: { id, requestId: await request(name), positionId: demoId('position/' + shift, round),
        proposedBy: ids.coordinator, state } });
      return id;
    }
    async function confirmedDocument(name) {
      const accountId = ids[name];
      await tx.attendanceDocument.upsert({ where: { eventId_accountId: { eventId, accountId } }, update: {}, create: {
        eventId, accountId, confirmed: true, minorChecksConfirmed: false, contractNumber: 'DEMO-' + name.toUpperCase(),
        contractDate: new Date('2026-01-02T00:00:00Z'), verifiedAt: now, verifiedBy: ids.coordinator,
      } });
    }
    for (const [name, shift] of [['scanner', 'active-qr'], ['longShift', 'active-long']]) {
      const placementId = await place(name, shift, 'CONFIRMED');
      await confirmedDocument(name);
      await tx.participationJob.upsert({ where: { kind_targetId: { kind: 'ATTENDANCE', targetId: placementId } }, update: {},
        create: { kind: 'ATTENDANCE', targetId: placementId, dueAt: windows.find((item) => item.name === shift).endsAt } });
    }
    await place('occupied', 'future-overlap', 'CONFIRMED');
    await place('unverified', 'future-open', 'PROPOSED');
    await place('applicant', 'future-sequence', 'DECLINED');
    await request('applicant');
    await confirmedDocument('history');
    for (const [name, state] of [['history-document', 'VALIDATED'], ['history-review', 'REVIEW']]) {
      const { startsAt, endsAt, pause } = windows.find((item) => item.name === name);
      const placementId = await place('history', name, 'CONFIRMED');
      const creditedSpans = pause ? [[+startsAt, +pause.startsAt], [+pause.endsAt, +endsAt]] : [[+startsAt, +endsAt]];
      await tx.attendanceTimesheet.create({ data: {
        placementId, state, day: localDate(startsAt), plannedStartsAt: startsAt, plannedEndsAt: endsAt, onsiteRequired: true,
        issues: state === 'REVIEW' ? ['PRESENCE_UNCONFIRMED'] : [],
        ...(state === 'VALIDATED' && { validatedMilliseconds: creditedSpans.reduce((sum, [a, b]) => sum + b - a, 0), creditedSpans }),
      } });
      const visit = await tx.attendanceInterval.create({ data: { placementId, startsAt, endsAt,
        status: state === 'VALIDATED' ? 'VALIDATED' : 'PENDING', decidedAt: state === 'VALIDATED' ? startsAt : null,
        decidedBy: state === 'VALIDATED' ? ids.coordinator : null } });
      if (pause) await tx.attendanceBreak.create({ data: { intervalId: visit.id, ...pause } });
    }
    const thread = await tx.messageThread.upsert({ where: { eventId_volunteerId: { eventId, volunteerId: ids.scanner } }, update: {},
      create: { eventId, volunteerId: ids.scanner } });
    await tx.privateMessage.createMany({ skipDuplicates: true, data: [{
      threadId: thread.id, senderId: ids.coordinator, fromVolunteer: false, operationId: demoId('message-welcome'),
      text: 'Mesaj sintetic. Ne întâlnim în sala de test înainte de începerea activității.',
    }] });
    await tx.accountApprovalNotice.upsert({ where: { accountId: ids.scanner }, update: {},
      create: { accountId: ids.scanner, locale: 'ro', createdAt: now, availableAt: now, state: 'EXPIRED' } });
    return eventId;
  }, { timeout: 20_000 });
}

async function run(mode, round) {
  assertStaging(process.env);
  if (!['--preview', '--apply'].includes(mode) || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(round ?? '')) {
    throw new Error('Use --preview or --apply with a demonstration round ID.');
  }
  const { PrismaService } = require('./dist/prisma.service');
  const db = new PrismaService();
  try {
    const [{ now }] = await db.$queryRaw`SELECT clock_timestamp() AS now`;
    const policy = await db.planningPolicy.findUniqueOrThrow({ where: { organizationId } });
    const proposed = buildWindows(now, policy);
    const existing = await db.planningShift.findMany({ where: { id: { in: proposed.map(({ name }) => demoId('shift/' + name, round)) } } });
    const windows = existing.length ? proposed.map((item) => {
      const row = existing.find(({ id }) => id === demoId('shift/' + item.name, round));
      if (!row?.startsAt || !row.endsAt) throw new Error('The demonstration round is incomplete.');
      return { ...item, startsAt: row.startsAt, endsAt: row.endsAt };
    }) : proposed;
    if (mode === '--apply') {
      if (windows.some(({ name, endsAt }) => name.startsWith('active-') && +endsAt - +now < 10 * minute)) {
        throw new Error('Choose a new round within a time window with at least ten minutes left.');
      }
      const { credentials, image } = JSON.parse(readFileSync(0, 'utf8'));
      const id = await prepare(db, now, windows, round, credentials);
      await ensureCover(db, id, image, now);
    }
    console.log(JSON.stringify({ eventId: demoId('event'), title, mode, round,
      shifts: windows.map(({ name, startsAt, endsAt }) => ({ name, startsAt, endsAt })) }));
  } finally {
    await db.$disconnect();
  }
}

module.exports = { assertStaging, buildWindows, demoId };
if (process.argv[1] === '--execute') void run(process.argv[2], process.argv[3]).catch((error) => {
  console.error('Demonstration preparation stopped.', error?.name, error?.code ?? '');
  process.exitCode = 1;
});
