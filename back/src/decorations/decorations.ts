import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import type { DecorationSchedule, Prisma } from '../../generated/prisma/client.js';
import { AccessGuard, BrowserOriginGuard, CurrentUser, RoleGuard, Roles } from '../auth/access.guard.js';
import { AuthModule } from '../auth/auth.module.js';
import { SessionService } from '../auth/session.service.js';
import type { Principal } from '../auth/session.service.js';
import { DecorationConflictError } from '../content/content-input.error.js';
import { lockAdmin } from '../auth/admin-lock.js';
import { contentLog } from '../content/content.shared.js';
import { lockAdvisory } from '../prisma/advisory-locks.js';
import { PrismaService } from '../prisma/prisma.module.js';
import {
  activeRule, decorationModes, decorationPlacementIds, decorationThemeIds,
  decorationThemes, findOverlap, nextChangeDay, parisMidnight, parisToday,
} from './decoration-calendar.js';
import type { DecorationMode, DecorationPeriod, DecorationPlacementId, DecorationThemeId } from './decoration-calendar.js';
import { decorationData, maxDecorationMessage } from './decoration-input.js';
import type { DecorationInput } from './decoration-input.js';

class DecorationDto implements DecorationInput {
  @IsIn(decorationThemeIds) theme: DecorationThemeId;
  @IsIn(decorationModes) mode: DecorationMode;
  @IsOptional() @IsString() @MaxLength(10) startDate?: string;
  @IsOptional() @IsString() @MaxLength(10) endDate?: string;
  // La limite précise, en caractères visibles, est appliquée après normalisation des espaces.
  @IsString() @MaxLength(maxDecorationMessage * 4) message: string;
  @IsArray() @ArrayMaxSize(decorationPlacementIds.length) @ArrayUnique() @IsIn(decorationPlacementIds, { each: true })
  placements: DecorationPlacementId[];
  @IsBoolean() animations: boolean;
}

class DecorationStateDto {
  @IsBoolean() enabled: boolean;
}

/** Horloge injectable : les tests fixent la date sans dépendre du jour d'exécution. */
export const DECORATION_CLOCK = Symbol('DECORATION_CLOCK');
export type DecorationClock = { now: () => Date };

const asDate = (value: string) => new Date(value + 'T00:00:00Z');
const isoDate = (value: Date) => value.toISOString().slice(0, 10);

function period<T extends Pick<DecorationSchedule, 'startDate' | 'endDate'>>(schedule: T) {
  return { ...schedule, startDate: isoDate(schedule.startDate), endDate: schedule.endDate ? isoDate(schedule.endDate) : null };
}

const frenchDate = (date: string) => date.split('-').reverse().join('/');
const periodLabel = ({ startDate, endDate }: DecorationPeriod) =>
  !endDate ? `depuis le ${frenchDate(startDate)}, sans date de fin`
    : startDate === endDate ? `le ${frenchDate(startDate)}` : `du ${frenchDate(startDate)} au ${frenchDate(endDate)}`;

@Injectable()
export class DecorationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    @Inject(DECORATION_CLOCK) private readonly clock: DecorationClock,
  ) {}

  private today() {
    return parisToday(this.clock.now());
  }

  /** Configuration publique : uniquement ce que le rendu du thème actif nécessite. */
  async active() {
    const today = this.today();
    const schedules = (await this.prisma.decorationSchedule.findMany({
      where: { enabled: true, OR: [{ endDate: null }, { endDate: { gte: asDate(today) } }] },
      select: { theme: true, message: true, placements: true, animations: true, startDate: true, endDate: true },
    })).map(period);
    const current = activeRule(schedules, today);
    const next = nextChangeDay(schedules, today);
    return {
      decoration: current ? {
        theme: current.theme, message: current.message, placements: current.placements, animations: current.animations,
      } : null,
      nextChangeAt: next === null ? null : parisMidnight(next).toISOString(),
    };
  }

  async list() {
    const today = this.today();
    const schedules = (await this.prisma.decorationSchedule.findMany({
      orderBy: [{ startDate: 'asc' }, { createdAt: 'asc' }],
    })).map(period);
    const active = activeRule(schedules.filter(schedule => schedule.enabled), today);
    return {
      today,
      activeId: active?.id ?? null,
      schedules: schedules.map(({ createdAt: _createdAt, ...schedule }) => ({
        ...schedule,
        state: !schedule.enabled ? 'disabled' : active?.id === schedule.id ? 'active'
          : schedule.endDate && schedule.endDate < today ? 'finished' : 'upcoming',
      })),
    };
  }

  /**
   * Toute écriture qui peut rendre une programmation active passe par ici : le verrou consultatif
   * sérialise les administrateurs, puis la relecture des programmations actives voit les dernières
   * validations. Contrôle et écriture forment une seule transaction : un conflit annule tout.
   */
  private write<T>(actor: Principal, work: (tx: Prisma.TransactionClient, today: string) => Promise<T>) {
    return this.prisma.$transaction(async tx => {
      await lockAdmin(tx, this.sessions, actor);
      await lockAdvisory(tx, 'decorationSchedules');
      return work(tx, this.today());
    });
  }

  private async assertNoOverlap(tx: Prisma.TransactionClient, candidate: DecorationPeriod, today: string, ignoreId?: string) {
    const others = await tx.decorationSchedule.findMany({ where: { enabled: true, ...(ignoreId ? { id: { not: ignoreId } } : {}) } });
    const overlap = findOverlap(candidate, others.map(period), today);
    if (overlap)
      throw new DecorationConflictError(
        `Cette période chevauche la décoration « ${decorationThemes[overlap.theme].name} » ${periodLabel(overlap)}. `
        + 'Modifiez ou désactivez l’une des deux décorations.',
      );
  }

  private async find(tx: Prisma.TransactionClient, id: string) {
    const schedule = await tx.decorationSchedule.findUnique({ where: { id } });
    if (!schedule) throw new NotFoundException('Cette programmation n’existe plus.');
    return schedule;
  }

  create(actor: Principal, input: DecorationDto) {
    return this.write(actor, async (tx, today) => {
      const data = decorationData(input, today);
      await this.assertNoOverlap(tx, data, today);
      const schedule = await tx.decorationSchedule.create({
        data: { ...data, startDate: asDate(data.startDate), endDate: data.endDate ? asDate(data.endDate) : null },
      });
      await contentLog(tx, actor.userId, 'DECORATION', schedule.id, 'CREATE',
        `Décoration « ${decorationThemes[data.theme].name} » ${data.endDate ? 'programmée' : 'activée'}.`);
      return schedule.id;
    });
  }

  update(actor: Principal, id: string, input: DecorationDto) {
    return this.write(actor, async (tx, today) => {
      const previous = await this.find(tx, id);
      const data = decorationData(input, today);
      // Modifier l'apparence d'une activation manuelle conserve sa date d'activation.
      if (!data.endDate && !previous.endDate) data.startDate = isoDate(previous.startDate);
      // Une programmation désactivée peut être corrigée sans conflit ; sa réactivation sera contrôlée.
      if (previous.enabled) await this.assertNoOverlap(tx, data, today, id);
      await tx.decorationSchedule.update({
        where: { id }, data: { ...data, startDate: asDate(data.startDate), endDate: data.endDate ? asDate(data.endDate) : null },
      });
      await contentLog(tx, actor.userId, 'DECORATION', id, 'UPDATE',
        `Décoration « ${decorationThemes[data.theme].name} » modifiée.`);
      return id;
    });
  }

  setEnabled(actor: Principal, id: string, enabled: boolean) {
    return this.write(actor, async (tx, today) => {
      const schedule = await this.find(tx, id);
      if (schedule.enabled === enabled) return id;
      const current = period(schedule);
      const startDate = enabled && !current.endDate ? today : current.startDate;
      if (enabled) {
        const data = decorationData({
          ...current, mode: current.endDate ? 'SCHEDULED' : 'IMMEDIATE', endDate: current.endDate ?? undefined,
        }, today);
        await this.assertNoOverlap(tx, data, today, id);
      }
      await tx.decorationSchedule.update({ where: { id }, data: { enabled, startDate: asDate(startDate) } });
      await contentLog(tx, actor.userId, 'DECORATION', id, enabled ? 'REACTIVATE' : 'SUSPEND',
        `Décoration « ${decorationThemes[schedule.theme].name} » ${enabled ? 'réactivée' : 'désactivée'}.`);
      return id;
    });
  }

  remove(actor: Principal, id: string) {
    return this.write(actor, async tx => {
      const schedule = await this.find(tx, id);
      await tx.decorationSchedule.delete({ where: { id } });
      await contentLog(tx, actor.userId, 'DECORATION', id, 'DELETE',
        `Programmation de la décoration « ${decorationThemes[schedule.theme].name} » supprimée.`);
    });
  }
}

@Controller()
export class DecorationsController {
  constructor(private readonly decorations: DecorationsService) {}

  @Get('decorations/active')
  active() {
    return this.decorations.active();
  }

  @Get('admin/decorations')
  @UseGuards(AccessGuard, RoleGuard)
  @Roles('ADMIN')
  list() {
    return this.decorations.list();
  }

  @Post('admin/decorations')
  @UseGuards(AccessGuard, BrowserOriginGuard, RoleGuard)
  @Roles('ADMIN')
  async create(@CurrentUser() actor: Principal, @Body() dto: DecorationDto) {
    return { id: await this.decorations.create(actor, dto) };
  }

  @Put('admin/decorations/:id')
  @UseGuards(AccessGuard, BrowserOriginGuard, RoleGuard)
  @Roles('ADMIN')
  async update(@CurrentUser() actor: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecorationDto) {
    return { id: await this.decorations.update(actor, id, dto) };
  }

  @Patch('admin/decorations/:id/state')
  @UseGuards(AccessGuard, BrowserOriginGuard, RoleGuard)
  @Roles('ADMIN')
  async state(@CurrentUser() actor: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecorationStateDto) {
    return { id: await this.decorations.setEnabled(actor, id, dto.enabled) };
  }

  @Delete('admin/decorations/:id')
  @HttpCode(204)
  @UseGuards(AccessGuard, BrowserOriginGuard, RoleGuard)
  @Roles('ADMIN')
  async remove(@CurrentUser() actor: Principal, @Param('id', ParseUUIDPipe) id: string) {
    await this.decorations.remove(actor, id);
  }
}

@Module({
  imports: [AuthModule],
  controllers: [DecorationsController],
  providers: [DecorationsService, { provide: DECORATION_CLOCK, useValue: { now: () => new Date() } satisfies DecorationClock }],
})
export class DecorationsModule {}
