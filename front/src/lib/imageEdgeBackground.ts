const samplesPerEdge = 16
const colorTolerance = 16

/** Une bordure opaque et homogène peut se prolonger dans les marges du cadre. */
export function imageEdgeBackground(image: HTMLImageElement): string | undefined {
  const { naturalWidth: width, naturalHeight: height } = image
  if (!width || !height) return

  const sample = document.createElement('canvas')
  sample.width = samplesPerEdge
  sample.height = samplesPerEdge
  const context = sample.getContext('2d')
  if (!context) return

  const size = samplesPerEdge
  context.drawImage(image, 1, 1, size - 2, size - 2)

  // Dessiner la source entière à travers un clip d'un pixel garde le vrai bord,
  // même lorsque les dimensions intrinsèques sont corrigées par srcset.
  const strips = [
    { x: 0, y: 0, w: size, h: 1, left: 0, top: 0, scaledWidth: size, scaledHeight: height },
    { x: 0, y: size - 1, w: size, h: 1, left: 0, top: size - height, scaledWidth: size, scaledHeight: height },
    { x: 0, y: 1, w: 1, h: size - 2, left: 0, top: 0, scaledWidth: width, scaledHeight: size },
    { x: size - 1, y: 1, w: 1, h: size - 2, left: size - width, top: 0, scaledWidth: width, scaledHeight: size },
  ]
  for (const { x, y, w, h, left, top, scaledWidth, scaledHeight } of strips) {
    context.save()
    context.beginPath()
    context.rect(x, y, w, h)
    context.clip()
    context.drawImage(image, left, top, scaledWidth, scaledHeight)
    context.restore()
  }

  let pixels: Uint8ClampedArray
  try {
    pixels = context.getImageData(0, 0, sample.width, sample.height).data
  } catch {
    // Une image externe peut rester affichable même si le navigateur interdit l'accès à ses pixels.
    return
  }

  const colors: number[][] = []
  for (let y = 0; y < sample.height; y++) {
    for (let x = 0; x < sample.width; x++) {
      const i = (y * sample.width + x) * 4
      if (pixels[i + 3] < 250) return
      if (x === 0 || x === sample.width - 1 || y === 0 || y === sample.height - 1)
        colors.push([pixels[i], pixels[i + 1], pixels[i + 2]])
    }
  }
  const center = [0, 1, 2].map(channel =>
    colors.map(color => color[channel]).sort((a, b) => a - b)[Math.floor(colors.length / 2)])
  const matching = colors.filter(color => color.every((value, channel) =>
    Math.abs(value - center[channel]) <= colorTolerance))
  if (matching.length < colors.length * 0.85) return

  return `rgb(${center.join(', ')})`
}
