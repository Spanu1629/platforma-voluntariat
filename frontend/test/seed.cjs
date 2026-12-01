const { PrismaPg } = require('@prisma/adapter-pg');
const { PrismaClient } = require('./dist/generated/prisma/client');
const argon2 = require('argon2');

function scannerShift(now) {
  const minute = 60_000;
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const tomorrow = new Date(midnight);
  tomorrow.setDate(midnight.getDate() + 1);
  if (+tomorrow - +now < 10 * minute) {
    return { startsAt: tomorrow, endsAt: new Date(+tomorrow + 60 * minute) };
  }
  return {
    startsAt: new Date(Math.max(+midnight, +now - 5 * minute)),
    endsAt: new Date(Math.min(+tomorrow, +now + 60 * minute)),
  };
}

async function seed() {
  if (process.env.NODE_ENV !== 'test' || !process.env.FRONTEND_TEST_PASSWORD) throw new Error('Use an isolated test database.');
  process.env.TZ = 'Europe/Bucharest';
  const db = new PrismaClient({adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL })});
  const organizationId = 'voluntrack';
  try {
    const now = new Date();
    const passwordHash = await argon2.hash(process.env.FRONTEND_TEST_PASSWORD);
    const make = (role, label) => db.identityAccount.create({ data: {
      email: label + '@example.invalid', role, organizationId, locale: 'ro', passwordHash,
      emailVerifiedAt: now, activatedAt: now, approvedAt: role === 'VOLUNTEER' && label !== 'unapproved' ? now : undefined,
      profile: {create: {firstName: 'Test', lastName: label, locality: 'Sibiu', birthDate: new Date('1990-01-01')}},
    } });
    const volunteer = await make('VOLUNTEER', 'volunteer');
    const unverified = await make('VOLUNTEER', 'unverified');
    const coordinator = await make('COORDINATOR', 'coordinator');
    const scanner = await make('VOLUNTEER', 'scanner');
    await make('ADMIN', 'administrator');
    await make('VOLUNTEER', 'unapproved');
    const startsAt = new Date(+now + 4 * 86400000);
    startsAt.setUTCHours(8,0,0,0);
    const endsAt = new Date(+startsAt + 3 * 3600000);
    const draft = await db.planningEvent.create({data: {
      organizationId, title: 'Eveniment sintetic de integrare', description: 'Atelier sintetic pentru verificarea interfeței.',
      publishedAt: now, coordinators: {create: {accountId: coordinator.id}},
    }});
    const site = await db.planningLocation.create({data: {eventId: draft.id, name: 'Locație sintetică', address: 'Sibiu'}});
    const shift = await db.planningShift.create({data: {eventId: draft.id, locationId: site.id, startsAt, endsAt}});
    await db.planningPosition.create({data: {shiftId: shift.id, capacity: 1, roleId: 'materials-distribution', tasks: 'Sortarea materialelor'}});
    const checkEvent = await db.planningEvent.create({data: {
      organizationId, title: 'Verificare sintetică de identitate', description: 'Probă pentru trei sesiuni.',
      publishedAt: now, coordinators: {create: {accountId: coordinator.id}},
    }});
    const checkSite = await db.planningLocation.create({data: {eventId: checkEvent.id, name: 'Locație de verificare'}});
    const checkShift = await db.planningShift.create({data: {eventId: checkEvent.id, locationId: checkSite.id, startsAt, endsAt}});
    await db.planningPosition.create({data: {shiftId: checkShift.id, capacity: 1, roleId: 'materials-distribution'}});
    for (const attendee of [volunteer, scanner, unverified]) {
      await db.volunteerAvailability.create({data: {
        accountId: attendee.id, weekly: Array.from({length:7}, (_,i) => ({weekday:i+1, intervals:[{startMinute:0,endMinute:1440}]})), exceptions: [],
      }});
      if (attendee.id !== unverified.id) await db.volunteerIdentityVerification.create({data: {
        accountId: attendee.id, result: 'VERIFIED', verifiedAt: now, verifierId: coordinator.id, physical: true, locality: 'Sibiu',
      }});
      await db.trainingRecord.create({data: {accountId: attendee.id, type:'GENERAL', domain: 'Orientare voluntari',
        trainer:'Coordonator sintetic', completedOn: new Date(now.toISOString().slice(0,10)), confirmedBy: coordinator.id, confirmedAt: now}});
    }

    const live = await db.planningEvent.create({data: {
      organizationId, title: 'Prezență sintetică de integrare', description: 'Probă sintetică pentru cameră și confirmarea la locație.',
      publishedAt: now, coordinators: {create: {accountId: coordinator.id}}, attendancePolicy: {
        create: {onsiteRequired: true, checkInBeforeMinutes: 15, checkOutAfterMinutes: 30},
      },
    }});
    const liveSite = await db.planningLocation.create({data: {eventId: live.id, name: 'Sala de test'}});
    const liveShift = await db.planningShift.create({data: {
      eventId: live.id, locationId: liveSite.id, ...scannerShift(now),
    }});
    const livePosition = await db.planningPosition.create({data: {shiftId: liveShift.id, capacity: 1, roleId: 'materials-distribution'}});
    const request = await db.participationRequest.create({data: {accountId: scanner.id, eventId: live.id}});
    await db.participationPlacement.create({data: {requestId: request.id, positionId: livePosition.id, proposedBy: coordinator.id, state:'CONFIRMED'}});
    await db.attendanceDocument.create({data: {
      accountId: scanner.id, eventId: live.id, confirmed:true, minorChecksConfirmed:false, contractNumber:'SYNTHETIC-1',
      contractDate:new Date(now.toISOString().slice(0,10)), verifiedAt:now, verifiedBy:coordinator.id,
    }});
  } finally {
    await db.$disconnect();
  }
}

seed().catch((error) => { console.error('Frontend fixture failed:', error.name, error.code ?? ''); process.exitCode = 1; });
