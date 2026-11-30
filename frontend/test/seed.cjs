const { PrismaPg } = require('@prisma/adapter-pg');
const { PrismaClient } = require('./dist/generated/prisma/client');
const argon2 = require('argon2');

async function seed() {
  if (process.env.NODE_ENV !== 'test' || !process.env.FRONTEND_TEST_PASSWORD) throw new Error('Use an isolated test database.');
  const db = new PrismaClient({adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL })});
  const organizationId = 'voluntrack';
  try {
    const now = new Date();
    const passwordHash = await argon2.hash(process.env.FRONTEND_TEST_PASSWORD);
    const make = (role, label) => db.identityAccount.create({ data: {
      email: label + '@example.invalid', role, organizationId, locale: 'ro', passwordHash,
      emailVerifiedAt: now, activatedAt: now, approvedAt: role === 'VOLUNTEER' ? now : undefined,
      profile: {create: {firstName: 'Test', lastName: label, locality: 'Sibiu', birthDate: new Date('1990-01-01')}},
    } });
    const volunteer = await make('VOLUNTEER', 'volunteer');
    const coordinator = await make('COORDINATOR', 'coordinator');
    const scanner = await make('VOLUNTEER', 'scanner');
    await make('ADMIN', 'administrator');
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
    for (const attendee of [volunteer, scanner]) {
      await db.volunteerAvailability.create({data: {
        accountId: attendee.id, weekly: Array.from({length:7}, (_,i) => ({weekday:i+1, intervals:[{startMinute:0,endMinute:1440}]})), exceptions: [],
      }});
      await db.volunteerIdentityVerification.create({data: {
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
      eventId: live.id, locationId: liveSite.id, startsAt: new Date(+now - 5 * 60_000), endsAt: new Date(+now + 60 * 60_000),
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
