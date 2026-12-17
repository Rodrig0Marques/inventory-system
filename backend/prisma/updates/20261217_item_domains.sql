-- Apply once, before deploying the new API. No quantities, IDs or ledger entries are removed.
BEGIN;
CREATE TYPE "ItemKind" AS ENUM ('STOCK_ITEM', 'COMPONENT', 'UNCLASSIFIED');
ALTER TABLE "ItemProfile" ADD COLUMN "kind" "ItemKind" NOT NULL DEFAULT 'UNCLASSIFIED', ADD COLUMN "folderId" TEXT;
ALTER TABLE "Category" ADD COLUMN "itemKind" "ItemKind";
ALTER TABLE "ItemProfile" ADD CONSTRAINT "ItemProfile_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "Folder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Only actual installation history is sufficient evidence for automatic classification.
UPDATE "ItemProfile" p SET "kind" = 'COMPONENT' WHERE EXISTS (SELECT 1 FROM "AssetComponent" c WHERE c."profileId" = p.id);
DROP INDEX "ItemProfile_poolId_name_key";
CREATE UNIQUE INDEX "ItemProfile_poolId_kind_name_key" ON "ItemProfile"("poolId", "kind", "name");
DROP INDEX "Category_name_key";
CREATE UNIQUE INDEX "Category_parentId_name_key" ON "Category"("parentId", "name");
-- NULL parent IDs need a separate constraint to keep root names unique.
CREATE UNIQUE INDEX "Category_root_name_key" ON "Category"("name") WHERE "parentId" IS NULL;
COMMIT;
