import { ApiError, authErrorMessage } from '../../lib/auth'
import {
  deleteContactMessage, markAllContactMessagesRead, markContactMessage, replyToContact, resolveContactReply,
} from '../../lib/admin'
import { useOutletContext } from 'react-router-dom'
import type { AdminMessagesContext } from '../../components/layout/AdminLayout'
import { useCallback, useRef, useState } from 'react'
import { CheckCheck, Mail, MailOpen, Reply, Trash2 } from 'lucide-react'
import type { ContactMessage, ContactReply } from '../../types'
import type { ContactPage } from '../../lib/admin'
import { useListParams, usePagedResource } from '../../hooks/useAdminList'
import { ListPagination, PageSizeField, TabPanel, Tabs } from '../../components/ui/nav'
import { formatDateTime } from '../../lib/format'
import { AdminPageHead } from '../../components/layout/AdminLayout'
import { Alert, Badge, EmptyState } from '../../components/ui/feedback'
import { Button, Field, FilterBar, FilterField, Select, Textarea } from '../../components/ui/form'
import { ConfirmDialog, Modal } from '../../components/ui/overlay'
import { useToast } from '../../hooks/useToast'
import { PageTextsForm } from '../../components/admin/PageTextsForm'

const libelles = {
  PENDING: 'Envoi en cours',
  SENT: 'Envoi confirmé',
  FAILED: 'Échec de l’envoi',
  UNCERTAIN: 'Résultat incertain',
}
const estEnAttente = (reply: ContactReply) => reply.status === 'PENDING' || reply.status === 'UNCERTAIN'
const FILTRES = { tous: undefined, 'non-lus': 'unread', lus: 'read' } as const
type Filtre = keyof typeof FILTRES

/** Messages reçus via le formulaire de contact (§35) : consultation,
 *  statut lu/non lu, réponse par courriel, suppression */
export function MessagesAdmin() {
  const { refreshUnread } = useOutletContext<AdminMessagesContext>()
  const { params, setParam, page, limit } = useListParams()
  const valeurFiltre = params.get('filtre') ?? ''
  const filtre: Filtre = valeurFiltre === 'non-lus' || valeurFiltre === 'lus' ? valeurFiltre : 'tous'
  const query = new URLSearchParams({ page: String(page), limit: String(limit) })
  if (FILTRES[filtre]) query.set('status', FILTRES[filtre])
  const liste = usePagedResource<ContactPage>(`/admin/contact?${query}`, page, setParam)
  const { data, shown, error } = liste
  const actualiserListe = liste.refresh
  // Chaque action modifie à la fois la page affichée et le compteur de la navigation.
  const refresh = useCallback(async () => { await Promise.all([actualiserListe(), refreshUnread()]) }, [actualiserListe, refreshUnread])
  const { toast } = useToast()
  // Deux sections : les messages reçus et les textes de la page publique Contact.
  const [section, setSection] = useState('messages')
  const [envoiEnCours, setEnvoiEnCours] = useState(false)
  const operationEnCours = useRef(false)
  const tentative = useRef<{ operationId: string; message: string }>()
  const declencheurResolution = useRef<HTMLButtonElement>()

  const [ouvert, setOuvert] = useState<ContactMessage | null>(null)
  const [reponse, setReponse] = useState('')
  const [erreurReponse, setErreurReponse] = useState('')
  const [aSupprimer, setASupprimer] = useState<ContactMessage | null>(null)
  const [resolution, setResolution] = useState<{ reply: ContactReply; status: 'SENT' | 'FAILED' }>()
  const messageCourant = data?.messages.find(message => message.id === ouvert?.id) ?? ouvert
  const reponses = messageCourant?.replies ?? []
  const blocage = reponses.find(estEnAttente)

  // Filtre et tri (du plus récent au plus ancien) sont appliqués par l'API avant la pagination.
  const messages = data?.messages ?? []
  const nonLus = shown?.totals.nonLus ?? 0
  const pagination = (label: string, position: 'haut' | 'bas') => <ListPagination info={error ? undefined : shown}
    count={shown?.messages.length ?? 0} noun="Messages" label={label} onPageChange={number => setParam('page', String(number))}
    anchorId={position === 'haut' ? 'messages-debut' : undefined} returnTo={position === 'bas' ? 'messages-debut' : undefined} />
  const markMessage = async (id: string, lu: boolean) => {
    try { await markContactMessage(id, lu); await refresh() }
    catch (error) { toast(authErrorMessage(error), 'erreur') }
  }

  function afficherSuivi(reply: ContactReply) {
    setOuvert(message => message && {
      ...message,
      replies: [reply, ...(message.replies ?? []).filter(entry => entry.id !== reply.id)],
    })
  }

  async function envoyer() {
    if (!ouvert || operationEnCours.current || blocage) return
    if (!reponse.trim()) {
      setErreurReponse('Veuillez écrire la réponse avant de l’envoyer.')
      return
    }
    operationEnCours.current = true
    setEnvoiEnCours(true)
    setErreurReponse('')
    try {
      tentative.current ??= { operationId: crypto.randomUUID(), message: reponse.trim() }
      const suivi = await replyToContact(ouvert.id, tentative.current)
      afficherSuivi(suivi)
      await refresh()
      if (suivi.status === 'SENT') {
        tentative.current = undefined
        toast('Réponse envoyée.')
        setOuvert(null)
      } else if (suivi.status === 'FAILED') {
        tentative.current = undefined
        setErreurReponse('L’envoi a échoué. Vous pouvez réessayer.')
      } else {
        setErreurReponse('Vérifiez le suivi de cette tentative avant tout nouvel envoi.')
      }
    } catch (err) {
      setErreurReponse(err instanceof ApiError && err.status === 409
        ? 'Une réponse est déjà en cours ou à vérifier. Consultez le suivi.'
        : 'Résultat indisponible. Actualisez le suivi. Réessayer ici vérifie la même tentative.')
      await refresh()
    } finally {
      operationEnCours.current = false
      setEnvoiEnCours(false)
    }
  }

  async function qualifier() {
    if (!ouvert || !resolution || operationEnCours.current) return
    operationEnCours.current = true
    setEnvoiEnCours(true)
    setResolution(undefined)
    try {
      afficherSuivi(await resolveContactReply(ouvert.id, resolution.reply.id, resolution.status))
      tentative.current = undefined
      setErreurReponse('')
      setReponse('')
      toast('Résultat de la tentative mis à jour.')
    } catch (err) {
      toast(authErrorMessage(err), 'erreur')
    } finally {
      await refresh()
      operationEnCours.current = false
      setEnvoiEnCours(false)
    }
  }

  function annulerResolution() {
    setResolution(undefined)
    declencheurResolution.current?.focus()
  }

  return (
    <>
      <AdminPageHead
        titre="Messages de contact"
        description="Retrouvez les messages envoyés depuis le formulaire de contact, répondez-y par courriel et modifiez la présentation de la page Contact."
      >
        <Button
          variant="secondaire"
          disabled={nonLus === 0}
          onClick={async () => {
            try { await markAllContactMessagesRead(); await refresh() }
            catch (error) { toast(authErrorMessage(error), 'erreur'); return }
            toast('Tous les messages sont marqués comme lus.')
          }}
        >
          <CheckCheck aria-hidden="true" className="h-5 w-5" />
          Tout marquer comme lu
        </Button>
      </AdminPageHead>

      <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
        <Tabs
          label="Sections des messages de contact"
          activeId={section}
          onChange={setSection}
          tabs={[
            { id: 'messages', label: 'Messages reçus' },
            { id: 'presentation', label: 'Présentation de la page Contact' },
          ]}
        />
        <TabPanel panelId="messages" activeId={section}>
          <div className="mt-6">
            <FilterBar label="Filtrer les messages">
              <FilterField label="Afficher" htmlFor="msg-filtre">
                <Select id="msg-filtre" value={filtre} onChange={(e) => setParam('filtre', e.target.value === 'tous' ? '' : e.target.value)}>
                  <option value="tous">Tous les messages</option>
                  <option value="non-lus">Non lus ({nonLus})</option>
                  <option value="lus">Lus</option>
                </Select>
              </FilterField>
              <PageSizeField id="msg-taille" label="Messages par page" value={limit} onChange={size => setParam('taille', size)} />
            </FilterBar>
            {shown && <p className="mt-4 text-mist">{shown.total} message{shown.total > 1 ? 's' : ''} sur {shown.totals.tous}</p>}

            {pagination('Pagination des messages, en haut', 'haut')}
            {error ? <Alert kind="erreur" title="Messages indisponibles">{error}</Alert> : !data ? <p role="status">Chargement…</p> : messages.length === 0 ? (
              <div className="mt-6">
                <EmptyState
                  icon={filtre === 'non-lus' ? MailOpen : Mail}
                  title="Aucun message"
                  description={
                    filtre === 'non-lus'
                      ? 'Aucun message en attente de lecture : tout est traité.'
                      : 'Aucun message reçu pour le moment.'
                  }
                />
              </div>
            ) : (
              <ul className="mt-6 flex flex-col gap-4">
                {messages.map((m) => {
                  const suivi = m.replies?.find(estEnAttente)
                  return (
                  <li
                    key={m.id}
                    className={`rounded-2xl border bg-white p-5 ${
                      m.lu ? 'border-line' : 'border-ocre'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      {!m.lu ? <Badge variant="ocre">Non lu</Badge> : <Badge variant="gris">Lu</Badge>}
                      {m.repliedAt ? <Badge variant="vert">Répondu</Badge> : null}
                      {suivi && <Badge variant="ocre">{libelles[suivi.status]}</Badge>}
                      <span className="text-[0.9375rem] text-mist">
                        Reçu le <time dateTime={m.at}>{formatDateTime(m.at)}</time>
                      </span>
                    </div>
                    <h2 className="mt-2 text-lg font-bold">{m.sujet}</h2>
                    <p className="text-[0.9375rem] text-mist">
                      {m.prenom} {m.nom} — <span className="break-all">{m.email}</span>
                    </p>
                    <p className="mt-2 line-clamp-2 text-[1.0625rem]">{m.message}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button
                        size="petit"
                        variant={m.lu ? 'secondaire' : 'primaire'}
                        onClick={() => {
                          setOuvert(m)
                          setResolution(undefined)
                          tentative.current = undefined
                          setReponse('')
                          setErreurReponse('')
                          if (!m.lu) markMessage(m.id, true)
                        }}
                      >
                        <MailOpen aria-hidden="true" className="h-4 w-4" />
                        Lire et répondre
                      </Button>
                      {!m.lu ? (
                        <Button
                          size="petit"
                          variant="fantome"
                          onClick={() => markMessage(m.id, true)}
                        >
                          Marquer comme lu
                        </Button>
                      ) : (
                        <Button
                          size="petit"
                          variant="fantome"
                          onClick={() => markMessage(m.id, false)}
                        >
                          Marquer comme non lu
                        </Button>
                      )}
                      <Button size="petit" variant="danger" disabled={!!suivi} onClick={() => setASupprimer(m)}>
                        <Trash2 aria-hidden="true" className="h-4 w-4" />
                        Supprimer
                      </Button>
                    </div>
                  </li>
                  )
                })}
              </ul>
            )}
            {messages.length > 0 && pagination('Pagination des messages, en bas', 'bas')}
          </div>
        </TabPanel>
        <TabPanel panelId="presentation" activeId={section}>
          <div className="mt-6">
            <PageTextsForm page="CONTACT" titre="Présentation de la page Contact"
              description="Textes affichés sur la page publique du formulaire de contact. Le formulaire et ses messages restent inchangés."
              labels={{
                title: { label: 'Titre de la page' },
                introduction: { label: 'Introduction', hint: 'Texte affiché sous le titre. Laissez vide pour ne pas afficher d’introduction.' },
                formTitle: { label: 'Titre du formulaire' },
                coordinatesTitle: { label: 'Titre de l’encadré des coordonnées',
                  hint: 'Les coordonnées affichées se modifient dans l’administration de la page de l’association, onglet « Coordonnées et réseaux sociaux ».' },
              }} />
          </div>
        </TabPanel>
      </div>

      {/* Lecture + réponse (modale accessible) */}
      <Modal
        open={!!ouvert}
        onClose={() => setOuvert(null)}
        title={ouvert ? `Message de ${ouvert.prenom} ${ouvert.nom}` : ''}
        size="large"
        preventClose={envoiEnCours}
        footer={
          <>
            <Button variant="blanc" disabled={envoiEnCours} onClick={() => setOuvert(null)}>
              Fermer
            </Button>
            <Button
              disabled={envoiEnCours || !!blocage}
              onClick={() => void envoyer()}
            >
              <Reply aria-hidden="true" className="h-5 w-5" />
              {tentative.current ? 'Vérifier ou réessayer cette tentative' : messageCourant?.repliedAt ? 'Envoyer une nouvelle réponse' : 'Envoyer la réponse'}
            </Button>
          </>
        }
      >
        {ouvert ? (
          <div className="flex flex-col gap-4">
            <p className="text-[0.9375rem] text-mist">
              Sujet : <strong>{ouvert.sujet}</strong> — reçu le {formatDateTime(ouvert.at)} —{' '}
              <span className="break-all">{ouvert.email}</span>
            </p>
            <blockquote className="rounded-xl border-l-2 border-leaf bg-sand p-4">
              {ouvert.message}
            </blockquote>
            {messageCourant?.repliedAt ? (
              <p>
                <Badge variant="vert">
                  Dernier envoi confirmé le {formatDateTime(messageCourant.repliedAt)}
                </Badge>
              </p>
            ) : null}
            {reponses.length > 0 && <section aria-label="Suivi des réponses">
              <h3 className="font-bold">Suivi des réponses</h3>
              <ul className="mt-2 space-y-2">
                {reponses.map(reply => <li key={reply.id} className="rounded-xl bg-sand p-3">
                  <strong>{libelles[reply.status]}</strong> · <time dateTime={reply.createdAt}>{formatDateTime(reply.createdAt)}</time>
                  {estEnAttente(reply) && <p className="break-all text-sm">Référence d’envoi : {reply.smtpMessageId}</p>}
                </li>)}
              </ul>
            </section>}
            {blocage?.status === 'PENDING' && <Alert kind="info" title="Envoi en cours">
              Actualisez le suivi. Sans confirmation après deux minutes, le résultat est indiqué comme incertain.
            </Alert>}
            {blocage?.status === 'UNCERTAIN' && <Alert kind="attention" title="Vérification nécessaire">
              <p>Recherchez la référence d’envoi dans la messagerie utilisée par le site. Indiquez un résultat seulement si l’envoi ou l’échec est confirmé.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="secondaire" size="petit" disabled={envoiEnCours} onClick={event => {
                  declencheurResolution.current = event.currentTarget
                  setResolution({ reply: blocage, status: 'SENT' })
                }}>Indiquer l’envoi réussi</Button>
                <Button variant="secondaire" size="petit" disabled={envoiEnCours} onClick={event => {
                  declencheurResolution.current = event.currentTarget
                  setResolution({ reply: blocage, status: 'FAILED' })
                }}>Indiquer l’échec</Button>
              </div>
              {resolution?.reply.id === blocage.id && <div role="group" aria-label="Confirmer le résultat de l’envoi"
                className="mt-3 rounded-lg border border-line p-3" onKeyDown={event => {
                  if (event.key !== 'Escape') return
                  event.preventDefault()
                  annulerResolution()
                }}>
                <p>{resolution.status === 'SENT' ? 'Confirmez que ce courriel a bien été envoyé.'
                  : 'Confirmez que l’envoi de ce courriel a échoué.'}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button variant="secondaire" size="petit" autoFocus onClick={annulerResolution}>Annuler</Button>
                  <Button size="petit" onClick={() => void qualifier()}>Enregistrer le résultat</Button>
                </div>
              </div>}
            </Alert>}
            {(blocage || tentative.current) && <Button variant="fantome" size="petit" disabled={envoiEnCours}
              className="self-start" onClick={() => void refresh()}>Actualiser le suivi</Button>}
            <Field
              label="Votre réponse (destinée au demandeur)"
              htmlFor="reponse-message"
              required
              error={erreurReponse}
            >
              <Textarea
                id="reponse-message"
                value={reponse}
                readOnly={envoiEnCours || !!blocage || !!tentative.current}
                onChange={(e) => {
                  setReponse(e.target.value)
                  setErreurReponse('')
                }}
                rows={5}
                maxLength={10000}
                invalid={!!erreurReponse}
                describedBy={erreurReponse ? 'reponse-message-err' : undefined}
              />
            </Field>
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={!!aSupprimer}
        onClose={() => setASupprimer(null)}
        onConfirm={async () => {
          if (aSupprimer) {
            try { await deleteContactMessage(aSupprimer.id); await refresh() }
            catch (error) { toast(authErrorMessage(error), 'erreur'); return }
            toast('Message supprimé.', 'info')
          }
          setASupprimer(null)
        }}
        title="Supprimer ce message ?"
        confirmLabel="Supprimer le message"
      >
        <p>
          Le message « {aSupprimer?.sujet} » de {aSupprimer?.prenom} {aSupprimer?.nom} sera
          supprimé définitivement.
        </p>
      </ConfirmDialog>
    </>
  )
}
