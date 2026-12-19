import { authErrorMessage } from '../../lib/auth'
import type { AssociationPage, Block, Media } from '../../types'
import { loadContent } from '../../lib/content'
import { associationPath, invalidatePublicContent } from '../../lib/publicContent'
import { useCallback, useLayoutEffect, useMemo, useState } from 'react'
import { MapPin, Save } from 'lucide-react'
import { saveAssociation, useResource } from '../../lib/community'
import { rememberMedia } from '../../lib/contentStore'
import { toInputDateTime } from '../../lib/format'
import { blockValidationErrors } from '../../lib/articleValidation'
import { AdminPageHead } from '../../components/layout/AdminLayout'
import { BlockEditor } from '../../components/admin/BlockEditor'
import { PageTextsForm } from '../../components/admin/PageTextsForm'
import { AddressSearch } from '../../components/admin/AddressSearch'
import { BlockView } from '../../components/content/BlockRenderer'
import { LocationMap } from '../../components/content/LocationMap'
import { Button, Field, Input } from '../../components/ui/form'
import { TabPanel, Tabs } from '../../components/ui/nav'
import { useToast } from '../../hooks/useToast'
import { Alert } from '../../components/ui/feedback'

type AdminAssociationPage = AssociationPage & { medias?: Media[] }

/** Gestion de la page « L'association » (§32 à §34) : contenu par blocs (mêmes blocs que les articles),
 *  aperçu avant enregistrement, coordonnées et réseaux sociaux. */
export function AssociationAdmin() {
  // Lecture d'administration : elle inclut les références des PDF, GPX et documents des blocs.
  const { data, error } = useResource<AdminAssociationPage>('/admin/association', true)
  if (error) return <Alert kind="erreur" title="Présentation indisponible">{error}</Alert>
  if (!data) return <p role="status">Chargement…</p>
  return <AssociationForm initial={data} />
}

function AssociationForm({ initial }: { initial: AdminAssociationPage }) {
  const [updatedAt, setUpdatedAt] = useState(initial.updatedAt)
  const [enCours, setEnCours] = useState(false)
  const { toast } = useToast()
  const [onglet, setOnglet] = useState('contenu')
  const [blocks, setBlocks] = useState(initial.blocks)
  // Blocs tels qu'enregistrés : seuls ceux-là ont des fichiers servis par l'API (PDF) pour l'aperçu.
  const [enregistres, setEnregistres] = useState(initial.blocks)
  // Clé de l'éditeur : renouvelée quand les blocs sont remplacés par la réponse de l'API.
  const [revisionBlocs, setRevisionBlocs] = useState(0)
  const [coords, setCoords] = useState({ ...initial.coordonnees })
  const [erreurs, setErreurs] = useState<Record<string, string>>({})
  const [verifierBlocs, setVerifierBlocs] = useState(false)
  const [gpxEnCours, setGpxEnCours] = useState<string[]>([])
  const [champsDureeInvalides, setChampsDureeInvalides] = useState<Record<string, string | undefined>>({})
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const query = [coords.adresse, coords.codePostal, coords.ville].map(value => value.trim()).filter(Boolean).join(' ')

  // Les images de la page sont connues de l'éditeur avant l'affichage des blocs.
  useLayoutEffect(() => { for (const media of initial.medias ?? []) rememberMedia(media) }, [initial.medias])

  // La page est publiée dès son enregistrement : les blocs sont vérifiés comme pour une publication.
  const erreursBlocs = (liste: Block[]) => blockValidationErrors(liste, { publication: true, invalidDurationFields: champsDureeInvalides })
  const erreursAffichees = verifierBlocs ? erreursBlocs(blocks) : undefined
  const blocsInchanges = useMemo(() => {
    const saved = new Map(enregistres.map(block => [block.id, JSON.stringify(block)]))
    return new Set(blocks.filter(block => saved.get(block.id) === JSON.stringify(block)).map(block => block.id))
  }, [blocks, enregistres])

  const deplacerMarqueur = useCallback((latitude: number, longitude: number) => {
    setCoords(current => ({
      ...current, latitude: String(Number(latitude.toFixed(6))), longitude: String(Number(longitude.toFixed(6))),
    }))
    setErreurs(({ latitude: _latitude, longitude: _longitude, ...other }) => other)
  }, [])

  const setCoord = (champ: keyof typeof coords, val: string) => {
    setCoords((c) => ({ ...c, [champ]: val }))
    setErreurs((e) => {
      const n = { ...e }
      delete n[champ]
      return n
    })
  }

  const enregistrer = async () => {
    if (enCours || gpxEnCours.length) return
    const errs: Record<string, string> = {}
    if (coords.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(coords.email.trim()))
      errs.email = 'Saisissez une adresse e-mail de contact valide.'
    if (coords.latitude.trim() || coords.longitude.trim()) {
      if (!coords.latitude.trim() || !Number.isFinite(Number(coords.latitude)) || Math.abs(Number(coords.latitude)) > 90)
        errs.latitude = 'Saisissez une latitude entre −90 et 90.'
      if (!coords.longitude.trim() || !Number.isFinite(Number(coords.longitude)) || Math.abs(Number(coords.longitude)) > 180)
        errs.longitude = 'Saisissez une longitude entre −180 et 180.'
    }
    const premierBloc = Object.keys(erreursBlocs(blocks))[0]
    if (premierBloc || Object.keys(errs).length) {
      setErreurs(errs)
      setVerifierBlocs(true)
      if (errs.latitude || errs.longitude) setAdvancedOpen(true)
      // Le focus va au premier champ en erreur, dans l'onglet qui le contient.
      const premierChamp = premierBloc ?? `co-${errs.email ? 'email' : errs.latitude ? 'lat' : 'lon'}`
      setOnglet(premierBloc ? 'contenu' : 'coordonnees')
      requestAnimationFrame(() => document.getElementById(premierChamp)?.focus())
      toast('Le formulaire contient des erreurs : corrigez les champs signalés.', 'erreur')
      return
    }
    setEnCours(true)
    try {
      const saved = await saveAssociation(blocks, coords)
      setUpdatedAt(saved.updatedAt)
      // Les blocs reçoivent de nouveaux identifiants à l'enregistrement : l'éditeur reprend ceux de l'API.
      setBlocks(saved.blocks)
      setEnregistres(saved.blocks)
      setRevisionBlocs(revision => revision + 1)
      setVerifierBlocs(false)
      invalidatePublicContent()
      void loadContent('admin')
    } catch (error) { toast(authErrorMessage(error), 'erreur'); return }
    finally { setEnCours(false) }
    toast('Page « L\'association » enregistrée : les modifications sont visibles publiquement.')
  }

  return (
    <>
      <AdminPageHead
        titre="Page « L'association »"
        description="Gérez le contenu de la page de présentation de l'association, son titre, ses coordonnées et ses réseaux sociaux."
      >
        <Button onClick={enregistrer} disabled={enCours || gpxEnCours.length > 0}>
          <Save aria-hidden="true" className="h-5 w-5" />
          Enregistrer la page
        </Button>
      </AdminPageHead>

      <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
        <Tabs
          label="Sections de la page de l'association"
          activeId={onglet}
          onChange={setOnglet}
          tabs={[
            { id: 'contenu', label: 'Contenu de la page' },
            { id: 'apercu', label: 'Aperçu' },
            { id: 'coordonnees', label: 'Coordonnées et réseaux sociaux' },
            { id: 'presentation', label: 'Titre et introduction' },
          ]}
        />

        <div className="mt-6">
          <TabPanel panelId="contenu" activeId={onglet}>
            <fieldset className="min-w-0 rounded-2xl border border-line bg-white p-4 sm:p-6" disabled={enCours}>
              <BlockEditor key={revisionBlocs} contexte="association" blocks={blocks} onChange={setBlocks} errors={erreursAffichees}
                onTrailDurationError={(id, champ) => setChampsDureeInvalides(champs => ({ ...champs, [id]: champ }))}
                onTrailBusy={(id, busy) => setGpxEnCours(ids => busy ? [...ids, id] : ids.filter(item => item !== id))} />
            </fieldset>
          </TabPanel>

          <TabPanel panelId="apercu" activeId={onglet}>
            <p className="mb-4 text-[0.9375rem] text-mist">
              Aperçu de la rédaction en cours, non publiée tant que la page n'est pas enregistrée.
            </p>
            <article aria-label="Aperçu de la présentation de l’association" className="carte [overflow-wrap:anywhere] p-4 sm:p-7 lg:p-8">
              {blocks.length ? <div className="block-content">
                {blocks.map(block => {
                  // Un PDF n'est servi par l'API que pour un bloc enregistré et non modifié depuis.
                  const enregistre = blocsInchanges.has(block.id)
                  if (block.type === 'pdf' && !enregistre) return <p key={block.id} className="rounded-xl border border-dashed border-line bg-sand p-4 text-mist">
                    Document PDF « {block.text || 'sans titre'} » : lecteur disponible dans l'aperçu après l'enregistrement.
                  </p>
                  return <BlockView key={block.id} block={block} contentPath={enregistre ? associationPath : undefined} adminPreview />
                })}
              </div> : <p className="text-mist">Aucun bloc de contenu : ajoutez du contenu dans l'onglet « Contenu de la page ».</p>}
            </article>
          </TabPanel>

          <TabPanel panelId="coordonnees" activeId={onglet}>
            <div className="grid gap-8 lg:grid-cols-2">
              <section aria-labelledby="titre-coord" className="rounded-2xl border border-line bg-white p-6">
                <h2 id="titre-coord" className="flex items-center gap-2 text-xl text-forest">
                  <MapPin aria-hidden="true" className="h-6 w-6" />
                  Coordonnées
                </h2>
                <div className="mt-4 flex flex-col gap-5">
                  <Field label="Adresse" htmlFor="co-adresse">
                    <Input id="co-adresse" maxLength={300} value={coords.adresse} onChange={(e) => setCoord('adresse', e.target.value)} />
                  </Field>
                  <div className="grid grid-cols-2 gap-4">
                    <Field label="Code postal" htmlFor="co-cp">
                      <Input id="co-cp" maxLength={25} value={coords.codePostal} onChange={(e) => setCoord('codePostal', e.target.value)} />
                    </Field>
                    <Field label="Ville" htmlFor="co-ville">
                      <Input id="co-ville" maxLength={100} value={coords.ville} onChange={(e) => setCoord('ville', e.target.value)} />
                    </Field>
                  </div>
                  <AddressSearch query={query} focusTarget="co-adresse" onSelect={match => {
                    setCoords(current => ({
                      ...current,
                      adresse: match.address ?? match.label.slice(0, 300),
                      codePostal: match.postalCode ?? current.codePostal,
                      ville: match.city ?? current.ville,
                    }))
                    deplacerMarqueur(match.latitude, match.longitude)
                  }} />
                  <Field label="Numéro de téléphone" htmlFor="co-tel">
                    <Input id="co-tel" type="tel" value={coords.telephone} onChange={(e) => setCoord('telephone', e.target.value)} invalid={!!erreurs.telephone} describedBy={erreurs.telephone ? 'co-tel-err' : undefined} />
                  </Field>
                  <Field label="Adresse e-mail de contact" htmlFor="co-email" error={erreurs.email}>
                    <Input id="co-email" type="email" value={coords.email} onChange={(e) => setCoord('email', e.target.value)} invalid={!!erreurs.email} describedBy={erreurs.email ? 'co-email-err' : undefined} />
                  </Field>
                  <Field label="Horaires d'ouverture (permanence)" htmlFor="co-horaires">
                    <Input id="co-horaires" value={coords.horaires} onChange={(e) => setCoord('horaires', e.target.value)} />
                  </Field>
                </div>
              </section>

              <section aria-labelledby="titre-carte-pos" className="rounded-2xl border border-line bg-white p-6">
                <h2 id="titre-carte-pos" className="text-xl text-forest">
                  Position de la carte interactive
                </h2>
                <p className="mt-2 text-[0.9375rem] text-mist">
                  Choisissez une adresse, puis faites glisser le marqueur pour affiner la position.
                </p>
                <div className="mt-4">
                  <LocationMap onMove={deplacerMarqueur} location={{
                    title: 'Aperçu de la position de l’association', address: coords.adresse, description: '',
                    latitude: coords.latitude.trim() ? Number(coords.latitude) : null,
                    longitude: coords.longitude.trim() ? Number(coords.longitude) : null,
                  }} />
                </div>
                <details className="mt-4 rounded-lg border border-line p-3" open={advancedOpen}
                  onToggle={event => setAdvancedOpen(event.currentTarget.open)}>
                  <summary className="cursor-pointer font-bold text-forest">Options avancées</summary>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <Field label="Latitude" htmlFor="co-lat" error={erreurs.latitude}>
                      <Input id="co-lat" inputMode="decimal" maxLength={32} value={coords.latitude} onChange={(e) => setCoord('latitude', e.target.value)} placeholder="48.0723" invalid={!!erreurs.latitude} describedBy={erreurs.latitude ? 'co-lat-err' : undefined} />
                    </Field>
                    <Field label="Longitude" htmlFor="co-lon" error={erreurs.longitude}>
                      <Input id="co-lon" inputMode="decimal" maxLength={32} value={coords.longitude} onChange={(e) => setCoord('longitude', e.target.value)} placeholder="6.8796" invalid={!!erreurs.longitude} describedBy={erreurs.longitude ? 'co-lon-err' : undefined} />
                    </Field>
                  </div>
                </details>
                <h2 className="mt-8 text-xl text-forest">Réseaux sociaux</h2>
                <div className="mt-4 flex flex-col gap-5">
                  <Field label="Page Facebook" htmlFor="co-fb" hint="Laisser vide si la page n'existe pas.">
                    <Input id="co-fb" type="url" value={coords.facebook} onChange={(e) => setCoord('facebook', e.target.value)} placeholder="https://…" />
                  </Field>
                  <Field label="Compte Instagram" htmlFor="co-ig">
                    <Input id="co-ig" type="url" value={coords.instagram} onChange={(e) => setCoord('instagram', e.target.value)} placeholder="https://…" />
                  </Field>
                  <Field label="Chaîne YouTube" htmlFor="co-yt">
                    <Input id="co-yt" type="url" value={coords.youtube} onChange={(e) => setCoord('youtube', e.target.value)} placeholder="https://…" />
                  </Field>
                </div>
              </section>
            </div>
          </TabPanel>

          {/* Panneau toujours monté : les saisies en cours survivent au changement d'onglet.
              Les textes ont leur propre enregistrement, indépendant du bouton « Enregistrer la page ». */}
          <div role="tabpanel" id="panel-presentation" aria-labelledby="tab-presentation" tabIndex={0}
            hidden={onglet !== 'presentation'}>
            <PageTextsForm page="ASSOCIATION" titre="Titre et introduction de la page"
              description="Textes affichés en haut de la page publique « L’association » et titre de l’encadré des coordonnées."
              labels={{
                title: { label: 'Titre de la page' },
                introduction: { label: 'Introduction', hint: 'Texte affiché sous le titre. Laissez vide pour ne pas afficher d’introduction.' },
                coordinatesTitle: { label: 'Titre de l’encadré des coordonnées',
                  hint: 'Les coordonnées se modifient dans l’onglet « Coordonnées et réseaux sociaux ».' },
              }} />
          </div>
        </div>

        {onglet !== 'presentation' && <div className="mt-8">
          <Alert kind="info" title="Aperçu">
            <p>
              Les modifications n'apparaissent publiquement qu'après « Enregistrer la page ».
              {updatedAt && ` Dernière modification le ${toInputDateTime(updatedAt).replace('T', ' à ')}.`}
            </p>
          </Alert>
        </div>}
      </div>
    </>
  )
}
