// Classificação indicativa (Brasil: L, 10, 12, 14, 16, 18) extraída da TMDB
// (`release_dates` para filmes; `content_ratings` para séries/animes).
// Prioriza sempre a classificação oficial BR; quando vazia/ausente na TMDB, converte a US equivalente.

export type ClassificacaoBr = 'L' | '10' | '12' | '14' | '16' | '18';

export interface RawReleaseDateCountry {
  iso_3166_1?: string;
  release_dates?: { certification?: string; type?: number }[];
}

export interface RawContentRatingCountry {
  iso_3166_1?: string;
  rating?: string;
}

const US_PARA_BR: Record<string, ClassificacaoBr> = {
  G: 'L',
  'TV-G': 'L',
  'TV-Y': 'L',
  PG: '10',
  'TV-PG': '10',
  'TV-Y7': '10',
  'TV-Y7-FV': '10',
  'PG-13': '12',
  'TV-14': '14',
  R: '16',
  'TV-MA': '16',
  'NC-17': '18',
  X: '18',
};

export function normalizarBr(raw?: string | null): ClassificacaoBr | undefined {
  if (!raw) return undefined;
  const s = raw.trim().toUpperCase();
  if (!s) return undefined;
  if (s === 'L' || s === 'LIVRE' || s === 'AL' || s === '0' || s === 'ER') return 'L';
  const m = s.match(/^(?:A)?(10|12|14|16|18)(?:\+|\s*ANOS?)?$/);
  if (m) return m[1] as ClassificacaoBr;
  return undefined;
}

export function mapearUsParaBr(raw?: string | null): ClassificacaoBr | undefined {
  if (!raw) return undefined;
  return US_PARA_BR[raw.trim().toUpperCase()];
}

function certDoPais(pais?: RawReleaseDateCountry): string | undefined {
  const lista = pais?.release_dates ?? [];
  // Prioriza lançamento nos cinemas (3) ou streaming/digital (4), depois qualquer outro não vazio.
  const comCert = lista.filter(r => r.certification && r.certification.trim());
  if (!comCert.length) return undefined;
  const preferida = comCert.find(r => r.type === 3) ?? comCert.find(r => r.type === 4) ?? comCert[0];
  return preferida.certification?.trim();
}

export function extrairClassificacaoFilme(results?: RawReleaseDateCountry[]): ClassificacaoBr | undefined {
  if (!results?.length) return undefined;
  const br = normalizarBr(certDoPais(results.find(r => r.iso_3166_1 === 'BR')));
  if (br) return br;
  return mapearUsParaBr(certDoPais(results.find(r => r.iso_3166_1 === 'US')));
}

export function extrairClassificacaoSerie(results?: RawContentRatingCountry[]): ClassificacaoBr | undefined {
  if (!results?.length) return undefined;
  const brRaw = results.find(r => r.iso_3166_1 === 'BR')?.rating;
  const br = normalizarBr(brRaw);
  if (br) return br;
  const usRaw = results.find(r => r.iso_3166_1 === 'US')?.rating;
  return mapearUsParaBr(usRaw);
}

export const ESTILO_CLASSIFICACAO: Record<ClassificacaoBr, { title: string; className: string }> = {
  L:  { title: 'Classificação indicativa: Livre', className: 'bg-emerald-600 text-white' },
  10: { title: 'Não recomendado para menores de 10 anos', className: 'bg-sky-500 text-white' },
  12: { title: 'Não recomendado para menores de 12 anos', className: 'bg-amber-400 text-black' },
  14: { title: 'Não recomendado para menores de 14 anos', className: 'bg-orange-500 text-white' },
  16: { title: 'Não recomendado para menores de 16 anos', className: 'bg-red-600 text-white' },
  18: { title: 'Não recomendado para menores de 18 anos', className: 'bg-zinc-950 text-white border border-white/40' },
};
