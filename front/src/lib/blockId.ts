// Identifiant local d’un bloc pendant l’édition. Le serveur attribue l’identifiant définitif à l’enregistrement.
let sequence = 0

export function newBlockId(prefix = 'blk'): string {
  return `${prefix}-${++sequence}-${Math.random().toString(36).slice(2, 7)}`
}
