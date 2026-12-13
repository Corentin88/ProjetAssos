import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { OutputBundle } from 'rollup'
import type { Plugin } from 'vite'

const cacheable = /^assets\/[\w.-]+-[\w-]{8}\.(?:js|css|woff2|svg|png|webp)$/
// Modules d'entrée de l'administration : eux et leurs dépendances propres ne servent qu'aux administrateurs.
const administration = /\/src\/(?:pages\/admin\/|components\/layout\/AdminLayout\.tsx$)/

/**
 * Répartit les fichiers du build entre le précache public et le groupe d'administration.
 * Administration : ce que seuls les modules d'administration atteignent (pages, éditeurs, médiathèque),
 * mis en cache par le service worker uniquement pour les administrateurs. Public : tout le reste, y compris
 * les fichiers chargés par listes de préchargement (CSS de Leaflet). Les polices .woff ne sont jamais
 * précachées : tous les navigateurs pris en charge utilisent la variante .woff2 déclarée en premier par @font-face.
 */
export function precacheGroups(bundle: OutputBundle) {
  const isAdministration = (fileName: string) => {
    const file = bundle[fileName]
    return file?.type === 'chunk' && file.moduleIds.some(id => administration.test(id.replaceAll('\\', '/')))
  }
  const reach = (roots: string[], crossAdministration: boolean) => {
    const reached = new Set<string>()
    const visit = (fileName: string) => {
      const file = bundle[fileName]
      if (!file || reached.has(fileName)) return
      reached.add(fileName)
      if (file.type !== 'chunk') return
      for (const asset of [...file.viteMetadata?.importedCss ?? [], ...file.viteMetadata?.importedAssets ?? []]) visit(asset)
      for (const imported of file.imports) visit(imported)
      for (const imported of file.dynamicImports) if (crossAdministration || !isAdministration(imported)) visit(imported)
    }
    roots.forEach(visit)
    return reached
  }
  const chunks = Object.values(bundle).filter(file => file.type === 'chunk')
  const publicFiles = reach(chunks.filter(file => file.isEntry).map(file => file.fileName), false)
  const adminFiles = reach(chunks.filter(file => isAdministration(file.fileName)).map(file => file.fileName), true)
  const files = Object.keys(bundle).filter(path => cacheable.test(path)).sort()
  const admin = files.filter(path => adminFiles.has(path) && !publicFiles.has(path))
  return { assets: files.filter(path => !admin.includes(path)), admin }
}

export function buildPwa(): Plugin {
  let base = '/'
  return {
    name: 'projetassos-pwa',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      base = config.base
    },
    async generateBundle(_, bundle) {
      const read = (file: string) => readFile(new URL(file, import.meta.url), 'utf8')
      const [worker, offline, retry, logo, html, manifest] = await Promise.all([
        read('service-worker.js'), read('offline.html'), read('../public/pwa/retry.js'),
        readFile(new URL('../public/pwa/capsc-logo.webp', import.meta.url)),
        read('../index.html'), read('../public/manifest.webmanifest'),
      ])
      const { assets, admin } = precacheGroups(bundle)
      const version = createHash('sha256')
        .update(JSON.stringify([base, assets, admin, worker, offline, retry, html, manifest]))
        .update(logo)
        .digest('hex').slice(0, 20)
      this.emitFile({ type: 'asset', fileName: 'pwa/offline.html', source: offline.replaceAll('__PWA_BASE__', base) })
      this.emitFile({
        type: 'asset', fileName: 'service-worker.js',
        source: worker.replace('__PWA_CONFIG__', JSON.stringify({ version, assets, admin })),
      })
    },
  }
}
