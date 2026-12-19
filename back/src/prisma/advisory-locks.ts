import type { Prisma } from '../../generated/prisma/client.js';

/**
 * Registre unique des verrous consultatifs PostgreSQL (pg_advisory_xact_lock).
 *
 * Un verrou consultatif sérialise des transactions qui n'ont pas de ligne commune à verrouiller,
 * par exemple deux créations concurrentes d'un même libellé. Il est libéré automatiquement au
 * COMMIT ou au ROLLBACK.
 *
 * Règles :
 * - un identifiant par invariant ; ne jamais réutiliser un nombre pour un autre domaine ;
 * - un partage d'identifiant n'est permis que s'il est voulu et documenté (voir homeBanner) ;
 * - ordre de prise : verrou de l'acteur (lockUser / lockAdmin) d'abord, verrou consultatif ensuite,
 *   puis verrous de lignes. Les flux existants suivent cet ordre, ce qui évite les interblocages.
 */
export const advisoryLocks = {
  /** Rôles, statuts et suppressions de comptes, création du premier administrateur : protège « au moins un administrateur actif ». */
  adminAccounts: 8476102n,
  /** Sélection du carrousel d'accueil : protège l'unicité et la continuité des positions 1 à 3. */
  carouselSelection: 8476103n,
  /** Page « L'association » : ses blocs sont remplacés en bloc, deux enregistrements ne doivent pas s'entremêler. */
  associationPage: 8476104n,
  /**
   * Ligne unique home_banner (id = 1) : bandeau d'accueil ET durée des articles à la une (featured_seconds),
   * écrite aussi par la sélection du carrousel. Partage VOLONTAIRE : les deux flux font un upsert de la même ligne.
   */
  homeBanner: 8476105n,
  /** Libellés de catégories : empêche deux catégories de même nom (comparaison insensible à la casse). */
  categoryNames: 8476106n, // Partagé avec le classement : toute écriture de catégorie passe par ce verrou.
  /** Libellés d'étiquettes : même règle que pour les catégories, indépendante d'elles. */
  tagNames: 8476107n,
  /** Programmations de décorations : deux périodes actives ne doivent jamais se chevaucher. */
  decorationSchedules: 8476108n,
  /** Textes des pages publiques : la révision lue par l'éditeur est comparée sans enregistrement concurrent. */
  pageTexts: 8476109n,
} as const;

export type AdvisoryLock = keyof typeof advisoryLocks;

/** Prend le verrou consultatif dans la transaction courante ; il est libéré à sa fin. */
export async function lockAdvisory(tx: Prisma.TransactionClient, lock: AdvisoryLock) {
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(${advisoryLocks[lock]}::bigint)`;
}
