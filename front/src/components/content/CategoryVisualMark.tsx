import type { CategoryVisual } from '../../types'
import { imageSizes, responsiveImage } from '../../lib/assets'
import { publicMedia } from '../../lib/contentStore'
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
  const media = publicOnly ? publicMedia(visual.mediaId) : getMedia(visual.mediaId)
  // Pictogramme : toujours affiché fixe.
  return media ? <ContentImage {...responsiveImage(media, imageSizes.pictogramme)} alt="" animated={media.animated} paused className={`${size} shrink-0 rounded-md object-cover`} /> : null
}
