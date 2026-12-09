import { HttpException, HttpStatus } from '@nestjs/common';
import { decodeFilename } from './pdf-document.js';

/** Refus documentaire dont le message, sans détail interne, est transmis tel quel à l'administrateur. */
export class DocumentRejectedError extends HttpException {
  constructor(message: string, status = HttpStatus.UNSUPPORTED_MEDIA_TYPE) {
    super(message, status);
  }
}

/**
 * Aperçu de plus de 200 pages : refus métier constaté après conversion. L'original reste sûr et téléchargeable,
 * il n'est donc pas bloqué comme un document dangereux.
 */
export class DocumentPageLimitError extends DocumentRejectedError {
  constructor() {
    super('Ce document dépasse la limite autorisée de 200 pages. Veuillez le raccourcir ou le diviser en plusieurs documents.',
      HttpStatus.UNPROCESSABLE_ENTITY);
  }
}

export const documentMaxBytes = 20 * 1024 * 1024;
// Les présentations embarquent souvent photos et vidéos : 50 Mio, accordés selon l'extension puis
// confirmés par le worker, qui exige une vraie structure de présentation.
export const presentationMaxBytes = 50 * 1024 * 1024;
export const documentPreviewMaxBytes = 20 * 1024 * 1024;
export const documentPageSize = 50;
// Une page CSV s'arrête aussi vers 200 000 caractères : les cellules restent complètes
// (8 192 caractères au plus, contrôlés à l'import) sans réponse démesurée pour le navigateur.
export const csvPageCharacters = 200_000;
const mimeTypes = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  rtf: 'application/rtf',
  txt: 'text/plain',
  csv: 'text/csv',
} as const;
export type DocumentExtension = keyof typeof mimeTypes;
export type DocumentUpload = { buffer: Buffer; originalname: string; mimetype: string };

export function isDocumentExtension(value: string): value is DocumentExtension {
  return Object.hasOwn(mimeTypes, value);
}

export function isTextDocument(extension: string): extension is 'txt' | 'csv' {
  return extension === 'txt' || extension === 'csv';
}

export function documentSizeLimit(extension: string) {
  return extension === 'pptx' || extension === 'odp' ? presentationMaxBytes : documentMaxBytes;
}

export function validatedDocument(file?: DocumentUpload) {
  if (!file?.buffer.length) throw new DocumentRejectedError('Le document est vide.', HttpStatus.BAD_REQUEST);
  const originalName = decodeFilename(file.originalname).trim();
  const extension = /\.([a-z0-9]{2,4})$/i.exec(originalName)?.[1]?.toLowerCase() ?? '';
  if (/[/\\:<>|?*"\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(originalName)
    || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(originalName) || Array.from(originalName).length > 255)
    throw new DocumentRejectedError('Le nom du document est invalide.', HttpStatus.BAD_REQUEST);
  if (['doc', 'xls', 'ppt'].includes(extension))
    throw new DocumentRejectedError('Les anciens formats Office binaires sont refusés. Enregistrez une copie au format DOCX, XLSX ou PPTX.');
  if (!isDocumentExtension(extension))
    throw new DocumentRejectedError('Extension non autorisée. Formats acceptés : DOCX, XLSX, PPTX, ODT, ODS, ODP, TXT, CSV et RTF.');
  if (file.buffer.length > documentSizeLimit(extension))
    throw new DocumentRejectedError(documentSizeLimit(extension) === presentationMaxBytes
      ? 'La présentation dépasse 50 Mio.' : 'Le document dépasse 20 Mio (50 Mio pour une présentation PPTX ou ODP).',
    HttpStatus.PAYLOAD_TOO_LARGE);
  const mimeType = mimeTypes[extension];
  const declared = file.mimetype.split(';', 1)[0].toLowerCase().trim();
  const permitted = new Set([mimeType, 'application/octet-stream']);
  if (extension === 'csv') permitted.add('application/vnd.ms-excel').add('text/plain');
  if (extension === 'rtf') permitted.add('text/rtf');
  if (!isTextDocument(extension) && extension !== 'rtf') permitted.add('application/zip');
  if (!permitted.has(declared)) throw new DocumentRejectedError('Le type de fichier déclaré ne correspond pas à l’extension.');
  return { data: file.buffer, originalName, extension, mimeType };
}

export function documentText(data: Buffer<ArrayBufferLike>) {
  const bom = data.subarray(0, 2).toString('hex');
  const encoding = bom === 'fffe' ? 'utf-16le' : bom === 'feff' ? 'utf-16be' : 'utf-8';
  let text: string;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(data);
  } catch {
    throw new DocumentRejectedError('Encodage non reconnu. Utilisez UTF-8 ou UTF-16 avec marque d’encodage.', HttpStatus.BAD_REQUEST);
  }
  // Les caractères non imprimables et les signatures de documents déguisés ne sont pas du texte de médiathèque.
  if (!text.trim() || /[^\P{Cc}\r\n\t]/u.test(text) || /^\s*(?:%PDF-|#!|<\?xml\b|<!doctype\b|<html\b|<svg\b|<script\b)/i.test(text))
    throw new DocumentRejectedError('Le contenu n’est pas un fichier texte autorisé.', HttpStatus.BAD_REQUEST);
  if (text.length > 2_000_000) throw new DocumentRejectedError('Le fichier texte dépasse deux millions de caractères.', HttpStatus.BAD_REQUEST);
  return text;
}

function csvDelimiter(text: string) {
  let quoted = false;
  let commas = 0;
  let semicolons = 0;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    if (quoted) continue;
    if (char === '\n' || char === '\r') break;
    if (char === ',') commas++;
    if (char === ';') semicolons++;
  }
  return semicolons > commas ? ';' : ',';
}

export function csvPage(text: string, page: number) {
  const separator = csvDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let state: 'plain' | 'quoted' | 'closed' = 'plain';
  let total = 0;
  let pages = 1;
  let pageRows = 0;
  let pageCharacters = 0;
  let firstRow = 0;
  const fail = () => { throw new DocumentRejectedError('CSV invalide ou hors limites (20 000 lignes, 128 colonnes, 8 192 caractères par cellule).', HttpStatus.BAD_REQUEST); };
  const addCell = () => {
    if (row.length === 128) fail();
    row.push(cell);
    cell = '';
    state = 'plain';
  };
  const addRow = () => {
    addCell();
    if (++total > 20_000) fail();
    const characters = row.reduce((sum, value) => sum + value.length, 0);
    if (pageRows && (pageRows === documentPageSize || pageCharacters + characters > csvPageCharacters)) {
      pages++;
      pageRows = 0;
      pageCharacters = 0;
    }
    pageRows++;
    pageCharacters += characters;
    if (pages === page) {
      firstRow ||= total;
      rows.push(row);
    }
    row = [];
  };
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (state === 'quoted') {
      if (char !== '"') cell += char;
      else if (text[index + 1] === '"') { cell += '"'; index++; }
      else state = 'closed';
    } else if (char === separator) {
      addCell();
    } else if (char === '\r' || char === '\n') {
      addRow();
      if (char === '\r' && text[index + 1] === '\n') index++;
    } else if (state === 'closed') {
      fail();
    } else if (char === '"') {
      if (cell.length) fail();
      state = 'quoted';
    } else {
      cell += char;
    }
    if (cell.length > 8192) fail();
  }
  if (state === 'quoted') fail();
  if (cell || row.length || state === 'closed') addRow();
  return { rows, total, page, totalPages: pages, firstRow };
}

function endOfText(text: string, index: number) {
  return /[\udc00-\udfff]/.test(text.charAt(index)) ? index + 1 : index;
}

export function textPreview(data: Buffer, extension: 'txt' | 'csv', page = 1) {
  const text = documentText(data);
  if (extension === 'csv') return { kind: 'csv' as const, ...csvPage(text, page) };
  const start = (page - 1) * 16_000;
  const end = start + 16_000;
  // Découpage par unités UTF-16, en évitant les demi-paires aux limites de la page.
  return { kind: 'txt' as const, text: text.slice(endOfText(text, start), endOfText(text, end)), page, totalPages: Math.ceil(text.length / 16_000) };
}
