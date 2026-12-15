import { describe, it, expect } from 'vitest';
import {
  episodiosAntesDaTemporada,
  numeroAbsoluto,
  rotuloEpisodio,
  rotuloAbaEpisodios,
  encontrarInfoEpisodio,
  episodioParaFonte,
} from './episodioNumero';
import type { TmdbEpisodeInfo } from './tmdb';

const NARUTO_SEASONS = [
  { number: 1, totalEpisodes: 32 },
  { number: 2, totalEpisodes: 21 },
  { number: 3, totalEpisodes: 18 },
  { number: 4, totalEpisodes: 17 },
  { number: 5, totalEpisodes: 24 },
  { number: 6, totalEpisodes: 31 },
  { number: 7, totalEpisodes: 8 },
  { number: 8, totalEpisodes: 24 },
];

describe('episodioNumero', () => {
  it('calcula offset acumulado e número absoluto corretamente (Naruto Shippuden T8 = 152..175)', () => {
    expect(episodiosAntesDaTemporada(NARUTO_SEASONS, 1)).toBe(0);
    expect(episodiosAntesDaTemporada(NARUTO_SEASONS, 2)).toBe(32);
    expect(episodiosAntesDaTemporada(NARUTO_SEASONS, 8)).toBe(151);
    expect(numeroAbsoluto(NARUTO_SEASONS, 8, 1)).toBe(152);
    expect(numeroAbsoluto(NARUTO_SEASONS, 8, 2)).toBe(153);
    expect(numeroAbsoluto(NARUTO_SEASONS, 8, 11)).toBe(162);
    expect(numeroAbsoluto(NARUTO_SEASONS, 8, 12)).toBe(163);
  });

  it('ignora temporada 0 (Especiais) na soma de episódios anteriores', () => {
    const comEspecial = [{ number: 0, totalEpisodes: 10 }, ...NARUTO_SEASONS];
    expect(episodiosAntesDaTemporada(comEspecial, 1)).toBe(0);
    expect(episodiosAntesDaTemporada(comEspecial, 2)).toBe(32);
    expect(episodiosAntesDaTemporada(comEspecial, 8)).toBe(151);
  });

  it('formata rótulo ep/total só a partir da T2 (T1 mantém só o número)', () => {
    expect(rotuloEpisodio(NARUTO_SEASONS, 1, 2)).toBe('2');
    expect(rotuloEpisodio(NARUTO_SEASONS, 2, 1)).toBe('1/33');
    expect(rotuloEpisodio(NARUTO_SEASONS, 8, 2)).toBe('2/153');
    expect(rotuloEpisodio(NARUTO_SEASONS, 8, 11)).toBe('11/162');
    expect(rotuloEpisodio(undefined, 8, 2)).toBe('2');
  });

  it('formata abas de paginação com faixa absoluta a partir da T2', () => {
    expect(rotuloAbaEpisodios(NARUTO_SEASONS, 1, 0, 32)).toBe('1-12');
    expect(rotuloAbaEpisodios(NARUTO_SEASONS, 8, 0, 24)).toBe('1-12 (152-163)');
    expect(rotuloAbaEpisodios(NARUTO_SEASONS, 8, 1, 24)).toBe('13-24 (164-175)');
  });

  it('casa metadados da TMDB tanto com numeração relativa (1..24) quanto absoluta (152..175)', () => {
    const tmdbAbs: TmdbEpisodeInfo[] = [
      { number: 152, name: 'Notícias Sombrias', stillUrl: 'https://img/152.jpg', runtime: 23 },
      { number: 153, name: 'Seguindo a Sombra', stillUrl: 'https://img/153.jpg', runtime: 23 },
    ];
    expect(encontrarInfoEpisodio(tmdbAbs, 1, 152)?.stillUrl).toBe('https://img/152.jpg');
    expect(encontrarInfoEpisodio(tmdbAbs, 2, 153)?.name).toBe('Seguindo a Sombra');

    const tmdbRel: TmdbEpisodeInfo[] = [
      { number: 1, name: 'Piloto', stillUrl: 'https://img/1.jpg', runtime: 58 },
      { number: 2, name: 'Gato no Saco', stillUrl: 'https://img/2.jpg', runtime: 48 },
    ];
    expect(encontrarInfoEpisodio(tmdbRel, 2, 10)?.name).toBe('Gato no Saco');
    expect(encontrarInfoEpisodio(tmdbRel, 5, 13)).toBeUndefined();
  });

  it('episodioParaFonte devolve episode_number contínuo da TMDB em animes e relativo em séries normais', () => {
    const narutoT8: TmdbEpisodeInfo[] = [
      { number: 152, name: 'Notícias Sombrias' },
      { number: 163, name: 'Explosão! Modo Sábio' },
    ];
    const breakingBadT2: TmdbEpisodeInfo[] = [
      { number: 1, name: 'Seven Thirty-Seven' },
      { number: 3, name: 'Bit by a Dead Bee' },
    ];
    expect(episodioParaFonte(narutoT8, 12, 163)).toBe(163);
    expect(episodioParaFonte(breakingBadT2, 3, 10)).toBe(3);
    expect(episodioParaFonte([], 12, 163)).toBe(12);
  });
});
