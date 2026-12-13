/**
 * Formats et limites des images importées. Reprise des règles du serveur (back/src/image-input.ts),
 * qui fait foi : ces contrôles évitent seulement d'envoyer un fichier certainement refusé.
 * Le format réel est vérifié par le serveur à partir du contenu, jamais de l'extension.
 */
export const imageAccept = 'image/jpeg,image/png,image/webp,image/avif,image/gif,.jpg,.jpeg,.png,.webp,.avif,.gif'
export const imageMaxMiB = { library: 20, avatar: 10 } as const
// Réception et conversion d'une grande animation : jusqu'à une minute côté serveur.
export const imageTransferTimeoutMs = 2 * 60_000

const imageExtension = /\.(?:jpe?g|png|webp|avif|gif)$/i
const heicExtension = /\.(?:heic|heif)$/i

export const heicMessage = 'Ce format d’image n’est pas pris en charge. Convertissez votre photographie en JPEG ou PNG avant de l’importer.'

export function isImageFile(file: File) {
  return imageExtension.test(file.name) || imageAccept.split(',').includes(file.type)
}

export function isHeicFile(file: File) {
  return heicExtension.test(file.name) || /^image\/hei[cf](?:-sequence)?$/.test(file.type)
}

/** Motif de refus d'une image avant envoi, ou `undefined` si elle peut être envoyée. */
export function imageFileError(file: File, maxMiB: number) {
  if (isHeicFile(file)) return heicMessage
  if (!isImageFile(file)) return 'Format non autorisé. Importez une image JPEG, PNG, WebP, AVIF ou GIF.'
  if (file.size === 0) return 'Ce fichier est vide.'
  if (file.size > maxMiB * 1024 * 1024) return `Ce fichier dépasse ${maxMiB} Mio.`
  return undefined
}
