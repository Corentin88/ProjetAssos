/**
 * Mise à jour du front installé (PWA), toujours décidée par l'utilisateur.
 *
 * Un nouveau service worker reste « en attente » tant que l'utilisateur n'a pas accepté la mise à jour :
 * un rechargement imposé pourrait effacer une saisie en cours. Le bandeau PwaUpdate propose la mise à jour ;
 * activate() demande alors au worker en attente de s'activer (`skipWaiting`), puis la page se recharge.
 */

/** Jamais de rechargement si l'éditeur détient des modifications non enregistrées ; sinon, après confirmation. */
export function mayReload(hasDraft: boolean, confirm: () => boolean) {
  return !hasDraft && confirm()
}

/** Confirmation commune à la mise à jour proposée et à la récupération d'un module indisponible. */
export function confirmReload() {
  return window.confirm('Le rechargement efface les saisies non enregistrées de cet onglet. Avez-vous enregistré vos modifications ?')
}

/**
 * Module chargé à la demande introuvable : typiquement une fenêtre ouverte sur un build précédent dont le
 * fichier n'est plus servi ni en cache. Messages de Chromium, Firefox et Safari, et préchargement CSS de Vite.
 */
export function isModuleLoadError(error: unknown) {
  return error instanceof Error &&
    /dynamically imported module|Importing a module script failed|Unable to preload CSS/i.test(error.message)
}

export function observeWorkerUpdates(
  workers: ServiceWorkerContainer,
  registration: ServiceWorkerRegistration,
  notify: (available: boolean) => void,
  reload: () => void,
) {
  let controller = workers.controller
  // Un autre onglet a déjà accepté la mise à jour : cet onglet est désormais servi par le nouveau worker
  // mais exécute encore l'ancien front. On le signale comme mise à jour disponible (simple rechargement).
  let activatedElsewhere = false
  // Worker dont CET onglet a demandé l'activation : seul son changement de contrôleur déclenche le rechargement.
  let approved: ServiceWorker | null = null
  let installing: ServiceWorker | null = null

  // Au premier installé, aucun contrôleur n'existe encore : il n'y a rien à mettre à jour.
  const checkWaiting = () => notify(Boolean(controller && registration.waiting) || activatedElsewhere)
  function watchInstall() {
    installing?.removeEventListener('statechange', checkWaiting)
    installing = registration.installing
    installing?.addEventListener('statechange', checkWaiting)
    checkWaiting()
  }
  function controllerChanged() {
    const next = workers.controller
    const approvedHere = approved !== null && next === approved
    if (approvedHere) approved = null
    activatedElsewhere ||= Boolean(controller && next && next !== controller)
    controller = next
    checkWaiting()
    if (approvedHere) reload()
  }

  registration.addEventListener('updatefound', watchInstall)
  workers.addEventListener('controllerchange', controllerChanged)
  watchInstall()

  return {
    activate() {
      const waiting = registration.waiting
      if (waiting) {
        approved = waiting
        waiting.postMessage('activate-update')
      } else if (activatedElsewhere) reload()
    },
    disconnect() {
      installing?.removeEventListener('statechange', checkWaiting)
      registration.removeEventListener('updatefound', watchInstall)
      workers.removeEventListener('controllerchange', controllerChanged)
    },
  }
}

let administrationRequested: ServiceWorker | undefined
let awaitingController: ServiceWorkerContainer | undefined
/**
 * Demande au service worker qui sert cette fenêtre de conserver tous les modules d'administration de son build.
 * Ils ne sont pas précachés pour les visiteurs (voir pwa/build.ts) ; un administrateur doit pourtant pouvoir
 * ouvrir une page d'administration après une mise à jour du site sans recharger sa fenêtre.
 * Un seul message par worker : au premier chargement, le worker ne contrôle pas encore la page.
 */
export function precacheAdministration(workers = globalThis.navigator?.serviceWorker) {
  const controller = workers?.controller
  if (!controller) {
    // Première visite : le worker prend le contrôle de la page à son activation ; la demande part alors.
    if (workers && awaitingController !== workers) {
      awaitingController = workers
      workers.addEventListener('controllerchange', () => {
        awaitingController = undefined
        precacheAdministration(workers)
      }, { once: true })
    }
    return
  }
  if (controller === administrationRequested) return
  administrationRequested = controller
  controller.postMessage('precache-admin')
}
