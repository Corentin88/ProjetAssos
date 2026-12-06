import type { CategoryVisual } from '../../types'
import { mediaUrl } from '../../lib/assets'
import { publicContent } from '../../lib/contentStore'
import { getMedia } from '../../lib/selectors'
import { ContentImage } from './ContentImage'
import { categoryIcons } from './categoryIcons'

export function CategoryVisualMark({ visual, size = 'h-5 w-5', publicOnly = false }: {
  visual?: CategoryVisual | null
  size?: string
  publicOnly?: boolean
}) {
  if (!visual) return null
  const Icon = categoryIcons.find(item => item.id === visual.icon)?.Icon
  if (Icon) return <Icon aria-hidden="true" className={`${size} shrink-0`} />
  const media = publicOnly ? publicContent.medias.find(item => item.id === visual.mediaId) : getMedia(visual.mediaId)
  // Pictogramme : toujours affiché fixe.
  return media ? <ContentImage src={mediaUrl(media.file)} alt="" animated={media.animated} paused className={`${size} shrink-0 rounded-md object-cover`} /> : null
}
