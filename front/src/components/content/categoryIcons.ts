import {
  Activity, Apple, AudioLines, Baby, Bike, BookOpen, CalendarDays, Camera, CaseUpper, ChefHat,
  CircleDot, Clapperboard, ClipboardList, CloudSun, Compass, Dices, Drama, Dumbbell, Flower2,
  Footprints, GitFork, HandHeart, Heart, Landmark, Leaf, MapPin, Mountain, Music, Paintbrush,
  Palette, PartyPopper, PersonStanding, Plane, Scissors, Spade, Target, Tent, TreePine, Trophy,
  Users, Utensils, Volleyball,
} from 'lucide-react'

// Les identifiants sont conservés en base et validés dans CategoryVisualDto.
export const categoryIconGroups = [
  { label: 'Sports et activités physiques', items: [
    { id: 'footprints', label: 'Marche', Icon: Footprints, keywords: 'randonnée balade pédestre trek marcheur empreintes' },
    { id: 'bike', label: 'Vélo', Icon: Bike, keywords: 'cyclisme vtt bicyclette' },
    { id: 'person-standing', label: 'Gymnastique', Icon: PersonStanding, keywords: 'GEA entretien exercices étirement danse bal chorégraphie' },
    { id: 'activity', label: 'Course', Icon: Activity, keywords: 'activité courir running footing jogging athlétisme' },
    { id: 'dumbbell', label: 'Musculation', Icon: Dumbbell, keywords: 'sport gym fitness entraînement' },
    { id: 'circle-dot', label: 'Pétanque', Icon: CircleDot, keywords: 'boules cochonnet boulodrome' },
    { id: 'target', label: 'Tir', Icon: Target, keywords: 'cible précision tir à l’arc fléchettes' },
    { id: 'volleyball', label: 'Volley', Icon: Volleyball, keywords: 'volleyball ballon équipe sport collectif' },
    { id: 'trophy', label: 'Tournois', Icon: Trophy, keywords: 'compétition championnat coupe concours' },
  ] },
  { label: 'Nature et environnement', items: [
    { id: 'mountain', label: 'Montagne', Icon: Mountain, keywords: 'sommet alpin escalade relief' },
    { id: 'tree-pine', label: 'Forêt', Icon: TreePine, keywords: 'arbre bois nature plein air' },
    { id: 'leaf', label: 'Nature', Icon: Leaf, keywords: 'feuille écologie plantes environnement' },
    { id: 'apple', label: 'Verger', Icon: Apple, keywords: 'pomme fruit arbre fruitier arboriculture' },
    { id: 'cloud-sun', label: 'Météo', Icon: CloudSun, keywords: 'soleil nuage prévisions climat' },
    { id: 'flower-2', label: 'Jardinage', Icon: Flower2, keywords: 'fleur jardin potager plantes semis' },
    { id: 'tent', label: 'Camping', Icon: Tent, keywords: 'tente camp bivouac plein air' },
  ] },
  { label: 'Arts et activités créatives', items: [
    { id: 'music', label: 'Musique', Icon: Music, keywords: 'concert chant chorale instrument notes' },
    { id: 'audio-lines', label: 'Enregistrement', Icon: AudioLines, keywords: 'son audio radio podcast voix' },
    { id: 'camera', label: 'Photographie', Icon: Camera, keywords: 'photo appareil image' },
    { id: 'palette', label: 'Aquarelle', Icon: Palette, keywords: 'peinture dessin création arts plastiques couleur' },
    { id: 'paintbrush', label: 'Peinture', Icon: Paintbrush, keywords: 'pinceau aquarelle toile décoration' },
    { id: 'scissors', label: 'Couture', Icon: Scissors, keywords: 'création tissu textile patchwork bobine ciseaux broderie' },
  ] },
  { label: 'Jeux et loisirs', items: [
    { id: 'spade', label: 'Jeux de cartes', Icon: Spade, keywords: 'cartes pique belote tarot bridge poker' },
    { id: 'dices', label: 'Jeux de société', Icon: Dices, keywords: 'jeux plateau dés ludothèque' },
    { id: 'letters', label: 'Scrabble', Icon: CaseUpper, keywords: 'lettres mots tuiles alphabet' },
    { id: 'baby', label: 'Enfants', Icon: Baby, keywords: 'jeunesse famille activités enfants' },
    { id: 'chef-hat', label: 'Cuisine', Icon: ChefHat, keywords: 'recette gastronomie atelier culinaire' },
  ] },
  { label: 'Culture et patrimoine', items: [
    { id: 'git-fork', label: 'Généalogie', Icon: GitFork, keywords: 'famille ancêtres arbre généalogique histoire filiation' },
    { id: 'landmark', label: 'Patrimoine', Icon: Landmark, keywords: 'monument musée histoire architecture' },
    { id: 'drama', label: 'Théâtre', Icon: Drama, keywords: 'spectacle scène comédie' },
    { id: 'clapperboard', label: 'Cinéma', Icon: Clapperboard, keywords: 'film projection vidéo' },
    { id: 'book-open', label: 'Lecture', Icon: BookOpen, keywords: 'livre bibliothèque littérature' },
    { id: 'plane', label: 'Voyage', Icon: Plane, keywords: 'vacances tourisme avion excursion' },
    { id: 'compass', label: 'Découverte', Icon: Compass, keywords: 'orientation exploration sortie' },
    { id: 'map-pin', label: 'Lieu', Icon: MapPin, keywords: 'destination adresse carte' },
  ] },
  { label: 'Administration et vie associative', items: [
    { id: 'clipboard-list', label: 'Administration', Icon: ClipboardList, keywords: 'presse-papiers documents gestion dossier secrétariat' },
    { id: 'users', label: 'Réunions', Icon: Users, keywords: 'groupe assemblée conseil adhérents' },
    { id: 'calendar-days', label: 'Événements', Icon: CalendarDays, keywords: 'agenda calendrier rendez-vous' },
    { id: 'party-popper', label: 'Fête', Icon: PartyPopper, keywords: 'célébration animation festival anniversaire' },
    { id: 'utensils', label: 'Repas', Icon: Utensils, keywords: 'déjeuner dîner buffet banquet table' },
    { id: 'hand-heart', label: 'Bénévolat', Icon: HandHeart, keywords: 'bénévole engagement solidarité aide' },
    { id: 'heart', label: 'Entraide', Icon: Heart, keywords: 'cœur soutien partage solidarité' },
  ] },
]

export const categoryIcons = categoryIconGroups.flatMap(group => group.items)

function searchKey(value: string) {
  return value.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').trim()
}

export function searchCategoryIcons(query: string) {
  const terms = searchKey(query).split(/\s+/)
  return categoryIconGroups.map(group => ({
    ...group,
    items: group.items.filter(item => {
      const searchable = searchKey(`${item.label} ${item.keywords} ${item.id} ${group.label}`)
      return terms.every(term => searchable.includes(term))
    }),
  })).filter(group => group.items.length)
}
