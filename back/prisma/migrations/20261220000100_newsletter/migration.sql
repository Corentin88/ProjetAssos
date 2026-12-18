-- Newsletter : abonnements avec double opt-in, campagnes Resend Broadcasts et webhooks déjà traités.
-- Migration additive : aucune table existante n'est modifiée et aucune ligne n'est créée.
-- Aucun utilisateur n'est abonné automatiquement ; aucune campagne n'est créée pour les articles déjà publiés.
-- CreateEnum
CREATE TYPE "newsletter_status" AS ENUM ('PENDING', 'ACTIVE', 'UNSUBSCRIBED');

-- CreateEnum
CREATE TYPE "newsletter_sync_status" AS ENUM ('PENDING', 'SYNCED', 'FAILED');

-- CreateEnum
CREATE TYPE "newsletter_campaign_status" AS ENUM ('PENDING', 'SENDING', 'SENT', 'FAILED', 'UNCERTAIN', 'SKIPPED');

-- AlterEnum
ALTER TYPE "activity_target" ADD VALUE 'NEWSLETTER';

-- CreateTable
CREATE TABLE "newsletter_subscriptions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "email" VARCHAR(254) NOT NULL,
    "status" "newsletter_status" NOT NULL DEFAULT 'PENDING',
    "user_id" UUID,
    "request_user_id" UUID,
    "confirm_token_hash" CHAR(64),
    "confirm_expires_at" TIMESTAMPTZ(6),
    "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmed_at" TIMESTAMPTZ(6),
    "unsubscribed_at" TIMESTAMPTZ(6),
    "sync_status" "newsletter_sync_status" NOT NULL DEFAULT 'SYNCED',
    "sync_version" INTEGER NOT NULL DEFAULT 0,
    "sync_attempts" INTEGER NOT NULL DEFAULT 0,
    "sync_next_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sync_error" VARCHAR(200),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "newsletter_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "newsletter_campaigns" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "article_id" UUID,
    "article_title" VARCHAR(255) NOT NULL,
    "status" "newsletter_campaign_status" NOT NULL DEFAULT 'PENDING',
    "broadcast_id" VARCHAR(100),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_at" TIMESTAMPTZ(6),
    "last_error" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "newsletter_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "newsletter_webhook_events" (
    "id" VARCHAR(100) NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "newsletter_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "newsletter_subscriptions_email_key" ON "newsletter_subscriptions"("email");

-- CreateIndex
CREATE UNIQUE INDEX "newsletter_subscriptions_user_id_key" ON "newsletter_subscriptions"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "newsletter_subscriptions_confirm_token_hash_key" ON "newsletter_subscriptions"("confirm_token_hash");

-- CreateIndex
CREATE INDEX "newsletter_subscriptions_status_created_at_idx" ON "newsletter_subscriptions"("status", "created_at");

-- CreateIndex
CREATE INDEX "newsletter_subscriptions_sync_status_sync_next_at_idx" ON "newsletter_subscriptions"("sync_status", "sync_next_at");

-- CreateIndex
CREATE INDEX "newsletter_subscriptions_request_user_id_idx" ON "newsletter_subscriptions"("request_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "newsletter_campaigns_article_id_key" ON "newsletter_campaigns"("article_id");

-- CreateIndex
CREATE UNIQUE INDEX "newsletter_campaigns_broadcast_id_key" ON "newsletter_campaigns"("broadcast_id");

-- CreateIndex
CREATE INDEX "newsletter_campaigns_status_next_attempt_at_idx" ON "newsletter_campaigns"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "newsletter_campaigns_created_at_idx" ON "newsletter_campaigns"("created_at");

-- CreateIndex
CREATE INDEX "newsletter_webhook_events_received_at_idx" ON "newsletter_webhook_events"("received_at");

-- AddForeignKey
ALTER TABLE "newsletter_subscriptions" ADD CONSTRAINT "newsletter_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "newsletter_subscriptions" ADD CONSTRAINT "newsletter_subscriptions_request_user_id_fkey" FOREIGN KEY ("request_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "newsletter_campaigns" ADD CONSTRAINT "newsletter_campaigns_article_id_fkey" FOREIGN KEY ("article_id") REFERENCES "articles"("id") ON DELETE SET NULL ON UPDATE NO ACTION;


-- Garanties en base : adresse déjà normalisée, compteurs positifs, abonnement actif forcément confirmé.
ALTER TABLE "newsletter_subscriptions"
    ADD CONSTRAINT "newsletter_subscriptions_email_normalized" CHECK ("email" = lower(btrim("email")) AND "email" <> ''),
    ADD CONSTRAINT "newsletter_subscriptions_active_confirmed" CHECK ("status" <> 'ACTIVE' OR "confirmed_at" IS NOT NULL),
    ADD CONSTRAINT "newsletter_subscriptions_token_expiry" CHECK (("confirm_token_hash" IS NULL) = ("confirm_expires_at" IS NULL)),
    ADD CONSTRAINT "newsletter_subscriptions_counters" CHECK ("sync_version" >= 0 AND "sync_attempts" >= 0);
ALTER TABLE "newsletter_campaigns"
    ADD CONSTRAINT "newsletter_campaigns_attempts" CHECK ("attempts" >= 0);
