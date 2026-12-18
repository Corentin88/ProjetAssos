import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Injectable,
  Param,
  ParseEnumPipe,
  Put,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { IsObject, Matches } from 'class-validator';
import { EditablePage, Prisma } from '../../generated/prisma/client.js';
import { AccessGuard, BrowserOriginGuard, CurrentUser, RoleGuard, Roles } from '../auth/access.guard.js';
import { lockAdmin } from '../auth/admin-lock.js';
import { SessionService } from '../auth/session.service.js';
import type { Principal } from '../auth/session.service.js';
import { associationName } from '../community/association-identity.js';
import { lockAdvisory } from '../prisma/advisory-locks.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { ContentInputError } from './content-input.error.js';
import { contentLog } from './content.shared.js';
import { InvalidatePublicContent } from './public-content-cache.js';

/**
 * Textes de présentation administrables des pages publiques.
 *
 * Le catalogue ci-dessous est la seule liste des textes modifiables : il fixe pour chacun la valeur
 * par défaut (le texte d'origine du site), la longueur maximale et le caractère obligatoire. Les
 * libellés fonctionnels (boutons, navigation, messages d'erreur, accessibilité) n'y figurent pas
 * volontairement : ils restent dans le code de l'interface.
 *
 * La base ne conserve que les textes d'une page personnalisée (table page_texts). Sans ligne, la
 * page affiche les valeurs par défaut ; « Rétablir les textes d'origine » supprime donc la ligne.
 */
interface TextField {
  /** Texte d'origine, affiché tant que la page n'est pas personnalisée. */
  readonly fallback: string;
  /** Longueur maximale en unités UTF-16, comme l'attribut maxLength des champs du formulaire. */
  readonly max: number;
  /** Texte sur plusieurs lignes (les sauts de ligne sont conservés à l'affichage). */
  readonly multiline?: boolean;
  /** Un texte facultatif vide masque le paragraphe ; un titre reste obligatoire. */
  readonly optional?: boolean;
}

const title = (fallback: string): TextField => ({ fallback, max: 80 });
const introduction = (fallback: string): TextField => ({ fallback, max: 400, multiline: true, optional: true });

export const pageTextCatalog = {
  HOME: {
    featuredTitle: title('À la une'),
    recentTitle: title('Les dernières actualités'),
    associationTitle: title('L’association'),
    associationText: { fallback: 'Découvrez la présentation, les activités et les coordonnées de l’association.', max: 300, optional: true },
  },
  NEWS: {
    title: title('Actualités'),
    introduction: introduction('Événements, ateliers, vie du village et de l\'association : retrouvez ici toute l\'actualité du CAPSC. Utilisez la recherche et les filtres pour affiner.'),
  },
  ASSOCIATION: {
    title: title('L’association'),
    introduction: introduction(`L’histoire, les valeurs et les activités du ${associationName}.`),
    coordinatesTitle: title('Nos coordonnées'),
  },
  CONTACT: {
    title: title('Contact'),
    introduction: introduction('Une question sur l’adhésion, une activité ou la salle polyvalente ? Écrivez à l’association.'),
    formTitle: title('Formulaire de contact'),
    coordinatesTitle: title('Nos coordonnées'),
  },
} as const satisfies Record<EditablePage, Record<string, TextField>>;

type PageTexts = Record<string, string>;

/** Nom des pages dans le journal d'activité. */
const pageNames: Record<EditablePage, string> = {
  HOME: 'Accueil',
  NEWS: 'Actualités',
  ASSOCIATION: 'L’association',
  CONTACT: 'Contact',
};

const fieldsOf = (page: EditablePage) => Object.entries(pageTextCatalog[page]) as [string, TextField][];

const defaultsOf = (page: EditablePage): PageTexts =>
  Object.fromEntries(fieldsOf(page).map(([key, field]) => [key, field.fallback]));

/**
 * Textes affichés : chaque texte enregistré remplace sa valeur par défaut. Une clé retirée du
 * catalogue est ignorée et une clé ajoutée prend sa valeur par défaut : le catalogue peut évoluer
 * sans migration de données.
 */
function effectiveTexts(page: EditablePage, stored: Prisma.JsonValue | undefined): PageTexts {
  const saved = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  return Object.fromEntries(fieldsOf(page).map(([key, field]) => {
    const value = saved[key];
    return [key, typeof value === 'string' ? value : field.fallback];
  }));
}

/** Empreinte des textes lus par l'éditeur : une écriture fondée sur une lecture périmée est refusée (409). */
function revisionOf(texts: PageTexts) {
  return createHash('sha256').update(JSON.stringify(texts)).digest('hex');
}

// Caractères de contrôle refusés ; le saut de ligne reste permis dans les textes sur plusieurs lignes.
const controlCharacters = /\p{Cc}/u;
const controlCharactersExceptNewline = /[^\P{Cc}\n]/u;

/** Normalise et valide les textes reçus : jeu de clés exact, chaînes, longueurs et caractères. */
function validTexts(page: EditablePage, input: Record<string, unknown>): PageTexts {
  const fields = fieldsOf(page);
  const expected = new Set(fields.map(([key]) => key));
  if (Object.keys(input).length !== expected.size || Object.keys(input).some(key => !expected.has(key)))
    throw new ContentInputError('La liste des textes ne correspond pas à cette page.');
  return Object.fromEntries(fields.map(([key, field]) => {
    const raw = input[key];
    if (typeof raw !== 'string') throw new ContentInputError('Chaque texte doit être une chaîne de caractères.');
    // NFC : un accent saisi en deux caractères est enregistré comme le caractère accentué unique.
    const value = raw.normalize('NFC').replace(/\r\n?/g, '\n').trim();
    if ((field.multiline ? controlCharactersExceptNewline : controlCharacters).test(value))
      throw new ContentInputError('Un texte contient un caractère non autorisé.');
    if (value.length > field.max)
      throw new ContentInputError(`Un texte dépasse ${field.max} caractères.`);
    if (!value && !field.optional) throw new ContentInputError('Les titres sont obligatoires.');
    return [key, value];
  }));
}

/** Textes de toutes les pages publiques, valeurs par défaut comprises (données communes du site). */
export async function publicPageTexts(tx: Prisma.TransactionClient) {
  const rows = await tx.pageText.findMany({ select: { page: true, texts: true } });
  const stored = new Map(rows.map(row => [row.page, row.texts]));
  return Object.fromEntries(Object.values(EditablePage).map(page => [page, effectiveTexts(page, stored.get(page))])) as
    Record<EditablePage, PageTexts>;
}

export class PageTextsDto {
  @IsObject() texts: Record<string, unknown>;
  @Matches(/^[0-9a-f]{64}$/) expectedRevision: string;
}

export class PageTextsRevisionQuery {
  @Matches(/^[0-9a-f]{64}$/) expectedRevision: string;
}

@Injectable()
export class PageTextsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
  ) {}

  /** Lecture d'administration : textes, valeurs par défaut et contraintes de chaque champ. */
  async read(page: EditablePage, client: Prisma.TransactionClient = this.prisma) {
    const row = await client.pageText.findUnique({ where: { page }, select: { texts: true, updatedAt: true } });
    const texts = effectiveTexts(page, row?.texts);
    return {
      page,
      texts,
      revision: revisionOf(texts),
      customized: Boolean(row),
      updatedAt: row?.updatedAt ?? null,
      // Les contraintes viennent du catalogue : l'interface ne les redéfinit pas.
      fields: fieldsOf(page).map(([key, field]) => ({
        key, fallback: field.fallback, max: field.max, multiline: Boolean(field.multiline), required: !field.optional,
      })),
    };
  }

  write(actor: Principal, page: EditablePage, dto: PageTextsDto) {
    const texts = validTexts(page, dto.texts);
    return this.change(actor, page, dto.expectedRevision, async tx => {
      const defaults = defaultsOf(page);
      // Des textes identiques aux valeurs par défaut ne sont pas conservés : la page suivra leurs évolutions.
      if (revisionOf(texts) === revisionOf(defaults)) await tx.pageText.deleteMany({ where: { page } });
      else await tx.pageText.upsert({ where: { page }, create: { page, texts }, update: { texts } });
      return `Textes de la page « ${pageNames[page]} » enregistrés.`;
    });
  }

  restore(actor: Principal, page: EditablePage, expectedRevision: string) {
    return this.change(actor, page, expectedRevision, async tx => {
      await tx.pageText.deleteMany({ where: { page } });
      return `Textes d’origine de la page « ${pageNames[page]} » rétablis.`;
    });
  }

  /**
   * Écriture sérialisée : le verrou consultatif ordonne les enregistrements concurrents, puis la
   * révision lue par l'éditeur est comparée à l'état courant. Le second administrateur reçoit un
   * 409 au lieu d'écraser silencieusement les textes du premier.
   */
  private change(actor: Principal, page: EditablePage, expectedRevision: string,
    work: (tx: Prisma.TransactionClient) => Promise<string>) {
    return this.prisma.$transaction(async tx => {
      await lockAdmin(tx, this.sessions, actor);
      await lockAdvisory(tx, 'pageTexts');
      const current = await this.read(page, tx);
      if (current.revision !== expectedRevision)
        throw new ConflictException();
      const description = await work(tx);
      await contentLog(tx, actor.userId, 'PAGE_TEXTS', null, 'UPDATE', description);
      return this.read(page, tx);
    });
  }
}

const pagePipe = new ParseEnumPipe(EditablePage);
/**
 * Le paramètre est déclaré `string` (et non avec le type de l'énumération Prisma, qui est aussi une
 * valeur) : les métadonnées de type valent alors String, que le ValidationPipe global ignore et que la
 * documentation OpenAPI décrit. ParseEnumPipe garantit ensuite une page connue.
 */
const page = (value: string) => value as EditablePage;

@Controller('admin/page-texts')
@UseInterceptors(InvalidatePublicContent)
export class PageTextsController {
  constructor(private readonly pageTexts: PageTextsService) {}

  @Get(':page')
  @UseGuards(AccessGuard, RoleGuard)
  @Roles('ADMIN')
  read(@Param('page', pagePipe) name: string) {
    return this.pageTexts.read(page(name));
  }

  @Put(':page')
  @UseGuards(AccessGuard, BrowserOriginGuard, RoleGuard)
  @Roles('ADMIN')
  write(@CurrentUser() actor: Principal, @Param('page', pagePipe) name: string, @Body() dto: PageTextsDto) {
    return this.pageTexts.write(actor, page(name), dto);
  }

  @Delete(':page')
  @UseGuards(AccessGuard, BrowserOriginGuard, RoleGuard)
  @Roles('ADMIN')
  restore(@CurrentUser() actor: Principal, @Param('page', pagePipe) name: string, @Query() query: PageTextsRevisionQuery) {
    return this.pageTexts.restore(actor, page(name), query.expectedRevision);
  }
}
