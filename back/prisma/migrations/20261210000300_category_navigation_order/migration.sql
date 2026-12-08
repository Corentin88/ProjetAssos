BEGIN;

CREATE TYPE "category_navigation_group" AS ENUM ('SECTIONS', 'ARCHIVES', 'INDEPENDENT');

ALTER TABLE "categories"
  ADD COLUMN "navigation_group" "category_navigation_group" NOT NULL DEFAULT 'SECTIONS',
  ADD COLUMN "display_order" INTEGER;

-- Le slug historique ou le slug généré par l'API permet aussi d'identifier une catégorie renommée.
UPDATE "categories"
SET "navigation_group" = 'INDEPENDENT'
WHERE "id" = (
  SELECT "id" FROM "categories"
  WHERE "slug" ~ '^vie-du-club(-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})?$'
    OR lower(btrim("name")) = 'vie du club'
  ORDER BY ("slug" = 'vie-du-club') DESC, "created_at", "id"
  LIMIT 1
);

-- Les accents ne changent pas le classement principal, quelle que soit la locale du serveur.
WITH positions AS (
  SELECT "id", row_number() OVER (
    PARTITION BY "navigation_group"
    ORDER BY translate(lower("name"), 'àâäçéèêëîïôöùûüÿ', 'aaaceeeeiioouuuy') COLLATE "C",
      "name" COLLATE "C", "id"
  ) - 1 AS position
  FROM "categories"
)
UPDATE "categories" AS category
SET "display_order" = positions.position
FROM positions WHERE category."id" = positions."id";

-- Les permutations peuvent occuper les mêmes positions pendant la transaction.
ALTER TABLE "categories"
  ALTER COLUMN "display_order" SET NOT NULL,
  ADD CONSTRAINT "categories_display_order_nonnegative" CHECK ("display_order" >= 0),
  ADD CONSTRAINT "categories_navigation_order_key" UNIQUE ("navigation_group", "display_order")
    DEFERRABLE INITIALLY DEFERRED;

COMMIT;
