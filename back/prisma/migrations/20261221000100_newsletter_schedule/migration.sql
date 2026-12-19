-- Newsletter : mode d'envoi (une annonce par article ou récapitulatif hebdomadaire) et récapitulatifs.
-- Migration additive : aucune donnée existante n'est modifiée ni supprimée, aucun abonnement n'est touché.
-- Aucun article historique n'entre dans la file : seules les premières publications futures y entrent.
-- La dernière échéance traitée vaut l'instant de la migration : aucune échéance passée ne déclenche d'envoi.

-- CreateEnum
CREATE TYPE "newsletter_campaign_kind" AS ENUM ('ARTICLE', 'DIGEST');

-- CreateEnum
CREATE TYPE "newsletter_send_mode" AS ENUM ('INDIVIDUAL', 'WEEKLY');

-- AlterEnum
ALTER TYPE "newsletter_campaign_status" ADD VALUE 'GROUPED';

-- AlterTable
ALTER TABLE "newsletter_campaigns" ADD COLUMN     "digest_id" UUID,
ADD COLUMN     "kind" "newsletter_campaign_kind" NOT NULL DEFAULT 'ARTICLE',
ADD COLUMN     "period_end" TIMESTAMPTZ(6),
ADD COLUMN     "period_start" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "newsletter_settings" (
    "id" SMALLINT NOT NULL DEFAULT 1,
    "mode" "newsletter_send_mode" NOT NULL DEFAULT 'WEEKLY',
    "weekday" SMALLINT NOT NULL DEFAULT 6,
    "send_minute" SMALLINT NOT NULL DEFAULT 600,
    "last_digest_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "newsletter_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "newsletter_campaigns_digest_id_idx" ON "newsletter_campaigns"("digest_id");

-- AddForeignKey
ALTER TABLE "newsletter_campaigns" ADD CONSTRAINT "newsletter_campaigns_digest_id_fkey" FOREIGN KEY ("digest_id") REFERENCES "newsletter_campaigns"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;


-- Garanties en base. La valeur GROUPED, ajoutée ci-dessus, n'est utilisable qu'après la validation de la
-- migration : les contraintes la comparent donc sous forme de texte.
ALTER TABLE "newsletter_settings"
    ADD CONSTRAINT "newsletter_settings_singleton" CHECK ("id" = 1),
    ADD CONSTRAINT "newsletter_settings_weekday" CHECK ("weekday" BETWEEN 1 AND 7),
    ADD CONSTRAINT "newsletter_settings_send_minute" CHECK ("send_minute" BETWEEN 0 AND 1439);
ALTER TABLE "newsletter_campaigns"
    -- Une annonce d'article n'est rattachée qu'à un récapitulatif, et uniquement avec le statut GROUPED.
    ADD CONSTRAINT "newsletter_campaigns_grouped" CHECK (("digest_id" IS NULL) = ("status"::text <> 'GROUPED')),
    ADD CONSTRAINT "newsletter_campaigns_digest_shape" CHECK (
        ("kind" = 'ARTICLE' AND "period_start" IS NULL AND "period_end" IS NULL)
        OR ("kind" = 'DIGEST' AND "article_id" IS NULL AND "digest_id" IS NULL
            AND "period_start" IS NOT NULL AND "period_end" IS NOT NULL AND "period_start" <= "period_end"));

-- Réglages par défaut : récapitulatif hebdomadaire le samedi à 10 h 00 (Europe/Paris).
INSERT INTO "newsletter_settings" ("id") VALUES (1);
