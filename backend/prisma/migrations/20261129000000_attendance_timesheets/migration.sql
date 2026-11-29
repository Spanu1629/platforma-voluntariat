BEGIN;

-- CreateEnum
CREATE TYPE "TimesheetState" AS ENUM ('OPEN', 'REVIEW', 'VALIDATED', 'NO_SHOW');

-- CreateEnum
CREATE TYPE "AttendanceIntervalStatus" AS ENUM ('PENDING', 'VALIDATED', 'REJECTED');

-- Add a job kind and seed its work in one transaction. PostgreSQL only lets
-- inserts use a value added with ALTER TYPE ADD VALUE after that transaction commits.
ALTER TYPE "ParticipationJobKind" RENAME TO "ParticipationJobKind_previous";
CREATE TYPE "ParticipationJobKind" AS ENUM ('POSITION', 'EVENT', 'ATTENDANCE');
ALTER TABLE "ParticipationJob" ALTER COLUMN kind TYPE "ParticipationJobKind"
    USING (kind::text::"ParticipationJobKind");
DROP TYPE "ParticipationJobKind_previous";

-- AlterTable
ALTER TABLE "PlanningPolicy" ADD COLUMN     "noShowLookbackDays" INTEGER NOT NULL DEFAULT 90,
ADD COLUMN     "noShowThreshold" INTEGER NOT NULL DEFAULT 3;

-- CreateTable
CREATE TABLE "AttendancePolicy" (
    "eventId" UUID NOT NULL,
    "onsiteRequired" BOOLEAN NOT NULL DEFAULT false,
    "checkInBeforeMinutes" INTEGER NOT NULL DEFAULT 15,
    "checkOutAfterMinutes" INTEGER NOT NULL DEFAULT 30,

    CONSTRAINT "AttendancePolicy_pkey" PRIMARY KEY ("eventId")
);

-- CreateTable
CREATE TABLE "AttendanceDocument" (
    "eventId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "confirmed" BOOLEAN NOT NULL,
    "contractNumber" TEXT,
    "contractDate" DATE,
    "minorChecksConfirmed" BOOLEAN NOT NULL,
    "verifiedAt" TIMESTAMPTZ(3) NOT NULL,
    "verifiedBy" UUID NOT NULL,

    CONSTRAINT "AttendanceDocument_pkey" PRIMARY KEY ("eventId","accountId")
);

-- CreateTable
CREATE TABLE "AttendanceTimesheet" (
    "placementId" UUID NOT NULL,
    "state" "TimesheetState" NOT NULL DEFAULT 'OPEN',
    "day" TEXT NOT NULL,
    "plannedStartsAt" TIMESTAMPTZ(3) NOT NULL,
    "plannedEndsAt" TIMESTAMPTZ(3) NOT NULL,
    "placementEndedAt" TIMESTAMPTZ(3),
    "onsiteRequired" BOOLEAN NOT NULL,
    "issues" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "validatedMilliseconds" INTEGER,
    "creditedSpans" JSONB,

    CONSTRAINT "AttendanceTimesheet_pkey" PRIMARY KEY ("placementId")
);

-- CreateTable
CREATE TABLE "AttendanceInterval" (
    "id" UUID NOT NULL,
    "placementId" UUID NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3),
    "status" "AttendanceIntervalStatus" NOT NULL,
    "decidedAt" TIMESTAMPTZ(3),
    "decidedBy" UUID,
    "reason" TEXT,

    CONSTRAINT "AttendanceInterval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceBreak" (
    "id" UUID NOT NULL,
    "intervalId" UUID NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3),

    CONSTRAINT "AttendanceBreak_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceOperation" (
    "placementId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "digest" TEXT NOT NULL,
    "result" JSONB NOT NULL,

    CONSTRAINT "AttendanceOperation_pkey" PRIMARY KEY ("placementId","id")
);

-- CreateTable
CREATE TABLE "AttendanceRevision" (
    "id" UUID NOT NULL,
    "placementId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "intervals" JSONB NOT NULL,
    "validatedMilliseconds" INTEGER,
    "issues" TEXT[],

    CONSTRAINT "AttendanceRevision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AttendanceTimesheet_day_state_idx" ON "AttendanceTimesheet"("day", "state");

-- CreateIndex
CREATE INDEX "AttendanceInterval_placementId_startsAt_idx" ON "AttendanceInterval"("placementId", "startsAt");

-- CreateIndex
CREATE INDEX "AttendanceBreak_intervalId_startsAt_idx" ON "AttendanceBreak"("intervalId", "startsAt");

-- CreateIndex
CREATE INDEX "AttendanceRevision_placementId_occurredAt_idx" ON "AttendanceRevision"("placementId", "occurredAt");

-- AddForeignKey
ALTER TABLE "AttendancePolicy" ADD CONSTRAINT "AttendancePolicy_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "PlanningEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceDocument" ADD CONSTRAINT "AttendanceDocument_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "PlanningEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceDocument" ADD CONSTRAINT "AttendanceDocument_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "IdentityAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceTimesheet" ADD CONSTRAINT "AttendanceTimesheet_placementId_fkey" FOREIGN KEY ("placementId") REFERENCES "ParticipationPlacement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceInterval" ADD CONSTRAINT "AttendanceInterval_placementId_fkey" FOREIGN KEY ("placementId") REFERENCES "AttendanceTimesheet"("placementId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceBreak" ADD CONSTRAINT "AttendanceBreak_intervalId_fkey" FOREIGN KEY ("intervalId") REFERENCES "AttendanceInterval"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceOperation" ADD CONSTRAINT "AttendanceOperation_placementId_fkey" FOREIGN KEY ("placementId") REFERENCES "AttendanceTimesheet"("placementId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceRevision" ADD CONSTRAINT "AttendanceRevision_placementId_fkey" FOREIGN KEY ("placementId") REFERENCES "AttendanceTimesheet"("placementId") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "AttendancePolicy" ADD CHECK ("checkInBeforeMinutes" BETWEEN 0 AND 1440 AND "checkOutAfterMinutes" BETWEEN 0 AND 1440);
ALTER TABLE "PlanningPolicy" ADD CHECK ("noShowLookbackDays" > 0 AND "noShowThreshold" > 0);
ALTER TABLE "AttendanceDocument" ADD CHECK (
    (NOT confirmed OR ("contractNumber" IS NOT NULL AND "contractDate" IS NOT NULL)) AND
    (NOT "minorChecksConfirmed" OR confirmed)
);
ALTER TABLE "AttendanceTimesheet" ADD CHECK ("plannedStartsAt" < "plannedEndsAt"), ADD CHECK (
    (state = 'VALIDATED' AND "validatedMilliseconds" IS NOT NULL AND "validatedMilliseconds" >= 0 AND "creditedSpans" IS NOT NULL)
    OR (state <> 'VALIDATED' AND "validatedMilliseconds" IS NULL AND "creditedSpans" IS NULL)
);
ALTER TABLE "AttendanceInterval" ADD CHECK ("endsAt" IS NULL OR "endsAt" >= "startsAt");
ALTER TABLE "AttendanceBreak" ADD CHECK ("endsAt" IS NULL OR "endsAt" >= "startsAt");
CREATE UNIQUE INDEX "AttendanceInterval_one_open" ON "AttendanceInterval" ("placementId")
    WHERE "endsAt" IS NULL AND status <> 'REJECTED';
CREATE UNIQUE INDEX "AttendanceInterval_one_pending" ON "AttendanceInterval" ("placementId")
    WHERE status = 'PENDING';
CREATE UNIQUE INDEX "AttendanceBreak_one_open" ON "AttendanceBreak" ("intervalId") WHERE "endsAt" IS NULL;

INSERT INTO "ParticipationJob" (kind, "targetId", "dueAt")
SELECT 'ATTENDANCE', p.id, s."endsAt"
FROM "ParticipationPlacement" AS p
JOIN "PlanningPosition" AS pos ON pos.id = p."positionId"
JOIN "PlanningShift" AS s ON s.id = pos."shiftId"
WHERE p.state = 'CONFIRMED' AND s."canceledAt" IS NULL AND s."endsAt" > statement_timestamp();

GRANT SELECT, INSERT, UPDATE ON "AttendancePolicy", "AttendanceDocument", "AttendanceTimesheet" TO voluntrack_app;
GRANT SELECT, INSERT ON "AttendanceInterval", "AttendanceBreak", "AttendanceOperation", "AttendanceRevision" TO voluntrack_app;
GRANT UPDATE ("endsAt", status, "decidedAt", "decidedBy", reason) ON "AttendanceInterval" TO voluntrack_app;
GRANT UPDATE ("endsAt") ON "AttendanceBreak" TO voluntrack_app;

COMMIT;
