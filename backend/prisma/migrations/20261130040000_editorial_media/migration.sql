BEGIN;

CREATE TYPE "MediaKind" AS ENUM ('PLATFORM', 'COVER', 'GALLERY');
CREATE TYPE "MediaState" AS ENUM ('WRITING', 'DRAFT', 'PUBLISHED', 'DELETING');
CREATE TYPE "MediaOperation" AS ENUM ('UPLOAD', 'MUTATION');

CREATE TABLE "MediaAsset" (
  id UUID PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "eventId" UUID REFERENCES "PlanningEvent"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  kind "MediaKind" NOT NULL,
  state "MediaState" NOT NULL,
  width INTEGER NOT NULL CHECK (width BETWEEN 1 AND 2048),
  height INTEGER NOT NULL CHECK (height BETWEEN 1 AND 2048),
  bytes INTEGER NOT NULL CHECK (bytes BETWEEN 1 AND 2097152),
  "altText" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "publishedAt" TIMESTAMPTZ(3),
  "publicationOrder" BIGINT,
  "cleanupAt" TIMESTAMPTZ(3),
  CHECK ((kind = 'PLATFORM') = ("eventId" IS NULL)),
  CHECK ((state = 'PUBLISHED') = ("publishedAt" IS NOT NULL)),
  CHECK ((state = 'PUBLISHED') = ("publicationOrder" IS NOT NULL)),
  CHECK ((state = 'PUBLISHED') = ("cleanupAt" IS NULL)),
  CHECK (kind <> 'GALLERY' OR state <> 'PUBLISHED' OR length(coalesce("altText", '')) > 0)
);
CREATE INDEX "MediaAsset_organizationId_eventId_kind_state_idx" ON "MediaAsset" ("organizationId", "eventId", kind, state);
CREATE INDEX "MediaAsset_cleanupAt_id_idx" ON "MediaAsset" ("cleanupAt", id);
CREATE UNIQUE INDEX "MediaAsset_one_platform" ON "MediaAsset" ("organizationId") WHERE kind = 'PLATFORM' AND state = 'PUBLISHED';
CREATE UNIQUE INDEX "MediaAsset_one_cover" ON "MediaAsset" ("eventId") WHERE kind = 'COVER' AND state = 'PUBLISHED';

CREATE SEQUENCE "MediaAsset_publication_order_seq";
GRANT USAGE ON SEQUENCE "MediaAsset_publication_order_seq" TO voluntrack_app;
CREATE FUNCTION public.order_editorial_publication() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.state = 'PUBLISHED' THEN
    NEW."publicationOrder" := coalesce(NEW."publicationOrder", nextval('public."MediaAsset_publication_order_seq"'));
  ELSE
    NEW."publicationOrder" := NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "MediaAsset_order_publication" BEFORE INSERT OR UPDATE OF state ON "MediaAsset"
  FOR EACH ROW EXECUTE FUNCTION public.order_editorial_publication();

CREATE TABLE "MediaAttempt" (
  id UUID PRIMARY KEY,
  "accountId" UUID NOT NULL REFERENCES "IdentityAccount"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  operation "MediaOperation" NOT NULL,
  "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "MediaAttempt_accountId_operation_occurredAt_idx" ON "MediaAttempt" ("accountId", operation, "occurredAt");
CREATE INDEX "MediaAttempt_occurredAt_idx" ON "MediaAttempt" ("occurredAt");

GRANT SELECT, INSERT, DELETE ON "MediaAsset", "MediaAttempt" TO voluntrack_app;
GRANT UPDATE (state, "publishedAt", "cleanupAt", "altText") ON "MediaAsset" TO voluntrack_app;

ALTER TABLE "PrivacyErasure" DROP CONSTRAINT "PrivacyErasure_scope_check",
  ADD CONSTRAINT "PrivacyErasure_scope_check" CHECK (scope IN ('ACCOUNT', 'ATTENDANCE', 'ARCHIVE', 'THREAD', 'MEDIA'));

CREATE FUNCTION public.note_editorial_removal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO public."PrivacyErasure" (id, scope, "subjectId", "eventId")
  VALUES (gen_random_uuid(), 'MEDIA', NEW.id, NEW."eventId");
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.note_editorial_removal() FROM PUBLIC;
CREATE TRIGGER "MediaAsset_note_removal" AFTER UPDATE OF state ON "MediaAsset"
  FOR EACH ROW WHEN (OLD.state = 'PUBLISHED' AND NEW.state = 'DELETING')
  EXECUTE FUNCTION public.note_editorial_removal();

ALTER FUNCTION public.privacy_replay_erasure(text, uuid, uuid, timestamptz) RENAME TO privacy_replay_erasure_without_media;
CREATE FUNCTION public.privacy_replay_erasure(action text, subject uuid, event_id uuid, erased_at timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF action = 'MEDIA' THEN
    DELETE FROM public."MediaAsset" WHERE id = subject AND "eventId" IS NOT DISTINCT FROM event_id;
  ELSE
    PERFORM public.privacy_replay_erasure_without_media(action, subject, event_id, erased_at);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.privacy_replay_erasure(text, uuid, uuid, timestamptz) FROM PUBLIC;

COMMIT;
