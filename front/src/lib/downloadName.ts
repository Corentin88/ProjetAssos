/** Nom de fichier d'un en-tête Content-Disposition : forme UTF-8 (filename*) en priorité, sinon repli ASCII. */
export function attachmentName(header: string | null) {
  const encoded = header?.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  if (encoded) {
    try { return decodeURIComponent(encoded) } catch { /* forme encodée invalide : repli ASCII ci-dessous */ }
  }
  return header?.match(/filename="([^"]*)"/i)?.[1] || undefined
}
