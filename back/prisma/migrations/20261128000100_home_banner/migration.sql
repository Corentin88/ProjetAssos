ALTER TYPE "activity_target" ADD VALUE 'HOME_BANNER';

CREATE TABLE "home_banner" (
    "id" INTEGER NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "description" VARCHAR(600) NOT NULL,
    "button_label" VARCHAR(60) NOT NULL,
    "button_href" VARCHAR(2048) NOT NULL,
    CONSTRAINT "home_banner_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "home_banner_singleton" CHECK ("id" = 1)
);

CREATE TABLE "home_banner_images" (
    "banner_id" INTEGER NOT NULL,
    "media_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    CONSTRAINT "home_banner_images_pkey" PRIMARY KEY ("banner_id", "media_id"),
    CONSTRAINT "home_banner_images_banner_id_fkey" FOREIGN KEY ("banner_id") REFERENCES "home_banner"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "home_banner_images_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "home_banner_images_banner_id_position_key" ON "home_banner_images"("banner_id", "position");
CREATE INDEX "home_banner_images_media_id_idx" ON "home_banner_images"("media_id");
