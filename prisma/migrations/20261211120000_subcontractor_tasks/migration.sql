-- Subcontractor task list (docs/adr/0039-subcontractor-tasks.md, role journeys
-- 2026-11-26 follow-up): a register of subcontractors, the subcontractor an
-- external member represents, and the subcontractor of a takt activity with
-- its acknowledgements (accepted, reported done).
-- Generated from prisma/schema.prisma; integrity rules and row-level security
-- below are hand-written. No permission changes: the register and the
-- activity link use takt.manage, the member link company.members.manage and
-- the portal portal.subcontractor.

-- AlterTable
ALTER TABLE "company_memberships" ADD COLUMN     "subcontractor_id" UUID;

-- AlterTable
ALTER TABLE "takt_activities" ADD COLUMN     "sub_accepted_at" TIMESTAMPTZ(6),
ADD COLUMN     "sub_accepted_by" UUID,
ADD COLUMN     "sub_done_note" TEXT,
ADD COLUMN     "sub_done_reported_at" TIMESTAMPTZ(6),
ADD COLUMN     "sub_done_reported_by" UUID,
ADD COLUMN     "subcontractor_id" UUID;

-- CreateTable
CREATE TABLE "subcontractors" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "business_id" TEXT,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,
    "archived_at" TIMESTAMPTZ(6),

    CONSTRAINT "subcontractors_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "subcontractors_company_id_archived_at_idx" ON "subcontractors"("company_id", "archived_at");

-- CreateIndex
CREATE UNIQUE INDEX "subcontractors_company_id_id_key" ON "subcontractors"("company_id", "id");

-- AddForeignKey
ALTER TABLE "company_memberships" ADD CONSTRAINT "company_memberships_company_id_subcontractor_id_fkey" FOREIGN KEY ("company_id", "subcontractor_id") REFERENCES "subcontractors"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "takt_activities" ADD CONSTRAINT "takt_activities_company_id_subcontractor_id_fkey" FOREIGN KEY ("company_id", "subcontractor_id") REFERENCES "subcontractors"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subcontractors" ADD CONSTRAINT "subcontractors_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ── Integrity rules ──────────────────────────────────────────────────
ALTER TABLE subcontractors
  ADD CONSTRAINT subcontractors_name CHECK (length(trim(name)) > 0);
-- A name identifies one active subcontractor of the company, case-insensitively.
CREATE UNIQUE INDEX subcontractors_name_active ON subcontractors (company_id, lower(name)) WHERE archived_at IS NULL;

-- An acknowledgement belongs to an assigned subcontractor; "done" needs "accepted" first.
ALTER TABLE takt_activities
  ADD CONSTRAINT takt_activities_sub_ack CHECK (
    (subcontractor_id IS NOT NULL OR (sub_accepted_at IS NULL AND sub_done_reported_at IS NULL))
    AND (sub_done_reported_at IS NULL OR sub_accepted_at IS NOT NULL)
  );

CREATE INDEX takt_activities_subcontractor ON takt_activities (company_id, subcontractor_id) WHERE subcontractor_id IS NOT NULL;

-- ── Row-level security (ADR 0022) ────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON subcontractors TO sk_app;
ALTER TABLE subcontractors ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON subcontractors USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
