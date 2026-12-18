-- Run once, after 20261217_item_domains.sql and 20261217_separate_structure.sql.
-- Existing assets stay in Ativos until explicitly selected by a user.
BEGIN;
ALTER TABLE "Asset"
  ADD COLUMN "stockEnteredAt" TIMESTAMP(3),
  ADD COLUMN "stockCategoryId" TEXT,
  ADD COLUMN "stockFolderId" TEXT;
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_stockCategoryId_fkey"
  FOREIGN KEY ("stockCategoryId") REFERENCES "Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_stockFolderId_fkey"
  FOREIGN KEY ("stockFolderId") REFERENCES "Folder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Asset_poolId_stockEnteredAt_archivedAt_idx" ON "Asset"("poolId", "stockEnteredAt", "archivedAt");
CREATE INDEX "Asset_stockCategoryId_idx" ON "Asset"("stockCategoryId");
CREATE INDEX "Asset_stockFolderId_idx" ON "Asset"("stockFolderId");
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_stock_placement_check" CHECK (
  ("stockEnteredAt" IS NULL AND "stockCategoryId" IS NULL AND "stockFolderId" IS NULL)
  OR ("stockEnteredAt" IS NOT NULL AND "stockCategoryId" IS NOT NULL)
);
COMMIT;
