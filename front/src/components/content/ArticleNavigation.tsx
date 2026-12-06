import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, ArrowUp, MessageCircle, Share2 } from 'lucide-react'
import { canonicalArticleUrl, shareArticle } from '../../lib/article-navigation'
import { useToast } from '../../hooks/useToast'
import { Input } from '../ui/form'
import { Modal } from '../ui/overlay'

const action = 'article-navigation-link inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-bold text-forest hover:bg-leaf-pale sm:px-3'

type Props = {
  slug: string
  title: string
  back: string
  backLabel: string
  backState: { from?: string; restoreArticleOrigin?: boolean }
  comments: boolean
}

export function ArticleNavigation({ slug, title, back, backLabel, backState, comments }: Props) {
  const { toast } = useToast()
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)

  async function partager() {
    setBusy(true)
    const url = canonicalArticleUrl(window.location.origin, window.location.pathname, slug)
    try {
      const result = await shareArticle(navigator, title, url)
      if (result === 'copied') toast('Lien copié dans le presse-papiers.')
      if (result === 'manual') setLink(url)
    } finally {
      setBusy(false)
    }
  }

  return <nav aria-label="Navigation de l’article" data-article-navigation
    className="sticky top-[var(--site-header-height,4rem)] z-30 border-b border-line bg-white shadow-sm">
    <div className="mx-auto flex max-w-4xl items-center justify-between gap-1 px-2 sm:px-4">
      <Link to={back} state={backState} className={action}>
        <ArrowLeft aria-hidden="true" size={18} />
        <span className="sm:hidden" aria-hidden="true">Retour</span>
        <span className="sr-only sm:not-sr-only">{backLabel}</span>
      </Link>
      <div className="flex items-center gap-1">
        <button type="button" className={action} onClick={() => void partager()} disabled={busy}>
          <Share2 aria-hidden="true" size={18} /><span className="sr-only sm:not-sr-only">Partager</span>
        </button>
        {comments && <button type="button" className={action} onClick={() => scrollToArticleAnchor('commentaires-article')}>
          <MessageCircle aria-hidden="true" size={18} /><span className="sr-only sm:not-sr-only">Commentaires</span>
        </button>}
        <button type="button" className={action} onClick={() => {
          document.getElementById('titre-article')?.focus({ preventScroll: true })
          window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
        }}>
          <ArrowUp aria-hidden="true" size={18} /><span className="sr-only sm:not-sr-only">Retour en haut</span>
        </button>
      </div>
    </div>
    {link && <Modal open onClose={() => setLink('')} title="Partager l’article">
      <p className="mb-2">Copiez le lien ci-dessous.</p>
      <Input aria-label="Lien public de l’article" value={link} readOnly onFocus={event => event.currentTarget.select()} />
    </Modal>}
  </nav>
}

export function scrollToArticleAnchor(id: string) {
  const target = document.getElementById(id)
  target?.focus({ preventScroll: true })
  target?.scrollIntoView({ block: 'start', behavior: 'instant' })
}
