import { Component } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import { CircleAlert } from 'lucide-react'
import { Button } from '../components/ui/form'
import { useCurrentUser } from '../lib/auth'
import { readRecovery, usePendingRecovery } from '../lib/editor-recovery'
import { confirmReload, isModuleLoadError, mayReload } from '../lib/pwa-update'

/**
 * Module de page introuvable (fenêtre restée sur un build précédent après une mise à jour du site) :
 * réessayer ne peut pas réussir, seul un rechargement charge la version publiée. Il n'est jamais automatique
 * et suit la règle de la mise à jour proposée : refusé tant que l'éditeur conserve des modifications non
 * enregistrées dans cet onglet, qu'on peut reprendre en revenant à la page précédente.
 */
function ModuleIndisponible({ reprendre }: { reprendre: () => void }) {
  const user = useCurrentUser()
  const draft = usePendingRecovery(user?.id)
  return (
    <div className="mx-auto flex min-h-screen max-w-3xl flex-col items-center justify-center gap-6 px-4 text-center">
      <CircleAlert aria-hidden="true" className="h-16 w-16 text-brique" />
      <h1 className="text-forest">Cette page n’est plus disponible dans la version ouverte</h1>
      <p className="text-mist">
        Le site a été mis à jour depuis l’ouverture de cet onglet. Rechargez la page pour utiliser la nouvelle version.
      </p>
      {draft && <p role="status" className="rounded-xl bg-sand-dark p-3 text-bark">
        Des modifications d’article non enregistrées sont conservées dans cet onglet. Revenez à la page précédente
        pour les reprendre et les enregistrer avant de recharger.
      </p>}
      <div className="flex flex-wrap justify-center gap-4">
        <Button disabled={draft} onClick={() => {
          if (mayReload(Boolean(readRecovery(user?.id)), confirmReload)) window.location.reload()
        }}>Recharger la page</Button>
        <Button variant="secondaire" onClick={() => {
          window.addEventListener('hashchange', reprendre, { once: true })
          window.history.back()
        }}>Page précédente</Button>
      </div>
    </div>
  )
}

/** Barrière d'erreur globale : état d'erreur accessible avec action de
 *  reprise (brief : états de chargement, d'erreur et de succès) */
interface ErreurBoundaryProps {
  children: ReactNode
}

interface ErreurBoundaryState {
  erreur: Error | null
}

export class ErreurBoundary extends Component<ErreurBoundaryProps, ErreurBoundaryState> {
  state: ErreurBoundaryState = { erreur: null }

  static getDerivedStateFromError(erreur: Error): ErreurBoundaryState {
    return { erreur }
  }

  componentDidCatch(erreur: Error, info: ErrorInfo) {
    // En production, ceci serait envoyé au système de suivi du backend
    console.error('Erreur capturée par la barrière :', erreur, info.componentStack)
  }

  render() {
    if (this.state.erreur && isModuleLoadError(this.state.erreur)) {
      return <ModuleIndisponible reprendre={() => this.setState({ erreur: null })} />
    }
    if (this.state.erreur) {
      return (
        <div className="mx-auto flex min-h-screen max-w-3xl flex-col items-center justify-center gap-6 px-4 text-center">
          <CircleAlert aria-hidden="true" className="h-16 w-16 text-brique" />
          <h1 className="text-forest">Une erreur inattendue est survenue</h1>
          <p className="text-mist">
            La page n'a pas pu s'afficher correctement. Vous pouvez réessayer ou revenir à
            l'accueil du site.
          </p>
          <p className="rounded-xl bg-sand-dark p-3 text-left text-[0.875rem] text-mist">
            Détail technique : {this.state.erreur.message}
          </p>
          <div className="flex flex-wrap justify-center gap-4">
            <Button onClick={() => this.setState({ erreur: null })}>Réessayer</Button>
            <Button
              variant="secondaire"
              onClick={() => {
                window.location.hash = '#/'
                this.setState({ erreur: null })
              }}
            >
              Retour à l'accueil
            </Button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
