import {
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ContentInputError } from './content-input.error.js';

type Match = {
  label: string;
  latitude: number;
  longitude: number;
  address: string | null;
  postalCode: string | null;
  city: string | null;
};

let lastRequest = 0;

export async function searchAddress(address: string): Promise<Match[]> {
  if (address.trim().length < 3)
    throw new ContentInputError('Saisissez une adresse plus précise.');
  // Espace les appels sortants et laisse une marge sous le quota IGN de 50 requêtes/s par IP.
  const now = Date.now();
  if (now - lastRequest < 50)
    throw new HttpException(
      'Patientez avant de relancer la recherche.',
      HttpStatus.TOO_MANY_REQUESTS,
    );
  lastRequest = now;
  const url = new URL('https://data.geopf.fr/geocodage/search');
  url.search = new URLSearchParams({
    q: address.trim(),
    limit: '5',
    autocomplete: '0',
    indexes: 'address',
  }).toString();
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    });
    if (!response.ok) throw new Error();
    const { features } = (await response.json()) as {
      features?: {
        properties?: Record<string, unknown>;
        geometry?: { coordinates?: number[] };
      }[];
    };
    return (features ?? []).slice(0, 5).flatMap((feature) => {
      const [longitude, latitude] = feature.geometry?.coordinates ?? [];
      const { label, name, postcode, city, type } = feature.properties ?? {};
      return typeof label === 'string' &&
        Number.isFinite(latitude) &&
        Number.isFinite(longitude) &&
        Math.abs(latitude) <= 90 &&
        Math.abs(longitude) <= 180
        ? [
            {
              latitude,
              longitude,
              label: label.slice(0, 500),
              address: type === 'municipality' ? '' : addressPart(name, 300),
              postalCode: addressPart(postcode, 25),
              city: addressPart(city, 100),
            },
          ]
        : [];
    });
  } catch {
    throw new ServiceUnavailableException();
  }
}

function addressPart(value: unknown, maxLength: number) {
  return typeof value === 'string' && value.trim()
    ? value.trim().slice(0, maxLength)
    : null;
}
