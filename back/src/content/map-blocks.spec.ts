import { describe, expect, it } from 'vitest';
import { mapBlockInput, presentMapBlock, storedMapBlock } from './map-blocks.js';
import type { BlockDto } from './content.dto.js';

const block = {
  type: 'randonnee',
  trail: { name: 'Parcours', description: 'Une boucle', durationSeconds: 9027, distance: 8.5,
    elevationGain: 100, elevationLoss: 0, elevationMin: -6, elevationMax: 350, difficulty: 'EASY',
    departureAt: '2026-04-04T09:00:00.000Z', arrivalAt: '2026-04-04T11:30:27.000Z' },
  visibility: { distance: true, duration: true, difficulty: true, description: true, map: true, download: true,
    departure: true, arrival: true, elevationGain: true, elevationLoss: true, elevationMin: true, elevationMax: true },
} satisfies BlockDto;

describe('Sérialisation des blocs Randonnée', () => {
  it('écarte les anciennes propriétés du JSON stocké et des réponses admin et publique', () => {
    const obsoleteMeasure = { estimatedDurationSeconds: 10800 };
    const obsoleteVisibility = { estimatedDuration: true };
    const saved = mapBlockInput(block, 0, null);
    const stored = saved.data as { kind: 'randonnee'; trail: typeof block.trail & { visibility: typeof block.visibility } };
    const previous = {
      ...stored,
      trail: { ...stored.trail, ...obsoleteMeasure, visibility: { ...stored.trail.visibility, ...obsoleteVisibility } },
    };
    expect(mapBlockInput({ ...block, trail: previous.trail, visibility: previous.trail.visibility }, 0, null).data)
      .toEqual(saved.data);
    const previousBlock = storedMapBlock(saved.type, previous)!;
    for (const admin of [true, false]) {
      const displayed = presentMapBlock(previousBlock, 'bloc', admin);
      if (displayed.type !== 'randonnee') throw new Error('Bloc Randonnée attendu.');
      expect(displayed.trail).not.toHaveProperty('estimatedDurationSeconds');
      expect(displayed.visibility).not.toHaveProperty('estimatedDuration');
      expect(displayed.trail).toMatchObject({ durationSeconds: 9027, distance: 8.5, elevationGain: 100 });
      expect(displayed.visibility.departure).toBe(true);
    }
  });

  it.each([null, 0, 9027])('conserve une durée de %s et applique sa visibilité publique', durationSeconds => {
    const saved = mapBlockInput({
      ...block, trail: { ...block.trail, durationSeconds }, visibility: { ...block.visibility, duration: false },
    }, 0, null);
    const stored = storedMapBlock(saved.type, saved.data)!;
    expect(presentMapBlock(stored, 'bloc', true).trail?.durationSeconds).toBe(durationSeconds);
    expect(presentMapBlock(stored, 'bloc', false).trail?.durationSeconds).toBeNull();
  });

  it('convertit la visibilité effective des anciens groupes sans changer les mesures stockées', () => {
    const data = { kind: 'randonnee', trail: { ...block.trail, visibility: {
      dates: false, departure: true, arrival: true, elevation: true, elevationLoss: false,
      altitude: false, elevationMax: true, distance: true, duration: true, difficulty: true, description: true,
      map: false, download: true,
    } } };
    const stored = storedMapBlock('PARAGRAPH', data)!;
    const admin = presentMapBlock(stored, 'bloc', true);
    const publicBlock = presentMapBlock(stored, 'bloc', false);
    if (admin.type !== 'randonnee' || publicBlock.type !== 'randonnee') throw new Error('Bloc Randonnée attendu.');
    expect(admin.visibility).toEqual({ ...block.visibility, departure: false, arrival: false, elevationLoss: false,
      elevationMin: false, elevationMax: false, map: false });
    expect(admin.trail).toEqual(block.trail);
    expect(publicBlock.trail).toMatchObject({ departureAt: null, arrivalAt: null, elevationGain: 100,
      elevationLoss: null, elevationMin: null, elevationMax: null });
    const saved = mapBlockInput({ ...block, trail: admin.trail, visibility: { ...admin.visibility, departure: true } }, 0, null);
    expect(saved.data.trail?.visibility).not.toHaveProperty('dates');
    expect(saved.data.trail?.visibility).not.toHaveProperty('elevation');
    expect(saved.data.trail?.visibility).not.toHaveProperty('altitude');
    expect(presentMapBlock(storedMapBlock(saved.type, saved.data)!, 'bloc', false).trail?.departureAt).toBe(block.trail.departureAt);
  });

  it.each([
    ['distance', 'distance'], ['duration', 'durationSeconds'], ['departure', 'departureAt'], ['arrival', 'arrivalAt'],
    ['elevationGain', 'elevationGain'], ['elevationLoss', 'elevationLoss'], ['elevationMin', 'elevationMin'],
    ['elevationMax', 'elevationMax'], ['difficulty', 'difficulty'], ['description', 'description'],
  ] as const)('masque uniquement %s sur l’article public', (option, measure) => {
    const saved = mapBlockInput({ ...block, visibility: { ...block.visibility, [option]: false } }, 0, null);
    const stored = storedMapBlock(saved.type, saved.data)!;
    expect(presentMapBlock(stored, 'bloc', false).trail).toEqual({
      ...block.trail, [measure]: measure === 'description' ? '' : null,
    });
    expect(presentMapBlock(stored, 'bloc', true).trail).toEqual(block.trail);
  });

  it('conserve les préférences de la carte masquée et le téléchargement indépendant', () => {
    const mapPreview = { segments: [[[47, 6], [48, 7]]] as [number, number][][], elevationSource: 'ign' as const };
    const mapSettings = { slopes: true, profile: false, initialMode: 'slopes' as const };
    const saved = mapBlockInput({
      ...block, mediaId: 'gpx', mapSettings,
      visibility: { ...block.visibility, map: false, elevationGain: false, elevationLoss: false, elevationMin: false, elevationMax: false },
    }, 0, mapPreview);
    const stored = storedMapBlock(saved.type, saved.data)!;
    expect(presentMapBlock(stored, 'bloc', false)).toMatchObject({
      gpxAvailable: true, mapSettings, mapPreview: null, elevationSource: undefined, visibility: { map: false, download: true },
    });
    expect(presentMapBlock(stored, 'bloc', true)).toMatchObject({ mapPreview, elevationSource: 'ign' });
    expect(() => mapBlockInput({ ...block, mapSettings: { ...mapSettings, slopes: false } }, 0, null)).toThrow('pentes en couleur');
  });
});
