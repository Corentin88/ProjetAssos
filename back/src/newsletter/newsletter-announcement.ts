import type { Prisma } from '../../generated/prisma/client.js';
import { effectiveArticleDateSql } from '../content/article-date.js';
import { variantWidths } from '../content/image-variants.js';
import { publicMedias } from '../content/media.service.js';
import { publicBlockText } from '../content/public-search.js';
import { mailLogoPath, type MailImage } from '../mail/mail-layout.js';
import type { Announcement } from './newsletter-mail.js';

const summaryLength = 220;
/** Au-delà, un original JPEG ou PNG est jugé trop lourd pour un courriel : la déclinaison WebP est servie. */
const maxOriginalKb = 400;

export type AnnouncementOrigins = { front: string; api: string };

/**
 * Contenu de l'annonce d'un article tel qu'il est publié au moment de l'envoi : titre, date éditoriale,
 * premier paragraphe public, lien depuis l'origine configurée (jamais l'en-tête Host) et image facultative.
 * Partagé par le worker et l'aperçu local des courriels : un seul chemin de construction.
 */
export async function loadAnnouncement(
  db: Prisma.TransactionClient,
  origins: AnnouncementOrigins,
  articleId: string,
): Promise<Announcement | undefined> {
  const [row] = await db.$queryRaw<{ slug: string; title: string; date: Date; summary: string | null; imageId: string | null }[]>`
    SELECT a.slug, v.title, ${effectiveArticleDateSql} AS date, (
      SELECT ${publicBlockText} FROM article_blocks b
      WHERE b.version_id = v.id AND b.type = 'PARAGRAPH'
        AND COALESCE(b.data->>'kind', '') NOT IN ('randonnee', 'localisation')
        AND ${publicBlockText} <> ''
      ORDER BY b.position LIMIT 1
    ) AS summary,
    -- Même priorité que les listes d'articles : couverture choisie, sinon première image du contenu.
    COALESCE(v.cover_media_id, (
      SELECT COALESCE(b.media_id, (SELECT i.media_id FROM article_block_images i WHERE i.block_id = b.id ORDER BY i.position LIMIT 1))
      FROM article_blocks b
      WHERE b.version_id = v.id AND (
        (b.type = 'IMAGE' AND b.media_id IS NOT NULL)
        OR (b.type = 'CAROUSEL' AND EXISTS (SELECT 1 FROM article_block_images i WHERE i.block_id = b.id)))
      ORDER BY b.position LIMIT 1
    )) AS "imageId"
    FROM articles a JOIN article_versions v ON v.article_id = a.id AND v.kind = 'PUBLISHED'
    WHERE a.id = ${articleId}::uuid AND a.status = 'PUBLISHED'`;
  if (!row) return undefined;
  const summary = row.summary ?? '';
  const url = `${origins.front}/#/actualites/${encodeURIComponent(row.slug)}`;
  const [media] = row.imageId ? await publicMedias(db, [row.imageId]) : [];
  return {
    articleId,
    title: row.title,
    summary: summary.length > summaryLength ? `${summary.slice(0, summaryLength - 1).trimEnd()}…` : summary,
    url,
    date: row.date,
    image: media ? mailImage(media, origins.api, row.title) : undefined,
    logoUrl: `${origins.front}${mailLogoPath}`,
  };
}

type PublicMedia = Awaited<ReturnType<typeof publicMedias>>[number];

/**
 * Choix du fichier sans aucune conversion : un original JPEG ou PNG léger (lu partout, y compris par
 * Outlook classique), sinon une déclinaison WebP existante (Gmail, Apple Mail, Outlook web ; ailleurs
 * le texte alternatif s'affiche). Image animée ou de dimensions inconnues : pas d'image.
 */
function mailImage(media: PublicMedia, apiOrigin: string, title: string): MailImage | undefined {
  const match = /^\/media\/([0-9a-f-]{36})\?(.*)$/i.exec(media.file);
  if (!match || ('animated' in media && media.animated) || !media.largeur) return undefined;
  const [, id, version] = match;
  const alt = media.alt.trim() || `Illustration de l’article « ${title} »`;
  const dimensions = { width: media.largeur, height: media.hauteur };
  if ((media.format === 'JPG' || media.format === 'PNG') && media.tailleKo <= maxOriginalKb)
    return { url: `${apiOrigin}/api/v1${media.file}`, alt, ...dimensions };
  // 768 px pour une colonne de 552 px (écrans haute densité) ; image plus étroite : la plus petite
  // déclinaison qui la contient, comme le site (jamais d'agrandissement).
  const wanted = Math.min(media.largeur, 768);
  const width = variantWidths.find((size) => size >= wanted)!;
  return { url: `${apiOrigin}/api/v1/media/${id}/variants/${width}?${version}`, alt, ...dimensions };
}
