-- Lot 9F : décorations événementielles. Migration additive : aucune donnée existante n'est
-- modifiée et aucune décoration n'est créée, le site reste sans décoration après installation.
ALTER TYPE "activity_target" ADD VALUE 'DECORATION';

CREATE TYPE "decoration_theme" AS ENUM ('NOEL', 'SAINT_NICOLAS', 'NOUVEL_AN', 'SAINT_VALENTIN', 'CHANDELEUR', 'PAQUES', 'HALLOWEEN', 'FETE_NATIONALE', 'COMMEMORATION', 'TARTELETTES', 'PRINTEMPS', 'ETE', 'AUTOMNE', 'HIVER');
CREATE TYPE "decoration_recurrence" AS ENUM ('NONE', 'YEARLY', 'EASTER');
CREATE TYPE "decoration_placement" AS ENUM ('NAVBAR', 'BANNER', 'CORNERS', 'BACKGROUND', 'FOOTER', 'LOGO');

CREATE TABLE "decoration_schedules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "theme" "decoration_theme" NOT NULL,
    "recurrence" "decoration_recurrence" NOT NULL DEFAULT 'NONE',
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "easter_start_offset" SMALLINT,
    "easter_end_offset" SMALLINT,
    "message" VARCHAR(120) NOT NULL DEFAULT '',
    "placements" "decoration_placement"[],
    "animations" BOOLEAN NOT NULL DEFAULT true,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "decoration_schedules_pkey" PRIMARY KEY ("id"),
    -- Garde-fous de dernier recours : le service applique les mêmes règles avec des messages explicites.
    CONSTRAINT "decoration_schedules_period" CHECK ("end_date" >= "start_date" AND "end_date" - "start_date" <= 61),
    CONSTRAINT "decoration_schedules_easter" CHECK (
      ("recurrence" = 'EASTER') = ("easter_start_offset" IS NOT NULL AND "easter_end_offset" IS NOT NULL)
      AND ("recurrence" <> 'EASTER' OR "easter_start_offset" <= "easter_end_offset")
    ),
    CONSTRAINT "decoration_schedules_placements" CHECK (cardinality("placements") >= 1),
    CONSTRAINT "decoration_schedules_commemoration" CHECK ("theme" <> 'COMMEMORATION' OR NOT "animations")
);

CREATE INDEX "decoration_schedules_enabled_start_date_idx" ON "decoration_schedules"("enabled", "start_date");
