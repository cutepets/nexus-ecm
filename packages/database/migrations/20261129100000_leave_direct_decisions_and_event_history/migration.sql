ALTER TYPE "LeaveStatus" ADD VALUE 'WITHDRAWN';

CREATE TABLE "leave_request_events" (
    "id" TEXT NOT NULL,
    "leaveRequestId" TEXT NOT NULL,
    "actorUserId" TEXT,
    "action" TEXT NOT NULL,
    "comment" TEXT,
    "details" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_request_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "leave_request_events_leaveRequestId_createdAt_idx"
    ON "leave_request_events"("leaveRequestId", "createdAt");
CREATE INDEX "leave_request_events_actorUserId_idx"
    ON "leave_request_events"("actorUserId");

ALTER TABLE "leave_request_events"
    ADD CONSTRAINT "leave_request_events_leaveRequestId_fkey"
    FOREIGN KEY ("leaveRequestId") REFERENCES "leave_requests"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "leave_request_events"
    ADD CONSTRAINT "leave_request_events_actorUserId_fkey"
    FOREIGN KEY ("actorUserId") REFERENCES "users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO "leave_request_events" (
    "id", "leaveRequestId", "actorUserId", "action", "details", "createdAt"
)
SELECT
    'legacy-created-' || lr."id",
    lr."id",
    e."userId",
    'CREATED',
    jsonb_build_object('legacy', true),
    lr."createdAt"
FROM "leave_requests" lr
LEFT JOIN "employees" e ON e."id" = lr."employeeId";

INSERT INTO "leave_request_events" (
    "id", "leaveRequestId", "actorUserId", "action", "comment", "details", "createdAt"
)
SELECT
    'legacy-decision-' || la."id",
    la."leaveRequestId",
    e."userId",
    la."decision"::TEXT,
    la."comment",
    jsonb_build_object('legacyRole', la."role", 'legacyStep', la."step"),
    COALESCE(la."decidedAt", lr."updatedAt")
FROM "leave_approvals" la
JOIN "leave_requests" lr ON lr."id" = la."leaveRequestId"
LEFT JOIN "employees" e ON e."id" = la."approverId"
WHERE la."decision" <> 'PENDING';
