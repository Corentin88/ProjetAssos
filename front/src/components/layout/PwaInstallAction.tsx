import { useState, useSyncExternalStore } from 'react'
import { Download } from 'lucide-react'
import { isAppleMobile, isStandalone, observeInstallation } from '../../lib/pwa-install'
import { Modal } from '../ui/overlay'
import { useToast } from '../../hooks/useToast'

// L'événement peut arriver avant le premier rendu ou avant l'ouverture d'un menu.
const installation = observeInstallation(window)
const displayMode = window.matchMedia('(display-mode: standalone)')
const standalone = () => isStandalone(displayMode.matches, (navigator as Navigator & { standalone?: boolean }).standalone)
const subscribeDisplay = (listener: () => void) => {
  displayMode.addEventListener('change', listener)
  return () => displayMode.removeEventListener('change', listener)
}

export function PwaInstallAction({ className, onPrompt }: { className: string; onPrompt?: () => void }) {
  const available = useSyncExternalStore(installation.subscribe, installation.available)
  const installed = useSyncExternalStore(subscribeDisplay, standalone)
  const [help, setHelp] = useState(false)
  const { toast } = useToast()
  const apple = isAppleMobile(navigator.userAgent, navigator.platform, navigator.maxTouchPoints)
  if (installed || !window.isSecureContext || (!available && !apple)) return null

  return <>
    <button type="button" className={className} aria-haspopup={available ? undefined : 'dialog'} onClick={() => {
      if (!available) {
        setHelp(true)
        return
      }
      onPrompt?.()
      void installation.install().catch(() => toast('Ouvrez le menu du navigateur pour installer l’application.', 'info'))
    }}>
      <Download aria-hidden="true" className="size-4 shrink-0" />
      {available ? 'Installer l’application' : 'Comment installer l’application'}
    </button>
    {help && <Modal open onClose={() => setHelp(false)} title="Installer l’application sur iPhone ou iPad">
      <ol className="list-decimal space-y-2 pl-6">
        <li>Dans Safari, ouvrez le menu Partager.</li>
        <li>Choisissez « Ajouter à l’écran d’accueil ».</li>
        <li>Activez « Ouvrir en tant qu’application web » si l’option apparaît.</li>
        <li>Touchez « Ajouter » pour confirmer.</li>
      </ol>
    </Modal>}
  </>
}
