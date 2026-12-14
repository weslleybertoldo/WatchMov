import { describe, it, expect } from 'vitest';
import {
  normalizarBr,
  mapearUsParaBr,
  extrairClassificacaoFilme,
  extrairClassificacaoSerie,
} from './classificacao';

describe('classificação indicativa (BR + fallback US)', () => {
  it('normaliza códigos brasileiros variados', () => {
    expect(normalizarBr('L')).toBe('L');
    expect(normalizarBr('Livre')).toBe('L');
    expect(normalizarBr('AL')).toBe('L');
    expect(normalizarBr('10')).toBe('10');
    expect(normalizarBr('A12')).toBe('12');
    expect(normalizarBr('14+')).toBe('14');
    expect(normalizarBr('16')).toBe('16');
    expect(normalizarBr('18 anos')).toBe('18');
    expect(normalizarBr('')).toBeUndefined();
    expect(normalizarBr('NR')).toBeUndefined();
  });

  it('converte classificações US quando BR está ausente', () => {
    expect(mapearUsParaBr('G')).toBe('L');
    expect(mapearUsParaBr('TV-PG')).toBe('10');
    expect(mapearUsParaBr('PG-13')).toBe('12');
    expect(mapearUsParaBr('TV-14')).toBe('14');
    expect(mapearUsParaBr('R')).toBe('16');
    expect(mapearUsParaBr('TV-MA')).toBe('16');
    expect(mapearUsParaBr('NC-17')).toBe('18');
    expect(mapearUsParaBr('UNKNOWN')).toBeUndefined();
  });

  it('filme: prioriza BR (cinema/digital) e cai pro US quando certificação BR vem vazia (caso Bad Boys)', () => {
    expect(extrairClassificacaoFilme([
      { iso_3166_1: 'BR', release_dates: [{ certification: '', type: 1 }, { certification: '14', type: 3 }] },
      { iso_3166_1: 'US', release_dates: [{ certification: 'PG-13', type: 3 }] },
    ])).toBe('14');

    expect(extrairClassificacaoFilme([
      { iso_3166_1: 'BR', release_dates: [{ certification: '', type: 3 }] },
      { iso_3166_1: 'US', release_dates: [{ certification: 'R', type: 3 }] },
    ])).toBe('16');

    expect(extrairClassificacaoFilme([])).toBeUndefined();
  });

  it('série/anime: prioriza BR e usa US como fallback', () => {
    expect(extrairClassificacaoSerie([
      { iso_3166_1: 'BR', rating: '16' },
      { iso_3166_1: 'US', rating: 'TV-14' },
    ])).toBe('16');

    expect(extrairClassificacaoSerie([
      { iso_3166_1: 'US', rating: 'TV-MA' },
    ])).toBe('16');

    expect(extrairClassificacaoSerie([
      { iso_3166_1: 'BR', rating: '' },
    ])).toBeUndefined();
  });
});
