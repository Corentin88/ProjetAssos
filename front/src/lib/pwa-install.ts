type InstallPrompt = Event & { prompt(): Promise<unknown> }

export function isStandalone(displayMode: boolean, iosStandalone?: boolean) {
  return displayMode || iosStandalone === true
}

export function isAppleMobile(userAgent: string, platform: string, maxTouchPoints: number) {
  return /iPhone|iPad|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1)
}

export function observeInstallation(browser: EventTarget) {
  let prompt: InstallPrompt | undefined
  const listeners = new Set<() => void>()
  const notify = () => listeners.forEach(listener => listener())

  browser.addEventListener('beforeinstallprompt', event => {
    const candidate = event as InstallPrompt
    if (typeof candidate.prompt !== 'function') return
    event.preventDefault()
    prompt = candidate
    notify()
  })
  browser.addEventListener('appinstalled', () => {
    prompt = undefined
    notify()
  })

  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    available: () => Boolean(prompt),
    async install() {
      const current = prompt
      if (!current) return
      prompt = undefined
      // L'invite est utilisable une seule fois, même après un refus.
      try {
        await current.prompt()
      } finally {
        notify()
      }
    },
  }
}
