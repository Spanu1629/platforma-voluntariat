BEGIN;

CREATE TABLE "AccountApprovalNotice" (
  "id" uuid NOT NULL,
  "accountId" uuid NOT NULL,
  "locale" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL,
  "readAt" timestamptz(3),
  "state" "IdentityMailState" NOT NULL DEFAULT 'PENDING',
  "attempts" integer NOT NULL DEFAULT 0,
  "availableAt" timestamptz(3) NOT NULL,
  "leaseUntil" timestamptz(3),
  CONSTRAINT "AccountApprovalNotice_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AccountApprovalNotice_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "IdentityAccount"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "AccountApprovalNotice_accountId_key" ON "AccountApprovalNotice"("accountId");
CREATE INDEX "AccountApprovalNotice_state_availableAt_idx" ON "AccountApprovalNotice"("state", "availableAt");
CREATE INDEX "AccountApprovalNotice_createdAt_idx" ON "AccountApprovalNotice"("createdAt");

GRANT SELECT, INSERT, UPDATE ON "AccountApprovalNotice" TO voluntrack_app;

CREATE OR REPLACE FUNCTION public.messaging_retention_tick() RETURNS boolean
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
  DELETE FROM public."AccountApprovalNotice" n WHERE id IN (
    SELECT id FROM public."AccountApprovalNotice"
    WHERE "createdAt" <= CURRENT_TIMESTAMP - INTERVAL '2160 hours'
    ORDER BY "createdAt", id LIMIT 100
  );
  RETURN true;
END;
$$;
CREATE OR REPLACE FUNCTION public.messaging_prepare_restore() RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  changed integer;
  account_notices integer;
BEGIN
  UPDATE public."AnnouncementRecipient" SET "emailState" = 'REVIEW', "leaseUntil" = NULL
  WHERE "emailState" = 'PENDING';
  GET DIAGNOSTICS changed = ROW_COUNT;
  UPDATE public."AccountApprovalNotice" SET state = 'REVIEW', "leaseUntil" = NULL
  WHERE state = 'PENDING';
  GET DIAGNOSTICS account_notices = ROW_COUNT;
  RETURN changed + account_notices;
END;
$$;
COMMIT;
