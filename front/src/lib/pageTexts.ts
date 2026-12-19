import { siteContentPath, usePublicResource } from './publicContent'
import type { SiteContent } from './publicContent'

/**
 * Textes de présentation administrables des pages publiques. Les valeurs (textes d'origine compris)
 * et les longueurs maximales viennent de l'API (back/src/content/page-texts.ts) : l'interface ne
 * connaît que la liste des textes de chaque page.
 */
export type PageTexts = {
  HOME: { featuredTitle: string; recentTitle: string; associationTitle: string; associationText: string }
  NEWS: { title: string; introduction: string }
  ASSOCIATION: { title: string; introduction: string; coordinatesTitle: string }
  CONTACT: { title: string; introduction: string; formTitle: string; coordinatesTitle: string }
}
export type EditablePage = keyof PageTexts

/**
 * Textes d'une page, lus dans les données communes du site. ContentGate attend ces données avant
 * d'afficher une page publique : elles sont donc présentes au premier rendu, sans décalage.
 */
export function usePageTexts<P extends EditablePage>(page: P): PageTexts[P] {
  const { data } = usePublicResource<SiteContent>(siteContentPath)
  return data!.pageTexts[page]
}

/** Lecture d'administration d'une page : textes, contraintes de chaque champ et révision. */
export interface AdminPageTexts<P extends EditablePage = EditablePage> {
  page: P
  texts: PageTexts[P]
  revision: string
  customized: boolean
  updatedAt: string | null
  fields: { key: keyof PageTexts[P] & string; fallback: string; max: number; multiline: boolean; required: boolean }[]
}

export const pageTextsPath = (page: EditablePage) => `/admin/page-texts/${page}`
