import { describe, expect, it } from 'vitest';
import { parseGpx } from './trails.js';

// Fichier fictif : aucune donnée personnelle réelle.
const withMetadata = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Appli Rando 3.2" xmlns="http://www.topografix.com/GPX/1/1"
  xmlns:hr="https://example.test/hr">
  <metadata><author><name>Camille Exemple</name><email id="camille" domain="example.test"/></author>
    <time>2026-05-01T06:00:00Z</time></metadata>
  <wpt lat="48.1" lon="7.1"><name>Parking</name><desc>Voiture</desc></wpt>
  <trk><name>Boucle</name><trkseg>
    <trkpt lat="48" lon="7"><ele>350</ele><time>2026-05-01T06:00:00Z</time>
      <extensions><hr:bpm>92</hr:bpm></extensions></trkpt>
    <trkpt lat="48.01" lon="7.02"><ele>360</ele><time>2026-05-01T06:20:00Z</time></trkpt>
  </trkseg></trk>
</gpx>`;

const bare = `<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>
  <trkpt lat="48" lon="7"/><trkpt lat="48.01" lon="7.02"/></trkseg></trk></gpx>`;

describe('Métadonnées GPX signalées à l’administration', () => {
  it('détecte auteur, logiciel, horodatages, points, notes et extensions sans modifier les mesures', () => {
    const preview = parseGpx(Buffer.from(withMetadata));
    expect(preview.fileMetadata).toEqual({
      times: true, author: true, creator: 'Appli Rando 3.2', waypoints: 1, notes: true, extensions: true,
    });
    expect(preview.details.departureAt).not.toBeNull();
    expect(preview.segments.flat()).toHaveLength(2);
  });

  it('ne signale rien pour un tracé nu', () => {
    expect(parseGpx(Buffer.from(bare)).fileMetadata).toEqual({
      times: false, author: false, creator: '', waypoints: 0, notes: false, extensions: false,
    });
  });
});
