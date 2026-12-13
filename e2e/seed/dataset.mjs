// Jeu de données E2E déterministe, partagé par le seed (conteneur) et les tests Playwright (hôte).
// Identités entièrement fictives sur le domaine réservé .test (RFC 2606) : aucun courriel ne peut être délivré.
// Les mots de passe ne figurent pas ici : un mot de passe aléatoire commun est généré dans e2e/.state/e2e.env.

export const accounts = {
  admin: { email: 'alice.admin@projetassos.test', firstName: 'Alice', lastName: 'Administratrice', role: 'ADMIN' },
  member: { email: 'bruno.martin@projetassos.test', firstName: 'Bruno', lastName: 'Martin', role: 'USER' },
  replier: { email: 'chloe.durand@projetassos.test', firstName: 'Chloé', lastName: 'Durand', role: 'USER' },
  // Réservé aux scénarios de courriel (réinitialisation, liens) : jamais utilisé pour se connecter en parallèle.
  mail: { email: 'david.petit@projetassos.test', firstName: 'David', lastName: 'Petit', role: 'USER' },
  suspended: { email: 'emile.leroy@projetassos.test', firstName: 'Émile', lastName: 'Leroy', role: 'USER' },
  // Comptes dédiés à un seul scénario fonctionnel : les modifications de l'un n'influencent jamais les autres.
  resetter: { email: 'fanny.reinit@projetassos.test', firstName: 'Fanny', lastName: 'Reinit', role: 'USER' },
  profile: { email: 'gabriel.profil@projetassos.test', firstName: 'Gabriel', lastName: 'Profil', role: 'USER' },
  password: { email: 'helene.motdepasse@projetassos.test', firstName: 'Hélène', lastName: 'Motdepasse', role: 'USER' },
  sessions: { email: 'ines.sessions@projetassos.test', firstName: 'Inès', lastName: 'Sessions', role: 'USER' },
  author: { email: 'jules.auteur@projetassos.test', firstName: 'Jules', lastName: 'Auteur', role: 'USER' },
  responder: { email: 'karine.reponse@projetassos.test', firstName: 'Karine', lastName: 'Reponse', role: 'USER' },
  promoted: { email: 'louis.role@projetassos.test', firstName: 'Louis', lastName: 'Role', role: 'USER' },
  toSuspend: { email: 'manon.suspension@projetassos.test', firstName: 'Manon', lastName: 'Suspension', role: 'USER' },
  keyboard: { email: 'noe.clavier@projetassos.test', firstName: 'Noé', lastName: 'Clavier', role: 'USER' },
};

/** Comptes de remplissage pour la pagination de l'administration (jamais connectés). */
export const paginationAccounts = Array.from({ length: 12 }, (_, index) => {
  const number = String(index + 1).padStart(2, '0');
  return { email: `pagination.${number}@projetassos.test`, firstName: 'Pagination', lastName: `Membre ${number}`, role: 'USER' };
});

/** Invitation créée par l'administration pendant la recette (l'adresse n'existe pas dans le seed). */
export const invitation = { email: 'nina.invitee@projetassos.test', firstName: 'Nina', lastName: 'Invitee' };

/**
 * Entrées de journal propres aux scénarios de pagination et de suppression filtrée : datées de janvier 2026,
 * de type « Décoration », elles se distinguent de toutes les entrées produites par le seed et par les tests.
 */
export const journalFixtures = {
  count: 25,
  marker: 'Réglage de décoration de recette',
  month: '2026-01',
};

export const association = {
  description: 'Association fictive utilisée exclusivement pour la recette automatisée.',
  city: 'Recetteville',
  email: 'contact@projetassos.test',
};

export const categories = [
  { name: 'Randonnées de recette', navigationGroup: 'SECTIONS' },
  { name: 'Vie associative de recette', navigationGroup: 'SECTIONS' },
  { name: 'Archives de recette', navigationGroup: 'ARCHIVES' },
];

export const tags = ['Nature (recette)', 'Bénévolat (recette)'];

export const media = {
  cover: { name: 'Lac de recette', alt: 'Lac fictif entouré de collines, image générée pour la recette' },
  illustration: { name: 'Sentier de recette', alt: 'Sentier fictif, image générée pour la recette' },
  gpx: { name: 'Boucle du lac de recette', file: 'boucle-du-lac-de-recette.gpx' },
  document: { name: 'Compte rendu de recette', file: 'compte-rendu-de-recette.rtf' },
};

export const articles = {
  trail: {
    title: 'Sortie découverte au lac de recette',
    paragraph: 'Une boucle tranquille autour du lac fictif, pensée pour vérifier l’affichage des parcours.',
  },
  assembly: {
    title: 'Assemblée générale de recette',
    paragraph: 'Compte rendu fictif de l’assemblée générale, avec un document joint converti par le service documentaire.',
  },
  draft: {
    title: 'Brouillon du programme de printemps (recette)',
    paragraph: 'Brouillon non publié : il ne doit jamais apparaître sur le site public.',
  },
};

export const comments = {
  root: 'Très belle sortie, le parcours était bien balisé.',
  // Commentaire réservé au scénario de modération (modifié puis supprimé par l'administration).
  moderation: 'Commentaire à modérer pendant la recette.',
  reply: 'Merci Bruno, rendez-vous à la prochaine sortie !',
  assembly: 'Merci pour ce compte rendu détaillé.',
};

export const contactMessages = [
  { prenom: 'Gaston', nom: 'Visiteur', email: 'gaston.visiteur@projetassos.test', sujet: 'Question sur les sorties (recette)',
    message: 'Bonjour, les sorties sont-elles ouvertes aux débutants ? Message fictif de recette.' },
  { prenom: 'Hélène', nom: 'Curieuse', email: 'helene.curieuse@projetassos.test', sujet: 'Adhésion (recette)',
    message: 'Comment adhérer à l’association ? Message fictif de recette.' },
];

/** Fréquentation des 7 derniers jours : valeurs fixes, pour des statistiques prévisibles. */
export const traffic = [
  { page: 'HOME', pageViews: [12, 15, 9, 20, 18, 11, 14], visits: [8, 10, 6, 13, 12, 7, 9] },
  { page: 'NEWS', pageViews: [5, 7, 4, 9, 6, 3, 8], visits: [4, 5, 3, 6, 5, 2, 6] },
];
