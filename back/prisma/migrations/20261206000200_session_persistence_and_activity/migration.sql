ALTER TABLE "sessions"
  ADD COLUMN "persistent" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "last_activity_at" TIMESTAMPTZ(6);

-- La valeur NULL rend les anciennes sessions inéligibles au renouvellement.
-- Leur historique reste disponible jusqu’à la purge existante.
