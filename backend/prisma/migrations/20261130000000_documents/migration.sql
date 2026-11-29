BEGIN;

-- CreateEnum
CREATE TYPE "IdentityPhotoState" AS ENUM ('PENDING', 'DELETING');

-- AlterEnum
ALTER TYPE "EligibilityReviewReason" ADD VALUE 'IDENTITY_VERIFIED';

-- AlterTable
ALTER TABLE "IdentityProfile" ADD COLUMN     "identityRevision" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "IdentityPhotoReview" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "profileRevision" INTEGER NOT NULL,
    "coordinatorId" UUID,
    "mediaType" TEXT NOT NULL,
    "state" "IdentityPhotoState" NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "decision" "IdentityVerificationResult",
    "decidedAt" TIMESTAMPTZ(3),
    "viewedAt" TIMESTAMPTZ(3),
    "cleanupAt" TIMESTAMPTZ(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "IdentityPhotoReview_pkey" PRIMARY KEY ("id")
);

CREATE TYPE "CertificateMode" AS ENUM ('DEMO', 'OFFICIAL');

-- CreateTable
CREATE TABLE "CertificateCounter" (
    "organizationId" TEXT NOT NULL,
    "series" TEXT NOT NULL,
    "lastNumber" INTEGER NOT NULL,

    CONSTRAINT "CertificateCounter_pkey" PRIMARY KEY ("organizationId","series")
);

-- CreateTable
CREATE TABLE "CertificateIssue" (
    "id" UUID NOT NULL,
    "organizationId" TEXT NOT NULL,
    "eventId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "series" TEXT NOT NULL,
    "mode" "CertificateMode" NOT NULL,
    "number" INTEGER NOT NULL,
    "operationId" UUID NOT NULL,
    "issuedAt" TIMESTAMPTZ(3) NOT NULL,
    "issuedBy" UUID NOT NULL,
    "from" DATE NOT NULL,
    "to" DATE NOT NULL,
    "snapshot" JSONB NOT NULL,
    "templateVersion" INTEGER NOT NULL,
    "canceledAt" TIMESTAMPTZ(3),
    "canceledBy" UUID,
    "cancellationReason" TEXT,
    "replacesId" UUID,

    CONSTRAINT "CertificateIssue_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "IdentityPhotoReview_cleanupAt_idx" ON "IdentityPhotoReview"("cleanupAt");

-- CreateIndex
CREATE UNIQUE INDEX "CertificateIssue_replacesId_key" ON "CertificateIssue"("replacesId");

-- CreateIndex
CREATE INDEX "CertificateIssue_accountId_issuedAt_idx" ON "CertificateIssue"("accountId", "issuedAt");

-- CreateIndex
CREATE UNIQUE INDEX "CertificateIssue_organizationId_series_number_key" ON "CertificateIssue"("organizationId", "series", "number");

-- CreateIndex
CREATE UNIQUE INDEX "CertificateIssue_eventId_accountId_mode_operationId_key" ON "CertificateIssue"("eventId", "accountId", "mode", "operationId");

-- AddForeignKey
ALTER TABLE "IdentityPhotoReview" ADD CONSTRAINT "IdentityPhotoReview_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "IdentityAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IdentityPhotoReview" ADD CONSTRAINT "IdentityPhotoReview_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "PlanningEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CertificateIssue" ADD CONSTRAINT "CertificateIssue_replacesId_fkey" FOREIGN KEY ("replacesId") REFERENCES "CertificateIssue"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CertificateIssue" ADD CONSTRAINT "CertificateIssue_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "IdentityAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CertificateIssue" ADD CONSTRAINT "CertificateIssue_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "PlanningEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


CREATE UNIQUE INDEX "IdentityPhotoReview_accountId_key" ON "IdentityPhotoReview" ("accountId");
ALTER TABLE "IdentityPhotoReview" ADD CHECK (
  ("mediaType" IN ('image/jpeg', 'image/png')) AND ("attempts" >= 0) AND
  ((decision IS NULL AND "decidedAt" IS NULL) OR
    (state = 'DELETING' AND decision IS NOT NULL AND "decidedAt" IS NOT NULL
      AND "viewedAt" IS NOT NULL AND "viewedAt" <= "decidedAt" AND "coordinatorId" IS NOT NULL))
);

ALTER TABLE "CertificateCounter" ADD CHECK ("lastNumber" > 0 AND series ~ '^[A-Z0-9][A-Z0-9-]{0,15}$');
ALTER TABLE "CertificateIssue" ADD CHECK (
  "from" <= "to" AND number > 0 AND "templateVersion" > 0 AND series ~ '^[A-Z0-9][A-Z0-9-]{0,15}$' AND
  ((mode = 'DEMO' AND series = 'DEMO') OR (mode = 'OFFICIAL' AND series <> 'DEMO')) AND
  (("canceledAt" IS NULL AND "canceledBy" IS NULL AND "cancellationReason" IS NULL) OR
   ("canceledAt" IS NOT NULL AND "canceledBy" IS NOT NULL AND "cancellationReason" IS NOT NULL))
);
CREATE UNIQUE INDEX "CertificateIssue_one_current" ON "CertificateIssue" ("eventId", "accountId", mode, "from", "to")
  WHERE "canceledAt" IS NULL;

GRANT SELECT ON "IdentityPhotoReview" TO voluntrack_app;
GRANT INSERT (id, "accountId", "eventId", "profileRevision", "mediaType", "expiresAt", "cleanupAt", state, attempts)
  ON "IdentityPhotoReview" TO voluntrack_app;
GRANT UPDATE ("coordinatorId", state, decision, "decidedAt", "viewedAt", "cleanupAt", attempts)
  ON "IdentityPhotoReview" TO voluntrack_app;
GRANT SELECT, INSERT, UPDATE ON "CertificateCounter" TO voluntrack_app;
GRANT SELECT, INSERT ON "CertificateIssue" TO voluntrack_app;
GRANT UPDATE ("canceledAt", "canceledBy", "cancellationReason") ON "CertificateIssue" TO voluntrack_app;

-- The isolated worker calls this only after object deletion. All privileges
-- to publish, audit, enqueue eligibility and retire the claim live here.
CREATE FUNCTION public.finish_document_photo_cleanup(review_id uuid, claim_attempt integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  target public."IdentityPhotoReview"%ROWTYPE;
  organization text;
  verified_account uuid;
BEGIN
  SELECT r.* INTO target FROM public."IdentityPhotoReview" r WHERE r.id = review_id;
  IF NOT FOUND THEN RETURN false; END IF;

  SELECT e."organizationId" INTO organization FROM public."PlanningEvent" e WHERE e.id = target."eventId";
  PERFORM 1 FROM public."IdentityAccount" a
    WHERE a."organizationId" = organization AND a.id IN (target."accountId", target."coordinatorId")
    ORDER BY a.id FOR UPDATE;
  PERFORM 1 FROM public."PlanningEvent" e WHERE e.id = target."eventId" FOR UPDATE;

  SELECT r.* INTO target FROM public."IdentityPhotoReview" r
    WHERE r.id = review_id AND r.state = 'DELETING' AND r.attempts = claim_attempt AND r.attempts > 0
    FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  INSERT INTO public."VolunteerIdentityVerification" ("accountId", result, "verifiedAt", "verifierId", "invalidatedAt")
  SELECT v.id, target.decision, target."decidedAt", c.id, NULL
  FROM public."IdentityAccount" v
  JOIN public."IdentityProfile" p ON p."accountId" = v.id AND p."identityRevision" = target."profileRevision"
  JOIN public."IdentityAccount" c ON c.id = target."coordinatorId" AND c."organizationId" = organization
  JOIN public."PlanningCoordinator" pc ON pc."eventId" = target."eventId" AND pc."accountId" = c.id AND pc."revokedAt" IS NULL
  WHERE v.id = target."accountId" AND v."organizationId" = organization
    AND target.decision IS NOT NULL AND target."viewedAt" IS NOT NULL AND target."decidedAt" < target."expiresAt"
    AND v.role = 'VOLUNTEER' AND v."disabledAt" IS NULL AND v."activatedAt" IS NOT NULL AND v."emailVerifiedAt" IS NOT NULL
    AND c.role = 'COORDINATOR' AND c."disabledAt" IS NULL AND c."activatedAt" IS NOT NULL AND c."emailVerifiedAt" IS NOT NULL
  ON CONFLICT ("accountId") DO UPDATE
  SET result = EXCLUDED.result, "verifiedAt" = EXCLUDED."verifiedAt", "verifierId" = EXCLUDED."verifierId", "invalidatedAt" = NULL
  WHERE public."VolunteerIdentityVerification"."verifiedAt" < EXCLUDED."verifiedAt"
  RETURNING "accountId" INTO verified_account;

  IF verified_account IS NOT NULL AND target.decision = 'VERIFIED' THEN
    INSERT INTO public."EligibilityReview" (id, "subjectId", reason)
      VALUES (gen_random_uuid(), verified_account, 'IDENTITY_VERIFIED');
  END IF;
  INSERT INTO public."IdentityAudit" (id, "actorId", "targetId", action, "occurredAt")
    VALUES (gen_random_uuid(), coalesce(target."coordinatorId", target."accountId"), review_id,
      CASE WHEN verified_account IS NULL THEN 'IDENTITY_PHOTO_DELETED' ELSE 'IDENTITY_PHOTO_DELETED_RESULT_PUBLISHED' END,
      clock_timestamp());
  DELETE FROM public."IdentityPhotoReview" WHERE id = review_id;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.finish_document_photo_cleanup(uuid, integer) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'voluntrack_documents_worker') THEN
    GRANT EXECUTE ON FUNCTION public.finish_document_photo_cleanup(uuid, integer) TO voluntrack_documents_worker;
  END IF;
END;
$$;

COMMIT;
