import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Plugin } from 'vite'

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
      const [worker, offline, retry, icon, html, manifest] = await Promise.all([
        read('service-worker.js'), read('offline.html'), read('../public/pwa/retry.js'),
        read('../public/favicon.svg'), read('../index.html'), read('../public/manifest.webmanifest'),
      ])
      const assets = Object.keys(bundle)
        .filter(path => /^assets\/[\w.-]+-[\w-]{8}\.(?:js|css|woff2?|svg|png|webp)$/.test(path)).sort()
      const version = createHash('sha256')
        .update(JSON.stringify([base, assets, worker, offline, retry, icon, html, manifest]))
        .digest('hex').slice(0, 20)
      this.emitFile({ type: 'asset', fileName: 'pwa/offline.html', source: offline.replaceAll('__PWA_BASE__', base) })
      this.emitFile({
        type: 'asset', fileName: 'service-worker.js',
        source: worker.replace('__PWA_CONFIG__', JSON.stringify({ version, assets })),
      })
    },
  }
}
