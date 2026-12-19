import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Module,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  Equals,
  IsEnum,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import {
  ActivityAction,
  ActivityTarget,
  Prisma,
} from '../../generated/prisma/client.js';
import {
  AccessGuard,
  AuthRateGuard,
  BrowserOriginGuard,
  CurrentUser,
  RoleGuard,
  Roles,
} from '../auth/access.guard.js';
import { ConfirmDto } from '../auth/auth.dto.js';
import { AuthModule } from '../auth/auth.module.js';
import { SessionService } from '../auth/session.service.js';
import type { Principal } from '../auth/session.service.js';
import { lockAdmin } from '../auth/admin-lock.js';
import { contentLog } from '../content/content.shared.js';
import { libraryTypes } from '../content/media.service.js';
import { PageQuery, pageWindow } from '../pagination.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { AdminTrafficController, TrafficController, TrafficService } from './traffic.js';

class JournalQuery extends PageQuery {
  @ValidateIf((_query, value) => value !== undefined && value !== 'none')
  @IsUUID()
  actor?: string;

  @IsOptional()
  @IsEnum(ActivityAction)
  action?: ActivityAction;

  @IsOptional()
  @IsEnum(ActivityTarget)
  target?: ActivityTarget;

  @IsOptional()
  @IsISO8601({ strict: true, strictSeparator: true })
  from?: string;

  @IsOptional()
  @IsISO8601({ strict: true, strictSeparator: true })
  before?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  element?: string;
}

/** Confirmations renforcées : le mot exact doit être saisi par l'administrateur. */
class ClearJournalDto {
  @Equals('VIDER')
  confirmation: 'VIDER';
}
class DeleteFilteredJournalDto {
  @Equals('SUPPRIMER')
  confirmation: 'SUPPRIMER';
}

// Libellés repris de l'interface : la trace d'une suppression groupée reste lisible par les responsables.
const actionNames: Record<ActivityAction, string> = {
  CREATE: 'Création', UPDATE: 'Modification', DELETE: 'Suppression', SUSPEND: 'Suspension',
  REACTIVATE: 'Réactivation', CHANGE_ROLE: 'Changement de rôle', PUBLISH: 'Publication',
  SCHEDULE: 'Programmation', CANCEL_SCHEDULE: 'Annulation de programmation', TRASH: 'Mise à la corbeille',
  RESTORE: 'Restauration', UNPUBLISH: 'Retrait de publication',
};
const targetNames: Record<ActivityTarget, string> = {
  HOME_BANNER: 'Bannière de la page d’accueil', ACCOUNT: 'Compte', ARTICLE: 'Article', CATEGORY: 'Catégorie',
  TAG: 'Tag', COMMENT: 'Commentaire', MEDIA: 'Média', ASSOCIATION: 'Page Association',
  CONTACT_MESSAGE: 'Message de contact', ACTIVITY_LOG: 'Entrée du journal', DECORATION: 'Décoration',
  PAGE_TEXTS: 'Textes d’une page publique',
  NEWSLETTER: 'Newsletter',
};
const parisDay = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short' });
const entries = (count: number) => `${count} entrée${count > 1 ? 's' : ''}`;

function assertPeriod(query: JournalQuery) {
  const from = query.from ? Date.parse(query.from) : undefined;
  const before = query.before ? Date.parse(query.before) : undefined;
  if (
    Number.isNaN(from) ||
    Number.isNaN(before) ||
    (from !== undefined && before !== undefined && from >= before)
  ) {
    throw new BadRequestException();
  }
}

function hasFilter(query: JournalQuery) {
  return Boolean(query.actor || query.action || query.target || query.from || query.before || query.element?.trim());
}

/**
 * Critères d'une suppression filtrée, pour sa trace. Ni le nom de l'auteur filtré ni le texte recherché
 * ne sont recopiés : le journal ne conserve pas de copie d'identité, et une recherche peut contenir un nom.
 */
function describeFilters(query: JournalQuery) {
  const criteria: string[] = [];
  if (query.actor === 'none') criteria.push('auteur : action automatique ou compte supprimé');
  else if (query.actor) criteria.push('auteur choisi');
  if (query.action) criteria.push(`action : ${actionNames[query.action]}`);
  if (query.target) criteria.push(`type d’élément : ${targetNames[query.target]}`);
  if (query.from) criteria.push(`à partir du ${parisDay.format(new Date(query.from))}`);
  // La borne de fin est exclusive (minuit du lendemain) : la trace indique le dernier jour inclus.
  if (query.before) criteria.push(`jusqu’au ${parisDay.format(new Date(Date.parse(query.before) - 1))}`);
  if (query.element?.trim()) criteria.push('recherche sur l’élément concerné');
  return criteria.join(', ');
}

type JournalEntry = {
  id: string;
  actorId: string | null;
  actorLabel: string | null;
  action: ActivityAction;
  target: ActivityTarget;
  targetId: string | null;
  targetLabel: string | null;
  description: string;
  at: Date;
};
// Les libellés viennent des éléments encore présents. Le journal ne conserve pas de copie d'identité.
// La même source sert au comptage et à la lecture : le total correspond exactement aux filtres.
function journalSource(query: JournalQuery) {
  const filters: Prisma.Sql[] = [];
  if (query.actor === 'none') filters.push(Prisma.sql`log.user_id IS NULL`);
  else if (query.actor)
    filters.push(Prisma.sql`log.user_id = ${query.actor}::uuid`);
  if (query.action)
    filters.push(Prisma.sql`log.action = ${query.action}::activity_action`);
  if (query.target)
    filters.push(Prisma.sql`log.target = ${query.target}::activity_target`);
  if (query.from)
    filters.push(Prisma.sql`log.created_at >= ${new Date(query.from)}`);
  if (query.before)
    filters.push(Prisma.sql`log.created_at < ${new Date(query.before)}`);
  const element = query.element?.trim().toLowerCase();
  const where = filters.length
    ? Prisma.sql`WHERE ${Prisma.join(filters, ' AND ')}`
    : Prisma.empty;
  return Prisma.sql`
    FROM (
      SELECT log.id, log.user_id AS "actorId",
        NULLIF(concat_ws(' ', actor.first_name, actor.last_name), '') AS "actorLabel",
        log.action, log.target, log.target_id AS "targetId", log.description, log.created_at AS at,
        COALESCE(NULLIF(working.title, ''), NULLIF(published.title, ''), category.name, tag.name,
          media.name, association.name, NULLIF(concat_ws(' ', account.first_name, account.last_name), '')) AS "targetLabel"
      FROM activity_logs log
      LEFT JOIN profiles actor ON actor.user_id = log.user_id
      LEFT JOIN profiles account ON log.target = 'ACCOUNT' AND account.user_id = log.target_id
      LEFT JOIN article_versions working ON log.target = 'ARTICLE' AND working.article_id = log.target_id AND working.kind = 'WORKING'
      LEFT JOIN article_versions published ON log.target = 'ARTICLE' AND published.article_id = log.target_id AND published.kind = 'PUBLISHED'
      LEFT JOIN categories category ON log.target = 'CATEGORY' AND category.id = log.target_id
      LEFT JOIN tags tag ON log.target = 'TAG' AND tag.id = log.target_id
      LEFT JOIN media ON log.target = 'MEDIA' AND media.id = log.target_id
      LEFT JOIN associations association ON log.target = 'ASSOCIATION' AND association.id = log.target_id
      ${where}
    ) AS entries
    ${element ? Prisma.sql`WHERE strpos(lower(concat_ws(' ', "targetLabel", "targetId", description)), ${element}) > 0` : Prisma.empty}
  `;
}

function journalRows(
  db: Prisma.TransactionClient,
  query: JournalQuery,
  limit: number,
  offset = 0,
) {
  // L'identifiant départage les entrées de même horodatage : l'ordre reste stable d'une page à l'autre.
  return db.$queryRaw<JournalEntry[]>`
    SELECT * ${journalSource(query)}
    ORDER BY at DESC, id DESC
    LIMIT ${limit} OFFSET ${offset}
  `;
}

async function journalCount(db: Prisma.TransactionClient, query: JournalQuery) {
  const [{ count }] = await db.$queryRaw<{ count: number }[]>`SELECT count(*)::int AS count ${journalSource(query)}`;
  return count;
}

@Controller('admin')
@UseGuards(AccessGuard, BrowserOriginGuard, RoleGuard)
@Roles('ADMIN')
class AdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
  ) {}

  @Get('overview')
  async overview() {
    const [
      roles,
      statuses,
      suspended,
      comments,
      unreadMessages,
      media,
      scheduled,
      recent,
    ] = await this.prisma.$transaction(
      [
        this.prisma.user.groupBy({ by: ['role'], _count: { _all: true } }),
        this.prisma.article.groupBy({ by: ['status'], _count: { _all: true } }),
        this.prisma.user.count({ where: { status: 'SUSPENDED' } }),
        this.prisma.comment.count(),
        this.prisma.contactMessage.count({ where: { isRead: false } }),
        this.prisma.media.count({ where: { OR: libraryTypes } }),
        this.prisma.article.findMany({
          where: { status: 'SCHEDULED', scheduledAt: { not: null } },
          orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            scheduledAt: true,
            versions: { where: { kind: 'WORKING' }, select: { title: true } },
          },
        }),
        journalRows(this.prisma, {}, 6),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return {
      accounts: {
        ADMIN: 0,
        USER: 0,
        ...Object.fromEntries(roles.map((row) => [row.role, row._count._all])),
      },
      articles: {
        DRAFT: 0,
        PUBLISHED: 0,
        SCHEDULED: 0,
        TRASHED: 0,
        ...Object.fromEntries(
          statuses.map((row) => [row.status, row._count._all]),
        ),
      },
      suspended,
      comments,
      unreadMessages,
      media,
      scheduled: scheduled.map((item) => ({
        id: item.id,
        scheduledAt: item.scheduledAt,
        title: item.versions[0]?.title || 'Sans titre',
      })),
      recent,
    };
  }

  @Get('journal')
  async journal(@Query() query: JournalQuery) {
    assertPeriod(query);
    // Instantané unique (REPEATABLE READ, requêtes successives) : le total, la page servie et ses
    // entrées décrivent le même état du journal, même si des entrées sont ajoutées entre-temps.
    const { rows, meta, overall, people } = await this.prisma.$transaction(
      async (tx) => {
        const overall = await tx.activityLog.count();
        const { meta, skip, take } = pageWindow(await journalCount(tx, query), query);
        return {
          meta,
          overall,
          rows: meta.total ? await journalRows(tx, query, take, skip) : [],
          people: await tx.profile.findMany({
            where: { user: { activityLogs: { some: {} } } },
            orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { userId: 'asc' }],
            select: { userId: true, firstName: true, lastName: true },
          }),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
    return {
      entries: rows,
      ...meta,
      totals: { tous: overall },
      actors: people.map((person) => ({
        id: person.userId,
        label: `${person.firstName} ${person.lastName}`,
      })),
    };
  }

  /** Vide tout le journal ; seule subsiste l'entrée qui retrace cette suppression. */
  @Delete('journal/all')
  @HttpCode(200)
  @UseGuards(AuthRateGuard)
  async removeAll(
    @CurrentUser() actor: Principal,
    @Body() _confirmation: ClearJournalDto,
  ) {
    return this.removeMany(actor, Prisma.sql`SELECT id FROM activity_logs`,
      (deleted) => `Journal vidé : ${entries(deleted)} supprimée${deleted > 1 ? 's' : ''}.`);
  }

  /** Supprime toutes les entrées correspondant aux filtres, sur toutes les pages. */
  @Delete('journal')
  @HttpCode(200)
  @UseGuards(AuthRateGuard)
  async removeFiltered(
    @CurrentUser() actor: Principal,
    @Query() query: JournalQuery,
    @Body() _confirmation: DeleteFilteredJournalDto,
  ) {
    assertPeriod(query);
    // Sans filtre, la demande équivaudrait à vider le journal : cette action a sa propre route et sa propre confirmation.
    if (!hasFilter(query)) throw new BadRequestException();
    const criteria = describeFilters(query);
    return this.removeMany(actor, Prisma.sql`SELECT id ${journalSource(query)}`,
      (deleted) => `Suppression groupée de ${entries(deleted)} du journal (${criteria}).`);
  }

  /**
   * Suppression et traçabilité dans la même transaction : si l'entrée de traçabilité ne peut pas
   * être écrite, rien n'est supprimé. Le nombre est celui renvoyé par PostgreSQL, jamais celui
   * annoncé par l'interface. Une seule requête DELETE, quel que soit le volume.
   */
  private async removeMany(actor: Principal, selection: Prisma.Sql, describe: (deleted: number) => string) {
    const deleted = await this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, this.sessions, actor);
      const count = await tx.$executeRaw`DELETE FROM activity_logs WHERE id IN (${selection})`;
      await contentLog(tx, actor.userId, 'ACTIVITY_LOG', null, 'DELETE', describe(count));
      return count;
    });
    return { deleted };
  }

  @Delete('journal/:id')
  @HttpCode(204)
  @UseGuards(AuthRateGuard)
  async remove(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() _confirmation: ConfirmDto,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, this.sessions, actor);
      const removed = await tx.activityLog.delete({
        where: { id },
        select: { action: true, target: true, createdAt: true },
      });
      // La trace conserve la nature et la date de l'entrée effacée, sans recopier sa description libre.
      await contentLog(
        tx,
        actor.userId,
        'ACTIVITY_LOG',
        id,
        'DELETE',
        `Entrée du journal supprimée manuellement (${removed.action} · ${removed.target} · ${removed.createdAt.toISOString()}).`,
      );
    });
  }
}

@Module({
  imports: [AuthModule],
  controllers: [AdminController, AdminTrafficController, TrafficController],
  providers: [TrafficService],
})
export class AdminModule {}
