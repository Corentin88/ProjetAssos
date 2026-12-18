import { PausableContentImage } from './ContentImage'
import type { Block } from '../../types'
import { Link } from 'react-router-dom'
import { getMedia } from '../../lib/selectors'
import { imageSizes, responsiveImage } from '../../lib/assets'
import { TrailDetails } from './TrailDetails'
import { DocumentBlock } from './DocumentBlock'
import { LocationDetails } from './LocationMap'
import { BlockCarousel } from './BlockCarousel'
import { PdfActions } from './PdfActions'
import { PdfReader } from './PdfReader'
import { YouTubeVideo } from './YouTubeVideo'
import { estLienAutorise, estLienInterne, youtubeId } from '../../lib/contentLinks'
import { RichText } from './RichText'
import { defaultRichColor, plainRichText } from '../../lib/richText'


/**
 * Rendu public d'une liste de blocs (§18).
 * `contentPath` désigne le contenu propriétaire des blocs dans l'API (`/articles/<id>` ou `/association`) :
 * les PDF, documents et GPX d'un bloc sont servis sous `<contentPath>/blocks/<id du bloc>/…`.
 */
export function BlockRenderer({ blocks, contentPath }: { blocks: Block[]; contentPath?: string }) {
  return (
    <div className="block-content [overflow-wrap:anywhere]">
      {blocks.map((b) => (
        contentPath && ['randonnee', 'document', 'pdf', 'carrousel'].includes(b.type) ? (
          <div key={b.id} id={`bloc-${b.id}`} tabIndex={-1} className="scroll-mt-24">
            <BlockView block={b} contentPath={contentPath} sousPage />
          </div>
        ) : <BlockView key={b.id} block={b} contentPath={contentPath} sousPage />
      ))}
    </div>
  )
}

export function BlockView({ block, sousPage = false, contentPath, adminPreview = false }: { block: Block; sousPage?: boolean; contentPath?: string; adminPreview?: boolean }) {
  const Titre = sousPage ? 'h2' : 'h3'
  const SousTitre = sousPage ? 'h3' : 'h4'
  const pdfPath = contentPath ? `${contentPath}/blocks/${block.id}/pdf` : undefined
  const format = block.format
  const textAttributes = {
    'data-rich-align': format?.alignment,
    'data-rich-color': contentPath || adminPreview ? defaultRichColor : undefined,
  }
  const richText = <RichText segments={format?.richText} fallback={block.text} />
  const retours = format?.richText ? 'whitespace-pre-line' : ''
  switch (block.type) {
    case 'document':
      return block.document ? <DocumentBlock document={block.document} contentPath={contentPath} blockId={block.id} adminPreview={adminPreview} titleTag={Titre} /> : null
    case 'randonnee':
      return block.trail ? <TrailDetails trail={block.trail} mapPreview={block.mapPreview} visibility={block.visibility}
        mapSettings={block.mapSettings} mediaId={block.mediaId} gpxAvailable={block.gpxAvailable}
        elevationSource={block.elevationSource}
        contentPath={contentPath} blockId={block.id} /> : null
    case 'localisation':
      return block.location ? <LocationDetails location={block.location} /> : null
    case 'titre':
      return <Titre {...textAttributes} className={`mt-8 text-forest first:mt-0 ${retours}`}>{richText}</Titre>
    case 'sous-titre':
      return <SousTitre {...textAttributes} className={`text-forest ${retours}`}>{richText}</SousTitre>
    case 'paragraphe':
      return <p {...textAttributes} className="whitespace-pre-line text-base leading-relaxed sm:text-lg">{richText}</p>
    case 'carrousel':
      return <BlockCarousel slides={block.slides ?? []} pdfPath={pdfPath} secure={adminPreview} />
    case 'pdf': {
      if (!pdfPath || !block.pdf || (!block.pdf.display && !block.pdf.download)) return null
      const title = block.text || 'Document PDF'
      return <section className="grid min-w-0 gap-3 rounded-xl border border-line bg-sand p-4">
        <Titre className="text-xl text-forest">{title}</Titre>
        {block.pdf.description && <p className="whitespace-pre-line text-mist">{block.pdf.description}</p>}
        {block.pdf.display && block.pdf.presentation === 'integrated' && <PdfReader key={pdfPath} title={title} path={pdfPath} secure={adminPreview} />}
        <PdfActions title={title} viewPath={block.pdf.display ? `${pdfPath}/view` : undefined}
          downloadPath={block.pdf.download ? `${pdfPath}/download` : undefined} secure={adminPreview} />
      </section>
    }
    case 'image': {
      const media = block.mediaId ? getMedia(block.mediaId) : undefined
      if (!media) return null
      // Les anciens blocs affichaient leur texte alternatif comme légende.
      const alt = block.decorative ? '' : (block.alt || media.alt)
      const caption = block.text ?? alt
      // Dimensions connues : la largeur déclarée (bornée à la colonne) et le ratio réservent la place
      // de l'image avant son chargement ; sinon, la largeur naturelle de l'image (w-auto).
      const sized = Boolean(media.largeur && media.hauteur)
      const image = <PausableContentImage
            {...responsiveImage(media, imageSizes.article)}
            animated={media.animated}
            alt={alt}
            width={media.largeur || undefined}
            height={media.hauteur || undefined}
            className={`mx-auto h-auto max-h-[36rem] max-w-full object-contain ${sized ? '' : 'w-auto'}`}
            loading="lazy"
          />
      const viewPath = pdfPath && media.fromPdf && block.viewPdf ? `${pdfPath}/view` : undefined
      const downloadPath = pdfPath && media.fromPdf && block.downloadPdf ? `${pdfPath}/download` : undefined
      return (
        <figure className="flex flex-col overflow-hidden rounded-2xl border border-line">
          {viewPath ? <PdfActions title={media.nom} viewPath={viewPath} downloadPath={downloadPath} secure={adminPreview}
            preview={image} /> : image}
          {!viewPath && downloadPath && <PdfActions title={media.nom} downloadPath={downloadPath} secure={adminPreview} />}
          {caption ? (
            <figcaption className="bg-sand px-4 py-2 text-[0.9375rem] text-mist">
              {caption}
            </figcaption>
          ) : null}
        </figure>
      )
    }
    case 'video': {
      const id = youtubeId(block.url)
      return (
        <figure className="overflow-hidden rounded-2xl border border-line bg-bark">
          {id ? (
            <YouTubeVideo id={id} title={block.text || `Vidéo YouTube (${id})`} />
          ) : (
            <div className="p-6 text-white">
              <p className="font-bold">Vidéo YouTube</p>
              <p className="mt-1 text-white/80">
                L'adresse saisie n'a pas pu être reconnue comme une adresse YouTube valide.
              </p>
            </div>
          )}
          {id ? (
            <figcaption className="bg-white px-4 text-sm">
              <a href={`https://www.youtube.com/watch?v=${id}`} className="inline-flex min-h-11 items-center font-bold text-forest underline underline-offset-4">
                Voir sur YouTube
              </a>
            </figcaption>
          ) : null}
        </figure>
      )
    }
    case 'liste': {
      const List = format?.ordered ? 'ol' : 'ul'
      const items = format?.richItems?.map(({ segments }) => ({ segments, text: plainRichText(segments) }))
        ?? (block.items ?? []).map(text => ({ segments: undefined, text }))
      return (
        <List {...textAttributes} start={format?.ordered ? format.start : undefined}
          className={`text-base leading-relaxed marker:text-forest sm:text-lg ${format?.richItems ? 'whitespace-pre-line' : ''} ${format?.ordered ? 'list-decimal ps-7' : ''}`}>
          {items.filter(item => item.text.trim() !== '').map(({ segments, text }, i) => (
            <li key={i}><RichText segments={segments} fallback={text} /></li>
          ))}
        </List>
      )
    }
    case 'lien': {
      const url = block.url?.trim() ?? ''
      const libelle = block.text || url
      const classe = 'inline-flex min-h-11 items-center rounded-lg font-bold text-forest underline underline-offset-4 hover:bg-leaf-pale'
      // Les routes internes restent compatibles avec HashRouter. Les liens édités autorisent seulement les protocoles usuels.
      if (estLienInterne(url)) {
        return <p><Link to={url} className={classe}>{libelle}</Link></p>
      }
      if (!estLienAutorise(url)) {
        return libelle ? <p>{libelle}</p> : null
      }
      return (
        <p>
          <a href={url} className={classe}>{libelle}</a>
        </p>
      )
    }
    case 'citation':
      return <blockquote {...textAttributes} className={`text-base leading-relaxed sm:text-lg ${retours}`}>{richText}</blockquote>
    default:
      return null
  }
}
