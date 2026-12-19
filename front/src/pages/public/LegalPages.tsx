import { Link } from 'react-router-dom'
import { Compass, Ear, Keyboard, Palette, Search, TextQuote } from 'lucide-react'
import { PageHead } from '../../components/layout/PublicLayout'
import { Button } from '../../components/ui/form'
import { setTrafficPreference, useTrafficPreference } from '../../lib/traffic'

/** Mentions légales */
export function MentionsLegales() {
  return (
    <div>
      <PageHead titre="Mentions légales" />
      <div className="mx-auto max-w-3xl px-4 py-10">
        <div className="flex flex-col gap-6 rounded-2xl border border-line bg-white p-6 md:p-10">
          <section aria-labelledby="ml-editeur">
            <h2 id="ml-editeur" className="text-2xl text-forest">Éditeur du site</h2>
            <dl className="mt-3 grid gap-2">
              <div><dt className="font-bold">Dénomination de l’association</dt><dd>À valider avant l’ouverture publique.</dd></div>
              <div><dt className="font-bold">Siège et coordonnées légales</dt><dd>À renseigner avant l’ouverture publique.</dd></div>
              <div><dt className="font-bold">Responsable de la publication</dt><dd>Identité et fonction à renseigner.</dd></div>
            </dl>
          </section>
          <section aria-labelledby="ml-hyberge">
            <h2 id="ml-hyberge" className="text-2xl text-forest">Hébergement</h2>
            <dl className="mt-3 grid gap-2">
              <div><dt className="font-bold">Nom de l’hébergeur</dt><dd>OVH SAS (OVHcloud), société par actions simplifiée, RCS Lille Métropole 424 761 419.</dd></div>
              <div><dt className="font-bold">Siège social de l’hébergeur</dt><dd>2 rue Kellermann, 59100 Roubaix, France.</dd></div>
              <div><dt className="font-bold">Téléphone de l’hébergeur</dt><dd>À confirmer au déploiement.</dd></div>
              <div><dt className="font-bold">Lieu d’hébergement</dt><dd>Serveur privé virtuel situé dans un centre de données OVHcloud à Gravelines (Nord, France).</dd></div>
            </dl>
          </section>
          <section aria-labelledby="ml-propriete">
            <h2 id="ml-propriete" className="text-2xl text-forest">Propriété intellectuelle</h2>
            <p className="mt-3">
              Pour toute question sur les droits d’utilisation d’un texte ou d’un visuel,
              contactez l’association en précisant le contenu concerné.
            </p>
          </section>
          <section aria-labelledby="ml-acces">
            <h2 id="ml-acces" className="text-2xl text-forest">Accessibilité et disponibilité</h2>
            <p className="mt-3">
              L'accessibilité du site est traitée dès la conception : consultez la{' '}
              <Link to="/accessibilite" className="font-bold underline underline-offset-4">
                page Accessibilité
              </Link>{' '}
              pour les engagements détaillés et le retour d'expérience.
            </p>
          </section>
        </div>
      </div>
    </div>
  )
}

/** Politique de confidentialité (§44 RGPD) */
export function Confidentialite() {
  const audience = useTrafficPreference()
  return (
    <div>
      <PageHead
        titre="Politique de confidentialité"
        sousTitre="Données utilisées par le site et choix de mesure d’audience."
      />
      <div className="mx-auto max-w-3xl px-4 py-10">
        <div className="flex flex-col gap-6 rounded-2xl border border-line bg-white p-6 md:p-10">
          <section aria-labelledby="pc-collecte">
            <h2 id="pc-collecte" className="text-2xl text-forest">Données collectées et finalités</h2>
            <ul className="mt-3 flex flex-col gap-3">
              <li className="rounded-xl bg-sand p-4">
                <strong>Compte utilisateur</strong> — prénom, nom, adresse e-mail, avatar,
                méthodes de connexion. Finalité : fonctionnement du compte, participation aux
                discussions, espace personnel.
              </li>
              <li className="rounded-xl bg-sand p-4">
                <strong>Commentaires</strong> — contenu, dates de publication et de modification.
                Finalité : discussions sous les articles. Les données de modération sont conservées
                6 mois.
              </li>
              <li className="rounded-xl bg-sand p-4">
                <strong>Notifications</strong> — messages internes au site (réponses, actions
                concernant votre compte). Conservation maximale : 1 an. Aucune notification
                courrielle systématique.
              </li>
              <li className="rounded-xl bg-sand p-4">
                <strong>Newsletter</strong> — adresse e-mail et historique de l’abonnement. Finalité : vous envoyer
                les nouvelles publications du site. Détails dans la rubrique Newsletter ci-dessous.
              </li>
              <li className="rounded-xl bg-sand p-4">
                <strong>Messages de contact</strong> — prénom, nom, e-mail, sujet, message.
                Finalité : répondre aux demandes. Les réponses sont transmises par courriel.
              </li>
            </ul>
          </section>
          <section aria-labelledby="pc-newsletter">
            <h2 id="pc-newsletter" className="text-2xl text-forest">Newsletter</h2>
            <p className="mt-3">
              L’abonnement est facultatif : il n’est nécessaire ni pour consulter le site, ni pour créer un compte.
              Il repose sur votre consentement, que vous pouvez retirer à tout moment. Le retrait ne remet pas en
              cause les envois déjà effectués.
            </p>
            <ul className="mt-3 list-disc space-y-2 pl-5">
              <li>
                <strong>Données</strong> — votre adresse e-mail, les dates de demande, de confirmation et, le cas
                échéant, de désabonnement, ainsi que l’état de la transmission au prestataire d’envoi. Si
                l’abonnement est rattaché à votre compte, ce lien est également enregistré.
              </li>
              <li>
                <strong>Finalité</strong> — vous envoyer les nouvelles publications du site, selon le réglage choisi
                par l’association : un e-mail à chaque publication ou un récapitulatif hebdomadaire. L’adresse ne
                sert à aucun autre envoi que la newsletter et les e-mails de confirmation.
              </li>
              <li>
                <strong>Confirmation</strong> — sans compte, ou depuis votre compte, l’abonnement ne devient actif
                qu’après un clic sur le lien reçu par e-mail. Ce lien est valable 48 heures et ne sert qu’une fois.
                Lors de la création d’un compte avec Google, la case cochée suffit : Google certifie l’adresse.
                Les cases d’abonnement ne sont jamais cochées par défaut.
              </li>
              <li>
                <strong>Compte</strong> — un abonnement est rattaché à votre compte seulement si son adresse est
                celle du compte, après confirmation. Vous le gérez alors depuis votre espace personnel. Si vous
                changez l’adresse de votre compte, l’abonnement reste attaché à l’ancienne adresse et se gère
                depuis le lien des e-mails reçus.
              </li>
              <li>
                <strong>Désabonnement</strong> — par le lien présent dans chaque newsletter, depuis votre espace
                personnel, ou automatiquement à la suppression de votre compte. Il est pris en compte avant tout
                nouvel envoi.
              </li>
              <li>
                <strong>Destinataires</strong> — les administrateurs de l’association, qui voient la liste des
                abonnés, et le prestataire d’envoi Resend (voir Services externes). Les données ne sont ni vendues
                ni cédées.
              </li>
            </ul>
          </section>
          <section aria-labelledby="pc-durees">
            <h2 id="pc-durees" className="text-2xl text-forest">Durées de conservation</h2>
            <ul className="mt-3 flex list-disc flex-col gap-1 pl-5">
              <li>Journal d'activité administratif : conservation sans expiration automatique.</li>
              <li>Données de modération des commentaires : 6 mois, puis suppression automatique.</li>
              <li>Notifications : 1 an maximum.</li>
              <li>Newsletter, abonnement actif : tant que vous restez abonné.</li>
              <li>Newsletter, demande non confirmée : supprimée à l’expiration du lien de confirmation (48 heures).</li>
              <li>
                Newsletter, après un désabonnement : données supprimées du site 30 jours plus tard. Chez Resend,
                l’adresse reste enregistrée comme désabonnée, ce qui bloque tout nouvel envoi ; elle peut être
                supprimée sur demande.
              </li>
              <li>Historique des envois de la newsletter : titres et dates, sans donnée personnelle.</li>
              <li>Articles en corbeille : jusqu'à suppression définitive explicite par un administrateur.</li>
              <li>
                Messages de contact : 12 mois après la dernière réponse envoyée, ou après la réception en l’absence
                de réponse, puis suppression automatique. Un message dont la réponse est en cours d’envoi ou
                d’issue incertaine est conservé jusqu’à la vérification par l’association. Suppression manuelle
                possible à tout moment.
              </li>
            </ul>
          </section>
          <section aria-labelledby="pc-droits">
            <h2 id="pc-droits" className="text-2xl text-forest">Vos droits</h2>
            <p className="mt-3">
              Vous pouvez accéder à vos données, les rectifier depuis votre espace personnel,
              demander leur suppression et demander la suppression de votre compte
              (les commentaires existants restent alors attribués à « Utilisateur supprimé »).
              Pour exercer vos droits ou poser une question, utilisez le{' '}
              <Link to="/contact" className="font-bold underline underline-offset-4">
                formulaire de contact
              </Link>
              .
            </p>
            <p className="mt-3">
              Vous pouvez aussi vous opposer à un traitement, retirer votre consentement à la newsletter à tout
              moment et introduire une réclamation auprès de la CNIL (cnil.fr).
            </p>
            <p className="mt-3">L’identité du responsable du traitement et ses coordonnées seront renseignées avant l’ouverture publique.</p>
          </section>
          <section aria-labelledby="pc-sessions">
            <h2 id="pc-sessions" className="text-2xl text-forest">Sessions et préférences</h2>
            <p className="mt-3">
              Un cookie nécessaire à l’authentification renouvelle le jeton d’accès, qui est valable 15 minutes.
              Le parcours Google utilise aussi un cookie de sécurité temporaire de 10 minutes.
              Ces cookies fonctionnent quel que soit votre choix de mesure d’audience.
            </p>
            <p className="mt-3">
              « Rester connecté » est décoché par défaut. Sans cette option, le cookie est un cookie de session.
              Certains navigateurs le restaurent après leur fermeture. Avec l’option, le navigateur peut conserver
              le cookie entre les visites. Le choix s’applique aussi à la connexion avec Google sur ce site.
            </p>
            <ul className="mt-3 list-disc space-y-2 pl-5">
              <li><strong>Membre, session classique</strong> — 24 heures au maximum, expiration après 2 heures d’inactivité.</li>
              <li><strong>Membre, Rester connecté</strong> — 30 jours au maximum, expiration après 7 jours d’inactivité.</li>
              <li><strong>Administrateur</strong> — 8 heures au maximum, ou 24 heures avec Rester connecté. Expiration après une heure d’inactivité.</li>
            </ul>
            <p className="mt-3">
              Les renouvellements automatiques ne prolongent pas ces limites. Utilisez « Déconnexion » dans le menu
              du compte pour fermer la session sur cet appareil, ou gérez vos sessions depuis votre espace personnel.
              Les préférences d’affichage et de mesure d’audience sont enregistrées séparément dans le navigateur.
            </p>
          </section>
          <section aria-labelledby="pc-audience">
            <h2 id="pc-audience" className="text-2xl text-forest">Mesure d’audience</h2>
            <p className="mt-3">
              Avec votre accord, le site comptabilise les vues de l’accueil, des actualités,
              des articles publiés, de la page Association et du contact. Une visite commence à la
              première vue dans un onglet ou après 30 minutes sans nouvelle vue. La mesure ne calcule pas de visiteurs uniques.
            </p>
            <p className="mt-3">
              Seuls des compteurs quotidiens sont conservés sur le serveur, pour les 90 jours
              calendaires les plus récents. La mesure n’utilise ni cookie analytique, ni identifiant
              de compte ou de navigateur, ni adresse IP conservée dans les statistiques. Les
              adresses réseau peuvent servir temporairement à limiter les requêtes abusives.
            </p>
            <p className="mt-3">
              Votre choix est mémorisé dans ce navigateur pendant 180 jours. En cas d’accord,
              l’heure de la dernière vue reste dans l’onglet pour compter les visites. Vous pouvez
              retirer votre accord ici à tout moment. Cela arrête le suivi pour les prochaines vues.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="secondaire" size="petit" aria-pressed={audience === 'accepted'}
                onClick={() => setTrafficPreference('accepted')}>Autoriser la mesure d’audience</Button>
              <Button variant="secondaire" size="petit" aria-pressed={audience === 'declined'}
                onClick={() => setTrafficPreference('declined')}>Refuser la mesure d’audience</Button>
            </div>
            <p className="mt-2 text-sm text-mist" role="status">
              {audience === 'accepted' ? 'Mesure autorisée.' : audience === 'declined' ? 'Mesure refusée.' : 'Mesure désactivée.'}
            </p>
          </section>
          <section aria-labelledby="pc-services">
            <h2 id="pc-services" className="text-2xl text-forest">Services externes</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5">
              <li><strong>Google</strong> transmet l’identité et l’adresse vérifiée lors d’une connexion Google. Une liaison avec un compte existant se fait à votre demande. Si un membre choisit sa photo Google comme avatar, votre navigateur la charge depuis Google, sans adresse de page d’origine, quand cet avatar s’affiche.</li>
              <li>
                <strong>Resend</strong> (Plus Five Five, Inc., San Francisco, États-Unis) envoie, en qualité de
                sous-traitant, les e-mails du site : invitations, liens de sécurité, confirmations d’abonnement,
                réponses au contact et newsletter. Il reçoit l’adresse du destinataire et le contenu de l’e-mail ;
                pour la newsletter, il conserve aussi la liste des abonnés et leur statut. Selon Resend, ses données
                sont stockées aux États-Unis ; les transferts reposent sur les clauses contractuelles types de la
                Commission européenne et sur sa certification au Data Privacy Framework UE–États-Unis. Ses journaux
                d’envoi sont conservés 30 jours. Le suivi des ouvertures et des clics n’est pas activé.
              </li>
              <li><strong>Fonds de carte</strong> — lorsque la carte devient visible, votre navigateur charge les tuiles du fond affiché auprès d’OpenStreetMap, de la Géoplateforme IGN ou d’OpenMaps.fr (OpenHikingMap). Avec le Plan IGN, il charge aussi les tuiles des options topographiques actives. Le fournisseur reçoit votre adresse IP, l’origine du site et la zone consultée. Le choix du fond et des options disparaît à la fermeture de la carte. Les requêtes de tuiles excluent l’adresse de la page, les identifiants, les jetons, les cookies de session du site et le fichier GPX.</li>
              <li><strong>Services IGN utilisés par le serveur</strong> — le serveur de l’association transmet les adresses recherchées en administration et les coordonnées des points à enrichir dans un parcours GPX.</li>
              <li><strong>YouTube</strong> fournit le lecteur des vidéos d’articles. Aucun contenu YouTube n’est chargé tant que vous n’avez pas cliqué sur « Lire la vidéo ». Après ce clic, le lecteur (domaine youtube-nocookie.com) se connecte aux serveurs de Google et peut enregistrer des informations sur votre appareil, selon les règles de Google.</li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  )
}

/** Page Accessibilité — engagement RGAA honnête (brief : ne pas présenter
 *  une simple barre d'outils comme preuve de conformité) */
export function Accessibilite() {
  return (
    <div>
      <PageHead
        titre="Accessibilité"
        sousTitre="L'accessibilité est intégrée dès la conception, sur le site public comme dans l'espace d'administration."
      />
      <div className="mx-auto max-w-3xl px-4 py-10">
        <div className="flex flex-col gap-6 rounded-2xl border border-line bg-white p-6 md:p-10">
          <section aria-labelledby="acc-etat">
            <h2 id="acc-etat" className="text-2xl text-forest">État de conformité</h2>
            <p className="mt-3">
              Le niveau de conformité sera établi après un audit. Les réglages disponibles
              permettent d’adapter l’affichage à vos besoins.
            </p>
          </section>

          <section aria-labelledby="acc-dispositions">
            <h2 id="acc-dispositions" className="text-2xl text-forest">Dispositions prises dès la conception</h2>
            <ul className="mt-3 grid gap-3">
              <li className="flex items-start gap-3 rounded-xl bg-sand p-4">
                <Palette aria-hidden="true" className="mt-1 h-6 w-6 shrink-0 text-forest" />
                <span>
                  <strong>Contrastes</strong> — Le panneau d’accessibilité permet de renforcer le contraste
                  et de mieux distinguer certains éléments.
                </span>
              </li>
              <li className="flex items-start gap-3 rounded-xl bg-sand p-4">
                <Keyboard aria-hidden="true" className="mt-1 h-6 w-6 shrink-0 text-forest" />
                <span>
                  <strong>Navigation clavier</strong> — Un lien d’évitement permet d’aller directement
                  au contenu principal. L’option de repères renforcés accentue le focus.
                </span>
              </li>
              <li className="flex items-start gap-3 rounded-xl bg-sand p-4">
                <TextQuote aria-hidden="true" className="mt-1 h-6 w-6 shrink-0 text-forest" />
                <span>
                  <strong>Structure et contenu</strong> : HTML sémantique (header, nav, main,
                  article, aside), hiérarchie de titres correcte, textes alternatifs pour les
                  images, zone visuelle standardisée pour les cartes d'articles avec alternatives
                  textuelles complètes.
                </span>
              </li>
              <li className="flex items-start gap-3 rounded-xl bg-sand p-4">
                <Ear aria-hidden="true" className="mt-1 h-6 w-6 shrink-0 text-forest" />
                <span>
                  <strong>Lecteurs d'écran</strong> : libellés explicites pour les formulaires,
                  messages d'erreur en <code>role="alert"</code>, notifications en zone live,
                  fenêtres modales avec <code>aria-modal</code> et gestion du focus, carrousel
                  contrôlable et pausable avec <code>aria-roledescription</code>.
                </span>
              </li>
              <li className="flex items-start gap-3 rounded-xl bg-sand p-4">
                <Search aria-hidden="true" className="mt-1 h-6 w-6 shrink-0 text-forest" />
                <span>
                  <strong>Affichage</strong> — La taille du texte est réglable. Les graphiques de
                  statistiques disposent de tableaux de valeurs.
                </span>
              </li>
              <li className="flex items-start gap-3 rounded-xl bg-sand p-4">
                <Compass aria-hidden="true" className="mt-1 h-6 w-6 shrink-0 text-forest" />
                <span>
                  <strong>Mouvements</strong> — L’option « Réduire les animations » du panneau
                  d’accessibilité arrête le défilement de la bannière et des articles à la une.
                  Le réglage tient aussi compte de la préférence du système.
                </span>
              </li>
            </ul>
          </section>

          <section aria-labelledby="acc-typo">
            <h2 id="acc-typo" className="text-2xl text-forest">Lisibilité et ergonomie</h2>
            <p className="mt-3">
              Le panneau propose une lecture facilitée, des réglages d’espacement et l’option
              de souligner les liens.
            </p>
          </section>

          <section aria-labelledby="acc-retour">
            <h2 id="acc-retour" className="text-2xl text-forest">Signaler un problème</h2>
            <p className="mt-3">
              Si vous rencontrez une difficulté d'accès à un contenu ou à une fonctionnalité,
              signalez-la via le{' '}
              <Link to="/contact" className="font-bold underline underline-offset-4">
                formulaire de contact
              </Link>{' '}
              en décrivant la page et l’action concernées.
            </p>
          </section>
        </div>
      </div>
    </div>
  )
}
