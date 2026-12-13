import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';

/** Tailles proposées par les listes de l'administration : 100 est aussi le plafond par requête. */
export const pageSizes = [10, 20, 50, 100] as const;
export const defaultPageSize = 20;

// Les paramètres de requête arrivent en texte : seule une écriture décimale stricte devient un nombre.
const toInteger = ({ value }: { value: unknown }) =>
  typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : value;

/** Paramètres communs des listes paginées (mêmes règles que la liste des articles). */
export class PageQuery {
  @ValidateIf((_query, value) => value !== undefined)
  @Transform(toInteger)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  page?: number;

  @ValidateIf((_query, value) => value !== undefined)
  @Transform(toInteger)
  @IsIn(pageSizes)
  limit?: number;
}

/** Liste paginée avec recherche libre. */
export class SearchPageQuery extends PageQuery {
  @ValidateIf((_query, value) => value !== undefined)
  @IsString()
  @MaxLength(255)
  q?: string;
}

/**
 * Calcule la fenêtre à lire après le comptage filtré. Une page devenue hors limites
 * (suppression du dernier élément, filtre plus restrictif) est ramenée à la dernière page
 * valide : l'interface reçoit la page réellement servie et corrige son adresse.
 */
export function pageWindow(total: number, query: PageQuery) {
  const limit = query.limit ?? defaultPageSize;
  const pages = Math.ceil(total / limit);
  const page = Math.min(query.page ?? 1, Math.max(1, pages));
  return { meta: { total, page, limit, pages }, skip: (page - 1) * limit, take: limit };
}

/**
 * Filtre Prisma « contient », insensible à la casse. Prisma transmet le motif tel quel à ILIKE :
 * `%`, `_` et `\` sont échappés pour être cherchés littéralement et non comme jokers.
 */
export function containsText(value: string) {
  return { contains: value.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const };
}

/** Mots d'une recherche, bornés pour garder une requête SQL de taille raisonnable. */
export function searchTerms(query?: string) {
  return (query ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 8);
}
