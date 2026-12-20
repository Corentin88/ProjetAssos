import { useId, useState } from 'react'
import { Link } from 'react-router-dom'
import type { LibraryDetails, MediaArticleUsage } from '../../types'
import { Badge } from '../ui/feedback'
import type { BadgeVariant } from '../ui/feedback'
import { Button } from '../ui/form'

/** Nombre d'articles affichés avant le dépliage de la liste. */
export const initialUsageCount = 5

const statusLabels: Record<MediaArticleUsage['statut'], { label: string; variant: BadgeVariant }> = {
  publie: { label: 'Publié', variant: 'vert' },
  programme: { label: 'Programmé', variant: 'bleu-vert' },
  brouillon: { label: 'Brouillon', variant: 'gris' },
  corbeille: { label: 'Corbeille', variant: 'gris' },
}

/** Explication des références qui ne se modifient pas directement depuis l'éditeur. */
function usageNote(article: MediaArticleUsage) {
  if (article.statut === 'corbeille') return 'Contenu conservé dans la corbeille, non modifiable : restaurez l’article pour le modifier.'
  if (article.brouillonEnCours && !article.versions.includes('travail'))
    return 'Présent uniquement dans la version en ligne : il disparaîtra à la publication du brouillon en cours.'
  return ''
}

export function mediaIsUsed(usage: LibraryDetails['usage']) {
  return Boolean(usage.articles.length || usage.avatars || usage.association || usage.homeBanner || usage.defaultArticleCover
    || usage.trails || usage.categoryVisuals?.length || usage.categoryDefaultCovers?.length)
}

/**
 * Utilisations d'un média : liste des articles (cinq d'abord, puis toutes sur demande), chacun avec un lien
 * vers son éditeur construit à partir de son identifiant, puis les autres contenus avec leur écran d'administration.
 */
export function MediaUsage({ usage }: { usage: LibraryDetails['usage'] }) {
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  const total = usage.articles.length
  const visible = expanded ? usage.articles : usage.articles.slice(0, initialUsageCount)
  const others = [
    usage.association && { label: 'Page L’association', to: '/admin/association' },
    usage.homeBanner && { label: 'Bannière de la page d’accueil', to: '/admin/accueil' },
    usage.defaultArticleCover && { label: 'Image par défaut des articles', to: '/admin/accueil' },
    !!usage.categoryVisuals?.length && { label: `Visuel de catégorie : ${usage.categoryVisuals.join(', ')}`, to: '/admin/categories' },
    !!usage.categoryDefaultCovers?.length && { label: `Couverture de catégorie : ${usage.categoryDefaultCovers.join(', ')}`, to: '/admin/categories' },
    usage.trails > 0 && { label: `${usage.trails} référence${usage.trails > 1 ? 's' : ''} de randonnée` },
    // Avatars : données personnelles des comptes, jamais modifiées depuis la médiathèque.
    usage.avatars > 0 && { label: `${usage.avatars} avatar${usage.avatars > 1 ? 's' : ''} de compte (non modifiable depuis la médiathèque)` },
  ].filter((entry): entry is { label: string; to?: string } => Boolean(entry))

  if (!mediaIsUsed(usage)) return <p className="mt-3 text-sm">Aucune référence détectée</p>

  return <div className="mt-4 grid min-w-0 gap-4">
    {total > 0 && <section aria-labelledby={`${id}-articles`} className="min-w-0">
      <h4 id={`${id}-articles`} className="font-bold">Articles utilisant ce média ({total})</h4>
      <ul id={`${id}-list`} className="mt-2 grid gap-2">
        {visible.map(article => {
          const status = statusLabels[article.statut]
          const note = usageNote(article)
          return <li key={article.id} className="min-w-0 rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Link to={`/admin/articles/${encodeURIComponent(article.id)}`}
                className="min-h-11 content-center font-bold text-forest underline underline-offset-2 [overflow-wrap:anywhere]">
                {article.titre.trim() || 'Article sans titre'}<span className="sr-only"> : ouvrir l’éditeur</span>
              </Link>
              <Badge variant={status.variant}>{status.label}</Badge>
            </div>
            {note && <p className="mt-1 text-sm text-mist">{note}</p>}
          </li>
        })}
      </ul>
      {total > initialUsageCount && <Button variant="secondaire" size="petit" className="mt-2" aria-controls={`${id}-list`}
        aria-expanded={expanded} onClick={() => setExpanded(open => !open)}>
        {expanded ? 'Réduire la liste' : `Voir toutes les utilisations (${total})`}
      </Button>}
    </section>}
    {others.length > 0 && <section aria-labelledby={`${id}-others`} className="min-w-0">
      <h4 id={`${id}-others`} className="font-bold">Autres utilisations</h4>
      <ul className="mt-2 grid gap-1">
        {others.map(entry => <li key={entry.label} className="[overflow-wrap:anywhere]">
          {entry.to ? <Link to={entry.to} className="inline-block min-h-11 content-center text-forest underline underline-offset-2">{entry.label}</Link>
            : entry.label}
        </li>)}
      </ul>
    </section>}
  </div>
}
