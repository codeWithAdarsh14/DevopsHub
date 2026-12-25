-- AlterTable
ALTER TABLE "Pipeline" ADD COLUMN     "branch" TEXT;

-- AlterTable
ALTER TABLE "PipelineExecution" ADD COLUMN     "conclusion" TEXT,
ADD COLUMN     "htmlUrl" TEXT,
ADD COLUMN     "runAttempt" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "runNumber" INTEGER;

-- CreateIndex
CREATE INDEX "PipelineExecution_pipelineId_createdAt_idx" ON "PipelineExecution"("pipelineId", "createdAt");
