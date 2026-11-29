BEGIN;

-- Version 1 did not persist the official PDF fields. Preserve the originals
-- before removing the old rendering source if the feature was ever used.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "CertificateIssue" c WHERE c.mode = 'OFFICIAL' AND c."templateVersion" = 1
      AND (coalesce(left(c.snapshot->'legacyPdfs'->>'certificate', 7), '') <> 'JVBERi0'
        OR coalesce(left(c.snapshot->'legacyPdfs'->>'report', 7), '') <> 'JVBERi0')
  ) THEN
    RAISE EXCEPTION 'Import the original official PDFs before migrating. See docs/privacy/restore.md.';
  END IF;
END;
$$;

ALTER TABLE "IdentityAccount"
  ADD COLUMN "privacyVersion" TEXT,
  ADD COLUMN "privacyLocale" TEXT,
  ADD COLUMN "privacyAcknowledgedAt" TIMESTAMPTZ(3),
  ADD COLUMN "closedAt" TIMESTAMPTZ(3),
  ADD CONSTRAINT "IdentityAccount_privacy_ack_check" CHECK (
    ("privacyVersion" IS NULL AND "privacyLocale" IS NULL AND "privacyAcknowledgedAt" IS NULL) OR
    ("privacyVersion" IS NOT NULL AND "privacyLocale" IS NOT NULL AND "privacyLocale" IN ('ro', 'en') AND "privacyAcknowledgedAt" IS NOT NULL)
  ),
  ADD CONSTRAINT "IdentityAccount_closure_check" CHECK ("closedAt" IS NULL OR ("disabledAt" IS NOT NULL AND "closedAt" = "disabledAt"));

CREATE INDEX "IdentityAccount_closedAt_idx" ON "IdentityAccount" ("closedAt");

DROP FUNCTION public.finish_document_photo_cleanup(uuid, integer);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'voluntrack_documents_worker') THEN
    EXECUTE format('REVOKE CONNECT ON DATABASE %I FROM voluntrack_documents_worker', current_database());
    REVOKE USAGE ON SCHEMA public FROM voluntrack_documents_worker;
  END IF;
END;
$$;
DROP TABLE "IdentityPhotoReview";
DROP TYPE "IdentityPhotoState";

ALTER TABLE "VolunteerIdentityVerification" ADD COLUMN physical BOOLEAN NOT NULL DEFAULT false, ADD COLUMN locality TEXT;
UPDATE "VolunteerIdentityVerification" SET "invalidatedAt" = clock_timestamp() WHERE "invalidatedAt" IS NULL;
INSERT INTO "EligibilityReview" (id, "subjectId", reason)
SELECT gen_random_uuid(), "accountId", 'IDENTITY_INVALIDATED' FROM "VolunteerIdentityVerification" WHERE result = 'VERIFIED';

CREATE TABLE "IdentityVerificationRequest" (
  id UUID PRIMARY KEY,
  "accountId" UUID NOT NULL REFERENCES "IdentityAccount"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "eventId" UUID NOT NULL REFERENCES "PlanningEvent"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "profileRevision" INTEGER NOT NULL,
  "coordinatorId" UUID,
  "requestedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "IdentityVerificationRequest_accountId_key" ON "IdentityVerificationRequest" ("accountId");
CREATE INDEX "IdentityVerificationRequest_eventId_requestedAt_idx" ON "IdentityVerificationRequest" ("eventId", "requestedAt");
GRANT SELECT, INSERT, UPDATE, DELETE ON "IdentityVerificationRequest" TO voluntrack_app;

CREATE FUNCTION public.record_physical_identity(review_id uuid, reviewer uuid, revision integer,
  outcome public."IdentityVerificationResult") RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  target public."IdentityVerificationRequest"%ROWTYPE;
  now_at timestamptz := clock_timestamp();
  verified_locality text;
BEGIN
  SELECT * INTO target FROM public."IdentityVerificationRequest" WHERE id = review_id;
  IF NOT FOUND THEN RETURN false; END IF;

  PERFORM 1 FROM public."IdentityAccount" a WHERE a.id IN (target."accountId", reviewer) ORDER BY a.id FOR UPDATE;
  PERFORM 1 FROM public."PlanningEvent" WHERE id = target."eventId" FOR UPDATE;

  SELECT r.*, p.locality INTO target.id, target."accountId", target."eventId", target."profileRevision",
    target."coordinatorId", target."requestedAt", verified_locality
  FROM public."IdentityVerificationRequest" r
  JOIN public."IdentityProfile" p ON p."accountId" = r."accountId" AND p."identityRevision" = revision
  JOIN public."PlanningEvent" e ON e.id = r."eventId"
  JOIN public."IdentityAccount" v ON v.id = r."accountId" AND v."organizationId" = e."organizationId"
  JOIN public."IdentityAccount" c ON c.id = reviewer AND c."organizationId" = e."organizationId"
  JOIN public."PlanningCoordinator" pc ON pc."eventId" = e.id AND pc."accountId" = c.id AND pc."revokedAt" IS NULL
  WHERE r.id = review_id AND r."coordinatorId" = reviewer AND r."profileRevision" = revision
    AND v.role = 'VOLUNTEER' AND v."disabledAt" IS NULL AND v."activatedAt" IS NOT NULL AND v."emailVerifiedAt" IS NOT NULL
    AND c.role = 'COORDINATOR' AND c."disabledAt" IS NULL AND c."activatedAt" IS NOT NULL AND c."emailVerifiedAt" IS NOT NULL
    AND p."firstName" IS NOT NULL AND p."lastName" IS NOT NULL AND p."birthDate" IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public."ParticipationRequest" pr
      WHERE pr."eventId" = e.id AND pr."accountId" = v.id AND (pr."closedAt" IS NULL OR EXISTS (
        SELECT 1 FROM public."ParticipationPlacement" pl
        JOIN public."AttendanceTimesheet" t ON t."placementId" = pl.id
        WHERE pl."requestId" = pr.id AND (t."validatedMilliseconds" > 0 OR EXISTS (
          SELECT 1 FROM public."AttendanceInterval" i WHERE i."placementId" = pl.id
        ))
      ))
    );
  IF NOT FOUND THEN RETURN false; END IF;

  INSERT INTO public."VolunteerIdentityVerification" ("accountId", result, "verifiedAt", "verifierId", physical, locality)
  VALUES (target."accountId", outcome, now_at, reviewer, true, verified_locality)
  ON CONFLICT ("accountId") DO UPDATE SET result = EXCLUDED.result, "verifiedAt" = EXCLUDED."verifiedAt",
    "verifierId" = EXCLUDED."verifierId", "invalidatedAt" = NULL, physical = true, locality = EXCLUDED.locality;
  INSERT INTO public."IdentityAudit" (id, "actorId", "targetId", action, "occurredAt")
  VALUES (gen_random_uuid(), reviewer, target."accountId", 'PHYSICAL_IDENTITY_' || outcome::text, now_at);
  INSERT INTO public."EligibilityReview" (id, "subjectId", reason)
  VALUES (gen_random_uuid(), target."accountId",
    (CASE WHEN outcome = 'VERIFIED' THEN 'IDENTITY_VERIFIED' ELSE 'IDENTITY_INVALIDATED' END)::public."EligibilityReviewReason");
  DELETE FROM public."IdentityVerificationRequest" WHERE id = review_id;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.record_physical_identity(uuid, uuid, integer, public."IdentityVerificationResult") FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_physical_identity(uuid, uuid, integer, public."IdentityVerificationResult") TO voluntrack_app;

ALTER TABLE "PlanningEvent" ADD COLUMN demonstration BOOLEAN NOT NULL DEFAULT false;
UPDATE "PlanningEvent" event SET demonstration = true
WHERE EXISTS (SELECT 1 FROM "CertificateIssue" c WHERE c."eventId" = event.id AND c.mode = 'DEMO')
  AND NOT EXISTS (SELECT 1 FROM "CertificateIssue" c WHERE c."eventId" = event.id AND c.mode = 'OFFICIAL');

ALTER TABLE "AttendanceDocument"
  ADD COLUMN "contractEndedOn" DATE,
  ADD COLUMN "retainThrough" DATE,
  ADD COLUMN "retentionReference" TEXT,
  ADD CHECK ("contractEndedOn" IS NULL OR "contractDate" IS NULL OR "contractEndedOn" >= "contractDate"),
  ADD CHECK (("retainThrough" IS NULL) = ("retentionReference" IS NULL));

CREATE INDEX "AttendanceDocument_contractEndedOn_idx" ON "AttendanceDocument" ("contractEndedOn");
ALTER TABLE "IdentityAudit" ADD COLUMN reference TEXT;
CREATE INDEX "IdentityAudit_occurredAt_idx" ON "IdentityAudit" ("occurredAt");
CREATE INDEX "PlanningAudit_occurredAt_idx" ON "PlanningAudit" ("occurredAt");
CREATE INDEX "ParticipationNotice_createdAt_idx" ON "ParticipationNotice" ("createdAt");

CREATE TABLE "PrivacyArchive" (
  id UUID PRIMARY KEY,
  "eventId" UUID NOT NULL,
  evidence JSONB NOT NULL,
  "contractEndedOn" DATE,
  "retainThrough" DATE,
  "retentionReference" TEXT,
  "archivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (("retainThrough" IS NULL) = ("retentionReference" IS NULL))
);
CREATE INDEX "PrivacyArchive_eventId_archivedAt_idx" ON "PrivacyArchive" ("eventId", "archivedAt");
CREATE INDEX "PrivacyArchive_contractEndedOn_idx" ON "PrivacyArchive" ("contractEndedOn");

CREATE TABLE "PrivacyErasure" (
  id UUID PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('ACCOUNT', 'ATTENDANCE', 'ARCHIVE')),
  "subjectId" UUID NOT NULL,
  "eventId" UUID,
  "erasedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "PrivacyErasure_erasedAt_idx" ON "PrivacyErasure" ("erasedAt");

CREATE FUNCTION public.privacy_clear_attendance(subject uuid, event_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
DECLARE
  placements uuid[];
BEGIN
  SELECT coalesce(array_agg(p.id), '{}'::uuid[]) INTO placements
  FROM public."ParticipationPlacement" p JOIN public."ParticipationRequest" r ON r.id = p."requestId"
  WHERE r."accountId" = subject AND r."eventId" = event_id;
  PERFORM 1 FROM public."PlanningPosition" pos JOIN public."ParticipationPlacement" p ON p."positionId" = pos.id
    WHERE p.id = ANY(placements) ORDER BY pos.id FOR UPDATE OF pos;
  DELETE FROM public."ParticipationJob" WHERE kind = 'ATTENDANCE' AND "targetId" = ANY(placements);
  DELETE FROM public."AttendanceBreak" b USING public."AttendanceInterval" i
    WHERE b."intervalId" = i.id AND i."placementId" = ANY(placements);
  DELETE FROM public."AttendanceInterval" WHERE "placementId" = ANY(placements);
  DELETE FROM public."AttendanceOperation" WHERE "placementId" = ANY(placements);
  DELETE FROM public."AttendanceRevision" WHERE "placementId" = ANY(placements);
  DELETE FROM public."AttendanceTimesheet" WHERE "placementId" = ANY(placements);
  DELETE FROM public."AttendanceDocument" WHERE "accountId" = subject AND "eventId" = event_id;
  DELETE FROM public."CertificateIssue" WHERE "accountId" = subject AND "eventId" = event_id;
END;
$$;
REVOKE ALL ON FUNCTION public.privacy_clear_attendance(uuid, uuid) FROM PUBLIC;

CREATE FUNCTION public.privacy_erase_account(subject uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
DECLARE
  account public."IdentityAccount"%ROWTYPE;
  event_id uuid;
  event_ids uuid[];
  current_day date := (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Bucharest')::date;
BEGIN
  SELECT * INTO account FROM public."IdentityAccount" a WHERE a.id = subject AND a."closedAt" IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT coalesce(array_agg(e.id ORDER BY e.id), '{}'::uuid[]) INTO event_ids
  FROM public."PlanningEvent" e
  WHERE e.id IN (
    SELECT r."eventId" FROM public."ParticipationRequest" r WHERE r."accountId" = subject
    UNION SELECT d."eventId" FROM public."AttendanceDocument" d WHERE d."accountId" = subject
    UNION SELECT c."eventId" FROM public."CertificateIssue" c WHERE c."accountId" = subject
    UNION SELECT c."eventId" FROM public."PlanningCoordinator" c WHERE c."accountId" = subject
    UNION SELECT r."eventId" FROM public."IdentityVerificationRequest" r WHERE r."accountId" = subject OR r."coordinatorId" = subject
  );
  PERFORM 1 FROM public."PlanningEvent" e WHERE e.id = ANY(event_ids) ORDER BY e.id FOR UPDATE;
  PERFORM 1 FROM public."PlanningPosition" position
    JOIN public."ParticipationPlacement" placement ON placement."positionId" = position.id
    JOIN public."ParticipationRequest" request ON request.id = placement."requestId"
    WHERE request."accountId" = subject ORDER BY position.id FOR UPDATE OF position;

  FOREACH event_id IN ARRAY event_ids LOOP
    INSERT INTO public."PrivacyArchive" (id, "eventId", evidence, "contractEndedOn", "retainThrough", "retentionReference")
    SELECT substr(encode(sha256(uuid_send(subject) || uuid_send(event_id)), 'hex'), 1, 32)::uuid, event_id,
      jsonb_build_object(
        'contract', CASE WHEN d."contractNumber" IS NULL THEN NULL ELSE jsonb_build_object(
          'contractNumber', d."contractNumber", 'contractDate', d."contractDate",
          'verifiedAt', d."verifiedAt", 'verifiedBy', d."verifiedBy", 'minorChecksConfirmed', d."minorChecksConfirmed") END,
        'volunteer', CASE WHEN p."firstName" IS NULL AND p."lastName" IS NULL THEN NULL ELSE
          jsonb_build_object('firstName', p."firstName", 'lastName', p."lastName") END,
        'timesheets', evidence.timesheets,
        'issues', evidence.issues),
      d."contractEndedOn", d."retainThrough", d."retentionReference"
    FROM (SELECT subject AS id) selected
    LEFT JOIN public."AttendanceDocument" d ON d."accountId" = selected.id AND d."eventId" = event_id
    LEFT JOIN public."IdentityProfile" p ON p."accountId" = selected.id
    CROSS JOIN LATERAL (
      SELECT
        (SELECT jsonb_agg(jsonb_build_object(
          'day', t.day, 'state', t.state, 'plannedStartsAt', t."plannedStartsAt",
          'plannedEndsAt', t."plannedEndsAt", 'validatedMilliseconds', t."validatedMilliseconds",
          'creditedSpans', t."creditedSpans", 'position', role.name, 'issues', t.issues,
          'intervals', (SELECT jsonb_agg(to_jsonb(i) - 'placementId' || jsonb_build_object(
              'breaks', (SELECT jsonb_agg(to_jsonb(b) - 'intervalId' ORDER BY b."startsAt", b.id)
                FROM public."AttendanceBreak" b WHERE b."intervalId" = i.id)
            ) ORDER BY i."startsAt", i.id)
            FROM public."AttendanceInterval" i WHERE i."placementId" = t."placementId"),
          'revisions', (SELECT jsonb_agg(jsonb_build_object('occurredAt', x."occurredAt", 'intervals', x.intervals,
            'validatedMilliseconds', x."validatedMilliseconds", 'reason', x.reason, 'actorId', x."actorId") ORDER BY x."occurredAt")
            FROM public."AttendanceRevision" x WHERE x."placementId" = t."placementId")
        ) ORDER BY t.day, t."placementId")
        FROM public."AttendanceTimesheet" t
        JOIN public."ParticipationPlacement" pl ON pl.id = t."placementId"
        JOIN public."ParticipationRequest" r ON r.id = pl."requestId"
        JOIN public."PlanningPosition" pos ON pos.id = pl."positionId"
        JOIN public."PlanningRole" role ON role.id = pos."roleId"
        WHERE r."eventId" = event_id AND r."accountId" = selected.id
          AND (t.state = 'VALIDATED' OR t."validatedMilliseconds" IS NOT NULL OR EXISTS (
            SELECT 1 FROM public."AttendanceInterval" i WHERE i."placementId" = t."placementId"
          ))) AS timesheets,
        (SELECT jsonb_agg(to_jsonb(c) - 'accountId' - 'operationId' ORDER BY c.number)
         FROM public."CertificateIssue" c WHERE c."accountId" = selected.id AND c."eventId" = event_id
           AND c.mode = 'OFFICIAL') AS issues
    ) evidence
    JOIN public."PlanningEvent" event ON event.id = event_id AND NOT event.demonstration
    WHERE ((d."contractNumber" IS NOT NULL AND d."contractDate" IS NOT NULL) OR evidence.timesheets IS NOT NULL OR evidence.issues IS NOT NULL)
      AND (d."contractEndedOn" IS NULL OR d."contractEndedOn" + INTERVAL '5 years' > current_day OR d."retainThrough" >= current_day);

    PERFORM public.privacy_clear_attendance(subject, event_id);
  END LOOP;

  INSERT INTO public."ParticipationJob" (kind, "targetId", "dueAt")
  SELECT 'POSITION'::public."ParticipationJobKind", p."positionId", CURRENT_TIMESTAMP
  FROM public."ParticipationPlacement" p JOIN public."ParticipationRequest" r ON r.id = p."requestId"
  WHERE r."accountId" = subject AND p.state IN ('OFFERED', 'CONFIRMED') GROUP BY p."positionId"
  ON CONFLICT (kind, "targetId") DO UPDATE SET "dueAt" = LEAST(public."ParticipationJob"."dueAt", EXCLUDED."dueAt");

  DELETE FROM public."ParticipationNotice" n WHERE n."accountId" = subject OR n."subjectId" = subject OR n."subjectId" IN (
    SELECT p.id FROM public."ParticipationPlacement" p JOIN public."ParticipationRequest" r ON r.id = p."requestId"
      WHERE r."accountId" = subject
    UNION SELECT id FROM public."ParticipationRequest" WHERE "accountId" = subject
  );
  DELETE FROM public."ParticipationPlacement" p USING public."ParticipationRequest" r
    WHERE p."requestId" = r.id AND r."accountId" = subject;
  DELETE FROM public."ParticipationRequest" WHERE "accountId" = subject;
  DELETE FROM public."IdentityVerificationRequest" WHERE "accountId" = subject;
  UPDATE public."IdentityVerificationRequest" SET "coordinatorId" = NULL WHERE "coordinatorId" = subject;
  DELETE FROM public."EligibilityReview" WHERE "subjectId" = subject
    AND reason IN ('IDENTITY_VERIFIED', 'IDENTITY_INVALIDATED', 'AVAILABILITY_CHANGED', 'TRAINING_CHANGED');
  DELETE FROM public."PlanningCoordinator" WHERE "accountId" = subject;
  DELETE FROM public."VolunteerAvailability" WHERE "accountId" = subject;
  DELETE FROM public."VolunteerIdentityVerification" WHERE "accountId" = subject;
  DELETE FROM public."TrainingPermission" WHERE "accountId" = subject;
  DELETE FROM public."TrainingOperation" h USING public."TrainingRecord" t WHERE h."recordId" = t.id AND t."accountId" = subject;
  DELETE FROM public."TrainingRole" r USING public."TrainingRecord" t WHERE r."recordId" = t.id AND t."accountId" = subject;
  DELETE FROM public."TrainingRecord" WHERE "accountId" = subject;
  DELETE FROM public."IdentityMailJob" m USING public."IdentityChallenge" c WHERE m.id = c.id AND c."accountId" = subject;
  DELETE FROM public."IdentityChallenge" WHERE "accountId" = subject;
  DELETE FROM public."IdentitySession" WHERE "accountId" = subject;
  DELETE FROM public."IdentityProfile" WHERE "accountId" = subject;
  DELETE FROM public."IdentityAudit" WHERE "targetId" = subject OR "actorId" = subject;
  UPDATE public."PlanningAudit" SET "actorId" = NULL, reason = NULL WHERE "actorId" = subject;

  DELETE FROM public."IdentityAccount" WHERE id = subject;
  INSERT INTO public."PrivacyErasure" (id, scope, "subjectId") VALUES (gen_random_uuid(), 'ACCOUNT', subject);
END;
$$;
REVOKE ALL ON FUNCTION public.privacy_erase_account(uuid) FROM PUBLIC;

CREATE FUNCTION public.privacy_retention_tick(task text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  subject uuid;
  event_id uuid;
  row_id uuid;
  moment timestamptz := clock_timestamp();
  current_day date := (moment AT TIME ZONE 'Europe/Bucharest')::date;
BEGIN
  IF NOT pg_try_advisory_xact_lock(19820921, 2) THEN RETURN false; END IF;

  IF task = 'ACCOUNT' THEN
    SELECT a.id INTO subject FROM public."IdentityAccount" a
      WHERE a."closedAt" <= moment - INTERVAL '696 hours'
      ORDER BY a."closedAt", a.id LIMIT 1 FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN RETURN false; END IF;
    PERFORM public.privacy_erase_account(subject);
    RETURN true;
  END IF;

  IF task = 'ATTENDANCE' THEN
    SELECT d."accountId", d."eventId" INTO subject, event_id FROM public."AttendanceDocument" d
      WHERE d."contractEndedOn" + INTERVAL '5 years' <= current_day
        AND (d."retainThrough" IS NULL OR d."retainThrough" < current_day)
      ORDER BY d."contractEndedOn", d."accountId", d."eventId" LIMIT 1;
    IF NOT FOUND THEN RETURN false; END IF;
    PERFORM 1 FROM public."IdentityAccount" a WHERE a.id = subject FOR UPDATE;
    PERFORM 1 FROM public."PlanningEvent" e WHERE e.id = event_id FOR UPDATE;
    PERFORM 1 FROM public."AttendanceDocument" d WHERE d."accountId" = subject AND d."eventId" = event_id
      AND d."contractEndedOn" + INTERVAL '5 years' <= current_day
      AND (d."retainThrough" IS NULL OR d."retainThrough" < current_day);
    IF NOT FOUND THEN RETURN false; END IF;
    PERFORM public.privacy_clear_attendance(subject, event_id);
    INSERT INTO public."PrivacyErasure" (id, scope, "subjectId", "eventId") VALUES (gen_random_uuid(), 'ATTENDANCE', subject, event_id);
    RETURN true;
  END IF;

  IF task <> 'CATEGORIES' THEN RETURN false; END IF;

  WITH expired AS (
    DELETE FROM public."PrivacyArchive" WHERE id IN (
      SELECT id FROM public."PrivacyArchive" WHERE "contractEndedOn" + INTERVAL '5 years' <= current_day
        AND ("retainThrough" IS NULL OR "retainThrough" < current_day) ORDER BY "contractEndedOn", id LIMIT 500 FOR UPDATE SKIP LOCKED
    ) RETURNING id, "eventId"
  )
  INSERT INTO public."PrivacyErasure" (id, scope, "subjectId", "eventId")
  SELECT gen_random_uuid(), 'ARCHIVE', id, "eventId" FROM expired;

  DELETE FROM public."ParticipationNotice" WHERE id IN (
    SELECT id FROM public."ParticipationNotice" WHERE "createdAt" <= moment - INTERVAL '2160 hours' ORDER BY "createdAt", id LIMIT 500
  );
  DELETE FROM public."IdentityAudit" WHERE id IN (
    SELECT id FROM public."IdentityAudit" WHERE "occurredAt" <= moment - INTERVAL '12 months' ORDER BY "occurredAt", id LIMIT 500
  );
  DELETE FROM public."PlanningAudit" WHERE id IN (
    SELECT id FROM public."PlanningAudit" WHERE "occurredAt" <= moment - INTERVAL '12 months' ORDER BY "occurredAt", id LIMIT 500
  );
  DELETE FROM public."PrivacyErasure" WHERE id IN (
    SELECT id FROM public."PrivacyErasure" WHERE "erasedAt" < moment - INTERVAL '12 months'
    ORDER BY "erasedAt", id LIMIT 500
  );
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.privacy_retention_tick(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.privacy_retention_tick(text) TO voluntrack_app;

CREATE FUNCTION public.privacy_archive_list(event_id uuid)
RETURNS TABLE (id uuid, "archivedAt" timestamptz, "contractEndedOn" date, "retainThrough" date)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT a.id, a."archivedAt", a."contractEndedOn", a."retainThrough" FROM public."PrivacyArchive" a
  WHERE a."eventId" = event_id ORDER BY a."archivedAt" DESC, a.id
$$;
CREATE FUNCTION public.privacy_archive_read(event_id uuid, archive_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT a.evidence FROM public."PrivacyArchive" a WHERE a.id = archive_id AND a."eventId" = event_id
  FOR SHARE
$$;
CREATE FUNCTION public.privacy_archive_set_retention(event_id uuid, archive_id uuid, ended_on date,
  retain_through date, reference text, change_hold boolean)
RETURNS TABLE ("endedOn" date, "retainThrough" date)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE public."PrivacyArchive" AS a SET "contractEndedOn" = ended_on,
    "retainThrough" = CASE WHEN change_hold THEN retain_through ELSE a."retainThrough" END,
    "retentionReference" = CASE WHEN change_hold THEN reference ELSE a."retentionReference" END
  WHERE a.id = archive_id AND a."eventId" = event_id
    AND (a.evidence->'contract'->>'contractDate' IS NULL OR ended_on >= (a.evidence->'contract'->>'contractDate')::date)
  RETURNING a."contractEndedOn", a."retainThrough"
$$;
REVOKE ALL ON FUNCTION public.privacy_archive_list(uuid), public.privacy_archive_read(uuid, uuid),
  public.privacy_archive_set_retention(uuid, uuid, date, date, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.privacy_archive_list(uuid), public.privacy_archive_read(uuid, uuid),
  public.privacy_archive_set_retention(uuid, uuid, date, date, text, boolean) TO voluntrack_app;

-- The owner runs this after verifying that the upgraded database was dedicated to the pilot.
CREATE FUNCTION public.privacy_classify_existing_pilot() RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  LOCK TABLE public."PlanningEvent", public."CertificateIssue" IN SHARE ROW EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM public."CertificateIssue" WHERE mode = 'OFFICIAL')
    OR EXISTS (SELECT 1 FROM public."PrivacyArchive") THEN
    RAISE EXCEPTION 'A database with official issues cannot be classified as a pilot.';
  END IF;
  UPDATE public."PlanningEvent" SET demonstration = true WHERE NOT demonstration;
END;
$$;
REVOKE ALL ON FUNCTION public.privacy_classify_existing_pilot() FROM PUBLIC;

CREATE FUNCTION public.privacy_retire_pilot(evaluated_on date) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  subject uuid;
  moment timestamptz := clock_timestamp();
BEGIN
  IF evaluated_on IS NULL OR evaluated_on + 30 > (moment AT TIME ZONE 'Europe/Bucharest')::date
    OR NOT pg_try_advisory_xact_lock(19820921, 2)
    OR NOT EXISTS (SELECT 1 FROM public."PlanningEvent" WHERE demonstration)
    OR EXISTS (SELECT 1 FROM public."PlanningEvent" WHERE NOT demonstration)
    OR EXISTS (SELECT 1 FROM public."CertificateIssue" WHERE mode = 'OFFICIAL')
    OR EXISTS (SELECT 1 FROM public."PrivacyArchive")
  THEN RETURN false; END IF;

  SELECT a.id INTO subject FROM public."IdentityAccount" a
    ORDER BY CASE a.role WHEN 'VOLUNTEER' THEN 0 WHEN 'COORDINATOR' THEN 1 ELSE 2 END, a.id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN false; END IF;

  UPDATE public."IdentityAccount" SET "closedAt" = moment, "disabledAt" = moment, "passwordHash" = NULL WHERE id = subject;
  PERFORM public.privacy_erase_account(subject);
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.privacy_retire_pilot(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.privacy_retire_pilot(date) TO voluntrack_app;

-- The backup operator replays verified journal entries on an isolated restoration only.
CREATE FUNCTION public.privacy_replay_erasure(action text, subject uuid, event_id uuid, erased_at timestamptz)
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
  ELSE
    RAISE EXCEPTION 'Invalid privacy journal entry.';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.privacy_replay_erasure(text, uuid, uuid, timestamptz) FROM PUBLIC;

COMMIT;
