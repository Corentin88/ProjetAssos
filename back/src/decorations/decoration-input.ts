import { ContentInputError } from '../content/content-input.error.js';
import { decorationThemes, isCivilDate } from './decoration-calendar.js';
import type { DecorationPlacementId, DecorationMode, DecorationPeriod, DecorationThemeId } from './decoration-calendar.js';

/** Longueur maximale du message : une ligne compacte sur la page d'accueil, y compris sur smartphone. */
export const maxDecorationMessage = 120;

export type DecorationInput = {
  theme: DecorationThemeId;
  mode: DecorationMode;
  startDate?: string;
  endDate?: string;
  message: string;
  placements: DecorationPlacementId[];
  animations: boolean;
};

export type DecorationData = DecorationPeriod & {
  theme: DecorationThemeId;
  message: string;
  placements: DecorationPlacementId[];
  animations: boolean;
};

// ContentInputError : le filtre HTTP transmet ces messages métier au client.
const fail = (message: string): never => { throw new ContentInputError(message); };

/** Texte simple : ni balise, ni caractère de contrôle, ni retour à la ligne. */
export function decorationMessage(value: string) {
  const message = value.trim().replace(/\s+/g, ' ');
  if (Array.from(message).length > maxDecorationMessage)
    fail(`Le message est limité à ${maxDecorationMessage} caractères.`);
  if (/[<>\p{Cc}\p{Cf}]/u.test(message))
    fail('Le message accepte uniquement du texte simple, sans balise ni caractère invisible.');
  return message;
}

/** Règles communes à la création, à la modification et à la réactivation. `today` est la date civile de Paris. */
export function decorationData(input: DecorationInput, today: string): DecorationData {
  const theme = decorationThemes[input.theme] ?? fail('Choisissez un thème du catalogue.');
  const placements = [...new Set(input.placements)];
  if (!placements.length) fail('Choisissez au moins un emplacement décoré.');
  const unavailable = placements.find(placement => !theme.placements.includes(placement));
  if (unavailable) fail(`L’emplacement ${unavailable} n’est pas proposé par le thème ${theme.name}.`);
  if (input.animations && !theme.animated) fail(`Le thème ${theme.name} n’a pas d’animation.`);

  let startDate = today;
  let endDate: string | null = null;
  if (input.mode === 'SCHEDULED') {
    if (!isCivilDate(input.startDate) || !isCivilDate(input.endDate))
      return fail('Saisissez des dates de début et de fin valides.');
    startDate = input.startDate;
    endDate = input.endDate;
    if (endDate < startDate) fail('La date de fin doit être identique ou postérieure à la date de début.');
    if (endDate < today) fail('Cette période est déjà terminée. Choisissez une date de fin à partir d’aujourd’hui.');
  }

  return { theme: input.theme, startDate, endDate, message: decorationMessage(input.message), placements, animations: input.animations };
}
