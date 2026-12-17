-- Run once AFTER 20261217_item_domains.sql, with API writes stopped and a backup.
-- Keep original categories/folders for assets, non-patrimonial items and pending review.
-- Copy only branches used by stock/components, plus categories explicitly assigned
-- to those modules. Profile IDs, balances, installations and ledgers stay intact.
BEGIN;
LOCK TABLE "Category", "Folder", "ItemProfile" IN ACCESS EXCLUSIVE MODE;
ALTER TABLE "Folder" ADD COLUMN "itemKind" "ItemKind";

CREATE TEMP TABLE structure_category_map ON COMMIT DROP AS
WITH RECURSIVE tree AS (
  SELECT id, "parentId", "itemKind" FROM "Category" WHERE "parentId" IS NULL
  UNION ALL
  SELECT c.id, c."parentId", COALESCE(c."itemKind", t."itemKind")
  FROM "Category" c JOIN tree t ON c."parentId" = t.id
), needed("oldId", kind) AS (
  SELECT "categoryId", kind FROM "ItemProfile" WHERE kind IN ('STOCK_ITEM', 'COMPONENT')
  UNION
  SELECT id, "itemKind" FROM tree WHERE "itemKind" IN ('STOCK_ITEM', 'COMPONENT')
  UNION
  SELECT c."parentId", n.kind FROM "Category" c JOIN needed n ON c.id = n."oldId"
  WHERE c."parentId" IS NOT NULL
)
SELECT "oldId", kind, md5('inventory-structure-category:' || kind::text || ':' || "oldId") AS "newId" FROM needed;

CREATE TEMP TABLE structure_folder_map ON COMMIT DROP AS
WITH RECURSIVE needed("oldId", kind) AS (
  SELECT "folderId", kind FROM "ItemProfile"
  WHERE kind IN ('STOCK_ITEM', 'COMPONENT') AND "folderId" IS NOT NULL
  UNION
  SELECT f."parentId", n.kind FROM "Folder" f JOIN needed n ON f.id = n."oldId"
  WHERE f."parentId" IS NOT NULL
)
SELECT "oldId", kind, md5('inventory-structure-folder:' || kind::text || ':' || "oldId") AS "newId" FROM needed;

DROP INDEX "Category_parentId_name_key";
DROP INDEX "Category_root_name_key";
DROP INDEX "Folder_poolId_parentId_name_key";

-- Originals remain in the general inventory area; scoped copies are independent.
UPDATE "Category" SET "itemKind" = NULL;
INSERT INTO "Category" (id, name, description, "parentId", "itemKind", "createdAt", "updatedAt")
SELECT m."newId", c.name, c.description, p."newId", m.kind, c."createdAt", CURRENT_TIMESTAMP
FROM structure_category_map m JOIN "Category" c ON c.id = m."oldId"
LEFT JOIN structure_category_map p ON p."oldId" = c."parentId" AND p.kind = m.kind;

INSERT INTO "Folder" (id, name, description, "poolId", "parentId", "itemKind", "createdAt", "updatedAt")
SELECT m."newId", f.name, f.description, f."poolId", p."newId", m.kind, f."createdAt", CURRENT_TIMESTAMP
FROM structure_folder_map m JOIN "Folder" f ON f.id = m."oldId"
LEFT JOIN structure_folder_map p ON p."oldId" = f."parentId" AND p.kind = m.kind;

UPDATE "ItemProfile" p SET "categoryId" = m."newId"
FROM structure_category_map m WHERE p."categoryId" = m."oldId" AND p.kind = m.kind;
UPDATE "ItemProfile" p SET "folderId" = m."newId"
FROM structure_folder_map m WHERE p."folderId" = m."oldId" AND p.kind = m.kind;

CREATE UNIQUE INDEX "Category_itemKind_parentId_name_key" ON "Category"("itemKind", "parentId", name);
CREATE UNIQUE INDEX "Category_scoped_root_name_key" ON "Category"("itemKind", name) WHERE "parentId" IS NULL AND "itemKind" IS NOT NULL;
CREATE UNIQUE INDEX "Category_general_sibling_name_key" ON "Category"("parentId", name) WHERE "itemKind" IS NULL AND "parentId" IS NOT NULL;
CREATE UNIQUE INDEX "Category_general_root_name_key" ON "Category"(name) WHERE "itemKind" IS NULL AND "parentId" IS NULL;
CREATE UNIQUE INDEX "Folder_poolId_itemKind_parentId_name_key" ON "Folder"("poolId", "itemKind", "parentId", name);
CREATE UNIQUE INDEX "Folder_scoped_root_name_key" ON "Folder"("poolId", "itemKind", name) WHERE "parentId" IS NULL AND "itemKind" IS NOT NULL;
CREATE UNIQUE INDEX "Folder_general_sibling_name_key" ON "Folder"("poolId", "parentId", name) WHERE "itemKind" IS NULL AND "parentId" IS NOT NULL;
CREATE UNIQUE INDEX "Folder_general_root_name_key" ON "Folder"("poolId", name) WHERE "itemKind" IS NULL AND "parentId" IS NULL;
COMMIT;
