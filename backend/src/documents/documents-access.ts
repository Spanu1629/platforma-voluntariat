import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { IdentityRole, Prisma } from '../generated/prisma/client';
import { IdentityService } from '../identity/identity.service';
import { nowInDatabase, requireCoordinator } from '../participation/participation-store';
import { lockEvent } from '../planning/planning-store';

export async function documentScope(
  tx: Prisma.TransactionClient, identity: IdentityService, token: string | undefined,
  eventId: string, ids: string[], roles: IdentityRole[],
) {
  const actor = await identity.principalWithAccounts(tx, token, ids, (account) => {
    if (!roles.includes(account.role)) throw new NotFoundException();
  });
  const event = await lockEvent(tx, eventId, actor.organizationId);
  if (actor.role === 'COORDINATOR') await requireCoordinator(tx, actor.id, eventId);
  return { actor, event, now: await nowInDatabase(tx) };
}

export function requireDocumentRole(role: IdentityRole, expected: IdentityRole) {
  if (role !== expected) throw new ForbiddenException();
}
