ALTER TABLE "categories" ADD COLUMN "default_cover_media_id" UUID;

CREATE INDEX "categories_default_cover_media_id_idx" ON "categories"("default_cover_media_id");

ALTER TABLE "categories" ADD CONSTRAINT "categories_default_cover_media_id_fkey"
  FOREIGN KEY ("default_cover_media_id") REFERENCES "media"("id")
  ON DELETE RESTRICT ON UPDATE NO ACTION;
