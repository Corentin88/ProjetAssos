-- Lot 4 : un nom unique par emplacement dans la médiathèque (dossier ou racine).
-- Comparaison insensible à la casse et aux espaces de début et de fin : lower(btrim(name)).
-- NULLS NOT DISTINCT (PostgreSQL 15 et plus) fait de la racine (folder_id ou parent_id NULL) un emplacement unique.
-- La migration ne modifie aucune donnée : en présence de doublons, elle s'arrête avant de créer les index.
-- Pas de BEGIN/COMMIT explicites : Prisma envoie le script d'un bloc, exécuté dans une transaction implicite
-- unique (tout ou rien), et remonte alors le message du RAISE au lieu de « current transaction is aborted ».

DO $$
DECLARE
    media_conflicts text;
    folder_conflicts text;
BEGIN
    SELECT string_agg(format('%s : « %s » (%s exemplaires)', location, name, total), '; ' ORDER BY location, name)
    INTO media_conflicts
    FROM (
        SELECT COALESCE('dossier « ' || f.name || ' » (' || m.folder_id || ')', 'racine') AS location,
               min(m.name) AS name, count(*) AS total
        FROM public.media m
        LEFT JOIN public.media_folders f ON f.id = m.folder_id
        -- Aperçus de PDF et avatars personnels : hors médiathèque, exclus comme dans l'index.
        WHERE m.preview_of_id IS NULL AND m.path NOT LIKE 'avatars/%'
        GROUP BY m.folder_id, f.name, lower(btrim(m.name))
        HAVING count(*) > 1
    ) duplicates;

    SELECT string_agg(format('%s : « %s » (%s exemplaires)', location, name, total), '; ' ORDER BY location, name)
    INTO folder_conflicts
    FROM (
        SELECT COALESCE('dossier « ' || p.name || ' » (' || f.parent_id || ')', 'racine') AS location,
               min(f.name) AS name, count(*) AS total
        FROM public.media_folders f
        LEFT JOIN public.media_folders p ON p.id = f.parent_id
        GROUP BY f.parent_id, p.name, lower(btrim(f.name))
        HAVING count(*) > 1
    ) duplicates;

    IF media_conflicts IS NOT NULL OR folder_conflicts IS NOT NULL THEN
        RAISE EXCEPTION 'Noms en double dans la médiathèque. Médias : %. Dossiers : %.',
            COALESCE(media_conflicts, 'aucun'), COALESCE(folder_conflicts, 'aucun')
            USING HINT = 'Renommez ou supprimez manuellement les doublons, puis marquez cette migration comme annulée (prisma migrate resolve --rolled-back) avant de la relancer.';
    END IF;
END $$;

-- Mêmes exclusions que ci-dessus. Le prédicat path NOT LIKE 'avatars/%' couvre toute nouvelle zone de stockage visible.
CREATE UNIQUE INDEX media_location_name_key
    ON public.media (folder_id, lower(btrim(name))) NULLS NOT DISTINCT
    WHERE preview_of_id IS NULL AND path NOT LIKE 'avatars/%';

CREATE UNIQUE INDEX media_folders_parent_name_key
    ON public.media_folders (parent_id, lower(btrim(name))) NULLS NOT DISTINCT;
