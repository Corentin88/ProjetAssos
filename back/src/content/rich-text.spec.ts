import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { ArticleDto } from './content.dto.js';
import { articleFormatting, richTextProjection } from './rich-text.js';

function payload(type: string, format: unknown) {
  return plainToInstance(ArticleDto, { titre: 'Archives', blocks: [{ type, format }], coverMediaId: null,
    categorieIds: [], tagIds: [] });
}

const validate = (dto: ArticleDto) => validateSync(dto, { whitelist: true, forbidNonWhitelisted: true, forbidUnknownValues: true });

describe('Mise en forme des articles', () => {
  it('valide, normalise et dérive le texte et les éléments de liste', () => {
    const dto = payload('paragraphe', { alignment: 'center', richText: [
      { text: 'Archives ', marks: ['bold', 'italic', 'underline', 'strike', 'sup'], color: 'forest', href: ' /actualites ' },
      { text: 'CAPSC', marks: ['sub'], color: 'ochre' },
    ] });
    expect(validate(dto)).toEqual([]);
    const format = articleFormatting(dto.blocks[0].format!, 'paragraphe', 0);
    expect(format.richText?.[0].href).toBe('/actualites');
    expect(richTextProjection(format)).toEqual({ text: 'Archives CAPSC' });
    const list = payload('liste', { ordered: true, start: 4, alignment: 'justify', richItems: [
      { segments: [{ text: 'Entrée', color: 'brick' }] },
    ] });
    expect(validate(list)).toEqual([]);
    expect(richTextProjection(articleFormatting(list.blocks[0].format!, 'liste', 0))).toEqual({ items: ['Entrée'] });
    expect(validate(payload('paragraphe', undefined))).toEqual([]);
  });

  it.each([
    null, [], { richText: ['texte'] }, { richText: [[{ text: 'x' }]] }, { richText: [{ text: 1 }] },
    { html: '<img src=x onerror=alert(1)>' },
    { richText: [{ text: 'x', onclick: 'alert(1)' }] },
    { richText: [{ text: 'x', marks: ['blink'] }] },
    { richText: [{ text: 'x', marks: ['bold', 'bold'] }] },
    { richText: [{ text: 'x', color: 'url(javascript:1)' }] },
    { richText: [{ text: 'x', color: '#ffeb00' }] },
    { richText: [{ text: 'x', color: 'red' }] },
    { alignment: 'inherit' }, { ordered: 'true' }, { start: 0 }, { start: 1.5 },
    { richItems: [{ segments: [], extra: 'x' }] },
    { richText: Array.from({ length: 257 }, () => ({ text: 'x' })) },
  ])('refuse la structure %j au niveau du DTO', format => {
    expect(validate(payload('paragraphe', format))).not.toEqual([]);
  });

  it('valide et préserve les quatorze couleurs de la palette', () => {
    const colors = [
      'forest', 'brick', 'ochre', 'blue', 'navy', 'turquoise', 'orange', 'yellow', 'purple', 'pink', 'brown', 'gray',
      'neutral', 'neutral-muted',
    ];
    const richText = colors.map(color => ({ text: color, color }));
    const dto = payload('paragraphe', { richText });
    expect(validate(dto)).toEqual([]);
    expect(articleFormatting(dto.blocks[0].format!, 'paragraphe', 0)).toEqual({ richText });
  });

  it.each(['javascript:alert(1)', 'data:text/html,test', 'file:///test', '//example.org/x',
    '/\\example.org/x', 'https://nom@example.org/', 'java\nscript:alert(1)', ' '])('refuse le lien %j', href => {
    expect(() => articleFormatting({ richText: [{ text: 'Lien', href }] }, 'paragraphe', 0)).toThrow('adresse de lien');
  });

  it('refuse les combinaisons incompatibles et le texte cumulé trop grand', () => {
    expect(() => articleFormatting({ richText: [{ text: 'x', marks: ['sup', 'sub'] }] }, 'titre', 0)).toThrow('exposant ou un indice');
    expect(() => articleFormatting({ alignment: 'left' }, 'image', 0)).toThrow('incompatibles');
    expect(() => articleFormatting({ start: 2, ordered: false }, 'liste', 0)).toThrow('incompatibles');
    expect(() => articleFormatting({ richText: [{ text: 'x'.repeat(16000) }, { text: 'y' }] }, 'paragraphe', 0)).toThrow('taille autorisée');
    expect(() => articleFormatting({ richItems: [{ segments: [{ text: 'x'.repeat(4001) }] }] }, 'liste', 0)).toThrow('taille autorisée');
  });
});
