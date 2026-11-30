BEGIN;

ALTER TABLE "IdentityProfile" ADD COLUMN skills TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD CHECK (cardinality(skills) <= 20);
ALTER TABLE "PlanningRole"
  ADD COLUMN custom BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN used BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "retiredAt" TIMESTAMPTZ(3),
  ADD CHECK (custom OR "retiredAt" IS NULL);
CREATE TABLE "OrganizationAudit" (
  id UUID PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "actorId" UUID REFERENCES "IdentityAccount"(id) ON DELETE SET NULL ON UPDATE CASCADE,
  action TEXT NOT NULL,
  details JSONB NOT NULL,
  "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "OrganizationAudit_occurredAt_idx" ON "OrganizationAudit" ("occurredAt");
CREATE INDEX "OrganizationAudit_actorId_idx" ON "OrganizationAudit" ("actorId");
GRANT INSERT ON "OrganizationAudit" TO voluntrack_app;

CREATE FUNCTION public.configure_planning_policy(
  actor uuid, organization text, break_threshold integer, minimum_break integer,
  offer_duration integer, no_show_threshold integer, no_show_days integer
) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH changed AS (
    UPDATE public."PlanningPolicy" SET "breakThresholdMinutes" = break_threshold,
      "minimumBreakMinutes" = minimum_break, "offerDurationMinutes" = offer_duration,
      "noShowThreshold" = no_show_threshold, "noShowLookbackDays" = no_show_days
    WHERE "organizationId" = organization
      AND break_threshold BETWEEN 60 AND 240
      AND minimum_break BETWEEN 30 AND 120 AND minimum_break < break_threshold
      AND offer_duration BETWEEN 1 AND 1440
      AND no_show_threshold BETWEEN 1 AND 100 AND no_show_days BETWEEN 1 AND 365
      AND EXISTS (
      SELECT 1 FROM public."IdentityAccount" a WHERE a.id = actor AND a."organizationId" = organization
        AND a.role = 'ADMIN' AND a."disabledAt" IS NULL AND a."closedAt" IS NULL
        AND a."activatedAt" IS NOT NULL AND a."emailVerifiedAt" IS NOT NULL
    ) RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM changed)
$$;
REVOKE ALL ON FUNCTION public.configure_planning_policy(uuid, text, integer, integer, integer, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.configure_planning_policy(uuid, text, integer, integer, integer, integer, integer) TO voluntrack_app;

CREATE FUNCTION public.configure_planning_role(
  actor uuid, organization text, role_id text, command text, label text,
  age integer, training boolean, supervision boolean
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  changed integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public."IdentityAccount" a WHERE a.id = actor AND a."organizationId" = organization
      AND a.role = 'ADMIN' AND a."disabledAt" IS NULL AND a."closedAt" IS NULL
      AND a."activatedAt" IS NOT NULL AND a."emailVerifiedAt" IS NOT NULL
  ) THEN RETURN false; END IF;
  CASE command
    WHEN 'CREATE' THEN
      INSERT INTO public."PlanningRole" (id, "organizationId", name, "minimumAge", "specializedTraining", "supervisionForMinors", custom)
      VALUES (role_id, organization, label, age, training, supervision, true);
    WHEN 'EDIT' THEN
      UPDATE public."PlanningRole" SET name = label, "minimumAge" = age, "specializedTraining" = training,
        "supervisionForMinors" = supervision
      WHERE id = role_id AND "organizationId" = organization AND custom AND NOT used AND "retiredAt" IS NULL;
    WHEN 'RETIRE' THEN
      UPDATE public."PlanningRole" SET "retiredAt" = clock_timestamp()
      WHERE id = role_id AND "organizationId" = organization AND custom AND "retiredAt" IS NULL;
    ELSE RETURN false;
  END CASE;
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed = 1;
END;
$$;
REVOKE ALL ON FUNCTION public.configure_planning_role(uuid, text, text, text, text, integer, boolean, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.configure_planning_role(uuid, text, text, text, text, integer, boolean, boolean) TO voluntrack_app;

-- Preserve whether a custom role has been used even after its last training record is erased.
CREATE FUNCTION public.note_planning_role_use() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE public."PlanningRole" SET used = true WHERE id = NEW."roleId" AND custom AND NOT used;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.note_planning_role_use() FROM PUBLIC;
CREATE TRIGGER "PlanningPosition_note_role_use" AFTER INSERT ON "PlanningPosition"
  FOR EACH ROW EXECUTE FUNCTION public.note_planning_role_use();
CREATE TRIGGER "TrainingRole_note_role_use" AFTER INSERT ON "TrainingRole"
  FOR EACH ROW EXECUTE FUNCTION public.note_planning_role_use();

CREATE FUNCTION public.expire_organization_audit() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  DELETE FROM public."OrganizationAudit" WHERE id IN (
    SELECT id FROM public."OrganizationAudit" WHERE "occurredAt" <= CURRENT_TIMESTAMP - INTERVAL '12 months'
    ORDER BY "occurredAt", id LIMIT 500
  )
$$;
REVOKE ALL ON FUNCTION public.expire_organization_audit() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.expire_organization_audit() TO voluntrack_app;

COMMIT;
