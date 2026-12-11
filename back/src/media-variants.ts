// Commande ponctuelle de maintenance des déclinaisons WebP des images publiques (content-variants) :
//   node dist/src/media-variants.js                      inventaire en lecture seule (par défaut)
//   node dist/src/media-variants.js --generate --limit=N génère au plus N déclinaisons manquantes
//   node dist/src/media-variants.js --purge              supprime les déclinaisons orphelines et temporaires
// Les originaux ne sont jamais lus en écriture ni supprimés. N'instancie pas AppModule (ni ordonnanceur ni purges).
import { RuntimeConfig } from './config/runtime.module.js';
import { animatedImagePaths } from './content/animated-image.js';
import { imageSizes, imageVariant, inventoryVariants, purgeVariants, variantFilename, variantTarget, variantWidths } from './content/image-variants.js';
import { publicImages } from './content/media.service.js';
import { PrismaService } from './prisma/prisma.module.js';
import { variantStorageDirectory } from './storage-paths.js';
import { assertStorageDirectory } from './stored-file.js';
import { access } from 'node:fs/promises';
import { join } from 'node:path';

const args = process.argv.slice(2);
const generate = args.includes('--generate');
const purge = args.includes('--purge');
const limitArgument = args.find(arg => arg.startsWith('--limit='));
const limit = limitArgument ? Number(limitArgument.slice('--limit='.length)) : 0;

/** Erreur d'utilisation, affichée telle quelle ; les autres ne révèlent que leur type (ni chemin ni connexion). */
class UsageError extends Error {}

let prisma: PrismaService | undefined;
try {
  if (generate && purge) throw new UsageError('Options --generate et --purge incompatibles.');
  // Génération : une limite explicite est exigée, pour un traitement par lots maîtrisé et reprenable.
  if (generate && (!Number.isSafeInteger(limit) || limit < 1)) throw new UsageError('Indiquez --limit=N (entier positif).');
  const client = new PrismaService(new RuntimeConfig());
  prisma = client;
  await assertStorageDirectory(variantStorageDirectory);
  const inventory = await inventoryVariants(async () =>
    (await client.media.findMany({ select: { path: true } })).map(item => item.path));
  const images = await client.media.findMany({
    where: publicImages, select: { type: true, path: true, format: true, sizeBytes: true }, orderBy: { id: 'asc' },
  });
  const [sizes, animated] = await Promise.all([imageSizes(images), animatedImagePaths(images)]);
  // Déclinaisons utiles, comme pour les demandes des visiteurs : largeurs inférieures à l'original, puis
  // réencodage à sa propre largeur (jamais d'agrandissement). Les images animées ne sont pas déclinées.
  const wanted = images.flatMap(image => {
    const size = sizes.get(image.path);
    if (!size || animated.has(image.path)) return [];
    const targets = new Set(variantWidths.map(width => variantTarget(width, size.width)));
    return [...targets].map(width => ({ ...image, width, maxBytes: width >= size.width ? Number(image.sizeBytes) * 0.9 : Infinity }));
  });
  const missing: typeof wanted = [];
  for (const item of wanted) {
    const name = variantFilename(item.path, item.width);
    if (name && !(await access(join(variantStorageDirectory, name)).then(() => true, () => false))) missing.push(item);
  }
  console.log([
    `Images publiques : ${images.length} (dimensions illisibles : ${images.length - sizes.size})`,
    `Déclinaisons utiles : ${wanted.length} · présentes : ${wanted.length - missing.length} · manquantes : ${missing.length}`,
    `Déclinaisons d’un original existant : ${inventory.used.count} (${(inventory.used.sizeBytes / 1048576).toFixed(1)} Mio)`,
    `Déclinaisons orphelines (plus d’une heure) : ${inventory.orphans.length}`,
    `Fichiers temporaires interrompus : ${inventory.staleTemporary.length} · entrées ignorées : ${inventory.ignored.length}`,
  ].join('\n'));
  if (purge) {
    const removed = await purgeVariants([...inventory.orphans.map(item => item.name), ...inventory.staleTemporary]);
    console.log(`Fichiers dérivés supprimés : ${removed}.`);
  } else if (generate) {
    // Traitement séquentiel : une conversion à la fois, reprise naturelle au lancement suivant.
    let created = 0;
    let failed = 0;
    for (const item of missing.slice(0, limit)) {
      if (await imageVariant(item.path, item.format, item.width, item.maxBytes)) created++;
      else failed++;
    }
    console.log(`Déclinaisons générées : ${created} · non conservées (original servi) : ${failed} · restantes : ${missing.length - created - failed}.`);
  } else console.log('Aucun fichier n’a été créé ni supprimé.');
} catch (error) {
  console.error('Maintenance des déclinaisons impossible :',
    error instanceof UsageError ? error.message : error instanceof Error ? error.constructor.name : 'erreur inconnue');
  process.exitCode = 1;
} finally {
  await prisma?.$disconnect();
}
