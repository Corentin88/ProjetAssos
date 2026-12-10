import { Prisma } from '../../generated/prisma/client.js';
import { effectiveArticleDateSql } from './article-date.js';

/**
 * Requêtes SQL de la liste et de la recherche publiques des articles.
 *
 * Jusqu'au lot PERF-1, la recherche était faite dans le navigateur sur l'instantané complet
 * (front/src/lib/selectors.ts, `articleText` + `searchArticles`). Elle est désormais exécutée par
 * PostgreSQL avec EXACTEMENT la même sémantique, sans index dédié ni migration :
 * - document = [titre, texte des blocs, libellé de l'auteur, noms des catégories, noms des tags]
 *   joints par une espace, dans cet ordre ;
 * - texte d'un bloc = [text, ...items, trail.name, trail.description, location.title,
 *   location.address, location.description] joints par une espace, une valeur absente comptant pour
 *   une chaîne vide (comportement de `Array.prototype.join`, reproduit par `array_to_string(…, ' ', '')`) ;
 * - correspondance = sous-chaîne, insensible à la casse (`lower`) mais sensible aux accents, la
 *   requête étant prise d'un seul tenant (plusieurs mots = expression exacte) après `trim()`.
 * Les alias attendus sont `a` (articles), `v` (version publiée) et `p` (profil de l'auteur).
 */

/** Texte brut d'un bloc riche : segments concaténés sans séparateur (`plainText` de rich-text.ts). */
const segmentsText = (segments: Prisma.Sql) => Prisma.sql`(
  SELECT COALESCE(string_agg(segment.value->>'text', '' ORDER BY segment.position), '')
  FROM jsonb_array_elements(${segments}) WITH ORDINALITY AS segment(value, position))`;

/** Bloc présenté comme « randonnée » ou « localisation » (stocké en PARAGRAPH, voir map-blocks.ts). */
const mapKind = Prisma.sql`(CASE WHEN b.type = 'PARAGRAPH' THEN b.data->>'kind' END)`;

/**
 * `text` d'un bloc tel que l'API publique le présente (presentBlocks) : la projection du texte
 * enrichi l'emporte lorsqu'elle existe, sinon le texte stocké. Les blocs carte, document et
 * carrousel n'ont pas de texte.
 */
export const publicBlockText = Prisma.sql`(CASE
  WHEN ${mapKind} IN ('randonnee', 'localisation') OR b.type IN ('DOCUMENT', 'CAROUSEL') THEN NULL
  WHEN jsonb_typeof(b.data->'format'->'richText') = 'array' THEN ${segmentsText(Prisma.sql`b.data->'format'->'richText'`)}
  ELSE b.data->>'text' END)`;

/** `items` d'un bloc liste : projection des éléments enrichis, sinon les éléments stockés. */
const publicBlockItems = Prisma.sql`(CASE
  WHEN ${mapKind} IN ('randonnee', 'localisation') OR b.type IN ('DOCUMENT', 'CAROUSEL') THEN ARRAY[]::text[]
  WHEN jsonb_typeof(b.data->'format'->'richItems') = 'array' THEN ARRAY(
    SELECT ${segmentsText(Prisma.sql`item.value->'segments'`)}
    FROM jsonb_array_elements(b.data->'format'->'richItems') WITH ORDINALITY AS item(value, position)
    ORDER BY item.position)
  WHEN jsonb_typeof(b.data->'items') = 'array' THEN ARRAY(
    SELECT item.value FROM jsonb_array_elements_text(b.data->'items') WITH ORDINALITY AS item(value, position)
    ORDER BY item.position)
  ELSE ARRAY[]::text[] END)`;

/** Parties « parcours » et « lieu » : la description d'un parcours n'est publiée que si elle est visible. */
const publicBlockPlaces = Prisma.sql`ARRAY[
  CASE WHEN ${mapKind} = 'randonnee' THEN b.data->'trail'->>'name' END,
  CASE WHEN ${mapKind} = 'randonnee' THEN
    CASE WHEN b.data->'trail'->'visibility'->'description' = 'true'::jsonb THEN b.data->'trail'->>'description' ELSE '' END END,
  CASE WHEN ${mapKind} = 'localisation' THEN b.data->'location'->>'title' END,
  CASE WHEN ${mapKind} = 'localisation' THEN b.data->'location'->>'address' END,
  CASE WHEN ${mapKind} = 'localisation' THEN b.data->'location'->>'description' END]`;

const blocksText = Prisma.sql`(
  SELECT COALESCE(string_agg(
    array_to_string(ARRAY[${publicBlockText}] || ${publicBlockItems} || ${publicBlockPlaces}, ' ', ''),
    ' ' ORDER BY b.position), '')
  FROM article_blocks b WHERE b.version_id = v.id)`;

/**
 * Libellé public de l'auteur (formatPublicName, profiles/public-name.ts), utilisé pour la recherche et
 * le tri. L'affichage reste calculé en TypeScript par formatPublicName ; un test vérifie l'accord des deux.
 * Une valeur vide est remplacée par « Utilisateur supprimé » (articleAuthorLabel côté navigateur).
 */
export const authorLabelSql = Prisma.sql`COALESCE(NULLIF(CASE
  WHEN p.user_id IS NULL THEN 'Utilisateur supprimé'
  WHEN COALESCE(v.author_name_format::text, 'FULL') = 'ADMIN' THEN 'Admin'
  WHEN COALESCE(v.author_name_format::text, 'FULL') = 'FULL' THEN p.first_name || ' ' || p.last_name
  WHEN btrim(p.last_name, E' \\t\\n\\r\\f\\v') <> '' THEN p.first_name || ' ' || left(btrim(p.last_name, E' \\t\\n\\r\\f\\v'), 1) || '.'
  ELSE p.first_name END, ''), 'Utilisateur supprimé')`;

const namesOf = (table: 'categories' | 'tags', link: 'article_categories' | 'article_tags', key: 'category_id' | 'tag_id') =>
  Prisma.sql`(SELECT COALESCE(string_agg(named.name, ' ' ORDER BY named.name, named.id), '')
    FROM ${Prisma.raw(link)} link JOIN ${Prisma.raw(table)} named ON named.id = link.${Prisma.raw(key)}
    WHERE link.version_id = v.id)`;

/** Document de recherche complet d'un article publié, en minuscules. */
export const searchDocument = Prisma.sql`lower(array_to_string(ARRAY[
  v.title, ${blocksText}, ${authorLabelSql},
  ${namesOf('categories', 'article_categories', 'category_id')},
  ${namesOf('tags', 'article_tags', 'tag_id')}], ' ', ''))`;

/** Jour civil de Paris de la date effective (parisDay côté navigateur). */
export const parisDaySql = Prisma.sql`to_char(${effectiveArticleDateSql} AT TIME ZONE 'Europe/Paris', 'YYYY-MM-DD') COLLATE "C"`;

/** Articles publiés et leur version publiée : même condition que l'ancien instantané public. */
export const publishedSource = Prisma.sql`
  FROM articles a
  JOIN article_versions v ON v.article_id = a.id AND v.kind = 'PUBLISHED'
  LEFT JOIN profiles p ON p.user_id = a.user_id
  WHERE a.status = 'PUBLISHED'`;

export interface PublicArticleFilters {
  q?: string;
  annee?: string;
  du?: string;
  au?: string;
  cat?: string;
  tag?: string;
}

/** Conditions supplémentaires ; toutes les valeurs sont transmises en paramètres liés. */
export function publicArticleConditions({ q, annee, du, au, cat, tag }: PublicArticleFilters) {
  const search = q?.trim();
  const conditions: Prisma.Sql[] = [];
  if (search) conditions.push(Prisma.sql`strpos(${searchDocument}, lower(${search})) > 0`);
  if (annee) conditions.push(Prisma.sql`left(${parisDaySql}, 4) = ${annee}`);
  if (du) conditions.push(Prisma.sql`${parisDaySql} >= ${du}`);
  if (au) conditions.push(Prisma.sql`${parisDaySql} <= ${au}`);
  // Comparaison textuelle : un identifiant mal formé ne donne aucun résultat, comme avant, au lieu d'une erreur.
  if (cat) conditions.push(Prisma.sql`EXISTS (SELECT 1 FROM article_categories link
    WHERE link.version_id = v.id AND link.category_id::text = ${cat})`);
  if (tag) conditions.push(Prisma.sql`EXISTS (SELECT 1 FROM article_tags link
    WHERE link.version_id = v.id AND link.tag_id::text = ${tag})`);
  return conditions.length ? Prisma.sql`AND ${Prisma.join(conditions, ' AND ')}` : Prisma.empty;
}

export type PublicArticleSort = { tri?: 'date' | 'titre' | 'auteur'; ordre?: 'croissant' | 'decroissant' };

/**
 * Ordre de searchArticles : identifiant croissant en cas d'égalité, quel que soit le sens.
 * Titre : `localeCompare(…, 'fr')`, reproduit par la collation ICU « fr-x-icu ».
 * Auteur : `Intl.Collator('fr', { sensitivity: 'accent' })`, insensible à la casse : la casse est
 * neutralisée par `lower` avant la même collation.
 */
export function publicArticleOrder({ tri = 'date', ordre = 'decroissant' }: PublicArticleSort) {
  const direction = Prisma.raw(ordre === 'croissant' ? 'ASC' : 'DESC');
  const key = tri === 'titre' ? Prisma.sql`matches.title COLLATE "fr-x-icu"`
    : tri === 'auteur' ? Prisma.sql`lower(matches.author) COLLATE "fr-x-icu"`
      : Prisma.sql`matches.date`;
  return Prisma.sql`${key} ${direction}, matches.id ASC`;
}
