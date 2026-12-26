-- AlterTable
ALTER TABLE "GitHubWebhookDelivery" ADD COLUMN     "processingStartedAt" TIMESTAMP(3),
ADD COLUMN     "queuedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "GitHubWebhookDelivery_status_updatedAt_idx" ON "GitHubWebhookDelivery"("status", "updatedAt");
