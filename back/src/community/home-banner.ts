import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  Patch,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { InvalidatePublicContent } from '../content/public-content-cache.js';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { Prisma } from '../../generated/prisma/client.js';
import {
  AccessGuard,
  BrowserOriginGuard,
  CurrentUser,
  RoleGuard,
  Roles,
} from '../auth/access.guard.js';
import { SessionService } from '../auth/session.service.js';
import type { Principal } from '../auth/session.service.js';
import { lockAdmin } from '../auth/admin-lock.js';
import { contentLog } from '../content/content.shared.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { lockAdvisory } from '../prisma/advisory-locks.js';
import { animatedImagePaths } from '../content/animated-image.js';
import { imageSizes } from '../content/image-variants.js';
import type { ImageSize } from '../content/image-variants.js';

class HomeBannerDto {
  @IsString() @MaxLength(120) title: string;
  @IsString() @MaxLength(600) description: string;
  @IsString() @MaxLength(60) buttonLabel: string;
  @IsString() @MaxLength(2048) buttonHref: string;
  @IsOptional() @IsUUID() buttonArticleId?: string | null;
  @IsOptional() @IsUUID() defaultArticleCoverId?: string | null;
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(3)
  @Max(15)
  photoSeconds?: number;
  @IsArray()
  @ArrayMaxSize(12)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  imageIds: string[];
}

export function homeBannerHref(value: string) {
  const href = value.trim();
  if (/[\\\s\p{Cc}]/u.test(href))
    throw new BadRequestException(
      'Saisissez un lien interne ou une URL HTTPS valide.',
    );
  const internal = /^\/(?!\/)/.test(href);
  const base = 'https://projetassos.invalid';
  const url = internal ? URL.parse(href, base) : URL.parse(href);
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    (internal ? url.origin !== base : !/^https:\/\/[^/]/i.test(href))
  ) {
    throw new BadRequestException(
      'Saisissez un lien interne ou une URL HTTPS valide.',
    );
  }
  // Une normalisation des segments peut faire commencer le chemin par deux barres obliques.
  if (internal && url.pathname.startsWith('//'))
    throw new BadRequestException('Ce chemin interne est invalide.');
  return href;
}

const mediaSelect = { id: true, name: true, updatedAt: true, type: true, format: true, path: true };
const include = {
  buttonArticle: { select: { slug: true, status: true } },
  defaultArticleCover: { select: mediaSelect },
  images: {
    orderBy: { position: 'asc' },
    select: { media: { select: mediaSelect } },
  },
} satisfies Prisma.HomeBannerInclude;

function presentImage(media: { id: string; name: string; updatedAt: Date; path: string }, animated: Set<string>,
  sizes: Map<string, ImageSize>) {
  const size = sizes.get(media.path);
  return {
    id: media.id,
    nom: media.name,
    ...(animated.has(media.path) ? { animated: true } : {}),
    file: `/media/${media.id}?v=${media.updatedAt.getTime()}`,
    // Dimensions affichées : le navigateur choisit la déclinaison adaptée à la taille de la bannière.
    largeur: size?.width ?? 0,
    hauteur: size?.height ?? 0,
  };
}

async function present(
  banner: Prisma.HomeBannerGetPayload<{ include: typeof include }> | null,
  admin: boolean,
) {
  if (!banner) return null;
  // Lecture des en-têtes de fichiers : les WebP animés sont signalés pour être figés si besoin.
  const medias = [
    ...banner.images.map(({ media }) => media),
    ...(banner.defaultArticleCover ? [banner.defaultArticleCover] : []),
  ];
  const [animated, sizes] = await Promise.all([animatedImagePaths(medias), imageSizes(medias)]);
  const {
    title,
    description,
    buttonLabel,
    buttonHref,
    buttonArticle,
    buttonArticleId,
    defaultArticleCover,
    photoSeconds,
  } = banner;
  return {
    title,
    description,
    buttonLabel,
    buttonHref:
      !admin && buttonArticleId
        ? buttonArticle?.status === 'PUBLISHED'
          ? `/actualites/${buttonArticle.slug}`
          : ''
        : buttonHref,
    images: banner.images.map(({ media }) => presentImage(media, animated, sizes)),
    photoSeconds,
    ...(admin
      ? {
          buttonArticleId,
          defaultArticleCover: defaultArticleCover
            ? presentImage(defaultArticleCover, animated, sizes)
            : null,
        }
      : {}),
  };
}

@Injectable()
export class HomeBannerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
  ) {}

  async read(admin = false) {
    const banner = await this.prisma.$transaction(
      (tx) => tx.homeBanner.findUnique({ where: { id: 1 }, include }),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    return present(banner, admin);
  }

  async write(actor: Principal, input: HomeBannerDto) {
    const { imageIds, buttonArticleId = null, defaultArticleCoverId } = input;
    const data = {
      title: input.title.trim(),
      description: input.description.trim(),
      buttonLabel: input.buttonLabel.trim(),
      buttonHref: input.buttonHref.trim()
        ? homeBannerHref(input.buttonHref)
        : '',
      buttonArticleId,
      photoSeconds: input.photoSeconds,
      defaultArticleCoverId,
    };
    if (
      !data.title ||
      !data.description ||
      ((data.buttonHref || buttonArticleId) && !data.buttonLabel)
    )
      throw new BadRequestException(
        'Renseignez le titre, le texte et le libellé du bouton.',
      );
    if (data.buttonHref && buttonArticleId)
      throw new BadRequestException('Choisissez une seule destination.');
    return this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, this.sessions, actor);
      await lockAdvisory(tx, 'homeBanner');
      if (buttonArticleId) {
        const current = await tx.homeBanner.findUnique({
          where: { id: 1 },
          select: { buttonArticleId: true },
        });
        const article = await tx.article.findUnique({
          where: { id: buttonArticleId },
          select: { status: true },
        });
        if (
          !article ||
          (article.status !== 'PUBLISHED' &&
            buttonArticleId !== current?.buttonArticleId)
        )
          throw new BadRequestException('Choisissez un article publié.');
      }
      const mediaIds = [
        ...new Set([
          ...imageIds,
          ...(defaultArticleCoverId ? [defaultArticleCoverId] : []),
        ]),
      ];
      if (mediaIds.length) {
        // Le verrou protège la sélection d’une suppression jusqu’à l’écriture des relations.
        const images = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM media
          WHERE id IN (${Prisma.join(mediaIds.map((id) => Prisma.sql`${id}::uuid`))})
            AND type = 'IMAGE' AND preview_of_id IS NULL AND path LIKE 'content/%'
          ORDER BY id FOR KEY SHARE
        `;
        if (images.length !== mediaIds.length)
          throw new BadRequestException(
            'La sélection contient une image indisponible dans la médiathèque.',
          );
      }
      await tx.homeBannerImage.deleteMany({ where: { bannerId: 1 } });
      const images = {
        create: imageIds.map((mediaId, position) => ({ mediaId, position })),
      };
      const banner = await tx.homeBanner.upsert({
        where: { id: 1 },
        create: { id: 1, ...data, images },
        update: { ...data, images },
        include,
      });
      await contentLog(
        tx,
        actor.userId,
        'HOME_BANNER',
        null,
        'UPDATE',
        'Bannière de la page d’accueil enregistrée.',
      );
      return present(banner, true);
    });
  }
}

@Controller()
@UseInterceptors(InvalidatePublicContent)
export class HomeBannerController {
  constructor(private readonly banner: HomeBannerService) {}

  @Get('home-banner')
  async get() {
    return { banner: await this.banner.read() };
  }

  @Get('admin/home-banner')
  @UseGuards(AccessGuard, RoleGuard)
  @Roles('ADMIN')
  async getAdmin() {
    return { banner: await this.banner.read(true) };
  }

  @Patch('admin/home-banner')
  @UseGuards(AccessGuard, BrowserOriginGuard, RoleGuard)
  @Roles('ADMIN')
  async update(@CurrentUser() actor: Principal, @Body() dto: HomeBannerDto) {
    return { banner: await this.banner.write(actor, dto) };
  }
}
