ALTER TABLE "ParticipationNotice" ADD COLUMN "inboxId" UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN "readAt" TIMESTAMPTZ(3);
CREATE UNIQUE INDEX "ParticipationNotice_inboxId_key" ON "ParticipationNotice" ("inboxId");
GRANT UPDATE ("readAt") ON "ParticipationNotice" TO voluntrack_app;
