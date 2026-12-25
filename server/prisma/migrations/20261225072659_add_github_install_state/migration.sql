-- CreateTable
CREATE TABLE "GitHubInstallState" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "stateHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GitHubInstallState_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GitHubInstallState_stateHash_key" ON "GitHubInstallState"("stateHash");

-- CreateIndex
CREATE INDEX "GitHubInstallState_userId_idx" ON "GitHubInstallState"("userId");

-- CreateIndex
CREATE INDEX "GitHubInstallState_expiresAt_idx" ON "GitHubInstallState"("expiresAt");

-- AddForeignKey
ALTER TABLE "GitHubInstallState" ADD CONSTRAINT "GitHubInstallState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
