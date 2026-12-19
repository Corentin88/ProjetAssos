-- Thème « Galette des rois » : ajout d'une valeur d'énumération uniquement.
-- Migration additive : aucune programmation existante n'est modifiée ni créée.
-- AFTER conserve dans PostgreSQL l'ordre déclaré dans schema.prisma.
ALTER TYPE "decoration_theme" ADD VALUE 'GALETTE_DES_ROIS' AFTER 'NOUVEL_AN';
