// Commande ponctuelle, en lecture seule : `node dist/src/media-reconcile.js [--json]`.
// N'instancie pas AppModule, pour ne démarrer ni l'ordonnanceur de publication ni les purges.
import { RuntimeConfig } from './config/runtime.module.js';
import { defaultStorageRoots, formatReconcileReport, reconcileMedia } from './content/media-reconcile.js';
import { PrismaService } from './prisma/prisma.module.js';

let prisma: PrismaService | undefined;
try {
  const config = new RuntimeConfig();
  const client = new PrismaService(config);
  prisma = client;
  const report = await reconcileMedia(
    defaultStorageRoots(config.avatarDirectory),
    async () => {
      const [originals, documents] = await client.$transaction([
        client.media.findMany({ select: { id: true, path: true } }),
        client.documentMedia.findMany({ where: { previewPath: { not: null } }, select: { mediaId: true, previewPath: true } }),
      ]);
      return [...originals, ...documents.flatMap(item => item.previewPath ? [{ id: item.mediaId, path: item.previewPath }] : [])];
    },
  );
  console.log(process.argv.includes('--json') ? JSON.stringify(report, null, 2) : formatReconcileReport(report));
  // 2 : anomalies à examiner. Rien n'est corrigé automatiquement.
  process.exitCode = report.missing.length || report.orphans.length || report.ignored.length ? 2 : 0;
} catch (error) {
  console.error('Concordance impossible :', error instanceof Error ? error.constructor.name : 'erreur inconnue');
  process.exitCode = 1;
} finally {
  await prisma?.$disconnect();
}
