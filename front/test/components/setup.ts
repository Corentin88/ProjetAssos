import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// Compléments limités à ce que jsdom n'implémente pas et que les composants utilisent réellement.

afterEach(() => {
  cleanup()
  localStorage.clear()
})

// Préférences système (thème, animations) : aucune préférence active par défaut.
if (!window.matchMedia) {
  window.matchMedia = (query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: () => undefined, removeEventListener: () => undefined,
    addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
  }) as MediaQueryList
}

// <dialog> natif : ouverture modale et fermeture avec l'événement « close » attendu par les composants.
if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.setAttribute('open', '') }
}
if (!HTMLDialogElement.prototype.close) {
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    if (!this.hasAttribute('open')) return
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
}

// ProseMirror mesure la sélection pour la rendre visible ; jsdom ne calcule aucune mise en page.
const emptyRect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) }
Range.prototype.getBoundingClientRect = () => emptyRect as DOMRect
Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList
Element.prototype.scrollIntoView ??= function scrollIntoView() {}
document.elementFromPoint ??= () => null

// Aperçus et téléchargements : URL factices. Remplacement systématique, car l'implémentation de Node
// refuse les Blob de jsdom.
URL.createObjectURL = vi.fn(() => 'blob:test')
URL.revokeObjectURL = vi.fn()
