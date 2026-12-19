-- V1.1 : éditeur complet de la page Association et signature institutionnelle des articles.
-- Migration purement structurelle : aucune donnée existante n'est modifiée (les valeurs FULL, INITIAL
-- et ADMIN des versions d'articles sont conservées telles quelles lors du changement de type).
BEGIN;

-- 1. Signature éditoriale des versions d'articles, distincte du format de nom des profils.
-- La valeur ASSOCIATION n'existe que dans ce type : aucun profil ni commentaire ne peut la porter.
CREATE TYPE "article_signature" AS ENUM ('FULL', 'INITIAL', 'ADMIN', 'ASSOCIATION');

ALTER TABLE "article_versions"
  ALTER COLUMN "author_name_format" TYPE "article_signature"
  USING "author_name_format"::text::"article_signature";

-- 2. Blocs PDF de la page Association : même règle que les articles (Image et PDF portent media_id).
ALTER TABLE public.association_blocks
  DROP CONSTRAINT association_blocks_media_coherent,
  ADD CONSTRAINT association_blocks_media_coherent
    CHECK ((type IN ('IMAGE', 'PDF')) = (media_id IS NOT NULL));

DROP TRIGGER association_blocks_media_image ON public.association_blocks;

CREATE TRIGGER association_blocks_media_image
BEFORE INSERT OR UPDATE OF type, media_id ON public.association_blocks
FOR EACH ROW WHEN (NEW.type = 'IMAGE')
EXECUTE FUNCTION public.verifier_type_media('media_id', 'IMAGE');

CREATE TRIGGER association_blocks_media_pdf
BEFORE INSERT OR UPDATE OF type, media_id ON public.association_blocks
FOR EACH ROW WHEN (NEW.type = 'PDF')
EXECUTE FUNCTION public.verifier_type_media('media_id', 'PDF');

-- 3. Carrousels de la page Association : copie de article_block_images (clés étrangères RESTRICT :
-- une image utilisée ne peut pas être supprimée de la médiathèque).
CREATE TABLE "association_block_images" (
  "block_id" UUID NOT NULL,
  "position" INTEGER NOT NULL,
  "media_id" UUID NOT NULL,
  "alt" VARCHAR(1000) NOT NULL,
  "caption" VARCHAR(1000),
  "view_pdf" BOOLEAN NOT NULL DEFAULT FALSE,
  "download_pdf" BOOLEAN NOT NULL DEFAULT FALSE,
  CONSTRAINT "association_block_images_pkey" PRIMARY KEY ("block_id", "position"),
  CONSTRAINT "association_block_images_block_id_fkey" FOREIGN KEY ("block_id") REFERENCES "association_blocks"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "association_block_images_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE INDEX "association_block_images_media_id_idx" ON "association_block_images"("media_id");

CREATE TRIGGER association_block_images_media_image BEFORE INSERT OR UPDATE OF media_id ON public.association_block_images
FOR EACH ROW EXECUTE FUNCTION public.verifier_type_media('media_id', 'IMAGE');

-- 4. Blocs documentaires de la page Association : copie de article_block_documents.
CREATE TABLE "association_block_documents" (
  "block_id" UUID NOT NULL,
  "media_id" UUID NOT NULL,
  "position" INTEGER NOT NULL CHECK ("position" BETWEEN 0 AND 9),
  "title" VARCHAR(255),
  "description" VARCHAR(1000),
  CONSTRAINT "association_block_documents_pkey" PRIMARY KEY ("block_id", "position"),
  CONSTRAINT "association_block_documents_block_id_fkey" FOREIGN KEY ("block_id") REFERENCES "association_blocks"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "association_block_documents_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "document_media"("media_id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "association_block_documents_block_id_media_id_key" ON "association_block_documents"("block_id", "media_id");
CREATE INDEX "association_block_documents_media_id_idx" ON "association_block_documents"("media_id");

COMMIT;
