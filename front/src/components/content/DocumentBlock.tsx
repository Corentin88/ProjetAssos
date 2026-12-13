import { useId } from 'react'
import { Link, useLocation } from 'react-router-dom'
import type { DocumentBlockConfig } from '../../types'
import { useCurrentUser } from '../../lib/auth'
import { retourDepuis } from '../../lib/auth-return'
import { formatTaille } from '../../lib/format'
import { DocumentActions, DocumentIcon } from './DocumentActions'

/**
 * `titleTag` suit le niveau des autres titres de blocs (voir BlockView) : h2 directement sous le titre
 * de l'article ou de la page, h3 dans l'aperçu d'administration. Les classes fixent l'apparence, identique
 * quel que soit le niveau.
 */
export function DocumentBlock({ document, articleId, blockId, adminPreview, titleTag: Title = 'h2' }: {
  document: DocumentBlockConfig; articleId?: string; blockId: string; adminPreview?: boolean; titleTag?: 'h2' | 'h3'
}) {
  const user = useCurrentUser()
  const location = useLocation()
  const heading = useId()
  const allowed = user?.statut === 'actif' && (adminPreview ? user.role === 'administrateur' : Boolean(articleId))
  return <section aria-labelledby={heading} className="grid min-w-0 gap-3 rounded-xl border border-line bg-sand p-4">
    <Title id={heading} className="mt-0! text-xl text-forest">{document.title || 'Documents'}</Title>
    {document.description && <p className="whitespace-pre-line">{document.description}</p>}
    <ul className="grid gap-3 !list-none !p-0">
      {document.items.map(item => {
        const title = item.title || item.name
        const path = adminPreview ? `/admin/content/documents/${item.mediaId}`
          : `/articles/${articleId}/blocks/${blockId}/documents/${item.mediaId}`
        return <li key={item.mediaId} className="grid min-w-0 gap-1 border-t border-line pt-3">
          <div className="flex min-w-0 items-start gap-2">
            <DocumentIcon extension={item.extension} className="mt-1 size-4 shrink-0 text-forest" />
            <p className="min-w-0 font-bold [overflow-wrap:anywhere]">{title}</p>
          </div>
          <p className="text-sm text-mist">{item.extension.toUpperCase()} · {formatTaille(Math.max(1, Math.round(item.sizeBytes / 1024)))}</p>
          {item.description && <p className="whitespace-pre-line">{item.description}</p>}
          {allowed && <DocumentActions path={path} title={title} extension={item.extension} blocked={item.blocked} />}
        </li>
      })}
    </ul>
    {!allowed && document.items.length > 0 && <p className="text-sm text-mist">
      Contenu réservé aux membres dont le compte est actif. {!user && <Link className="font-bold text-forest underline"
        to="/connexion" state={retourDepuis(location, `bloc-${blockId}`)}>Se connecter</Link>}
    </p>}
  </section>
}
