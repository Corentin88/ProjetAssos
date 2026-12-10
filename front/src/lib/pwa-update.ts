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
