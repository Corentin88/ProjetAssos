import type { ReactNode } from 'react'
import { useState } from 'react'
import { loadContent } from '../../lib/content'
import { contentStatus, useDb } from '../../lib/contentStore'
import { siteContentPath, usePublicResources } from '../../lib/publicContent'
import { Alert } from '../ui/feedback'
import { Button } from '../ui/form'

/**
 * Attente du contenu. Pendant le chargement, la zone réserve la hauteur de la fenêtre : le pied
 * de page reste hors de l’écran au lieu d’apparaître puis d’être repoussé (décalage de mise en page).
 */
export function ContentLoading({ label = 'Chargement des contenus…', reserve = true }: { label?: string; reserve?: boolean }) {
  return <div className={`mx-auto max-w-4xl px-4 py-10 ${reserve ? 'min-h-svh' : ''}`}><p role="status">{label}</p></div>
}

export function ContentUnavailable({ retry }: { retry: () => void }) {
  return (
    <div className="mx-auto max-w-4xl px-4 py-10">
      <Alert kind="erreur" title="Contenus indisponibles">
        <Button variant="secondaire" onClick={retry}>Réessayer</Button>
      </Alert>
    </div>
  )
}

/**
 * Public : attend les données communes et les ressources de la page, demandées en parallèle, avant
 * le premier affichage. Une fois la page affichée, un changement de ressource (recherche, page) ne la
 * masque plus : la page conserve ses résultats précédents pendant le chargement.
 */
export function ContentGate({ children, admin = false, resources = [], optional = [] }: {
  children: ReactNode; admin?: boolean; resources?: string[]
  /** Ressources attendues avant l'affichage (pas de décalage à leur arrivée), sans bloquer la page en cas d'échec. */
  optional?: string[]
}) {
  if (admin) return <AdminContentGate>{children}</AdminContentGate>
  return <PublicContentGate resources={resources} optional={optional}>{children}</PublicContentGate>
}

function PublicContentGate({ children, resources, optional }: { children: ReactNode; resources: string[]; optional: string[] }) {
  const [shown, setShown] = useState(false)
  const { ready, failed, retry } = usePublicResources(shown ? [siteContentPath] : [siteContentPath, ...resources], shown ? [] : optional)
  if (ready && !shown) setShown(true)
  if (shown || ready) return <>{children}</>
  return failed ? <ContentUnavailable retry={retry} /> : <ContentLoading />
}

function AdminContentGate({ children }: { children: ReactNode }) {
  useDb()
  const status = contentStatus.admin
  if (status === 'ready') return <>{children}</>
  return status === 'loading' ? <ContentLoading reserve={false} /> : <ContentUnavailable retry={() => void loadContent('admin')} />
}
