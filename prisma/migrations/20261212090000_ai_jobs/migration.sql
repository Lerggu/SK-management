-- Background queue for AI project controller runs (V8 §5 follow-up,
-- 2026-12-12): a review or question is queued and answered at once; the run
-- finishes in the background and is stored in the append-only ai_runs.
-- Generated from prisma/schema.prisma; integrity rules and row-level
-- security below are hand-written.

-- CreateEnum
CREATE TYPE "AiJobStatus" AS ENUM ('QUEUED', 'RUNNING', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "ai_jobs" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "requested_by" UUID NOT NULL,
    "kind" "AiRunKind" NOT NULL,
    "question" TEXT,
    "status" "AiJobStatus" NOT NULL DEFAULT 'QUEUED',
    "run_id" UUID,
    "error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),

    CONSTRAINT "ai_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ai_jobs_company_id_project_id_created_at_idx" ON "ai_jobs"("company_id", "project_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "ai_jobs_company_id_id_key" ON "ai_jobs"("company_id", "id");

-- AddForeignKey
ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_company_id_project_id_fkey" FOREIGN KEY ("company_id", "project_id") REFERENCES "projects"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_company_id_run_id_fkey" FOREIGN KEY ("company_id", "run_id") REFERENCES "ai_runs"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ── Integrity rules ──────────────────────────────────────────────────
-- A finished job names its run (DONE) or its error (FAILED).
ALTER TABLE ai_jobs
  ADD CONSTRAINT ai_jobs_outcome CHECK (
    (status <> 'DONE' OR run_id IS NOT NULL)
    AND (status <> 'FAILED' OR error IS NOT NULL)
  ),
  ADD CONSTRAINT ai_jobs_kind CHECK (kind IN ('REVIEW', 'QUESTION'));
-- At most one open review per project at a time (a second click joins it).
CREATE UNIQUE INDEX ai_jobs_one_open_review ON ai_jobs (company_id, project_id) WHERE kind = 'REVIEW' AND status IN ('QUEUED', 'RUNNING');

-- ── Row-level security (ADR 0022) ────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_jobs TO sk_app;
ALTER TABLE ai_jobs ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ai_jobs USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
