BEGIN;

-- Le verrou empêche une écriture entre l'inventaire et le retrait des colonnes.
LOCK TABLE "decoration_schedules" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "decoration_schedules" WHERE "recurrence" <> 'NONE') THEN
    RAISE EXCEPTION 'Des décorations récurrentes existent. Exportez-les et définissez explicitement les périodes à conserver avant de relancer la migration.';
  END IF;
END $$;

-- Une ancienne période ponctuelle conserve ses deux dates et sa configuration.
-- La fin NULL est réservée aux nouvelles activations manuelles.
ALTER TABLE "decoration_schedules"
  DROP CONSTRAINT "decoration_schedules_period",
  DROP CONSTRAINT "decoration_schedules_easter",
  ALTER COLUMN "end_date" DROP NOT NULL,
  DROP COLUMN "recurrence",
  DROP COLUMN "easter_start_offset",
  DROP COLUMN "easter_end_offset",
  ADD CONSTRAINT "decoration_schedules_period" CHECK ("end_date" IS NULL OR "end_date" >= "start_date");

DROP TYPE "decoration_recurrence";

COMMIT;
