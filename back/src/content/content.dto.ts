import { Transform, Type } from 'class-transformer';
import { ArticleSignature, ArticleStatus, CategoryNavigationGroup } from '../../generated/prisma/client.js';
import { TrailDto } from './trails.js';
import { LocationBlockDto, TrailBlockFieldsDto, TrailMapSettingsDto, TrailVisibilityDto } from './map-blocks.dto.js';
import { RichBlockDto } from './rich-text.js';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsEnum,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsObject,
  IsString,
  IsUUID,
  MaxLength,
  Matches,
  Max,
  Min,
  ArrayMinSize,
  Equals,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class CarouselDto {
  @IsArray()
  @ArrayMaxSize(3)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  articleIds: string[];

  @ValidateIf((_, value) => value !== undefined)
  @IsInt() @Min(5) @Max(20) displaySeconds?: number;
}

export const blockTypes = {
  titre: 'HEADING',
  'sous-titre': 'SUBHEADING',
  paragraphe: 'PARAGRAPH',
  image: 'IMAGE',
  carrousel: 'CAROUSEL',
  pdf: 'PDF',
  document: 'DOCUMENT',
  video: 'YOUTUBE',
  liste: 'LIST',
  lien: 'LINK',
  citation: 'QUOTE',
} as const;

class PdfBlockDto {
  @ValidateIf((_dto, value) => value !== undefined)
  @IsIn(['integrated', 'link'])
  presentation?: 'integrated' | 'link';

  @ValidateIf((_dto, value) => value !== undefined)
  @IsBoolean()
  display?: boolean;

  @ValidateIf((_dto, value) => value !== undefined)
  @IsBoolean()
  download?: boolean;

  @ValidateIf((_dto, value) => value !== undefined)
  @IsString()
  @MaxLength(4000)
  description?: string;
}

class VisualPdfOptionsDto {
  @ValidateIf((_dto, value) => value !== undefined)
  @IsBoolean()
  viewPdf?: boolean;

  @ValidateIf((_dto, value) => value !== undefined)
  @IsBoolean()
  downloadPdf?: boolean;
}

export class BlockImageDto extends VisualPdfOptionsDto {
  @IsUUID()
  mediaId: string;

  @IsString()
  @MaxLength(1000)
  alt: string;

  @ValidateIf((_image, value) => value !== undefined)
  @IsBoolean()
  decorative?: boolean;

  @ValidateIf((_block, value) => value !== undefined)
  @IsString()
  @MaxLength(1000)
  caption?: string;
}

class DocumentLinkDto {
  @IsUUID()
  mediaId: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString() @MaxLength(255)
  title?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString() @MaxLength(1000)
  description?: string;
}

class DocumentBlockDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsString() @MaxLength(255)
  title?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString() @MaxLength(4000)
  description?: string;

  @IsArray() @ArrayMaxSize(10) @ArrayUnique((item: DocumentLinkDto) => item?.mediaId)
  @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => DocumentLinkDto)
  items: DocumentLinkDto[];
}

export class BlockDto extends VisualPdfOptionsDto {
  @IsIn([...Object.keys(blockTypes), 'randonnee', 'localisation'])
  type: keyof typeof blockTypes | 'randonnee' | 'localisation';

  @ValidateIf((_block, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => PdfBlockDto)
  pdf?: PdfBlockDto;

  @ValidateIf((block, value) => block.type === 'document' || value !== undefined)
  @IsObject() @ValidateNested() @Type(() => DocumentBlockDto)
  document?: DocumentBlockDto;
  @ValidateIf((block, value) => block.type === 'carrousel' || value !== undefined)
  @IsArray()
  @ArrayMaxSize(24)
  @ArrayUnique((slide: BlockImageDto) => slide?.mediaId)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => BlockImageDto)
  slides?: BlockImageDto[];

  @ValidateIf((block, value) => block.type === 'randonnee' || value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => TrailBlockFieldsDto)
  trail?: TrailBlockFieldsDto;

  @ValidateIf((block, value) => block.type === 'randonnee' || value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => TrailVisibilityDto)
  visibility?: TrailVisibilityDto;

  @ValidateIf((_block, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => TrailMapSettingsDto)
  mapSettings?: TrailMapSettingsDto;

  @ValidateIf((block, value) => block.type === 'localisation' || value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => LocationBlockDto)
  location?: LocationBlockDto;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MaxLength(16000)
  text?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MaxLength(2048)
  url?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsUUID()
  mediaId?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MaxLength(1000)
  alt?: string;

  @ValidateIf((_block, value) => value !== undefined)
  @IsBoolean()
  decorative?: boolean;

  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(4000, { each: true })
  items?: string[];
}

/** Bloc avec mise en forme enrichie : commun aux articles et à la page Association. */
export class ContentBlockDto extends BlockDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsObject() @ValidateNested() @Type(() => RichBlockDto)
  format?: RichBlockDto;
}

export class ArticleDto {
  @ValidateIf((_dto, value: unknown) => value !== undefined && value !== null)
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  editorialDate?: string | null;

  @ValidateIf((_dto, value) => value !== undefined)
  @IsUUID('4')
  draftId?: string;

  @ValidateIf((_dto, value) => value !== undefined)
  @Matches(/^[a-f0-9]{64}$/)
  expectedRevision?: string;

  @ValidateIf((_dto, value) => value !== undefined)
  @IsEnum(ArticleSignature)
  authorNameFormat?: ArticleSignature;

  @ValidateIf((_parent, value) => value != null)
  @IsObject()
  @ValidateNested()
  @Type(() => TrailDto)
  trail?: TrailDto | null;
  @IsString()
  @MaxLength(255)
  titre: string;

  @IsArray()
  @ArrayMaxSize(200)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => ContentBlockDto)
  blocks: ContentBlockDto[];

  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  categorieIds: string[];

  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  tagIds: string[];

  @ValidateIf((_object, value) => value !== null)
  @IsUUID()
  coverMediaId: string | null;
}

export const articleActions = [
  'publish',
  'schedule',
  'cancel-schedule',
  'unpublish',
  'discard-work',
  'trash',
  'restore-draft',
  'restore-published',
  'delete',
] as const;

export class ArticleActionDto {
  @ValidateIf((_dto, value) => value !== undefined)
  @Matches(/^[a-f0-9]{64}$/)
  expectedRevision?: string;

  @IsIn(articleActions)
  action: (typeof articleActions)[number];

  @ValidateIf(
    (body, value) => body.action === 'schedule' || value !== undefined,
  )
  @IsISO8601({ strict: true })
  at?: string;

  @ValidateIf((_body, value) => value !== undefined)
  @IsBoolean()
  confirmed?: boolean;
}

export class NamedDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  nom: string;
}

class CategoryVisualDto {
  @ValidateIf((_visual, value) => value !== undefined)
  @IsIn([
    'activity', 'baby', 'bike', 'book-open', 'calendar-days', 'camera', 'chef-hat',
    'circle-dot', 'clapperboard', 'compass', 'dices', 'drama', 'dumbbell', 'footprints',
    'hand-heart', 'heart', 'landmark', 'leaf', 'map-pin', 'mountain', 'music', 'palette',
    'party-popper', 'person-standing', 'plane', 'spade', 'tree-pine', 'trophy', 'users', 'utensils',
    'apple', 'audio-lines', 'clipboard-list', 'cloud-sun', 'flower-2', 'git-fork', 'letters',
    'paintbrush', 'scissors', 'target', 'tent', 'volleyball',
  ])
  icon?: string;

  @ValidateIf((_visual, value) => value !== undefined)
  @IsUUID()
  mediaId?: string;
}

export class ClassificationDto extends NamedDto {
  @ValidateIf((_dto, value) => value != null)
  @IsObject()
  @ValidateNested()
  @Type(() => CategoryVisualDto)
  visual?: CategoryVisualDto | null;

  @ValidateIf((_dto, value) => value != null)
  @IsUUID()
  defaultCoverMediaId?: string | null;

  @ValidateIf((_dto, value) => value !== undefined)
  @IsEnum(CategoryNavigationGroup)
  navigationGroup?: CategoryNavigationGroup;

  @ValidateIf((_dto, value) => value !== undefined)
  @Matches(/^[0-9a-f]{64}$/)
  expectedNavigationRevision?: string;
}

export class CategoryOrganizationDto {
  @Matches(/^[0-9a-f]{64}$/)
  expectedRevision: string;

  // La position correspond à l'index dans le tableau de chaque emplacement.
  @IsArray() @ArrayUnique() @IsUUID(undefined, { each: true })
  SECTIONS: string[];

  @IsArray() @ArrayUnique() @IsUUID(undefined, { each: true })
  ARCHIVES: string[];

  @IsArray() @ArrayUnique() @IsUUID(undefined, { each: true })
  INDEPENDENT: string[];
}

export class AdminArticlesQuery {
  @ValidateIf((_dto, value) => value !== undefined)
  @IsEnum(ArticleStatus)
  status?: ArticleStatus;

  @ValidateIf((_dto, value) => value !== undefined)
  @Transform(({ value }) => typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : value)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  page?: number;

  @ValidateIf((_dto, value) => value !== undefined)
  @Transform(({ value }) => typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : value)
  @IsIn([10, 20, 50, 100])
  limit?: number;

  @ValidateIf((_dto, value) => value !== undefined)
  @IsUUID()
  category?: string;

  @ValidateIf((_dto, value) => value !== undefined)
  @IsString()
  @MaxLength(255)
  @Matches(/^[^\p{Cc}]*$/u)
  q?: string;
}

export class MediaDto extends NamedDto {
  @IsString()
  @MaxLength(1000)
  alt: string;

  @Transform(({ value }) => value === 'true' ? true : value === 'false' ? false : value)
  @ValidateIf((_media, value) => value !== undefined)
  @IsBoolean()
  decorative?: boolean;
}

const civilDay = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const optional = (_dto: object, value: unknown) => value !== undefined;
const integerParam = ({ value }: { value: unknown }) => typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : value;

/**
 * Liste publique des articles (§24, §25) : mêmes paramètres que l'adresse de la page des actualités.
 * `cat` et `tag` restent des textes libres : un identifiant inconnu ou mal formé donne une liste vide,
 * comme l'ancienne recherche du navigateur, au lieu d'une erreur.
 */
export class PublicArticlesQuery {
  @ValidateIf(optional)
  @IsString()
  @MaxLength(255)
  @Matches(/^[^\p{Cc}]*$/u)
  q?: string;

  @ValidateIf(optional)
  @IsString()
  @MaxLength(10)
  annee?: string;

  @ValidateIf(optional)
  @Matches(civilDay)
  du?: string;

  @ValidateIf(optional)
  @Matches(civilDay)
  au?: string;

  @ValidateIf(optional)
  @IsString()
  @MaxLength(100)
  cat?: string;

  @ValidateIf(optional)
  @IsString()
  @MaxLength(100)
  tag?: string;

  @ValidateIf(optional)
  @IsIn(['date', 'titre', 'auteur'])
  tri?: 'date' | 'titre' | 'auteur';

  @ValidateIf(optional)
  @IsIn(['croissant', 'decroissant'])
  ordre?: 'croissant' | 'decroissant';

  @ValidateIf(optional)
  @Transform(integerParam)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  page?: number;

  @ValidateIf(optional)
  @Transform(integerParam)
  @IsInt()
  @Min(1)
  @Max(48)
  limit?: number;
}

export class MediaLibraryQuery {
  @ValidateIf((_dto, value) => value !== undefined)
  @IsUUID()
  category?: string;

  @ValidateIf((_dto, value) => value !== undefined)
  @IsUUID()
  tag?: string;

  @ValidateIf((_dto, value) => value !== undefined)
  @IsString()
  @MaxLength(255)
  q?: string;

  @ValidateIf((_dto, value) => value !== undefined)
  @IsIn(['IMAGE', 'GPX', 'PDF', 'DOCUMENT', 'VISUAL'])
  type?: 'IMAGE' | 'GPX' | 'PDF' | 'DOCUMENT' | 'VISUAL';

  @ValidateIf((_dto, value) => value !== undefined && value !== 'unfiled')
  @IsUUID()
  folder?: string;

  @ValidateIf((_dto, value) => value !== undefined)
  @IsIn(['name', 'date', 'size'])
  sort?: 'name' | 'date' | 'size';

  /** Média à exclure des résultats (sélection d'une image de remplacement). */
  @ValidateIf((_dto, value) => value !== undefined)
  @IsUUID()
  exclude?: string;

  @ValidateIf((_dto, value) => value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  page?: number;
}

export class MediaClassificationDto {
  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  categorieIds: string[];

  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  tagIds: string[];
}

export class MediaFolderDto extends NamedDto {
  @ValidateIf((_dto, value) => value !== undefined)
  @IsUUID()
  parentId?: string;
}

/** Aperçu du remplacement : image de remplacement facultative (conflits propres à la cible). */
export class MediaReplacementQuery {
  @ValidateIf((_dto, value) => value !== undefined)
  @IsUUID()
  target?: string;
}

/** Remplacement global confirmé par une image existante de la médiathèque. */
export class ReplaceWithMediaDto {
  @IsUUID()
  targetId: string;

  /** Nombre de références remplaçables présenté à l'administrateur dans l'aperçu. */
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  expectedReferences: number;

  @Equals(true)
  confirmed: true;
}

export class MoveMediaDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  ids: string[];

  @ValidateIf((_dto, value) => value !== null)
  @IsUUID()
  folderId: string | null;
}
