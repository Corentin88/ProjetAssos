ALTER TABLE "home_banner"
    ADD COLUMN "button_article_id" UUID,
    ADD COLUMN "village_photo_position" INTEGER,
    ADD COLUMN "photo_seconds" INTEGER NOT NULL DEFAULT 6,
    ADD COLUMN "featured_seconds" INTEGER NOT NULL DEFAULT 8,
    ADD COLUMN "default_article_cover_id" UUID,
    ADD CONSTRAINT "home_banner_photo_seconds_check" CHECK ("photo_seconds" BETWEEN 3 AND 15),
    ADD CONSTRAINT "home_banner_featured_seconds_check" CHECK ("featured_seconds" BETWEEN 5 AND 20),
    ADD CONSTRAINT "home_banner_village_photo_position_check" CHECK ("village_photo_position" BETWEEN 0 AND 11),
    ADD CONSTRAINT "home_banner_button_destination_check" CHECK ("button_article_id" IS NULL OR "button_href" = ''),
    ADD CONSTRAINT "home_banner_button_article_id_fkey" FOREIGN KEY ("button_article_id") REFERENCES "articles"("id") ON DELETE SET NULL ON UPDATE NO ACTION,
    ADD CONSTRAINT "home_banner_default_article_cover_id_fkey" FOREIGN KEY ("default_article_cover_id") REFERENCES "media"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

CREATE INDEX "home_banner_button_article_id_idx" ON "home_banner"("button_article_id");
CREATE INDEX "home_banner_default_article_cover_id_idx" ON "home_banner"("default_article_cover_id");

CREATE TRIGGER home_banner_default_article_cover_image
BEFORE INSERT OR UPDATE OF "default_article_cover_id" ON "home_banner"
FOR EACH ROW EXECUTE FUNCTION public.verifier_type_media('default_article_cover_id', 'IMAGE');

-- La photo du village était affichée sur les bannières sans photo personnalisée.
UPDATE "home_banner" SET "village_photo_position" = 0
WHERE NOT EXISTS (SELECT 1 FROM "home_banner_images" WHERE "banner_id" = "home_banner"."id");
