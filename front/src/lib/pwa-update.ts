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
  let activatedElsewhere = false
  let approved: ServiceWorker | null = null
  let installing: ServiceWorker | null = null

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
