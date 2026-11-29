import {
  BadRequestException, Body, CanActivate, Controller, ExecutionContext, Get,
  HttpCode, HttpException, Injectable, type OnModuleDestroy, Post, Query, Req, UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { Equals, IsBoolean, IsEnum, IsIn, IsUUID, ValidateIf } from 'class-validator';
import type { Request, Response } from 'express';
import { TrafficPage } from '../../generated/prisma/client.js';
import { AccessGuard, BrowserOriginGuard, RoleGuard, Roles } from '../auth/access.guard.js';
import { RequestLimit } from '../auth/request-limit.js';
import { RuntimeConfig } from '../config/runtime.module.js';
import { PrismaService } from '../prisma/prisma.module.js';

export const trafficRetentionDays = 90;
const periods = [7, 30, trafficRetentionDays];
const parisDate = new Intl.DateTimeFormat('fr-CA', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function trafficDay(now = new Date()) {
  return new Date(`${parisDate.format(now)}T00:00:00Z`);
}

export function trafficPeriodStart(day: Date, days: number) {
  const start = new Date(day);
  start.setUTCDate(start.getUTCDate() - days + 1);
  return start;
}

class PageViewDto {
  @IsEnum(TrafficPage)
  page: TrafficPage;

  @ValidateIf(event => event.page === 'ARTICLE')
  @IsUUID()
  articleId?: string;

  @IsBoolean()
  newVisit: boolean;

  @Equals(true)
  consent: true;
}

class TrafficQuery {
  @Type(() => Number)
  @IsIn(periods)
  days = 30;
}

@Injectable()
class TrafficRateGuard implements CanActivate, OnModuleDestroy {
  // Quotas volatils de protection, indépendants des données de fréquentation.
  private readonly byAddress = new RequestLimit(30, 10_000);
  private readonly total = new RequestLimit(600, 1);

  onModuleDestroy() {
    this.byAddress.clear();
    this.total.clear();
  }

  canActivate(context: ExecutionContext) {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const retry = this.byAddress.retryAfter(request.ip ?? request.socket.remoteAddress ?? 'unknown') ||
      this.total.retryAfter('traffic');
    if (retry) {
      http.getResponse<Response>().setHeader('Retry-After', retry);
      throw new HttpException('', 429);
    }
    return true;
  }
}

@Injectable()
export class TrafficService {
  constructor(private readonly prisma: PrismaService) {}

  async record(event: PageViewDto, now = new Date()) {
    const article = event.page === 'ARTICLE';
    if (!article && event.articleId !== undefined) throw new BadRequestException();
    const key = article ? event.articleId!.toLowerCase() : '';
    // Une seule instruction atomique par vue. Un article doit être publié au moment du comptage.
    await this.prisma.$executeRaw`
      INSERT INTO traffic_daily (day, page, article_key, page_views, visits)
      SELECT ${trafficDay(now)}::date, ${event.page}::traffic_page, ${key}, 1, ${Number(event.newVisit)}
      WHERE ${!article} OR EXISTS (
        SELECT 1 FROM articles a JOIN article_versions v ON v.article_id = a.id
        WHERE a.id = NULLIF(${key}, '')::uuid AND a.status = 'PUBLISHED' AND v.kind = 'PUBLISHED'
      )
      ON CONFLICT (day, page, article_key) DO UPDATE
      SET page_views = traffic_daily.page_views + 1,
        visits = traffic_daily.visits + EXCLUDED.visits
    `;
  }

  async report(days: number, now = new Date()) {
    const end = trafficDay(now);
    const start = trafficPeriodStart(end, days);
    return this.prisma.$transaction(async tx => {
      const where = { day: { gte: start, lte: end } };
      const oldest = await tx.trafficDaily.findFirst({
        where: { day: { gte: trafficPeriodStart(end, trafficRetentionDays), lte: end } },
        orderBy: { day: 'asc' },
        select: { day: true },
      });
      if (!oldest) return { totals: { pageViews: 0, visits: 0 }, series: [], pages: [], articles: [] };
      const daily = await tx.trafficDaily.groupBy({
        by: ['day'], where, _sum: { pageViews: true, visits: true }, orderBy: { day: 'asc' },
      });
      const pages = await tx.trafficDaily.groupBy({
        by: ['page'], where, _sum: { pageViews: true }, orderBy: [{ _sum: { pageViews: 'desc' } }, { page: 'asc' }],
      });
      const articles = await tx.trafficDaily.groupBy({
        by: ['articleKey'], where: { ...where, page: 'ARTICLE' }, _sum: { pageViews: true },
        orderBy: [{ _sum: { pageViews: 'desc' } }, { articleKey: 'asc' }], take: 10,
      });
      const titles = articles.length ? await tx.articleVersion.findMany({
        where: {
          kind: 'PUBLISHED', articleId: { in: articles.map(row => row.articleKey) },
          article: { status: 'PUBLISHED' },
        },
        select: { articleId: true, title: true },
      }) : [];
      const byArticle = new Map(titles.map(row => [row.articleId, row.title]));
      const byDay = new Map(daily.map(row => [row.day.getTime(), row._sum]));
      const series = [];
      // Compléter les jours sans visite, y compris en début de période si la mesure avait déjà commencé.
      for (const day = new Date(Math.max(start.getTime(), oldest.day.getTime())); day <= end; day.setUTCDate(day.getUTCDate() + 1)) {
        const totals = byDay.get(day.getTime());
        series.push({ day: day.toISOString().slice(0, 10), pageViews: totals?.pageViews ?? 0, visits: totals?.visits ?? 0 });
      }
      return {
        totals: series.reduce((totals, day) => ({
          pageViews: totals.pageViews + day.pageViews, visits: totals.visits + day.visits,
        }), { pageViews: 0, visits: 0 }),
        series,
        pages: pages.map(row => ({ page: row.page, pageViews: row._sum.pageViews ?? 0 })),
        articles: articles.map(row => ({
          id: row.articleKey, title: byArticle.get(row.articleKey) ?? 'Article retiré',
          pageViews: row._sum.pageViews ?? 0,
        })),
      };
    }, { isolationLevel: 'RepeatableRead' });
  }
}

@Controller('traffic')
export class TrafficController {
  constructor(private readonly traffic: TrafficService, private readonly config: RuntimeConfig) {}

  @Post('page-view')
  @UseGuards(BrowserOriginGuard, TrafficRateGuard)
  @HttpCode(204)
  async record(@Body() event: PageViewDto, @Req() request: Request) {
    const origin = request.get('origin');
    if (origin !== this.config.frontOrigin && origin !== this.config.apiOrigin) return;
    if (/bot\b|crawler|spider|slurp/i.test(request.get('user-agent') ?? '')) return;
    await this.traffic.record(event);
  }
}

@Controller('admin/traffic')
@UseGuards(AccessGuard, RoleGuard)
@Roles('ADMIN')
export class AdminTrafficController {
  constructor(private readonly traffic: TrafficService) {}

  @Get()
  report(@Query() query: TrafficQuery) {
    return this.traffic.report(query.days);
  }
}
