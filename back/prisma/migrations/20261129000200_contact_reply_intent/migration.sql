CREATE TYPE "contact_reply_status" AS ENUM ('PENDING', 'SENT', 'FAILED', 'UNCERTAIN');

CREATE TABLE "contact_replies" (
    "id" UUID NOT NULL,
    "contact_message_id" UUID NOT NULL,
    "request_hash" CHAR(64) NOT NULL,
    "smtp_message_id" TEXT NOT NULL,
    "status" "contact_reply_status" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "contact_replies_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "contact_replies_contact_message_id_fkey" FOREIGN KEY ("contact_message_id")
        REFERENCES "contact_messages"("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

CREATE INDEX "contact_replies_contact_message_id_created_at_idx"
    ON "contact_replies"("contact_message_id", "created_at");

CREATE UNIQUE INDEX "contact_replies_one_unresolved_idx"
    ON "contact_replies"("contact_message_id")
    WHERE "status" IN ('PENDING', 'UNCERTAIN');
