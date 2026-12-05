import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty,
  IsObject, IsString, Max, MaxLength, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import { ContentInputError } from './content-input.error.js';

const marks = ['bold', 'italic', 'underline', 'strike', 'sup', 'sub'] as const;
const colors = [
  'forest', 'brick', 'ochre', 'blue', 'navy', 'turquoise', 'orange', 'yellow', 'purple', 'pink', 'brown', 'gray',
  'neutral', 'neutral-muted',
] as const;
const alignments = ['left', 'center', 'right', 'justify'] as const;

export class RichSegmentDto {
  @IsString() @IsNotEmpty() @MaxLength(16000)
  text: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsArray() @ArrayMaxSize(marks.length) @ArrayUnique() @IsIn(marks, { each: true })
  marks?: (typeof marks)[number][];

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(colors)
  color?: (typeof colors)[number];

  @ValidateIf((_, value) => value !== undefined)
  @IsString() @IsNotEmpty() @MaxLength(2048)
  href?: string;
}

class RichListItemDto {
  @IsArray() @ArrayMaxSize(256) @IsObject({ each: true })
  @ValidateNested({ each: true }) @Type(() => RichSegmentDto)
  segments: RichSegmentDto[];
}

export class RichBlockDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsArray() @ArrayMaxSize(256) @IsObject({ each: true })
  @ValidateNested({ each: true }) @Type(() => RichSegmentDto)
  richText?: RichSegmentDto[];

  @ValidateIf((_, value) => value !== undefined)
  @IsArray() @ArrayMaxSize(100) @IsObject({ each: true })
  @ValidateNested({ each: true }) @Type(() => RichListItemDto)
  richItems?: RichListItemDto[];

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(alignments)
  alignment?: (typeof alignments)[number];

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  ordered?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsInt() @Min(1) @Max(1000000)
  start?: number;
}

export function isContentLink(url: string) {
  if (url.includes('\\') || Array.from(url).some(character => character < ' ' || character === '\u007f')) return false;
  if (/^\/(?!\/)/.test(url)) return true;
  const parsed = URL.parse(url);
  return Boolean(parsed && !parsed.username && !parsed.password &&
    ['http:', 'https:', 'mailto:', 'tel:'].includes(parsed.protocol));
}

function plainText(segments: RichSegmentDto[]) {
  return segments.map(segment => segment.text).join('');
}

export function richTextProjection(data: RichBlockDto) {
  return {
    ...(data.richText && { text: plainText(data.richText) }),
    ...(data.richItems && { items: data.richItems.map(item => plainText(item.segments)) }),
  };
}

export function articleFormatting(block: RichBlockDto, type: string, position: number) {
  const { richText, richItems, alignment, ordered, start } = block;
  const textBlock = ['titre', 'sous-titre', 'paragraphe', 'citation'].includes(type);
  const list = type === 'liste';
  const error = (message: string) => new ContentInputError(`Bloc ${position + 1} : ${message}`);
  if ((!textBlock && richText !== undefined) || (!list && [richItems, ordered, start].some(value => value !== undefined))
    || (!textBlock && !list && alignment !== undefined) || (start !== undefined && ordered !== true)) {
    throw error('Options de mise en forme incompatibles avec ce bloc.');
  }
  const segments = richText ?? richItems?.flatMap(item => item.segments) ?? [];
  if (segments.length > 1024 || (richText && Array.from(plainText(richText)).length > 16000) ||
      richItems?.some(item => Array.from(plainText(item.segments)).length > 4000)) {
    throw error('Le texte mis en forme dépasse la taille autorisée.');
  }
  const normalize = ({ text, marks, color, href }: RichSegmentDto) => {
    const url = href?.trim();
    if (href !== undefined && (!url || !isContentLink(url))) throw error('Saisissez une adresse de lien valide.');
    if (marks?.includes('sup') && marks.includes('sub')) throw error('Choisissez un exposant ou un indice.');
    return { text, ...(marks?.length && { marks }), ...(color && { color }), ...(url && { href: url }) };
  };
  return {
    ...(richText && { richText: richText.map(normalize) }),
    ...(richItems && { richItems: richItems.map(item => ({ segments: item.segments.map(normalize) })) }),
    ...(alignment && { alignment }),
    ...(ordered !== undefined && { ordered }),
    ...(start !== undefined && { start }),
  };
}
