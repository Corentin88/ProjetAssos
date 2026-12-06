const marker = 'projetassos_google_reprise'
const lifetime = 10 * 60_000
type GoogleOutcome = 'ok' | 'annule' | 'echec'

/** Le navigateur OAuth ne contient que le nom aléatoire du canal. Le texte reste dans l’onglet initial. */
export function openRecoveryGoogle(start: (popup: Window) => Promise<void>, onResult: (result: GoogleOutcome) => void) {
  const popup = window.open('about:blank', '_blank', 'popup,width=520,height=720')
  if (!popup) throw new Error('Fenêtre de connexion bloquée.')
  const channelName = `projetassos-google-${crypto.randomUUID()}`
  let channel: BroadcastChannel
  try {
    channel = new BroadcastChannel(channelName)
    popup.sessionStorage.setItem(marker, JSON.stringify({ channelName, expiresAt: Date.now() + lifetime }))
    popup.opener = null
  } catch (error) {
    popup.close()
    throw error
  }
  let closed = false
  function close() {
    if (closed) return
    closed = true
    clearTimeout(timer)
    channel.close()
    try { popup?.close() } catch { /* Le fournisseur peut isoler la fenêtre. */ }
  }
  function finish(result: GoogleOutcome) {
    if (closed) return
    close()
    onResult(result)
  }
  const timer = window.setTimeout(() => finish('echec'), lifetime)
  channel.onmessage = event => {
    const outcome: unknown = event.data
    if (outcome === 'ok' || outcome === 'annule' || outcome === 'echec') finish(outcome)
  }
  void start(popup).catch(() => finish('echec'))
  return close
}

/** Intercepter le retour avant que la fenêtre OAuth ne renouvelle elle-même le cookie. */
export function finishRecoveryGoogle() {
  const [route, query] = window.location.hash.slice(1).split('?')
  const outcome = route === '/connexion' ? new URLSearchParams(query).get('google')
    : route === '/erreur/409' ? 'echec' : null
  if (outcome !== 'ok' && outcome !== 'annule' && outcome !== 'echec') return false
  try {
    const raw = sessionStorage.getItem(marker)
    sessionStorage.removeItem(marker)
    const flow = raw ? JSON.parse(raw) as { expiresAt: number; channelName: string } : null
    if (!flow || flow.expiresAt <= Date.now() || !/^projetassos-google-[a-f0-9-]+$/.test(flow.channelName)) return false
    const channel = new BroadcastChannel(flow.channelName)
    channel.postMessage(outcome)
    channel.close()
    window.close()
    return true
  } catch {
    return false
  }
}
