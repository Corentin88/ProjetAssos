ALTER TYPE "block_type" ADD VALUE 'DOCUMENT';
ALTER TYPE "media_type" ADD VALUE 'DOCUMENT';
ALTER TYPE "media_format" ADD VALUE 'DOCUMENT';

CREATE TYPE "document_preview_status" AS ENUM ('PENDING', 'PROCESSING', 'READY', 'FAILED');

CREATE TABLE "document_media" (
    "media_id" UUID NOT NULL,
    "extension" VARCHAR(4) NOT NULL,
    "mime_type" VARCHAR(120) NOT NULL,
    "validated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "blocked_at" TIMESTAMPTZ(6),
    "uploaded_by_id" UUID,
    "preview_status" "document_preview_status" NOT NULL,
    "preview_path" TEXT,
    "preview_pages" INTEGER,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "claimed_at" TIMESTAMPTZ(6),
    "last_error" VARCHAR(40),
    CONSTRAINT "document_media_pkey" PRIMARY KEY ("media_id"),
    CONSTRAINT "document_media_extension_check" CHECK ("extension" IN ('docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'txt', 'csv', 'rtf')),
    CONSTRAINT "document_media_preview_check" CHECK (
        ("preview_status" = 'PROCESSING') = ("claimed_at" IS NOT NULL)
        AND (("preview_pages" BETWEEN 1 AND 200 AND "preview_path" IS NOT NULL
          AND "preview_pages" IS NOT NULL AND "preview_status" = 'READY' AND "extension" NOT IN ('txt','csv'))
          OR ("preview_pages" IS NULL AND "preview_path" IS NULL
              AND ("preview_status" <> 'READY' OR "extension" IN ('txt','csv'))))
        AND "attempts" BETWEEN 0 AND 3
    ),
    CONSTRAINT "document_media_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "document_media_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION
);

CREATE TABLE "article_block_documents" (
    "block_id" UUID NOT NULL,
    "media_id" UUID NOT NULL,
    "position" INTEGER NOT NULL CHECK ("position" BETWEEN 0 AND 9),
    "title" VARCHAR(255),
    "description" VARCHAR(1000),
    CONSTRAINT "article_block_documents_pkey" PRIMARY KEY ("block_id", "position"),
    CONSTRAINT "article_block_documents_block_id_fkey" FOREIGN KEY ("block_id") REFERENCES "article_blocks"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "article_block_documents_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "document_media"("media_id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "document_media_preview_path_key" ON "document_media"("preview_path");
CREATE INDEX "document_media_preview_status_claimed_at_idx" ON "document_media"("preview_status", "claimed_at");
CREATE INDEX "document_media_uploaded_by_id_idx" ON "document_media"("uploaded_by_id");
CREATE UNIQUE INDEX "article_block_documents_block_id_media_id_key" ON "article_block_documents"("block_id", "media_id");
CREATE INDEX "article_block_documents_media_id_idx" ON "article_block_documents"("media_id");
