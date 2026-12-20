import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import type { ArticleStatus } from '../../generated/prisma/client.js';
import { lockAdmin } from '../auth/admin-lock.js';
import { SessionService } from '../auth/session.service.js';
import type { Principal } from '../auth/session.service.js';
import { lockAdvisory } from '../prisma/advisory-locks.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { contentLog } from './content.shared.js';
import { ContentInputError } from './content-input.error.js';

/**
 * Remplacement global d'une image de la médiathèque par une autre image déjà présente.
 *
 * Contrairement au remplacement par import (même média, nouveau fichier), cette opération déplace les
 * références vers un autre média : aucun fichier n'est copié, aucun média n'est créé ni supprimé.
 *
 * Périmètre (validé pour la V1.1.1) :
 * - remplacées : couverture, blocs Image et images de carrousel des versions de travail ET publiées des
 *   articles hors corbeille, blocs de la page Association, visuels et couvertures par défaut des
 *   catégories, images de la bannière d'accueil et image par défaut des articles ;
 * - protégées (jamais modifiées) : articles dans la corbeille (contenu conservé pour une restauration à
 *   l'identique), avatars des comptes, et image de bannière lorsque l'image de remplacement y figure déjà
 *   (la bannière ne peut pas contenir deux fois la même image).
 * Les textes alternatifs saisis dans les contenus sont conservés : l'administrateur est invité à les vérifier.
 */

/** Image de la médiathèque utilisable comme source ou comme remplacement (hors aperçus de PDF). */
const replaceableImage = Prisma.sql`type = 'IMAGE' AND path LIKE 'content/%' AND preview_of_id IS NULL`;

type ArticleRow = { id: string; status: ArticleStatus; kind: 'WORKING' | 'PUBLISHED'; title: string; references: number };

export type ReplacementPlan = Awaited<ReturnType<typeof replacementPlan>>;

const statusLabels = { DRAFT: 'brouillon', SCHEDULED: 'programme', PUBLISHED: 'publie', TRASHED: 'corbeille' } as const;

/**
 * Inventaire des références d'une image, classées en remplaçables et protégées. Une requête par famille
 * de références (index sur media_id), sans relecture article par article.
 */
export async function replacementPlan(db: Prisma.TransactionClient, sourceId: string, targetId?: string) {
  const rows = await db.$queryRaw<ArticleRow[]>`
    SELECT a.id, a.status, v.kind, v.title,
      ((v.cover_media_id IS NOT DISTINCT FROM ${sourceId}::uuid)::int
        + (SELECT count(*) FROM article_blocks b WHERE b.version_id = v.id AND b.media_id = ${sourceId}::uuid)
        + (SELECT count(*) FROM article_block_images i JOIN article_blocks b ON b.id = i.block_id
           WHERE b.version_id = v.id AND i.media_id = ${sourceId}::uuid))::int AS "references"
    FROM article_versions v JOIN articles a ON a.id = v.article_id
    WHERE v.cover_media_id = ${sourceId}::uuid
      OR v.id IN (SELECT version_id FROM article_blocks WHERE media_id = ${sourceId}::uuid)
      OR v.id IN (SELECT b.version_id FROM article_block_images i JOIN article_blocks b ON b.id = i.block_id
                  WHERE i.media_id = ${sourceId}::uuid)
  `;
  // Un article apparaît une seule fois, même si l'image figure dans ses deux versions ou dans plusieurs blocs.
  const articles = new Map<string, { id: string; titre: string; statut: string; versions: string[]; references: number; trashed: boolean }>();
  for (const row of rows.sort((a, b) => Number(b.kind === 'WORKING') - Number(a.kind === 'WORKING'))) {
    const entry = articles.get(row.id) ?? {
      // Titre de la version de travail en priorité : c'est celui que montre l'éditeur.
      id: row.id, titre: row.title, statut: statusLabels[row.status], versions: [], references: 0, trashed: row.status === 'TRASHED',
    };
    entry.versions.push(row.kind === 'WORKING' ? 'travail' : 'publiee');
    entry.references += row.references;
    articles.set(row.id, entry);
  }
  const sorted = [...articles.values()].sort((a, b) => a.titre.localeCompare(b.titre, 'fr') || a.id.localeCompare(b.id));
  // Requêtes successives : une transaction interactive n'utilise qu'une connexion.
  const [association] = await db.$queryRaw<{ count: number }[]>`
    SELECT ((SELECT count(*) FROM association_blocks WHERE media_id = ${sourceId}::uuid)
      + (SELECT count(*) FROM association_block_images WHERE media_id = ${sourceId}::uuid))::int AS count`;
  const categoryVisuals = await db.category.findMany({ where: { visualMediaId: sourceId }, select: { name: true }, orderBy: { name: 'asc' } });
  const categoryDefaultCovers = await db.category.findMany({
    where: { defaultCoverMediaId: sourceId }, select: { name: true }, orderBy: { name: 'asc' },
  });
  const [banner] = await db.$queryRaw<{ images: number; conflicts: number; defaults: number }[]>`
    SELECT (SELECT count(*) FROM home_banner_images WHERE media_id = ${sourceId}::uuid)::int AS images,
      (SELECT count(*) FROM home_banner_images s JOIN home_banner_images t ON t.banner_id = s.banner_id
       WHERE s.media_id = ${sourceId}::uuid AND t.media_id = ${targetId ?? sourceId}::uuid AND t.media_id <> s.media_id)::int AS conflicts,
      (SELECT count(*) FROM home_banner WHERE default_article_cover_id = ${sourceId}::uuid)::int AS defaults`;
  const avatars = await db.profile.count({ where: { avatarMediaId: sourceId } });
  const editable = sorted.filter(article => !article.trashed);
  const trashed = sorted.filter(article => article.trashed);
  const bannerImages = banner.images - banner.conflicts;
  const replaceable = {
    articles: editable.map(({ id, titre, statut, versions, references }) => ({ id, titre, statut, versions, references })),
    association: association.count,
    categoryVisuals: categoryVisuals.map(category => category.name),
    categoryDefaultCovers: categoryDefaultCovers.map(category => category.name),
    homeBanner: bannerImages,
    defaultArticleCover: banner.defaults > 0,
  };
  const protectedReferences = {
    trashedArticles: trashed.map(({ id, titre }) => ({ id, titre })),
    avatars,
    homeBannerDuplicate: banner.conflicts > 0,
  };
  return {
    replaceable,
    protected: protectedReferences,
    /** Nombre de références modifiées : comparé à la confirmation pour détecter un changement concurrent. */
    replaceableCount: editable.reduce((total, article) => total + article.references, 0) + replaceable.association
      + replaceable.categoryVisuals.length + replaceable.categoryDefaultCovers.length + bannerImages + banner.defaults,
    protectedCount: trashed.reduce((total, article) => total + article.references, 0) + avatars + banner.conflicts,
  };
}

async function assertImages(db: Prisma.TransactionClient, sourceId: string, targetId?: string) {
  if (targetId === sourceId) throw new ContentInputError('Choisissez une image différente de celle à remplacer.');
  const ids = targetId ? [sourceId, targetId] : [sourceId];
  const found = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM media WHERE id IN (${Prisma.join(ids.map(id => Prisma.sql`${id}::uuid`))}) AND ${replaceableImage}`;
  if (!found.some(row => row.id === sourceId)) throw new NotFoundException('Ce média n’est plus disponible ou n’est pas une image remplaçable.');
  if (targetId && !found.some(row => row.id === targetId))
    throw new ContentInputError('L’image de remplacement est indisponible ou incompatible : choisissez une image de la médiathèque.');
}

@Injectable()
export class MediaReplacementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
  ) {}

  /** Aperçu de l'opération, affiché avant la confirmation. */
  plan(sourceId: string, targetId?: string) {
    return this.prisma.$transaction(async tx => {
      await assertImages(tx, sourceId, targetId);
      return replacementPlan(tx, sourceId, targetId);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  /**
   * Remplacement atomique. `expectedReferences` est le nombre de références remplaçables affiché à
   * l'administrateur : s'il a changé entre l'aperçu et la confirmation, rien n'est modifié (409).
   */
  replace(actor: Principal, sourceId: string, targetId: string, expectedReferences: number) {
    return this.prisma.$transaction(async tx => {
      // Ordre des verrous commun au projet : acteur, verrous consultatifs (ordre croissant), lignes métier
      // (articles puis médias, comme l'enregistrement d'un article qui verrouille l'article puis ses médias).
      await lockAdmin(tx, this.sessions, actor);
      await lockAdvisory(tx, 'associationPage');
      await lockAdvisory(tx, 'homeBanner');
      await lockAdvisory(tx, 'categoryNames');
      await assertImages(tx, sourceId, targetId);
      const candidates = await this.articleIds(tx, sourceId);
      if (candidates.length)
        await tx.$queryRaw`SELECT id FROM articles WHERE id IN (${Prisma.join(candidates.map(id => Prisma.sql`${id}::uuid`))})
          ORDER BY id FOR UPDATE`;
      // Source verrouillée en écriture : plus aucune nouvelle référence ne peut s'y ajouter (clés étrangères).
      // Cible verrouillée en partage : elle ne peut pas être supprimée avant le COMMIT.
      await tx.$queryRaw`SELECT id FROM media WHERE id = ${sourceId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM media WHERE id = ${targetId}::uuid FOR KEY SHARE`;
      await assertImages(tx, sourceId, targetId);
      // Un article modifié entre la première lecture et le verrou de la source n'est pas verrouillé : refus.
      const locked = new Set(candidates);
      if ((await this.articleIds(tx, sourceId)).some(id => !locked.has(id))) throw this.changed();
      const plan = await replacementPlan(tx, sourceId, targetId);
      if (plan.replaceableCount !== expectedReferences) throw this.changed();
      if (!plan.replaceableCount) throw new ContentInputError('Aucune référence modifiable n’utilise ce média.');

      const articleIds = plan.replaceable.articles.map(article => article.id);
      if (articleIds.length) {
        const ids = Prisma.join(articleIds.map(id => Prisma.sql`${id}::uuid`));
        // Les dates de modification ne sont pas changées : l'ordre des listes et les dates affichées restent stables.
        await tx.$executeRaw`UPDATE article_versions SET cover_media_id = ${targetId}::uuid
          WHERE cover_media_id = ${sourceId}::uuid AND article_id IN (${ids})`;
        await tx.$executeRaw`UPDATE article_blocks b SET media_id = ${targetId}::uuid FROM article_versions v
          WHERE b.version_id = v.id AND b.media_id = ${sourceId}::uuid AND v.article_id IN (${ids})`;
        await tx.$executeRaw`UPDATE article_block_images i SET media_id = ${targetId}::uuid
          FROM article_blocks b JOIN article_versions v ON v.id = b.version_id
          WHERE i.block_id = b.id AND i.media_id = ${sourceId}::uuid AND v.article_id IN (${ids})`;
        // Une entrée de journal par article modifié, écrites en une seule instruction.
        await tx.activityLog.createMany({ data: articleIds.map(articleId => ({
          userId: actor.userId, target: 'ARTICLE' as const, targetId: articleId, action: 'UPDATE' as const,
          description: 'Image remplacée depuis la médiathèque.',
        })) });
      }
      if (plan.replaceable.association) {
        await tx.$executeRaw`UPDATE association_blocks SET media_id = ${targetId}::uuid WHERE media_id = ${sourceId}::uuid`;
        await tx.$executeRaw`UPDATE association_block_images SET media_id = ${targetId}::uuid WHERE media_id = ${sourceId}::uuid`;
      }
      await tx.$executeRaw`UPDATE categories SET visual_media_id = ${targetId}::uuid WHERE visual_media_id = ${sourceId}::uuid`;
      await tx.$executeRaw`UPDATE categories SET default_cover_media_id = ${targetId}::uuid WHERE default_cover_media_id = ${sourceId}::uuid`;
      // Une image déjà présente dans la bannière n'y est pas dupliquée : la ligne de la source reste (protégée).
      await tx.$executeRaw`UPDATE home_banner_images s SET media_id = ${targetId}::uuid WHERE s.media_id = ${sourceId}::uuid
        AND NOT EXISTS (SELECT 1 FROM home_banner_images t WHERE t.banner_id = s.banner_id AND t.media_id = ${targetId}::uuid)`;
      await tx.$executeRaw`UPDATE home_banner SET default_article_cover_id = ${targetId}::uuid WHERE default_article_cover_id = ${sourceId}::uuid`;

      const remaining = await replacementPlan(tx, sourceId, targetId);
      // Contrôle d'intégrité : seules les références protégées peuvent subsister.
      if (remaining.replaceableCount !== 0) throw new ConflictException('Le remplacement n’a pas pu être appliqué entièrement.');
      await contentLog(tx, actor.userId, 'MEDIA', sourceId, 'UPDATE',
        `Références remplacées par une autre image de la médiathèque (${plan.replaceableCount} ; ${plan.protectedCount} protégée(s)).`);
      return { replaced: plan.replaceableCount, protected: plan.protected, protectedCount: plan.protectedCount };
    });
  }

  private async articleIds(tx: Prisma.TransactionClient, sourceId: string) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT DISTINCT v.article_id AS id FROM article_versions v
      WHERE v.cover_media_id = ${sourceId}::uuid
        OR v.id IN (SELECT version_id FROM article_blocks WHERE media_id = ${sourceId}::uuid)
        OR v.id IN (SELECT b.version_id FROM article_block_images i JOIN article_blocks b ON b.id = i.block_id
                    WHERE i.media_id = ${sourceId}::uuid)
      ORDER BY 1`;
    return rows.map(row => row.id);
  }

  private changed() {
    return new ConflictException('Les contenus utilisant ce média ont changé. Vérifiez le nouvel aperçu puis confirmez à nouveau.');
  }
}
