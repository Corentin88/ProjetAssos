ALTER TABLE "article_versions" ADD COLUMN "editorial_date" TIMESTAMPTZ(6);

-- La date publique historique est recopiée à sa précision d’origine dans les versions existantes.
UPDATE "article_versions" AS version
SET "editorial_date" = article."published_at"
FROM "articles" AS article
WHERE article."id" = version."article_id" AND article."published_at" IS NOT NULL;
