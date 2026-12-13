import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Play } from 'lucide-react'
import { buttonClasses } from '../ui/form'

/**
 * Le lecteur YouTube n'est chargé qu'après un clic : avant cela, aucune requête ne part vers Google.
 * L'aperçu est entièrement local (pas de miniature distante), et l'information précède la connexion.
 */
export function YouTubeVideo({ id, title }: { id: string; title: string }) {
  const [active, setActive] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    // Le bouton disparaît au clic : le focus clavier passe au lecteur.
    if (active) frame.current?.focus()
  }, [active])

  if (active) {
    return (
      <div className="aspect-video w-full">
        <iframe
          ref={frame}
          src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1`}
          title={title}
          referrerPolicy="strict-origin-when-cross-origin"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; picture-in-picture"
          allowFullScreen
          className="h-full w-full"
        />
      </div>
    )
  }

  return (
    <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 p-6 text-center text-white">
      <button type="button" onClick={() => setActive(true)} className={buttonClasses('primaire')}>
        <Play aria-hidden="true" className="h-5 w-5" />
        Lire la vidéo
        <span className="sr-only"> : {title}</span>
      </button>
      <p className="max-w-md text-sm text-white/85">
        La lecture charge le lecteur YouTube (Google), qui peut enregistrer des informations sur votre appareil.{' '}
        <Link to="/confidentialite" className="font-bold underline underline-offset-4">En savoir plus</Link>
      </p>
    </div>
  )
}
