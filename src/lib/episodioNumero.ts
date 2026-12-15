import type { TmdbEpisodeInfo } from './tmdb';
import { pageLabel } from './episodePages';

export interface TemporadaBase {
  number: number;
  totalEpisodes: number;
}

/** Soma dos episódios de todas as temporadas regulares anteriores à `seasonNumber` (ignora Especiais T0). */
export function episodiosAntesDaTemporada(seasons: TemporadaBase[] | undefined, seasonNumber: number): number {
  if (!seasons?.length || seasonNumber <= 1) return 0;
  let soma = 0;
  for (const s of seasons) {
    if (s.number > 0 && s.number < seasonNumber && s.totalEpisodes > 0) {
      soma += s.totalEpisodes;
    }
  }
  return soma;
}

/** Número absoluto do episódio na série inteira (ex.: Naruto Shippuden T8 E11 → 162). */
export function numeroAbsoluto(seasons: TemporadaBase[] | undefined, seasonNumber: number, ep: number): number {
  return episodiosAntesDaTemporada(seasons, seasonNumber) + ep;
}

/** Rótulo do card/lista: na T1 fica só "2"; a partir da T2 (quando há temporadas anteriores) fica "2/153". */
export function rotuloEpisodio(seasons: TemporadaBase[] | undefined, seasonNumber: number, ep: number): string {
  const offset = episodiosAntesDaTemporada(seasons, seasonNumber);
  return offset > 0 ? `${ep}/${offset + ep}` : String(ep);
}

/** Rótulo da aba de paginação: "1-12" na T1; "1-12 (152-163)" a partir da T2. */
export function rotuloAbaEpisodios(
  seasons: TemporadaBase[] | undefined,
  seasonNumber: number,
  page: number,
  total: number,
): string {
  const base = pageLabel(page, total);
  const offset = episodiosAntesDaTemporada(seasons, seasonNumber);
  if (offset <= 0) return base;
  const [iniStr, fimStr] = base.split('-');
  const ini = Number(iniStr);
  const fim = Number(fimStr ?? iniStr);
  if (!ini || !fim) return base;
  return ini === fim ? `${base} (${offset + ini})` : `${base} (${offset + ini}-${offset + fim})`;
}

/**
 * Busca os dados TMDB (still, nome, duração, data) de um episódio relativo `ep` (1..total).
 * Animes longos na TMDB (ex.: Naruto Shippuden T8) usam `episode_number` absoluto (152..175):
 * tenta primeiro `e.number === ep`, depois `e.number === absEp`, e por fim a posição `seasonEps[ep - 1]`
 * quando a lista veio toda deslocada.
 */
export function encontrarInfoEpisodio(
  seasonEps: TmdbEpisodeInfo[],
  ep: number,
  absEp: number,
): TmdbEpisodeInfo | undefined {
  if (!seasonEps.length || ep < 1) return undefined;
  const direto = seasonEps.find((e) => e.number === ep);
  if (direto) return direto;
  if (absEp !== ep) {
    const porAbs = seasonEps.find((e) => e.number === absEp);
    if (porAbs) return porAbs;
  }
  // Fallback posicional só se a lista da TMDB não começa em 1 (numeração absoluta/deslocada).
  const minNum = Math.min(...seasonEps.map((e) => e.number));
  if (minNum > 1) return seasonEps[ep - 1];
  return undefined;
}

/**
 * Número do episódio esperado pelos provedores de vídeo (o `episode_number` da TMDB).
 * Em séries normais (ex.: Breaking Bad, Bleach, DBZ) devolve o próprio `ep` (1..N).
 * Em animes cuja TMDB usa numeração contínua entre temporadas (ex.: Naruto Shippuden T8 = 152..175,
 * Naruto Clássico T2 = 53..104, One Piece T2 = 62..77, Hunter x Hunter T2 = 63..136),
 * devolve o `episode_number` real da TMDB (`163`, `53`, `62`, `63`) para as fontes acharem o episódio certo.
 */
export function episodioParaFonte(
  seasonEps: TmdbEpisodeInfo[],
  ep: number,
  absEp: number,
): number {
  const info = encontrarInfoEpisodio(seasonEps, ep, absEp);
  return info && info.number > 0 ? info.number : ep;
}
