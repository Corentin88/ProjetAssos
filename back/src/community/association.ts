import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDefined,
  IsObject,
  IsString,
  MaxLength,
  ValidateNested,
  isEmail,
} from 'class-validator';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  AccessGuard,
  BrowserOriginGuard,
  CurrentUser,
  RoleGuard,
  Roles,
} from '../auth/access.guard.js';
import { SessionService } from '../auth/session.service.js';
import type { Principal } from '../auth/session.service.js';
import {
  blockRelations,
  contentBlocksInput,
  presentBlocks,
  presentedImageIds,
  validatePublishableBlocks,
  verifyBlockMedia,
} from '../content/content-blocks.js';
import { ContentBlockDto } from '../content/content.dto.js';
import { publicMedias } from '../content/media.service.js';
import { TrailsService } from '../content/trails.js';
import { lockAdmin } from '../auth/admin-lock.js';
import { contentLog } from '../content/content.shared.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { lockAdvisory } from '../prisma/advisory-locks.js';
import { associationName } from './association-identity.js';

class CoordinatesDto {
  @IsString() @MaxLength(300) adresse: string;
  @IsString() @MaxLength(25) codePostal: string;
  @IsString() @MaxLength(100) ville: string;
  @IsString() @MaxLength(20) telephone: string;
  @IsString() @MaxLength(254) email: string;
  @IsString() @MaxLength(32) latitude: string;
  @IsString() @MaxLength(32) longitude: string;
  @IsString() @MaxLength(2000) horaires: string;
  @IsString() @MaxLength(2048) facebook: string;
  @IsString() @MaxLength(2048) instagram: string;
  @IsString() @MaxLength(2048) youtube: string;
}

class AssociationDto {
  @IsArray()
  @ArrayMaxSize(200)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => ContentBlockDto)
  blocks: ContentBlockDto[];
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => CoordinatesDto)
  coordonnees: CoordinatesDto;
}

// Mêmes relations que les blocs d'article : carrousels et documents sont chargés en une seule lecture.
const include = { blocks: { orderBy: { position: 'asc' }, include: blockRelations } } satisfies Prisma.AssociationInclude;
type StoredAssociation = Prisma.AssociationGetPayload<{ include: typeof include }>;

/** `admin` expose les références internes des blocs (PDF, GPX, documents bloqués) pour l'éditeur. */
function represent(entity: StoredAssociation | null, admin = false) {
  const links = (entity?.socialLinks ?? {}) as Record<string, string>;
  return {
    blocks: entity ? presentBlocks(entity, admin) : [],
    updatedAt: entity?.updatedAt ?? null,
    coordonnees: {
      adresse: entity?.address ?? '',
      codePostal: entity?.postalCode ?? '',
      ville: entity?.city ?? '',
      telephone: entity?.phone ?? '',
      email: entity?.email ?? '',
      latitude: entity?.latitude?.toString() ?? '',
      longitude: entity?.longitude?.toString() ?? '',
      horaires: entity?.hours ?? '',
      facebook: links.facebook ?? '',
      instagram: links.instagram ?? '',
      youtube: links.youtube ?? '',
    },
  };
}

@Injectable()
export class AssociationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly trails: TrailsService,
  ) {}

  private find() {
    return this.prisma.association.findFirst({
      include,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  async read(admin = false) {
    const page = represent(await this.find(), admin);
    // Les images de la page sont publiées avec elle : leurs métadonnées accompagnent la réponse
    // (aucun instantané public global ne les fournit : chaque ressource publique porte ses médias).
    return { ...page, medias: await publicMedias(this.prisma, presentedImageIds(page.blocks)) };
  }

  write(actor: Principal, input: AssociationDto) {
    if (!input.coordonnees) throw new BadRequestException();
    const c = input.coordonnees;
    const lat = c.latitude.trim();
    const lon = c.longitude.trim();
    const latitude = lat ? Number(lat) : null;
    const longitude = lon ? Number(lon) : null;
    if (
      (latitude === null) !== (longitude === null) ||
      (latitude !== null &&
        (!Number.isFinite(latitude) || Math.abs(latitude) > 90)) ||
      (longitude !== null &&
        (!Number.isFinite(longitude) || Math.abs(longitude) > 180)) ||
      (c.email.trim() && !isEmail(c.email.trim()))
    )
      throw new BadRequestException();
    const socialLinks = {
      facebook: safeLink(c.facebook),
      instagram: safeLink(c.instagram),
      youtube: safeLink(c.youtube),
    };
    return this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, this.sessions, actor);
      await lockAdvisory(tx, 'associationPage');
      // Mêmes contrôles que l'éditeur d'article : médias encore disponibles, puis données des blocs.
      await verifyBlockMedia(tx, input.blocks);
      const blocks = await contentBlocksInput(tx, this.trails, input.blocks);
      const current = await tx.association.findFirst({
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true },
      });
      const data = {
        address: c.adresse.trim() || null,
        postalCode: c.codePostal.trim() || null,
        city: c.ville.trim() || null,
        phone: c.telephone.trim() || null,
        email: c.email.trim() || null,
        latitude,
        longitude,
        hours: c.horaires.trim() || null,
        socialLinks,
      };
      if (current)
        await tx.associationBlock.deleteMany({
          where: { associationId: current.id },
        });
      const entity = current
        ? await tx.association.update({
            where: { id: current.id },
            data: { ...data, blocks: { create: blocks } },
            include,
          })
        : await tx.association.create({
            data: {
              ...data,
              name: associationName,
              description: '',
              blocks: { create: blocks },
            },
            include,
          });
      // La page est publique dès son enregistrement : elle doit être complète, comme un article publié.
      // Une erreur annule toute la transaction (blocs et coordonnées restent dans leur état précédent).
      validatePublishableBlocks(entity.blocks);
      await contentLog(
        tx,
        actor.userId,
        'ASSOCIATION',
        entity.id,
        current ? 'UPDATE' : 'CREATE',
        'Contenu et coordonnées de l’association enregistrés.',
      );
      return represent(entity, true);
    });
  }
}

function safeLink(value: string) {
  if (!value.trim()) return '';
  const url = URL.parse(value.trim());
  if (!url || url.protocol !== 'https:' || url.username || url.password)
    throw new BadRequestException();
  return url.href;
}

@Controller()
export class AssociationController {
  constructor(private readonly association: AssociationService) {}
  @Get('association')
  get() {
    return this.association.read();
  }

  /** Lecture pour l'éditeur : références des PDF, GPX et documents comprises. */
  @Get('admin/association')
  @UseGuards(AccessGuard, RoleGuard)
  @Roles('ADMIN')
  adminGet() {
    return this.association.read(true);
  }

  @Patch('admin/association')
  @UseGuards(AccessGuard, BrowserOriginGuard, RoleGuard)
  @Roles('ADMIN')
  update(@CurrentUser() actor: Principal, @Body() dto: AssociationDto) {
    return this.association.write(actor, dto);
  }
}
