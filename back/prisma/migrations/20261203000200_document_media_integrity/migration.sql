BEGIN;

-- Étend la contrainte existante après le commit qui ajoute les valeurs d'enum.
ALTER TABLE public.media
    DROP CONSTRAINT media_format_coherent,
    ADD CONSTRAINT media_format_coherent CHECK (
        (type = 'IMAGE' AND format IN ('JPEG', 'PNG', 'WEBP'))
        OR (type = 'GPX' AND format = 'GPX')
        OR (type = 'PDF' AND format = 'PDF')
        OR (type = 'DOCUMENT' AND format = 'DOCUMENT'
            AND path ~ '^documents/[a-f0-9-]{36}\.(docx|xlsx|pptx|odt|ods|odp|txt|csv|rtf)$')
    );

CREATE TRIGGER document_media_type
BEFORE INSERT OR UPDATE OF media_id ON public.document_media
FOR EACH ROW EXECUTE FUNCTION public.verifier_type_media('media_id', 'DOCUMENT');

COMMIT;
