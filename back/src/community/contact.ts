import { createHash } from 'node:crypto';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  Equals,
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import type { ContactMessage, ContactReply, ContactReplyStatus, Prisma } from '../../generated/prisma/client.js';
import {
  AccessGuard,
  AuthRateGuard,
  BrowserOriginGuard,
  CurrentUser,
  RoleGuard,
  Roles,
} from '../auth/access.guard.js';
import { brandedHtml } from '../mail/mail-layout.js';
import { MailService } from '../mail/mail.service.js';
import type { ContactDelivery } from '../mail/mail.service.js';
import { lockUser, SessionService } from '../auth/session.service.js';
import type { Principal } from '../auth/session.service.js';
import { lockAdmin } from '../auth/admin-lock.js';
import { contentLog } from '../content/content.shared.js';
import { PageQuery, pageWindow } from '../pagination.js';
import { PrismaService } from '../prisma/prisma.module.js';

class ContactDto {
  @IsString() @MaxLength(100) prenom: string;
  @IsString() @MaxLength(100) nom: string;
  @IsEmail() @MaxLength(254) email: string;
  @IsString() @MaxLength(255) sujet: string;
  @IsString() @MaxLength(10000) message: string;
  @Equals(true) consentement: boolean;
  @IsOptional() @IsString() @MaxLength(1000) site_web?: string;
}
class ReadDto {
  @IsBoolean() lu: boolean;
}
class ContactReplyDto {
  @IsUUID() operationId: string;
  @IsString() @MaxLength(10000) message: string;
}
class ResolveContactReplyDto {
  @IsIn(['SENT', 'FAILED']) status: 'SENT' | 'FAILED';
}
class ContactListQuery extends PageQuery {
  @ValidateIf((_query, value) => value !== undefined)
  @IsIn(['read', 'unread'])
  status?: 'read' | 'unread';
}

const unresolved: ContactReplyStatus[] = ['PENDING', 'UNCERTAIN'];
const pendingGraceMs = 120_000;
const replyFields = { id: true, smtpMessageId: true, status: true, createdAt: true, updatedAt: true } as const;
type ContactReplySummary = Pick<ContactReply, keyof typeof replyFields>;

function presentReply(reply: ContactReplySummary) {
  // Une intention abandonnée reste bloquante après redémarrage, même sans écriture finale.
  const status = reply.status === 'PENDING' && Date.now() - reply.createdAt.getTime() >= pendingGraceMs
    ? 'UNCERTAIN' : reply.status;
  return { id: reply.id, smtpMessageId: reply.smtpMessageId, createdAt: reply.createdAt, updatedAt: reply.updatedAt, status };
}

async function lockMessage(tx: Prisma.TransactionClient, id: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM contact_messages WHERE id = ${id}::uuid FOR UPDATE`;
  if (!rows.length) throw new NotFoundException();
}

function unresolvedReply(tx: Prisma.TransactionClient, contactMessageId: string) {
  return tx.contactReply.findFirst({ where: { contactMessageId, status: { in: unresolved } }, select: { id: true } });
}

function present(item: ContactMessage & { replies: ContactReplySummary[] }) {
  return {
    id: item.id,
    prenom: item.firstName,
    nom: item.lastName,
    email: item.email,
    sujet: item.subject,
    message: item.message,
    at: item.createdAt,
    lu: item.isRead,
    repliedAt: item.repliedAt,
    replies: item.replies.map(presentReply),
  };
}

/**
 * Version HTML d'une réponse de contact : le texte de l'administrateur, échappé, paragraphes et retours à
 * la ligne conservés, dans le gabarit commun. La version texte envoyée reste exactement ce texte.
 */
export function contactReplyHtml(text: string, logoUrl: string) {
  return brandedHtml({
    title: 'Réponse à votre message',
    preheader: text.slice(0, 120),
    logoUrl,
    paragraphs: text.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean),
  });
}

@Controller('contact')
export class ContactController {
  constructor(private readonly prisma: PrismaService) {}

  @Post()
  @HttpCode(204)
  @UseGuards(BrowserOriginGuard, AuthRateGuard)
  async create(@Body() dto: ContactDto) {
    if (dto.site_web?.trim()) return;
    const firstName = dto.prenom.trim();
    const lastName = dto.nom.trim();
    const subject = dto.sujet.trim();
    const message = dto.message.trim();
    if (
      !firstName ||
      !lastName ||
      !subject ||
      message.length < 20 ||
      /[\r\n]/.test(subject)
    )
      throw new BadRequestException();
    await this.prisma.contactMessage.create({
      data: {
        firstName,
        lastName,
        subject,
        message,
        email: dto.email.trim(),
      },
    });
  }
}

@Controller('admin/contact')
@UseGuards(AccessGuard, BrowserOriginGuard, RoleGuard)
@Roles('ADMIN')
export class AdminContactController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly mail: MailService,
  ) {}

  @Get()
  list(@Query() query: ContactListQuery) {
    const where = query.status ? { isRead: query.status === 'read' } : {};
    return this.prisma.$transaction(async tx => {
      // Requêtes successives dans la même transaction REPEATABLE READ : compteurs et page lisent un seul instantané.
      const overall = await tx.contactMessage.count();
      const unread = await tx.contactMessage.count({ where: { isRead: false } });
      const total = await tx.contactMessage.count({ where });
      const { meta, skip, take } = pageWindow(total, query);
      const messages = await tx.contactMessage.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: { replies: { select: replyFields, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] } },
        skip,
        take,
      });
      return { messages: messages.map(present), ...meta, totals: { tous: overall, nonLus: unread } };
    }, { isolationLevel: 'RepeatableRead' });
  }

  /** Compteur léger de la navigation : il ne charge aucun message. */
  @Get('unread')
  async unread() {
    return { count: await this.prisma.contactMessage.count({ where: { isRead: false } }) };
  }

  @Patch('read')
  @HttpCode(204)
  async readAll(@CurrentUser() actor: Principal) {
    await this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, this.sessions, actor);
      await tx.contactMessage.updateMany({
        where: { isRead: false },
        data: { isRead: true },
      });
    });
  }

  @Patch(':id/read')
  @HttpCode(204)
  async read(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReadDto,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, this.sessions, actor);
      await tx.contactMessage.update({
        where: { id },
        data: { isRead: dto.lu },
      });
    });
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, this.sessions, actor);
      await lockMessage(tx, id);
      if (await unresolvedReply(tx, id)) throw new ConflictException();
      await tx.contactMessage.delete({ where: { id } });
      await contentLog(
        tx,
        actor.userId,
        'CONTACT_MESSAGE',
        id,
        'DELETE',
        'Message de contact supprimé.',
      );
    });
  }

  @Post(':id/reply')
  @HttpCode(200)
  @UseGuards(AuthRateGuard)
  async reply(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ContactReplyDto,
  ) {
    const text = dto.message.trim();
    if (!text) throw new BadRequestException();
    // Idempotence : l'interface génère operationId une fois par réponse rédigée. Un double clic ou une
    // nouvelle tentative réseau renvoie le même identifiant et retrouve la même intention, sans second envoi.
    // Le hash du texte refuse qu'un identifiant déjà utilisé serve à envoyer un autre contenu.
    const operationId = dto.operationId.toLowerCase();
    const requestHash = createHash('sha256').update(text).digest('hex');
    const reservation = await this.prisma.$transaction(async tx => {
      await lockAdmin(tx, this.sessions, actor);
      await lockMessage(tx, id);
      const existing = await tx.contactReply.findUnique({ where: { id: operationId } });
      if (existing) {
        if (existing.contactMessageId !== id.toLowerCase() || existing.requestHash !== requestHash)
          throw new ConflictException();
        return { reply: existing };
      }
      if (await unresolvedReply(tx, id)) throw new ConflictException();
      this.mail.assertConfigured();
      const recipient = await tx.contactMessage.findUniqueOrThrow({
        where: { id }, select: { email: true, subject: true },
      });
      const reply = await tx.contactReply.create({
        data: { id: operationId, contactMessageId: id, requestHash, smtpMessageId: this.mail.contactMessageId(operationId) },
        select: replyFields,
      });
      return { reply, recipient };
    });
    if (!reservation.recipient) return presentReply(reservation.reply);

    // L’appel SMTP commence seulement après la validation de l’intention en base.
    // Tant qu'elle est PENDING ou UNCERTAIN, l'index unique contact_replies_one_unresolved_idx interdit toute
    // autre réponse à ce message : un envoi dont l'issue est inconnue n'est jamais doublé automatiquement.
    // Le Message-Id dérive de operationId : en cas de doute, il permet de retrouver le courriel chez le relais.
    const { email, subject } = reservation.recipient;
    const status = await this.mail.sendContactReply(
      email, `Re: ${subject.replace(/[\r\n]/g, ' ')}`, text, reservation.reply.smtpMessageId, contactReplyHtml(text, this.mail.logoUrl),
    ).catch((): ContactDelivery => 'UNCERTAIN');
    try {
      const reply = await this.prisma.$transaction(async tx => {
        await lockUser(tx, actor.userId);
        await lockMessage(tx, id);
        const changed = await tx.contactReply.updateMany({
          where: { id: operationId, status: 'PENDING' }, data: { status },
        });
        if (changed.count && status === 'SENT') {
          const author = await tx.user.findUnique({ where: { id: actor.userId }, select: { id: true } });
          await this.registerSent(tx, id, author?.id ?? null);
        }
        return tx.contactReply.findUniqueOrThrow({ where: { id: operationId }, select: replyFields });
      });
      return presentReply(reply);
    } catch {
      // Si la validation finale a réellement abouti malgré une erreur réseau, on conserve son résultat.
      await this.prisma.contactReply.updateMany({
        where: { id: operationId, status: 'PENDING' }, data: { status: 'UNCERTAIN' },
      });
      return presentReply(await this.prisma.contactReply.findUniqueOrThrow({
        where: { id: operationId }, select: replyFields,
      }));
    }
  }

  @Patch(':id/replies/:replyId')
  @UseGuards(AuthRateGuard)
  async resolveReply(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('replyId', ParseUUIDPipe) replyId: string,
    @Body() dto: ResolveContactReplyDto,
  ) {
    return this.prisma.$transaction(async tx => {
      await lockAdmin(tx, this.sessions, actor);
      await lockMessage(tx, id);
      const reply = await tx.contactReply.findFirst({ where: { id: replyId, contactMessageId: id }, select: replyFields });
      if (!reply) throw new NotFoundException();
      if (presentReply(reply).status !== 'UNCERTAIN') throw new ConflictException();
      const saved = await tx.contactReply.update({
        where: { id: replyId }, data: { status: dto.status }, select: replyFields,
      });
      if (dto.status === 'SENT') {
        await this.registerSent(tx, id, actor.userId, 'Envoi de la réponse au contact confirmé manuellement.');
      } else {
        await contentLog(tx, actor.userId, 'CONTACT_MESSAGE', id, 'UPDATE', 'Refus SMTP confirmé manuellement.');
      }
      return presentReply(saved);
    });
  }

  private async registerSent(tx: Prisma.TransactionClient, id: string, actorId: string | null,
    description = 'Réponse au message de contact acceptée par le relais SMTP.') {
    await tx.contactMessage.update({
      where: { id },
      data: { isRead: true, repliedAt: new Date() },
    });
    await contentLog(tx, actorId, 'CONTACT_MESSAGE', id, 'UPDATE', description);
  }
}
