import { HttpStatus } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { DocumentRejectedError, documentMaxBytes, documentText, presentationMaxBytes, textPreview, validatedDocument } from './document-input.js';

const file = (originalname: string, buffer = Buffer.from('association'), mimetype = 'application/octet-stream') =>
  ({ originalname, buffer, mimetype });

/** Vérifie le statut HTTP et renvoie le message transmis à l'administrateur. */
function rejection(action: () => unknown, status: HttpStatus) {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(DocumentRejectedError);
    expect((error as DocumentRejectedError).getStatus()).toBe(status);
    return (error as DocumentRejectedError).message;
  }
  throw new Error('Refus attendu.');
}

describe('Réception des documents', () => {
  it.each(['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'txt', 'csv'])('sélectionne la validation selon le format %s', extension => {
    expect(validatedDocument(file(`Réunion.${extension}`))).toMatchObject({ extension, originalName: `Réunion.${extension}` });
  });

  it.each(['doc', 'xls', 'ppt', 'docm', 'html', 'zip', '7z', 'rar', 'js', 'exe'])('refuse l’extension %s', extension => {
    rejection(() => validatedDocument(file(`réunion.${extension}`)), HttpStatus.UNSUPPORTED_MEDIA_TYPE);
  });

  it('impose la limite exacte, un fichier non vide et un nom sans chemin', () => {
    expect(validatedDocument(file('limite.docx', Buffer.alloc(documentMaxBytes))).data.length).toBe(documentMaxBytes);
    expect(rejection(() => validatedDocument(file('limite.docx', Buffer.alloc(documentMaxBytes + 1))), HttpStatus.PAYLOAD_TOO_LARGE))
      .toContain('20 Mio');
    expect(rejection(() => validatedDocument(file('vide.txt', Buffer.alloc(0))), HttpStatus.BAD_REQUEST)).toBe('Le document est vide.');
    rejection(() => validatedDocument(file('../réunion.txt')), HttpStatus.BAD_REQUEST);
    rejection(() => validatedDocument(file('réunion.txt', Buffer.from('texte'), 'text/html')), HttpStatus.UNSUPPORTED_MEDIA_TYPE);
  });

  it('accorde 50 Mio aux seules présentations, selon l’extension', () => {
    for (const extension of ['pptx', 'odp']) {
      expect(validatedDocument(file(`limite.${extension}`, Buffer.alloc(presentationMaxBytes))).data.length).toBe(presentationMaxBytes);
      expect(rejection(() => validatedDocument(file(`trop.${extension}`, Buffer.alloc(presentationMaxBytes + 1))), HttpStatus.PAYLOAD_TOO_LARGE))
        .toBe('La présentation dépasse 50 Mio.');
    }
    // Entre 20 et 50 Mio, les autres formats restent refusés ; le worker vérifie ensuite qu'un « .pptx » en est vraiment un.
    for (const extension of ['docx', 'xlsx', 'odt', 'ods', 'txt', 'csv', 'rtf'])
      rejection(() => validatedDocument(file(`gros.${extension}`, Buffer.alloc(documentMaxBytes + 1))), HttpStatus.PAYLOAD_TOO_LARGE);
  });

  it('conserve les accents et refuse le binaire et le document HTML déguisé', () => {
    expect(documentText(Buffer.from('équipe', 'utf8'))).toBe('équipe');
    expect(documentText(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('équipe', 'utf16le')]))).toBe('équipe');
    rejection(() => documentText(Buffer.from([0x61, 0, 0x62, 0x01])), HttpStatus.BAD_REQUEST);
    rejection(() => documentText(Buffer.from('<html><body>Texte</body></html>')), HttpStatus.BAD_REQUEST);
    const text = 'a'.repeat(15_999) + '😀fin';
    const first = textPreview(Buffer.from(text), 'txt');
    const second = textPreview(Buffer.from(text), 'txt', 2);
    if (first.kind !== 'txt' || second.kind !== 'txt') throw new Error('Aperçu texte attendu.');
    expect(first.text + second.text).toBe(text);
  });

  it('renvoie des cellules littérales, même avec formules, balises et valeurs multilignes', () => {
    const csv = Buffer.from('Nom;Note\r\n"Équipe, A";"Deux\nlignes et ""guillemets"""\r\n"=2+2";"<em>texte</em>"');
    expect(textPreview(csv, 'csv')).toMatchObject({
      rows: [['Nom', 'Note'], ['Équipe, A', 'Deux\nlignes et "guillemets"'], ['=2+2', '<em>texte</em>']], total: 3,
    });
    const many = Buffer.from('A,B\n'.repeat(102));
    expect(textPreview(many, 'csv', 3)).toMatchObject({ rows: [['A', 'B'], ['A', 'B']], total: 102 });
    expect(textPreview(many, 'csv', 3)).toMatchObject({ totalPages: 3, firstRow: 101 });
    // Aucune troncature silencieuse : cellules longues et colonnes nombreuses restent complètes.
    const wide = Buffer.from(Array.from({ length: 128 }, (_, index) => `c${index}`).join(',') + '\n' + 'b'.repeat(8192));
    expect(textPreview(wide, 'csv')).toMatchObject({ rows: [expect.arrayContaining(['c127']), ['b'.repeat(8192)]], totalPages: 1 });
    // 40 lignes de 8 000 caractères : coupure vers 200 000 caractères, avant la limite de 50 lignes.
    const heavy = Buffer.from(Array.from({ length: 40 }, () => 'x'.repeat(8000)).join('\n'));
    const first = textPreview(heavy, 'csv');
    const last = textPreview(heavy, 'csv', 2);
    expect(first).toMatchObject({ total: 40, totalPages: 2, firstRow: 1 });
    expect(last).toMatchObject({ firstRow: 26 });
    if (first.kind !== 'csv' || last.kind !== 'csv') throw new Error('Aperçu CSV attendu.');
    expect(first.rows.length + last.rows.length).toBe(40);
    rejection(() => textPreview(Buffer.from('A,B\n"non fermé,B'), 'csv'), HttpStatus.BAD_REQUEST);
    rejection(() => textPreview(Buffer.from('A'.repeat(8193)), 'csv'), HttpStatus.BAD_REQUEST);
  });
});
