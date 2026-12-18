-- Textes de présentation administrables des pages publiques (accueil, actualités, association, contact).
-- Migration additive : aucune table existante n'est modifiée et aucune ligne n'est créée.
-- Sans ligne, une page affiche les textes par défaut définis dans le code : le site reste identique.

-- Le journal d'activité distingue les modifications de textes des autres réglages.
ALTER TYPE "activity_target" ADD VALUE 'PAGE_TEXTS';

CREATE TYPE "editable_page" AS ENUM ('HOME', 'NEWS', 'ASSOCIATION', 'CONTACT');

CREATE TABLE "page_texts" (
    "page" "editable_page" NOT NULL,
    "texts" JSONB NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "page_texts_pkey" PRIMARY KEY ("page"),
    -- Les clés et longueurs sont validées par l'API ; la base garantit au moins un objet JSON.
    CONSTRAINT "page_texts_texts_object" CHECK (jsonb_typeof("texts") = 'object')
);
