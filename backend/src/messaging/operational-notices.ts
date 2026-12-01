import type { IdentityAccount, ParticipationNotice, Prisma } from '../generated/prisma/client';

export const noticeCutoff = (now: Date) => new Date(+now - 90 * 24 * 60 * 60_000);

const labels: Record<string, [string, string]> = {
  PARTICIPATION_REQUEST_OPENED: ['Solicitare nouă de participare', 'New participation request'],
  PARTICIPATION_REQUEST_WITHDRAWN: ['Solicitare de participare retrasă', 'Participation request withdrawn'],
  PLACEMENT_PROPOSED: ['Propunere de repartizare', 'Placement proposal'],
  PLACEMENT_OFFERED: ['Loc disponibil pentru repartizare', 'Placement seat offered'],
  PLACEMENT_CONFIRMED: ['Repartizare confirmată', 'Placement confirmed'],
  PLACEMENT_DECLINED: ['Repartizare refuzată', 'Placement declined'],
  PLACEMENT_EXPIRED: ['Propunere de repartizare expirată', 'Placement offer expired'],
  PLACEMENT_WITHDRAWN: ['Repartizare retrasă', 'Placement withdrawn'],
  PLACEMENT_REPLACED: ['Repartizare înlocuită', 'Placement replaced'],
  PLACEMENT_CANCELED: ['Repartizare anulată', 'Placement cancelled'],
  PLACEMENT_QUEUED: ['Înscriere pe lista de așteptare', 'Added to the waiting list'],
  PLACEMENT_REJOINED: ['Reintrare pe lista de așteptare', 'Rejoined the waiting list'],
  PLACEMENT_SUSPENDED: ['Poziție suspendată pe lista de așteptare', 'Waiting-list position suspended'],
  EVENT_CONFIGURATION_CHANGED: ['Eveniment actualizat', 'Event updated'],
  IDENTITY_REVIEW_REQUESTED: ['Solicitare nouă de verificare a identității', 'New identity check request'],
  IDENTITY_REVIEW_ASSIGNED: ['Coordonator desemnat pentru verificarea identității', 'Coordinator assigned for identity check'],
  IDENTITY_REVIEW_UNASSIGNED: ['Desemnare retrasă pentru verificarea identității', 'Identity check assignment withdrawn'],
  IDENTITY_REVIEW_VERIFIED: ['Identitate verificată fizic', 'Identity verified in person'],
  IDENTITY_REVIEW_REJECTED: ['Verificarea identității a fost respinsă', 'Identity check declined'],
  IDENTITY_REVIEW_COMPLETED: ['Verificare a identității finalizată', 'Identity check completed'],
};

export async function operationalNoticeScope(tx: Prisma.TransactionClient, actor: IdentityAccount, now: Date) {
  const events = actor.role === 'COORDINATOR' ? await tx.planningCoordinator.findMany({
    where: { accountId: actor.id, revokedAt: null, event: { organizationId: actor.organizationId } },
    select: { eventId: true },
  }) : undefined;
  return { accountId: actor.id, createdAt: { gt: noticeCutoff(now) },
    kind: { in: Object.keys(labels) }, ...(events && { eventId: { in: events.map(({ eventId }) => eventId) } }) };
}

export function operationalNoticeView(row: ParticipationNotice, actor: IdentityAccount, title: string | null | undefined) {
  const ro = actor.locale === 'ro';
  return { id: row.inboxId, kind: row.kind, announcementId: null,
    title: labels[row.kind][ro ? 0 : 1], text: title ?? (ro ? 'Eveniment VolunTrack' : 'VolunTrack event'),
    publishedAt: row.createdAt, readAt: row.readAt, eventId: row.eventId };
}
