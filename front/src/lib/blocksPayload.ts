import type { Block } from '../types'

/** Blocs transmis à l'API, identiques pour un article et pour la page « L'association ». */
export function blocksPayload(blocks: Block[]) {
  return blocks.map(({ type, text, url, mediaId, alt, decorative, items, slides, pdf, document, trail, visibility, mapSettings, location, viewPdf, downloadPdf, format }: Block) => ({
    type, text: format?.richText ? undefined : text, url, mediaId, alt: decorative ? '' : alt, decorative,
    items: format?.richItems ? undefined : items?.filter(item => item.trim() !== ''),
    format,
    slides: slides?.map(slide => slide.decorative ? { ...slide, alt: '' } : slide), pdf, trail, visibility, mapSettings, location, viewPdf, downloadPdf,
    document: document && { title: document.title, description: document.description,
      items: document.items.map(({ mediaId, title, description }) => ({ mediaId, title, description })) },
  }))
}
