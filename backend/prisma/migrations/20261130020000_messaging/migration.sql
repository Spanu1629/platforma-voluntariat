BEGIN;

CREATE TYPE "AnnouncementAudience" AS ENUM ('CONFIRMED', 'OFFERED', 'WAITLIST', 'ORGANIZATION');
CREATE TYPE "AnnouncementEmailState" AS ENUM ('PENDING', 'SENT', 'SKIPPED', 'REVIEW', 'NOT_SENT');

ALTER TABLE "PlanningEvent" ADD COLUMN "messagingEndedAt" TIMESTAMPTZ(3);
CREATE INDEX "PlanningEvent_messagingEndedAt_idx" ON "PlanningEvent" ("messagingEndedAt");
WITH event_end AS (
  SELECT e.id, greatest(
    max(s."endsAt") FILTER (WHERE s."canceledAt" IS NULL),
    max(s."canceledAt") FILTER (WHERE s."canceledAt" >= e."publishedAt"
      AND s."canceledAt" < s."startsAt" AND s."endsAt" IS NOT NULL)
  ) AS ended_at
  FROM "PlanningEvent" e
  JOIN "PlanningShift" s ON s."eventId" = e.id
  WHERE e."publishedAt" IS NOT NULL
  GROUP BY e.id
)
UPDATE "PlanningEvent" e SET "messagingEndedAt" = event_end.ended_at
FROM event_end WHERE e.id = event_end.id AND event_end.ended_at <= CURRENT_TIMESTAMP;

CREATE TABLE "MessageThread" (
  id UUID PRIMARY KEY,
  "eventId" UUID NOT NULL REFERENCES "PlanningEvent"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "volunteerId" UUID NOT NULL REFERENCES "IdentityAccount"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "volunteerReadThrough" BIGINT NOT NULL DEFAULT 0,
  "coordinatorReadThrough" BIGINT NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX "MessageThread_eventId_volunteerId_key" ON "MessageThread" ("eventId", "volunteerId");
CREATE INDEX "MessageThread_volunteerId_idx" ON "MessageThread" ("volunteerId");

CREATE TABLE "PrivateMessage" (
  id BIGSERIAL PRIMARY KEY,
  "threadId" UUID NOT NULL REFERENCES "MessageThread"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "senderId" UUID REFERENCES "IdentityAccount"(id) ON DELETE SET NULL ON UPDATE CASCADE,
  "fromVolunteer" BOOLEAN NOT NULL,
  "operationId" UUID NOT NULL,
  text TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "PrivateMessage_threadId_senderId_operationId_key" ON "PrivateMessage" ("threadId", "senderId", "operationId");
CREATE INDEX "PrivateMessage_threadId_id_idx" ON "PrivateMessage" ("threadId", id);
CREATE INDEX "PrivateMessage_senderId_idx" ON "PrivateMessage" ("senderId");

CREATE TABLE "Announcement" (
  id UUID PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "eventId" UUID REFERENCES "PlanningEvent"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "publishedBy" UUID REFERENCES "IdentityAccount"(id) ON DELETE SET NULL ON UPDATE CASCADE,
  "operationId" UUID NOT NULL,
  digest TEXT NOT NULL,
  audiences "AnnouncementAudience"[],
  "publishedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "recipientCount" INTEGER NOT NULL
);
CREATE UNIQUE INDEX "Announcement_publishedBy_operationId_key" ON "Announcement" ("publishedBy", "operationId");
CREATE INDEX "Announcement_publishedAt_idx" ON "Announcement" ("publishedAt");
CREATE INDEX "Announcement_organizationId_eventId_publishedAt_idx" ON "Announcement" ("organizationId", "eventId", "publishedAt");

CREATE TABLE "AnnouncementRecipient" (
  id UUID PRIMARY KEY,
  "announcementId" UUID NOT NULL REFERENCES "Announcement"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "accountId" UUID NOT NULL REFERENCES "IdentityAccount"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  title TEXT NOT NULL,
  text TEXT NOT NULL,
  "mailLink" TEXT,
  "mailFrom" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "readAt" TIMESTAMPTZ(3),
  "emailState" "AnnouncementEmailState" NOT NULL DEFAULT 'PENDING',
  attempts INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "leaseUntil" TIMESTAMPTZ(3),
  "firstAttemptAt" TIMESTAMPTZ(3),
  "reviewedAt" TIMESTAMPTZ(3),
  "reviewReference" TEXT
);
CREATE UNIQUE INDEX "AnnouncementRecipient_announcementId_accountId_key" ON "AnnouncementRecipient" ("announcementId", "accountId");
CREATE INDEX "AnnouncementRecipient_accountId_createdAt_id_idx" ON "AnnouncementRecipient" ("accountId", "createdAt", id);
CREATE INDEX "AnnouncementRecipient_emailState_availableAt_idx" ON "AnnouncementRecipient" ("emailState", "availableAt");

GRANT SELECT, INSERT ON "MessageThread", "PrivateMessage", "Announcement", "AnnouncementRecipient" TO voluntrack_app;
GRANT UPDATE ("updatedAt", "volunteerReadThrough", "coordinatorReadThrough") ON "MessageThread" TO voluntrack_app;
GRANT UPDATE ("mailFrom", "emailState", "readAt", attempts, "availableAt", "leaseUntil", "firstAttemptAt", "reviewedAt", "reviewReference")
  ON "AnnouncementRecipient" TO voluntrack_app;
GRANT USAGE ON SEQUENCE "PrivateMessage_id_seq" TO voluntrack_app;

ALTER TABLE "PrivacyErasure" DROP CONSTRAINT "PrivacyErasure_scope_check",
  ADD CONSTRAINT "PrivacyErasure_scope_check" CHECK (scope IN ('ACCOUNT', 'ATTENDANCE', 'ARCHIVE', 'THREAD'));

CREATE FUNCTION public.messaging_expire_event(event_id uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH expired AS (
    DELETE FROM public."MessageThread" t USING public."PlanningEvent" e
    WHERE t."eventId" = e.id AND e.id = event_id AND
      e."messagingEndedAt" + INTERVAL '12 months' <= CURRENT_TIMESTAMP
    RETURNING t.id, t."eventId"
  ), recorded AS (
    INSERT INTO public."PrivacyErasure" (id, scope, "subjectId", "eventId")
    SELECT gen_random_uuid(), 'THREAD', id, "eventId" FROM expired
    RETURNING id
  )
  SELECT EXISTS (SELECT 1 FROM recorded)
$$;
REVOKE ALL ON FUNCTION public.messaging_expire_event(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.messaging_expire_event(uuid) TO voluntrack_app;

CREATE FUNCTION public.messaging_retention_tick() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  event_id uuid;
BEGIN
  IF NOT pg_try_advisory_xact_lock(19820921, 3) THEN RETURN false; END IF;
  FOR event_id IN
    SELECT e.id FROM public."PlanningEvent" e
    WHERE e."messagingEndedAt" + INTERVAL '12 months' <= CURRENT_TIMESTAMP
      AND EXISTS (SELECT 1 FROM public."MessageThread" t WHERE t."eventId" = e.id)
    ORDER BY e.id LIMIT 25 FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM public.messaging_expire_event(event_id);
  END LOOP;
  DELETE FROM public."Announcement" a WHERE id IN (
    SELECT id FROM public."Announcement"
    WHERE "publishedAt" <= CURRENT_TIMESTAMP - INTERVAL '2160 hours'
    ORDER BY "publishedAt", id LIMIT 100
  );
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.messaging_retention_tick() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.messaging_retention_tick() TO voluntrack_app;

-- A restored PENDING row may represent a send accepted after the snapshot.
CREATE FUNCTION public.messaging_prepare_restore() RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  changed integer;
BEGIN
  UPDATE public."AnnouncementRecipient" SET "emailState" = 'REVIEW', "leaseUntil" = NULL
  WHERE "emailState" = 'PENDING';
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END;
$$;
REVOKE ALL ON FUNCTION public.messaging_prepare_restore() FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.privacy_replay_erasure(action text, subject uuid, event_id uuid, erased_at timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF action = 'ACCOUNT' AND event_id IS NULL THEN
    UPDATE public."IdentityAccount" SET "closedAt" = coalesce("closedAt", erased_at),
      "disabledAt" = coalesce("closedAt", erased_at), "passwordHash" = NULL, "canApprove" = false
      WHERE id = subject;
    PERFORM public.privacy_erase_account(subject);
  ELSIF action = 'ATTENDANCE' AND event_id IS NOT NULL THEN
    PERFORM 1 FROM public."IdentityAccount" a WHERE a.id = subject FOR UPDATE;
    PERFORM 1 FROM public."PlanningEvent" e WHERE e.id = event_id FOR UPDATE;
    PERFORM public.privacy_clear_attendance(subject, event_id);
  ELSIF action = 'ARCHIVE' AND event_id IS NOT NULL THEN
    DELETE FROM public."PrivacyArchive" a WHERE a.id = subject AND a."eventId" = event_id;
  ELSIF action = 'THREAD' AND event_id IS NOT NULL THEN
    DELETE FROM public."MessageThread" t WHERE t.id = subject AND t."eventId" = event_id;
  ELSE
    RAISE EXCEPTION 'Invalid privacy journal entry.';
  END IF;
END;
$$;

COMMIT;
