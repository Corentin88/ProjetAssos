import { Prisma } from '../../generated/prisma/client.js';
import type { BlockType } from '../../generated/prisma/client.js';
import { blockTypes } from './content.dto.js';
import type { BlockDto, ContentBlockDto } from './content.dto.js';
import { ContentInputError } from './content-input.error.js';
import { documentLibrary } from './documents.service.js';
import { mapBlockInput, presentMapBlock, storedMapBlock } from './map-blocks.js';
import { articleFormatting, isContentLink, richTextProjection } from './rich-text.js';
import type { RichBlockDto } from './rich-text.js';
import type { TrailsService } from './trails.js';

/**
 * Blocs de contenu communs aux articles et à la page Association.
 *
 * Les deux contenus utilisent les mêmes types de blocs, la même validation et la même présentation ;
 * seules leurs tables diffèrent (article_blocks / association_blocks et leurs tables d'images et de
 * documents, de structure identique). Les fonctions ci-dessous ne dépendent que de cette structure
 * commune : un bloc ajouté ou modifié ici l'est pour les deux éditeurs.
 */

/** Relations à charger avec les blocs (carrousels et documents), identiques pour les deux tables. */
export const blockRelations = {
  slides: { orderBy: { position: 'asc' } },
  documents: { orderBy: { position: 'asc' }, include: { document: { select: {
    extension: true, blockedAt: true, media: { select: { name: true, sizeBytes: true } },
  } } } },
} satisfies Prisma.ArticleBlockInclude & Prisma.AssociationBlockInclude;

type StoredSlide = { mediaId: string; alt: string; caption: string | null; viewPdf: boolean; downloadPdf: boolean };
type StoredDocument = {
  mediaId: string; title: string | null; description: string | null;
  document: { extension: string; blockedAt: Date | null; media: { name: string; sizeBytes: bigint } };
};
type StoredBlock = {
  id: string; type: BlockType; data: Prisma.JsonValue; mediaId: string | null;
  slides?: StoredSlide[]; documents?: StoredDocument[];
};

const frontendType = Object.fromEntries(
  Object.entries(blockTypes).map(([key, value]) => [value, key]),
);

/** Présentation d'une liste de blocs ; `admin` ajoute les références internes utiles à l'éditeur. */
export function presentBlocks(owner: { blocks: StoredBlock[] }, admin = false) {
  return owner.blocks.map((block) => {
    const mapBlock = storedMapBlock(block.type, block.data);
    if (mapBlock) return presentMapBlock(mapBlock, block.id, admin);
    if (block.type === 'PDF') return {
      ...(block.data as { text: string; pdf: { display: boolean; download: boolean; description?: string; presentation?: 'integrated' | 'link' } }),
      id: block.id, type: 'pdf' as const, ...(admin ? { mediaId: block.mediaId ?? undefined } : {}),
    };
    if (block.type === 'DOCUMENT') {
      const { title, description } = block.data as { title?: string; description?: string };
      return { id: block.id, type: 'document' as const, document: { title, description,
        items: block.documents?.map(({ mediaId, title, description, document }) => ({
          mediaId, title: title ?? undefined, description: description ?? undefined, name: document.media.name,
          extension: document.extension, sizeBytes: Number(document.media.sizeBytes),
          ...(admin ? { blocked: Boolean(document.blockedAt) } : {}),
        })) ?? [],
      } };
    }
    if (block.type === 'CAROUSEL') return {
      id: block.id,
      type: frontendType[block.type],
      slides: block.slides?.map(({ mediaId, alt, caption, viewPdf, downloadPdf }) => ({
        mediaId, alt, caption: caption ?? undefined, ...(alt === '' ? { decorative: true } : {}),
        ...(viewPdf ? { viewPdf: true } : {}), ...(downloadPdf ? { downloadPdf: true } : {}),
      })) ?? [],
    };
    const data = block.data as {
      text?: string;
      alt?: string;
      decorative?: boolean;
      url?: string;
      items?: string[];
      format?: RichBlockDto;
    };
    return {
      ...data,
      ...(data.format && richTextProjection(data.format)),
      id: block.id,
      type: frontendType[block.type],
      mediaId: block.mediaId ?? undefined,
    };
  });
}

/** Images publiques référencées par des blocs présentés (blocs Image et carrousels). */
export function presentedImageIds(blocks: ReturnType<typeof presentBlocks>) {
  return blocks.flatMap(block => [
    'mediaId' in block ? block.mediaId : undefined,
    ...('slides' in block ? block.slides?.map(slide => slide.mediaId) ?? [] : []),
  ]);
}

function youtubeLink(value: string) {
  const url = URL.parse(value);
  if (!url || !['https:', 'http:'].includes(url.protocol)) return false;
  const host = url.host.toLowerCase();
  const id =
    host === 'youtu.be'
      ? url.pathname.slice(1)
      : [
            'youtube.com',
            'www.youtube.com',
            'm.youtube.com',
            'www.youtube-nocookie.com',
          ].includes(host)
        ? url.pathname === '/watch'
          ? url.searchParams.get('v')
          : url.pathname.match(/^\/(?:embed|shorts)\/([^/]+)$/)?.[1]
        : null;
  return Boolean(
    id && /^[\w-]{11}$/.test(id) && !url.username && !url.password,
  );
}

/** Blocs simples : texte, image, vidéo, liste, lien et citation. */
function simpleBlockInput(block: BlockDto, position: number) {
  const type = blockTypes[block.type as Exclude<BlockDto['type'], 'randonnee' | 'localisation'>];
  const { text, items, alt, mediaId } = block;
  const url = block.url?.trim();
  if (type === 'IMAGE') {
    if (!mediaId || (!block.decorative && !alt?.trim()))
      throw new ContentInputError(`Bloc ${position + 1} : choisissez une image et renseignez son texte alternatif.`);
    return { type, position, mediaId, data: {
      alt: block.decorative ? '' : alt!.trim(),
      ...(block.decorative ? { decorative: true } : {}),
      ...(block.viewPdf ? { viewPdf: true } : {}),
      ...(block.downloadPdf ? { downloadPdf: true } : {}),
      ...(text === undefined ? {} : { text: text.trim() }),
    } };
  }
  if (type === 'YOUTUBE' && url && !youtubeLink(url))
    throw new ContentInputError(`Bloc ${position + 1} : saisissez une adresse de vidéo YouTube valide.`);
  if (type === 'LINK' && url && !isContentLink(url))
    throw new ContentInputError(`Bloc ${position + 1} : corrigez l’adresse du lien.`);
  const data: Prisma.InputJsonObject = {
    ...(text !== undefined ? { text } : {}),
    ...(items !== undefined ? { items } : {}),
    ...(url !== undefined ? { url } : {}),
  };
  return { type, position, data };
}

function carouselBlockInput(block: BlockDto, position: number) {
  // Jusqu’ici les alternatives de carrousel devaient être non vides. La chaîne vide identifie une image décorative.
  const slides = (block.slides ?? []).map(({ mediaId, alt, caption, decorative, viewPdf, downloadPdf }, index) => {
    if (!decorative && !alt.trim()) throw new ContentInputError(`Bloc ${position + 1}, image ${index + 1} : renseignez le texte alternatif.`);
    return { mediaId, position: index, alt: decorative ? '' : alt.trim(), caption: caption?.trim() || null, viewPdf, downloadPdf };
  });
  return { type: 'CAROUSEL' as const, position, slides: { create: slides } };
}

/**
 * Données de création des blocs, dans l'ordre reçu. Les aperçus GPX sont lus une fois par fichier,
 * dans l'ordre des identifiants (verrous FOR KEY SHARE pris dans un ordre stable).
 */
export async function contentBlocksInput(tx: Prisma.TransactionClient, trails: TrailsService, blocks: ContentBlockDto[]) {
  const previews = new Map<string, Awaited<ReturnType<TrailsService['blockPreview']>>>();
  const ids = new Set(blocks.flatMap(block => block.type === 'randonnee' && block.mediaId ? [block.mediaId] : []));
  for (const id of [...ids].sort()) previews.set(id, await trails.blockPreview(tx, id));
  return blocks.map((block, position) => {
    const format = block.format && articleFormatting(block.format, block.type, position);
    if (block.type === 'localisation' || block.type === 'randonnee')
      return mapBlockInput(block, position, previews.get(block.mediaId ?? '') ?? null);
    if (block.type === 'carrousel') return carouselBlockInput(block, position);
    if (block.type === 'document') {
      if (!block.document) throw new ContentInputError(`Bloc ${position + 1} : renseignez les informations du bloc.`);
      const { title, description, items } = block.document;
      return { type: 'DOCUMENT' as const, position, data: { title: title?.trim() ?? '', description: description?.trim() ?? '' },
        documents: { create: items.map((item, index) => ({
          document: { connect: { mediaId: item.mediaId } }, position: index,
          title: item.title?.trim() || null, description: item.description?.trim() || null,
        })) } };
    }
    if (block.type === 'pdf') {
      const text = block.text?.trim();
      const display = block.pdf?.display ?? true;
      const download = block.pdf?.download ?? true;
      if (!block.mediaId || !text || Array.from(text).length > 255 || (!display && !download))
        throw new ContentInputError(`Bloc ${position + 1} : choisissez un PDF, donnez-lui un titre de 255 caractères maximum et activez au moins un accès.`);
      return {
        type: 'PDF' as const, position, mediaId: block.mediaId,
        data: { text, pdf: { display, download, description: block.pdf?.description?.trim() ?? '',
          ...(block.pdf?.presentation ? { presentation: block.pdf.presentation } : {}) } },
      };
    }
    const input = simpleBlockInput(block, position);
    if (!format) return input;
    // Le texte simple utilisé par la recherche et les extraits est dérivé à la lecture.
    const baseData: Prisma.InputJsonObject = input.data;
    const { text, items, ...data } = baseData;
    return { ...input, data: {
      ...data,
      ...(format.richText === undefined && text !== undefined && { text }),
      ...(format.richItems === undefined && items !== undefined && { items }),
      format,
    } };
  });
}

/**
 * Vérifie, dans la transaction d'enregistrement, que chaque média référencé existe encore dans la
 * médiathèque avec le type attendu. `imageIds` ajoute des images hors blocs (couverture d'article).
 * Les clés étrangères RESTRICT empêchent ensuite leur suppression tant que le contenu les utilise.
 */
export async function verifyBlockMedia(tx: Prisma.TransactionClient, blocks: BlockDto[], imageIds: (string | null | undefined)[] = []) {
  const ids = [
    ...new Set(
      [...imageIds, ...blocks.flatMap(block => {
        if (block.type === 'carrousel') return (block.slides ?? []).map(slide => slide.mediaId);
        return block.type === 'randonnee' || block.type === 'pdf' || block.type === 'document' ? [] : [block.mediaId];
      })].filter(
        (id): id is string => Boolean(id),
      ),
    ),
  ];
  if (
    ids.length !==
    (await tx.media.count({
      where: {
        id: { in: ids },
        type: 'IMAGE',
        path: { startsWith: 'content/' },
      },
    }))
  ) {
    throw new ContentInputError('Une image sélectionnée est indisponible. Remplacez-la ou retirez-la.');
  }
  const pdfIds = [...new Set(blocks.flatMap(block => block.type === 'pdf' && block.mediaId ? [block.mediaId] : []))];
  if (pdfIds.length && pdfIds.length !== await tx.media.count({
    where: { id: { in: pdfIds }, type: 'PDF', format: 'PDF', path: { startsWith: 'content/' } },
  })) throw new ContentInputError('Un document PDF sélectionné est indisponible. Remplacez-le ou retirez son bloc.');
  const documentIds = [...new Set(blocks.flatMap(block =>
    block.type === 'document' ? block.document?.items.map(item => item.mediaId) ?? [] : [],
  ))].sort();
  if (documentIds.length) {
    // Même ordre de verrouillage que les suppressions et déplacements, puis vérification du média accepté.
    await tx.$queryRaw`SELECT id FROM media WHERE id IN (${Prisma.join(documentIds.map(id => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR KEY SHARE`;
    if (documentIds.length !== await tx.media.count({ where: { ...documentLibrary, id: { in: documentIds } } }))
      throw new ContentInputError('Un document sélectionné est indisponible. Remplacez-le ou retirez-le.');
  }
}

/**
 * Règles d'un contenu publiable, vérifiées sur les blocs enregistrés : à la publication d'un article
 * et à chaque enregistrement de la page Association (publiée dès son enregistrement).
 */
export function validatePublishableBlocks(blocks: (StoredBlock & { position: number })[]) {
  for (const block of blocks) {
    const mapBlock = storedMapBlock(block.type, block.data);
    if (mapBlock?.kind === 'randonnee' && (!mapBlock.trail.name || !mapBlock.trail.gpxMediaId || !mapBlock.trail.mapPreview))
      throw new ContentInputError(`Bloc ${block.position + 1} : renseignez le nom du parcours et choisissez son GPX.`);
    if (mapBlock?.kind === 'localisation' && (mapBlock.location.latitude == null || mapBlock.location.longitude == null))
      throw new ContentInputError(`Bloc ${block.position + 1} : placez le marqueur en recherchant l’adresse ou en saisissant les coordonnées.`);
    const data = block.data as { url?: string };
    if (block.type === 'CAROUSEL' && (block.slides?.length ?? 0) < 2)
      throw new ContentInputError(`Bloc ${block.position + 1} : ajoutez au moins deux images au carrousel.`);
    if (block.type === 'DOCUMENT' && (!block.documents?.length || block.documents.some(item => item.document.blockedAt)))
      throw new ContentInputError(`Bloc ${block.position + 1} : sélectionnez au moins un document autorisé et retirez les documents bloqués.`);
    if (block.type === 'YOUTUBE' && !data.url?.trim())
      throw new ContentInputError(`Bloc ${block.position + 1} : renseignez l’adresse de la vidéo YouTube.`);
    if (block.type === 'LINK' && !data.url?.trim())
      throw new ContentInputError(`Bloc ${block.position + 1} : renseignez l’adresse du lien.`);
  }
}
