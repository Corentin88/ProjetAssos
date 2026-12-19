import { useEffect, useState, type FormEvent } from 'react'
import { CalendarClock, MailX, RefreshCw, RotateCcw, Save, ShieldCheck, Users } from 'lucide-react'
import { authErrorMessage } from '../../lib/auth'
import { useResource } from '../../lib/community'
import { formatDateTime } from '../../lib/format'
import {
  adminUnsubscribe,
  CAMPAIGN_LABELS,
  checkNewsletterConfiguration,
  resyncSubscription,
  retryCampaign,
  saveNewsletterSettings,
  SUBSCRIPTION_LABELS,
  WEEKDAYS,
  type CampaignsPage,
  type CampaignStatus,
  type NewsletterCheck,
  type NewsletterConfiguration,
  type NewsletterSendMode,
  type NewsletterSettings,
  type NewsletterStats,
  type NewsletterSubscriber,
  type SubscribersPage,
  type SubscriptionStatus,
} from '../../lib/newsletter'
import { useDebouncedSearch, useListParams, usePagedResource } from '../../hooks/useAdminList'
import { AdminPageHead } from '../../components/layout/AdminLayout'
import { Alert, Badge, type BadgeVariant, EmptyState } from '../../components/ui/feedback'
import { Button, Field, FilterBar, FilterField, Input, Select } from '../../components/ui/form'
import { ListPagination, PageSizeField, TabPanel, Tabs } from '../../components/ui/nav'
import { ConfirmDialog } from '../../components/ui/overlay'
import { useToast } from '../../hooks/useToast'

const BADGES_ABONNEMENT: Record<SubscriptionStatus, BadgeVariant> = { ACTIVE: 'vert', PENDING: 'ocre', UNSUBSCRIBED: 'gris' }
const BADGES_CAMPAGNE: Record<CampaignStatus, BadgeVariant> = {
  PENDING: 'bleu-vert', SENDING: 'bleu-vert', SENT: 'vert', FAILED: 'rouge', UNCERTAIN: 'ocre', SKIPPED: 'gris',
}
const ETATS_CONFIGURATION = {
  DISABLED: { titre: 'Newsletter désactivée', kind: 'info' },
  SIMULATED: { titre: 'Newsletter simulée (développement et tests)', kind: 'info' },
  INCOMPLETE: { titre: 'Configuration Resend incomplète', kind: 'attention' },
  READY: { titre: 'Configuration Resend complète', kind: 'succes' },
} as const

/**
 * Newsletter (groupe « Échanges ») : abonnés, historique des campagnes, paramètres d'envoi (immédiat
 * ou récapitulatif hebdomadaire) et état de la configuration Resend. Aucune campagne manuelle, aucun
 * bouton d'envoi ni contournement de la confirmation par e-mail.
 */
export function NewsletterAdmin() {
  const [section, setSection] = useState('abonnes')
  const [version, setVersion] = useState(0)
  const { data: stats } = useResource<NewsletterStats>('/admin/newsletter/stats', true, { version })

  return (
    <div>
      <AdminPageHead
        titre="Newsletter"
        description="Les nouvelles publications sont envoyées par Resend aux abonnés, à chaque publication ou dans un récapitulatif hebdomadaire selon les paramètres d’envoi. Les abonnés confirment leur adresse avant de recevoir quoi que ce soit."
      />
      <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
        <dl className="mb-6 grid gap-3 sm:grid-cols-4">
          {[
            ['Abonnés actifs', stats?.active],
            ['Confirmations en attente', stats?.pending],
            ['Désabonnés', stats?.unsubscribed],
            ['Synchronisations en échec', stats?.syncFailed],
          ].map(([label, value]) => (
            <div key={label as string} className="rounded-2xl border border-admin-line bg-white p-4">
              <dt className="text-[0.9375rem] text-mist">{label}</dt>
              <dd className="mt-1 text-2xl font-bold text-forest">{value ?? '…'}</dd>
            </div>
          ))}
        </dl>
        {stats?.unsubscribeSyncFailed ? (
          <div className="mb-6">
            <Alert kind="attention" title="Annonces suspendues">
              {stats.unsubscribeSyncFailed} désinscription{stats.unsubscribeSyncFailed > 1 ? 's n’ont' : ' n’a'} pas pu être
              retirée{stats.unsubscribeSyncFailed > 1 ? 's' : ''} du segment Resend : aucune annonce ne part tant que ce n’est pas fait.
              Corrigez la cause indiquée, puis relancez la synchronisation depuis l’onglet Abonnés.
            </Alert>
          </div>
        ) : null}
        <Tabs
          label="Sections de la newsletter"
          activeId={section}
          onChange={setSection}
          tabs={[
            { id: 'abonnes', label: 'Abonnés' },
            { id: 'campagnes', label: 'Campagnes' },
            { id: 'configuration', label: 'Configuration' },
          ]}
        />
        <TabPanel panelId="abonnes" activeId={section}>
          <Abonnes onChange={() => setVersion(v => v + 1)} />
        </TabPanel>
        <TabPanel panelId="campagnes" activeId={section}>
          <Campagnes />
        </TabPanel>
        <TabPanel panelId="configuration" activeId={section}>
          <Configuration abonnesActifs={stats?.active} />
        </TabPanel>
      </div>
    </div>
  )
}

function Abonnes({ onChange }: { onChange: () => void }) {
  const { toast } = useToast()
  const { params, setParam, page, limit } = useListParams()
  const statut = params.get('statut') ?? ''
  const [recherche, setRecherche] = useState(params.get('q') ?? '')
  const { applied } = useDebouncedSearch(recherche)
  const query = new URLSearchParams({ page: String(page), limit: String(limit) })
  if (statut) query.set('status', statut)
  if (applied) query.set('q', applied)
  const { data, shown, error, refresh } = usePagedResource<SubscribersPage>(
    `/admin/newsletter/subscriptions?${query}`, page, setParam)
  const [cible, setCible] = useState<NewsletterSubscriber | null>(null)
  const [enCours, setEnCours] = useState(false)

  const resynchroniser = async (abonne: NewsletterSubscriber) => {
    setEnCours(true)
    try {
      await resyncSubscription(abonne.id)
      toast('La synchronisation avec Resend sera retentée dans quelques secondes.')
      await refresh()
      onChange()
    } catch (erreur) {
      toast(authErrorMessage(erreur), 'erreur')
    } finally {
      setEnCours(false)
    }
  }

  const desabonner = async () => {
    if (!cible) return
    setEnCours(true)
    try {
      await adminUnsubscribe(cible.id)
      toast('L’adresse est désabonnée.')
      setCible(null)
      await refresh()
      onChange()
    } catch (erreur) {
      toast(authErrorMessage(erreur), 'erreur')
    } finally {
      setEnCours(false)
    }
  }

  const abonnes = data?.subscriptions ?? []
  const pagination = (label: string) => <ListPagination info={error ? undefined : shown} count={shown?.subscriptions.length ?? 0}
    noun="Abonnements" label={label} onPageChange={number => setParam('page', String(number))} />

  return (
    <div className="mt-6">
      <FilterBar label="Filtrer les abonnements">
        <FilterField label="Rechercher une adresse" htmlFor="nl-recherche">
          <Input id="nl-recherche" type="search" value={recherche} maxLength={254}
            onChange={event => { setRecherche(event.target.value); setParam('q', event.target.value.trim()) }} />
        </FilterField>
        <FilterField label="État" htmlFor="nl-statut">
          <Select id="nl-statut" value={statut} onChange={event => setParam('statut', event.target.value)}>
            <option value="">Tous les états</option>
            {Object.entries(SUBSCRIPTION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </FilterField>
        <PageSizeField id="nl-taille" label="Abonnements par page" value={limit} onChange={size => setParam('taille', size)} />
      </FilterBar>
      {shown && <p className="mt-4 text-mist">{shown.total} abonnement{shown.total > 1 ? 's' : ''} sur {shown.totals.tous}</p>}
      {pagination('Pagination des abonnements, en haut')}
      {error ? <Alert kind="erreur" title="Abonnements indisponibles">{error}</Alert> : !data ? <p role="status">Chargement…</p> : abonnes.length === 0 ? (
        <div className="mt-6"><EmptyState icon={Users} title="Aucun abonnement" description="Aucune adresse ne correspond à ces critères." /></div>
      ) : (
        <ul className="mt-6 flex flex-col gap-3">
          {abonnes.map(abonne => (
            <li key={abonne.id} className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-admin-line bg-white p-4">
              <div className="min-w-0">
                <p className="font-bold [overflow-wrap:anywhere]">{abonne.email}</p>
                <p className="mt-1 flex flex-wrap items-center gap-2 text-[0.9375rem] text-mist">
                  <Badge variant={BADGES_ABONNEMENT[abonne.status]}>{SUBSCRIPTION_LABELS[abonne.status]}</Badge>
                  {abonne.confirmationPending && abonne.status !== 'PENDING' ? <Badge variant="ocre">Confirmation demandée</Badge> : null}
                  {abonne.hasAccount ? <Badge variant="bleu-vert">Compte rattaché</Badge> : null}
                  {abonne.syncStatus === 'FAILED' ? <Badge variant="rouge">Synchronisation Resend en échec</Badge> : null}
                </p>
                <p className="mt-1 text-[0.9375rem] text-mist">
                  Demande le {formatDateTime(abonne.requestedAt)}
                  {abonne.confirmedAt ? ` — confirmé le ${formatDateTime(abonne.confirmedAt)}` : ''}
                  {abonne.unsubscribedAt && abonne.status === 'UNSUBSCRIBED' ? ` — désabonné le ${formatDateTime(abonne.unsubscribedAt)}` : ''}
                </p>
                {abonne.syncError ? <p className="mt-1 text-[0.9375rem] text-brique">{abonne.syncError}</p> : null}
              </div>
              <div className="flex flex-wrap gap-2 empty:hidden">
                {abonne.syncStatus === 'FAILED' ? (
                  <Button size="petit" variant="blanc" disabled={enCours} onClick={() => void resynchroniser(abonne)}>
                    <RotateCcw aria-hidden="true" className="h-5 w-5" />
                    Relancer la synchronisation<span className="sr-only"> de {abonne.email}</span>
                  </Button>
                ) : null}
                {abonne.status !== 'UNSUBSCRIBED' ? (
                  <Button size="petit" variant="secondaire" onClick={() => setCible(abonne)}>
                    <MailX aria-hidden="true" className="h-5 w-5" />
                    Désabonner<span className="sr-only"> {abonne.email}</span>
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {pagination('Pagination des abonnements, en bas')}
      <ConfirmDialog open={Boolean(cible)} onClose={() => setCible(null)} onConfirm={() => void desabonner()} busy={enCours}
        title="Désabonner cette adresse ?" confirmLabel="Désabonner">
        <p className="[overflow-wrap:anywhere]">{cible?.email} ne recevra plus la newsletter. Un réabonnement exigera une nouvelle confirmation par e-mail.</p>
      </ConfirmDialog>
    </div>
  )
}

function Campagnes() {
  const { toast } = useToast()
  const { setParam, page, limit } = useListParams()
  const query = new URLSearchParams({ page: String(page), limit: String(limit) })
  const { data, shown, error, refresh } = usePagedResource<CampaignsPage>(`/admin/newsletter/campaigns?${query}`, page, setParam)
  const [enCours, setEnCours] = useState<string>()

  const relancer = async (id: string) => {
    setEnCours(id)
    try {
      await retryCampaign(id)
      toast('La campagne sera traitée dans quelques instants.')
      await refresh()
    } catch (erreur) {
      toast(authErrorMessage(erreur), 'erreur')
    } finally {
      setEnCours(undefined)
    }
  }

  const campagnes = data?.campaigns ?? []
  return (
    <div className="mt-6">
      <p className="text-[0.9375rem] text-mist">
        « Envoyée » signifie que Resend a accepté l’envoi : ce n’est pas une confirmation de réception.
        Les relances ne sont proposées que lorsqu’elles ne risquent pas un double envoi.
      </p>
      <ListPagination info={error ? undefined : shown} count={shown?.campaigns.length ?? 0} noun="Campagnes"
        label="Pagination des campagnes" onPageChange={number => setParam('page', String(number))} />
      {error ? <Alert kind="erreur" title="Campagnes indisponibles">{error}</Alert> : !data ? <p role="status">Chargement…</p> : campagnes.length === 0 ? (
        <div className="mt-6"><EmptyState icon={RefreshCw} title="Aucune campagne" description="Une campagne est créée à la première publication d’un nouvel article, ou à l’échéance du récapitulatif hebdomadaire." /></div>
      ) : (
        <ul className="mt-6 flex flex-col gap-3">
          {campagnes.map(campagne => (
            <li key={campagne.id} className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-admin-line bg-white p-4">
              <div className="min-w-0">
                <p className="font-bold [overflow-wrap:anywhere]">{campagne.articleTitle}</p>
                {campagne.kind === 'DIGEST' && campagne.periodStart && campagne.periodEnd ? (
                  <p className="mt-1 text-[0.9375rem] text-mist">
                    Publications du {formatDateTime(campagne.periodStart)} au {formatDateTime(campagne.periodEnd)}
                  </p>
                ) : null}
                <p className="mt-1 flex flex-wrap items-center gap-2 text-[0.9375rem] text-mist">
                  {campagne.kind === 'DIGEST' ? <Badge variant="bleu-vert">Récapitulatif · {campagne.articleCount} article{campagne.articleCount > 1 ? 's' : ''}</Badge> : null}
                  <Badge variant={BADGES_CAMPAGNE[campagne.status]}>{CAMPAIGN_LABELS[campagne.status]}</Badge>
                  <span>Créée le {formatDateTime(campagne.createdAt)}</span>
                  {campagne.sentAt ? <span>— acceptée le {formatDateTime(campagne.sentAt)}</span> : null}
                  {campagne.attempts > 1 ? <span>— {campagne.attempts} tentatives</span> : null}
                </p>
                {campagne.lastError ? <p className="mt-1 text-[0.9375rem] text-brique">{campagne.lastError}</p> : null}
              </div>
              {campagne.retryable ? (
                <Button size="petit" variant="secondaire" disabled={enCours === campagne.id} onClick={() => void relancer(campagne.id)}>
                  <RefreshCw aria-hidden="true" className="h-5 w-5" />
                  {campagne.status === 'UNCERTAIN' ? 'Vérifier auprès de Resend' : 'Relancer'}
                  <span className="sr-only"> : {campagne.articleTitle}</span>
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** « 12 / 1 000 », « 12 (sans plafond) » ou « indisponible ». */
function compteur(valeur?: { used: number; limit: number | null }) {
  if (!valeur) return 'Indisponible'
  const nombre = (n: number) => n.toLocaleString('fr-FR')
  return valeur.limit === null ? `${nombre(valeur.used)} (sans plafond sur l’offre)` : `${nombre(valeur.used)} sur ${nombre(valeur.limit)}`
}

function Configuration({ abonnesActifs }: { abonnesActifs?: number }) {
  const { data, error } = useResource<NewsletterConfiguration>('/admin/newsletter/config', true)
  const [verification, setVerification] = useState<Pick<NewsletterCheck, 'ok' | 'message'> & Partial<NewsletterCheck>>()
  const [enCours, setEnCours] = useState(false)

  const verifier = async () => {
    setEnCours(true)
    try {
      setVerification(await checkNewsletterConfiguration())
    } catch (erreur) {
      setVerification({ ok: false, message: authErrorMessage(erreur) })
    } finally {
      setEnCours(false)
    }
  }

  if (error) return <div className="mt-6 flex flex-col gap-4"><ParametresEnvoi /><Alert kind="erreur" title="Configuration indisponible">{error}</Alert></div>
  if (!data) return <div className="mt-6 flex flex-col gap-4"><ParametresEnvoi /><p role="status">Chargement…</p></div>
  const etat = ETATS_CONFIGURATION[data.state]
  const oui = (value: boolean) => (value ? 'Oui' : 'Non')
  return (
    <div className="mt-6 flex flex-col gap-4">
      <ParametresEnvoi />
      <Alert kind={etat.kind} title={etat.titre}>
        {data.state === 'DISABLED'
          ? 'Aucune inscription n’est proposée sur le site ; aucune campagne n’est envoyée et aucune ne le sera rétroactivement à l’activation.'
          : data.state === 'SIMULATED'
            ? 'Tous les parcours fonctionnent sans aucun appel à Resend : les campagnes sont marquées envoyées sans qu’aucun courriel ne parte.'
            : data.state === 'INCOMPLETE'
              ? <ul className="list-disc pl-5">{data.issues.map(issue => <li key={issue}>{issue}</li>)}</ul>
              : 'Les nouvelles publications seront envoyées aux abonnés confirmés, selon les paramètres d’envoi. Une panne temporaire de Resend ne ferme pas les inscriptions : la synchronisation est retentée.'}
      </Alert>
      <dl className="grid gap-2 rounded-2xl border border-admin-line bg-white p-4 sm:grid-cols-2">
        <dt className="font-bold">Clé API</dt><dd>{data.apiKeyConfigured ? 'Renseignée (jamais affichée)' : 'Absente'}</dd>
        <dt className="font-bold">Segment réservé au CAPSC</dt><dd>{oui(data.segmentConfigured)}</dd>
        <dt className="font-bold">Topic</dt><dd>{data.topicConfigured ? 'Oui' : 'Non (facultatif)'}</dd>
        <dt className="font-bold">Secret du webhook</dt><dd>{oui(data.webhookConfigured)}</dd>
        <dt className="font-bold">Compte Resend dédié</dt><dd>{oui(data.dedicatedAccount)}</dd>
        <dt className="font-bold">Expéditeur</dt><dd className="[overflow-wrap:anywhere]">{data.sender ?? 'Non renseigné'}</dd>
        <dt className="font-bold">Délai maximal d’envoi</dt><dd>{data.campaignMaxAgeHours} heures après la publication ou l’échéance du récapitulatif</dd>
      </dl>
      <section aria-labelledby="nl-consommation" className="rounded-2xl border border-admin-line bg-white p-4">
        <h2 id="nl-consommation" className="text-lg font-bold text-forest">Consommation</h2>
        <p className="mt-1 text-[0.9375rem] text-mist">
          Propre à ProjetAssos : <strong className="text-bark">{abonnesActifs ?? '…'} abonné{abonnesActifs === 1 ? '' : 's'} actif{abonnesActifs === 1 ? '' : 's'}</strong>.
          Les compteurs Resend ci-dessous concernent tout le compte, partagé avec les autres projets qui l’utilisent.
          Ils sont lus seulement lors d’une vérification, jamais automatiquement.
        </p>
        <div className="mt-3">
          <Button variant="secondaire" disabled={enCours || (data.state !== 'READY' && data.state !== 'SIMULATED')} onClick={() => void verifier()}>
            <ShieldCheck aria-hidden="true" className="h-5 w-5" />
            Vérifier auprès de Resend
          </Button>
        </div>
        <div role="status">
          {verification ? (
            <>
              <p className={`mt-3 font-bold ${verification.ok ? 'text-forest' : 'text-brique'}`}>{verification.message}</p>
              {verification.ok ? (
                <dl className="mt-3 grid gap-2 sm:grid-cols-2">
                  <dt className="font-bold">Contacts marketing du compte</dt><dd>{compteur(verification.usage?.contacts)}</dd>
                  <dt className="font-bold">Segments du compte</dt><dd>{compteur(verification.usage?.segments)}</dd>
                  <dt className="font-bold">Courriels transactionnels aujourd’hui (jour UTC)</dt><dd>{compteur(verification.usage?.emailsDaily)}</dd>
                  <dt className="font-bold">Courriels transactionnels ce mois-ci</dt><dd>{compteur(verification.usage?.emailsMonthly)}</dd>
                  {verification.checkedAt ? <><dt className="font-bold">Dernière vérification</dt><dd>{formatDateTime(verification.checkedAt)}</dd></> : null}
                </dl>
              ) : null}
              {verification.usageMessage ? <p className="mt-2 text-[0.9375rem] text-mist">{verification.usageMessage}</p> : null}
            </>
          ) : null}
        </div>
      </section>
    </div>
  )
}

const FORMAT_ECHEANCE = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris',
})
const HEURE_VALIDE = /^([01]\d|2[0-3]):[0-5]\d$/

/**
 * Paramètres d'envoi : mode, jour et heure (heure de Paris). Enregistrés et validés par l'API ; un
 * changement ne déclenche aucun envoi rétroactif et ne fait perdre aucun article en attente.
 */
export function ParametresEnvoi() {
  const { toast } = useToast()
  const [version, setVersion] = useState(0)
  const { data, error } = useResource<NewsletterSettings>('/admin/newsletter/settings', true, { version, keepDataOnError: true })
  const [mode, setMode] = useState<NewsletterSendMode>('WEEKLY')
  const [jour, setJour] = useState(6)
  const [heure, setHeure] = useState('10:00')
  const [erreurHeure, setErreurHeure] = useState<string>()
  const [resultat, setResultat] = useState<{ ok: boolean; message: string }>()
  const [enCours, setEnCours] = useState(false)

  // Le formulaire reprend les valeurs enregistrées à chaque lecture.
  useEffect(() => {
    if (!data) return
    setMode(data.mode)
    setJour(data.weekday)
    setHeure(data.time)
  }, [data])

  const enregistrer = async (event: FormEvent) => {
    event.preventDefault()
    setResultat(undefined)
    if (mode === 'WEEKLY' && !HEURE_VALIDE.test(heure)) {
      setErreurHeure('Indiquez une heure au format HH:MM, par exemple 10:00.')
      return
    }
    setErreurHeure(undefined)
    setEnCours(true)
    try {
      const enregistre = await saveNewsletterSettings({ mode, weekday: jour, time: heure })
      const message = enregistre.mode === 'WEEKLY'
        ? `Paramètres enregistrés : récapitulatif le ${WEEKDAYS[enregistre.weekday - 1].toLowerCase()} à ${enregistre.time} (heure de Paris).`
        : 'Paramètres enregistrés : un e-mail sera envoyé à chaque nouvelle publication.'
      setResultat({ ok: true, message })
      toast(message)
      setVersion(v => v + 1)
    } catch (erreur) {
      const message = `Les paramètres n’ont pas été enregistrés : ${authErrorMessage(erreur)}`
      setResultat({ ok: false, message })
      toast(message, 'erreur')
    } finally {
      setEnCours(false)
    }
  }

  return (
    <section aria-labelledby="nl-parametres" className="rounded-2xl border border-admin-line bg-white p-4">
      <h2 id="nl-parametres" className="flex items-center gap-2 text-lg font-bold text-forest">
        <CalendarClock aria-hidden="true" className="h-5 w-5" />
        Paramètres d’envoi
      </h2>
      {error && !data ? <div className="mt-3"><Alert kind="erreur" title="Paramètres d’envoi indisponibles">{error}</Alert></div> : !data ? (
        <p role="status" className="mt-3">Chargement…</p>
      ) : (
        <form className="mt-3 flex flex-col gap-4" onSubmit={event => void enregistrer(event)} noValidate>
          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="mb-1 font-bold">Mode d’envoi</legend>
            {([
              ['WEEKLY', 'Récapitulatif hebdomadaire', 'Un seul e-mail par semaine réunissant les nouvelles publications.'],
              ['INDIVIDUAL', 'Un e-mail à chaque publication', 'Envoi dès la première publication de chaque article.'],
            ] as const).map(([valeur, libelle, aide]) => (
              <label key={valeur} className="flex items-start gap-2 rounded-lg border border-line px-3 py-2">
                <input type="radio" name="nl-mode" value={valeur} className="mt-1 h-4 w-4 accent-forest"
                  checked={mode === valeur} onChange={() => setMode(valeur)} />
                <span><span className="font-bold">{libelle}</span><br /><span className="text-[0.9375rem] text-mist">{aide}</span></span>
              </label>
            ))}
          </fieldset>
          {mode === 'WEEKLY' ? (
            <div className="grid items-start gap-3 sm:grid-cols-2">
              <Field label="Jour d’envoi" htmlFor="nl-jour" showOptional={false}>
                <Select id="nl-jour" value={jour} onChange={event => setJour(Number(event.target.value))}>
                  {WEEKDAYS.map((libelle, index) => <option key={libelle} value={index + 1}>{libelle}</option>)}
                </Select>
              </Field>
              <Field label="Heure d’envoi" htmlFor="nl-heure" showOptional={false} error={erreurHeure}
                hint="Heure de Paris (Europe/Paris), changements d’heure pris en compte.">
                <Input id="nl-heure" type="time" step={60} required value={heure} invalid={Boolean(erreurHeure)}
                  describedBy={erreurHeure ? 'nl-heure-hint nl-heure-err' : 'nl-heure-hint'}
                  onChange={event => setHeure(event.target.value)} />
              </Field>
            </div>
          ) : null}
          <p className="text-[0.9375rem] text-mist">
            Un changement n’envoie rien rétroactivement et ne fait perdre aucun article : les articles en attente rejoignent le
            prochain récapitulatif ou, au passage à l’envoi à chaque publication, partent aussitôt réunis dans un dernier récapitulatif.
          </p>
          <dl className="grid gap-2 sm:grid-cols-2">
            <dt className="font-bold">Prochain récapitulatif</dt>
            <dd>{data.nextDigestAt ? `${FORMAT_ECHEANCE.format(new Date(data.nextDigestAt))} (heure de Paris)` : 'Sans objet : envoi à chaque publication'}</dd>
            <dt className="font-bold">Articles en attente d’envoi</dt>
            <dd>{data.pendingArticles}</dd>
          </dl>
          <div>
            <Button type="submit" disabled={enCours}>
              <Save aria-hidden="true" className="h-5 w-5" />
              Enregistrer les paramètres d’envoi
            </Button>
          </div>
          <div role="status" aria-live="polite">
            {resultat ? <p className={`font-bold ${resultat.ok ? 'text-forest' : 'text-brique'}`}>{resultat.message}</p> : null}
          </div>
        </form>
      )}
    </section>
  )
}
