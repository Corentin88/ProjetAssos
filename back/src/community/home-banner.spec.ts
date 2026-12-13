import { describe, expect, it } from 'vitest';
import { homeBannerHref } from './home-banner.js';

describe('Destination du bouton de la bannière', () => {
  it.each([
    '/actualites?q=fete#resultats',
    '/',
    'https://www.example.org/association',
  ])('accepte %s', (href) => expect(homeBannerHref(` ${href} `)).toBe(href));

  it.each([
    '',
    'actualites',
    'javascript:alert(1)',
    'http://www.example.org',
    '//www.example.org',
    '/\\www.example.org',
    '/a/..//www.example.org',
    'https://nom:motdepasse@www.example.org',
    'https:///www.example.org',
    '/actualites\n/association',
  ])('refuse %j', (href) => expect(() => homeBannerHref(href)).toThrow());
});
