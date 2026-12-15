// Integração TMDB — busca de títulos e metadados (capa, sinopse, categoria, IDs).
// Key via VITE_TMDB_API_KEY (v3, grátis em themoviedb.org/settings/api).
// Falha graciosa: se não houver key ou a rede falhar, lança erro tratável pela UI
// (que cai para preenchimento manual).

import {
  type ClassificacaoBr,
  type RawContentRatingCountry,
  type RawReleaseDateCountry,
  extrairClassificacaoFilme,
  extrairClassificacaoSerie,
} from './classificacao';

const API_KEY = import.meta.env.VITE_TMDB_API_KEY as string | undefined;
const BASE = 'https://api.themoviedb.org/3';
const IMG_BASE = 'https://image.tmdb.org/t/p';

export const TMDB_ENABLED = !!API_KEY;
// A chave vai junto pro painel "Episódios" do player nativo, que busca a temporada direto na TMDB (06/11/2026).
export function chaveTmdb(): string { return API_KEY ?? ''; }

export type TmdbMediaType = 'movie' | 'tv';

// Códigos ISO 639-1 → nome PT-BR (idioma original)
const LANG_PT: Record<string, string> = {
  en: 'Inglês', pt: 'Português', es: 'Espanhol', fr: 'Francês', de: 'Alemão',
  it: 'Italiano', ja: 'Japonês', ko: 'Coreano', zh: 'Chinês', hi: 'Hindi',
  ru: 'Russo', tr: 'Turco', ar: 'Árabe', th: 'Tailandês', sv: 'Sueco', nl: 'Holandês',
};

export interface TmdbSearchResult {
  tmdbId: number;
  title: string;
  year?: string;
  posterUrl?: string;
  overview?: string;
  rating?: number;
  votes?: number;
  type: TmdbMediaType;
}

export interface TmdbSeasonInfo {
  number: number;
  totalEpisodes: number;
  episodeDuration: number; // minutos
}

export interface TmdbDetails {
  tmdbId: number;
  imdbId?: string;
  title: string;
  posterUrl?: string;
  synopsis?: string;
  genre?: string; // categorias separadas por vírgula, ex: "Ação, Aventura"
  rating?: number; // nota 0-10
  votes?: number;  // quantidade de avaliações
  originalLanguage?: string; // idioma original em PT-BR (ex: "Inglês")
  releaseDate?: string; // data completa YYYY-MM-DD (lançamento / 1ª exibição)
  ageRating?: ClassificacaoBr; // classificação indicativa BR (L, 10, 12, 14, 16, 18)
  // movie
  runtime?: number; // minutos
  collection?: TmdbCollectionRef; // saga/trilogia da TMDB de que o filme faz parte ("Faz parte da coleção X")
  // tv
  seasons?: TmdbSeasonInfo[];
}

// ── Coleções (pedido dele 01/11/2026): sagas e trilogias, cada uma com os filmes na ordem de lançamento ──
export interface TmdbCollectionRef { id: number; name: string; posterUrl?: string }

export interface TmdbCollection extends TmdbCollectionRef {
  overview?: string;
  parts: MediaSummary[]; // na ordem de lançamento; anúncio sem data vai pro fim
}

// A TMDB põe "Coleção" no nome de todas ("Vingadores: Coleção", "Missão: Impossível - Coleção",
// "Homem-Aranha (Vingadores) Coleção") — na tela já está dentro da aba Coleções, fica só o nome da saga.
export function nomeDaColecao(nome: string): string {
  const limpo = (nome || '')
    .replace(/\s*[-–:]?\s*\(?\b(?:cole[çc][ãa]o|collection)\)?\s*$/i, '')
    .replace(/^\s*(?:cole[çc][ãa]o|collection)\b\s*[-–:]?\s*/i, '')
    .trim();
  return limpo || (nome || '').trim() || 'Coleção';
}

// Ordem de lançamento: data crescente (lançamento futuro fica no fim, com a tag "Em breve" do cartaz);
// sem data nenhuma vai pro fim de tudo, na ordem em que a TMDB mandou.
export function ordemDeLancamento<T extends { date?: string }>(itens: T[]): T[] {
  return itens
    .map((m, i) => ({ m, i }))
    .sort((a, b) => {
      const da = a.m.date, db = b.m.date;
      if (da && db && da !== db) return da < db ? -1 : 1;
      if (da && !db) return -1;
      if (!da && db) return 1;
      return a.i - b.i;
    })
    .map(x => x.m);
}

function posterUrl(path: string | null | undefined, size = 'w500'): string | undefined {
  return path ? `${IMG_BASE}/${size}${path}` : undefined;
}

function backdropUrl(path: string | null | undefined, size = 'w780'): string | undefined {
  return path ? `${IMG_BASE}/${size}${path}` : undefined;
}

// W1 do raio-x (02/11/2026): a biblioteca guarda a capa em w500 (a da página do título); no CARTAZ (MediaCard: Continuar
// assistindo, Favoritos, histórico) a w342 basta — o mesmo tamanho das fileiras da TMDB — e ocupa metade da memória
// decodificada na TV. A página do título segue com a original.
export function capaDeFileira(url?: string): string | undefined {
  return url?.replace(`${IMG_BASE}/w500/`, `${IMG_BASE}/w342/`);
}

// ── Catálogo (browse estilo Netflix) ──

export interface MediaSummary {
  tmdbId: number;
  title: string;
  posterUrl?: string;
  backdropUrl?: string;
  rating?: number;
  votes?: number;
  year?: string;
  date?: string;     // data completa YYYY-MM-DD (pra saber se ainda não lançou)
  type: TmdbMediaType;
  subtitle?: string; // legenda extra no card (ex.: "Eps 5 | Temporada 4")
  progress?: { pct: number; label: string }; // Continuar assistindo: barra + tempo (pos/dur)
  genreIds?: number[]; // gêneros do título (pra dedup: fica só na categoria predominante)
}

// Gêneros curados para as linhas (id TMDB + rótulo PT-BR)
export const MOVIE_GENRES: { id: number; name: string }[] = [
  { id: 28, name: 'Ação' },
  { id: 12, name: 'Aventura' },
  { id: 878, name: 'Ficção científica' },
  { id: 35, name: 'Comédia' },
  { id: 27, name: 'Terror' },
  { id: 18, name: 'Drama' },
  { id: 16, name: 'Animação' },
  { id: 10749, name: 'Romance' },
  { id: 80, name: 'Crime' },
  { id: 14, name: 'Fantasia' },
];

export const TV_GENRES: { id: number; name: string }[] = [
  { id: 10759, name: 'Ação & Aventura' },
  { id: 10765, name: 'Ficção & Fantasia' },
  { id: 35, name: 'Comédia' },
  { id: 18, name: 'Drama' },
  { id: 16, name: 'Animação' },
  { id: 80, name: 'Crime' },
  { id: 9648, name: 'Mistério' },
  { id: 10751, name: 'Família' },
];

interface RawListItem {
  id: number;
  title?: string;
  name?: string;
  release_date?: string;
  first_air_date?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  vote_average?: number;
  vote_count?: number;
  genre_ids?: number[];
}

function toSummary(r: RawListItem, type: TmdbMediaType): MediaSummary {
  const date = r.release_date || r.first_air_date;
  return {
    tmdbId: r.id,
    title: r.title || r.name || 'Sem título',
    posterUrl: posterUrl(r.poster_path, 'w342'),
    backdropUrl: backdropUrl(r.backdrop_path),
    rating: r.vote_average || undefined,
    votes: r.vote_count || undefined,
    year: date ? date.slice(0, 4) : undefined,
    date: date || undefined,
    type,
    genreIds: r.genre_ids,
  };
}

function dedupeWithPoster(items: MediaSummary[]): MediaSummary[] {
  const seen = new Set<number>();
  return items.filter(m => {
    if (!m.posterUrl || seen.has(m.tmdbId)) return false;
    seen.add(m.tmdbId);
    return true;
  });
}

// Top 10 da semana (mais "assistidos"/em alta)
export async function trendingWeek(type: TmdbMediaType): Promise<MediaSummary[]> {
  const d = await tmdbFetch<{ results: RawListItem[] }>(`/trending/${type}/week`);
  return dedupeWithPoster((d.results || []).map(r => toSummary(r, type))).slice(0, 10);
}

// Populares HOJE (hero) — trending do dia, filmes + séries, só com backdrop.
export async function trendingToday(): Promise<MediaSummary[]> {
  const [mv, tv] = await Promise.all([
    tmdbFetch<{ results: RawListItem[] }>(`/trending/movie/day`).catch(() => ({ results: [] as RawListItem[] })),
    tmdbFetch<{ results: RawListItem[] }>(`/trending/tv/day`).catch(() => ({ results: [] as RawListItem[] })),
  ]);
  const movies = (mv.results || []).map(r => toSummary(r, 'movie'));
  const series = (tv.results || []).map(r => toSummary(r, 'tv'));
  // intercala filme/série e exige backdrop (imagem larga do hero)
  const out: MediaSummary[] = [];
  for (let i = 0; i < Math.max(movies.length, series.length); i++) {
    if (movies[i]) out.push(movies[i]);
    if (series[i]) out.push(series[i]);
  }
  return out.filter(m => m.backdropUrl).slice(0, 8);
}

// Recentes: filmes em cartaz / séries no ar. `page` = paginação do "Carregar mais" da
// aba Lançamentos (antes ignorava a página → o botão repetia a página 1 e "não carregava").
export async function recent(type: TmdbMediaType, page = 1): Promise<MediaSummary[]> {
  const path = type === 'movie' ? '/movie/now_playing' : '/tv/on_the_air';
  const d = await tmdbFetch<{ results: RawListItem[] }>(path, { region: 'BR', page: String(page) });
  return dedupeWithPoster((d.results || []).map(r => toSummary(r, type)));
}

// Mais relevantes por categoria
export async function discoverByGenre(type: TmdbMediaType, genreId: number, page = 1): Promise<MediaSummary[]> {
  const d = await tmdbFetch<{ results: RawListItem[] }>(`/discover/${type}`, {
    with_genres: String(genreId),
    sort_by: 'popularity.desc',
    'vote_count.gte': '200',
    include_adult: 'false',
    watch_region: 'BR',
    page: String(page),
  });
  return dedupeWithPoster((d.results || []).map(r => toSummary(r, type)));
}

// Episódios de uma temporada COM a data de exibição — o detalhe usa pra marcar
// "Em breve" (ainda não foi ao ar) e "Novo" (foi ao ar faz menos de 30 dias).
export interface TmdbEpisodeInfo { number: number; airDate?: string; name?: string; stillUrl?: string; runtime?: number }

const seasonEpsCache = new Map<string, TmdbEpisodeInfo[]>();

export async function getSeasonEpisodes(tvId: number, season: number): Promise<TmdbEpisodeInfo[]> {
  const key = `${tvId}:${season}`;
  const cached = seasonEpsCache.get(key);
  if (cached) return cached;
  const d = await tmdbFetch<{ episodes?: { episode_number: number; air_date?: string; name?: string; still_path?: string | null; runtime?: number | null }[] }>(
    `/tv/${tvId}/season/${season}`);
  const list = (d.episodes || []).map(e => ({
    number: e.episode_number,
    airDate: e.air_date || undefined,
    name: e.name || undefined,
    runtime: e.runtime || undefined,            // duração DESTE episódio (varia bastante)
    stillUrl: posterUrl(e.still_path, 'w300'),   // frame do episódio (16:9)
  }));
  if (list.length > 0) seasonEpsCache.set(key, list);
  return list;
}

// Relacionados do MESMO tipo (filme→filmes, série/anime→séries): o /recommendations
// da TMDB já devolve só o tipo consultado.
export async function getRecommendations(tmdbId: number, type: TmdbMediaType): Promise<MediaSummary[]> {
  const d = await tmdbFetch<{ results: RawListItem[] }>(`/${type}/${tmdbId}/recommendations`);
  return dedupeWithPoster((d.results || []).map(r => toSummary(r, type)));
}

// Animes = TV de animação japonesa (gênero 16 + idioma original ja).
// Cada título fica só na linha da sua categoria principal, a mesma regra de filmes e
// séries (`isPrimaryGenre`, em rowFill.ts): Naruto [Animação, Ação, Fantasia] só em
// Ação; Jujutsu Kaisen [Animação, Fantasia, Ação] só em Fantasia. Até 20/10/2026 o
// título entrava nas 2 linhas mais específicas e Naruto aparecia em Ação E Fantasia.
// Medido na TMDB em 20/10/2026: Crime fica com 5, Família com 6 e Guerra & Política
// com 1 — essa some (`ROW_MIN_SHOW`).
// Fora: "Animação" (16 é o gênero base do discover — a linha só mostrava o que sobrava,
// 1 título) e "Romance" (10749 é gênero de FILME; em TV a TMDB devolve 0 resultados).
export const ANIME_ROWS: { id: number | null; name: string }[] = [
  { id: null, name: 'Populares' },
  { id: 10759, name: 'Ação & Aventura' },
  { id: 10765, name: 'Fantasia & Ficção' },
  { id: 35, name: 'Comédia' },
  { id: 18, name: 'Drama' },
  { id: 9648, name: 'Mistério' },
  { id: 80, name: 'Crime' },
  { id: 10768, name: 'Guerra & Política' },
  { id: 10751, name: 'Família' },
];

// Gêneros de anime para o filtro da aba Procurar (sobre TV + idioma ja) — os mesmos
// das linhas, sem "Populares". São também os que disputam a categoria principal.
export const ANIME_GENRES: { id: number; name: string }[] = ANIME_ROWS
  .filter((r): r is { id: number; name: string } => r.id != null)
  .map(r => ({ id: r.id, name: r.name }));

export async function discoverAnime(page = 1, extraGenre?: number | null): Promise<MediaSummary[]> {
  const d = await tmdbFetch<{ results: RawListItem[] }>(`/discover/tv`, {
    with_genres: extraGenre ? `16,${extraGenre}` : '16',
    with_original_language: 'ja',
    sort_by: 'popularity.desc',
    'vote_count.gte': '80',
    include_adult: 'false',
    watch_region: 'BR',
    page: String(page),
  });
  return dedupeWithPoster((d.results || []).map(r => toSummary(r, 'tv')));
}

// ── Procurar (discover com filtros: tipo, gênero, ano, nota) ──

export type BrowseKind = 'movie' | 'tv' | 'anime';

// Filtro "Destaques": recortes prontos (o que está por vir, o que bombou, o
// premiado…). Cada um só muda ordenação/janela de datas do discover.
export type BrowseHighlight = 'upcoming' | 'popular' | 'top_rated' | 'awarded' | 'now';

export const BROWSE_HIGHLIGHTS: { value: BrowseHighlight; label: string }[] = [
  { value: 'upcoming',  label: 'Em breve' },
  { value: 'now',       label: 'Lançados agora' },
  { value: 'popular',   label: 'Mais populares' },
  { value: 'top_rated', label: 'Melhor avaliados' },
  { value: 'awarded',   label: 'Premiados' },
];

export interface DiscoverFilters {
  kind: BrowseKind;
  genreIds?: number[];   // múltiplos gêneros (OR entre eles)
  years?: number[];      // múltiplos anos (qualquer um dos marcados)
  minRating?: number | null;
  highlight?: BrowseHighlight | null;
  page?: number;
}

// Lista de anos para o filtro (atual → 1980).
export const BROWSE_YEARS: number[] = (() => {
  const now = new Date().getFullYear();
  const ys: number[] = [];
  for (let y = now; y >= 1980; y--) ys.push(y);
  return ys;
})();

// Notas mínimas oferecidas no filtro.
export const BROWSE_RATINGS: { value: number; label: string }[] = [
  { value: 9, label: '9+' },
  { value: 8, label: '8+' },
  { value: 7, label: '7+' },
  { value: 6, label: '6+' },
  { value: 5, label: '5+' },
];

export async function discoverFilter(f: DiscoverFilters): Promise<MediaSummary[]> {
  const page = f.page ?? 1;
  const isAnime = f.kind === 'anime';
  const apiType: TmdbMediaType = f.kind === 'movie' ? 'movie' : 'tv';

  // Múltiplos gêneros/anos não cabem num único request do TMDB:
  // - anime: cada gênero vira "16,g" (animação E o gênero) → uma dimensão por gênero
  // - movie/tv: vários gêneros usam "g1|g2" (OR) num request só → uma dimensão
  // - anos não-contíguos não têm sintaxe própria → uma dimensão por ano
  // Fazemos o produto cartesiano das dimensões, buscamos em paralelo e mesclamos.
  const genres = f.genreIds ?? [];
  const genreParams: string[] = isAnime
    ? (genres.length ? genres.map(g => `16,${g}`) : ['16'])
    : (genres.length ? [genres.join('|')] : ['']);
  const years: (number | null)[] = f.years?.length ? f.years : [null];

  const buildParams = (genreParam: string, year: number | null): Record<string, string> => {
    const params: Record<string, string> = {
      sort_by: 'popularity.desc',
      include_adult: 'false',
      watch_region: 'BR',
      page: String(page),
      // com filtros ativos, baixa o piso de votos para não esvaziar o grid
      'vote_count.gte': '50',
    };
    if (genreParam) params.with_genres = genreParam;
    if (isAnime) params.with_original_language = 'ja';
    if (f.minRating) params['vote_average.gte'] = String(f.minRating);

    // Destaques: ajusta ordenação/janela de datas. "Em breve" precisa liberar o
    // piso de votos (título não lançado quase não tem voto).
    const today = new Date().toISOString().slice(0, 10);
    const dateGte = apiType === 'movie' ? 'primary_release_date.gte' : 'first_air_date.gte';
    const dateLte = apiType === 'movie' ? 'primary_release_date.lte' : 'first_air_date.lte';
    switch (f.highlight) {
      case 'upcoming':
        params[dateGte] = today;
        params.sort_by = 'popularity.desc';
        params['vote_count.gte'] = '0';
        break;
      case 'now': {                                  // últimos 45 dias
        const d = new Date(); d.setDate(d.getDate() - 45);
        params[dateGte] = d.toISOString().slice(0, 10);
        params[dateLte] = today;
        params.sort_by = 'popularity.desc';
        params['vote_count.gte'] = '10';
        break;
      }
      case 'popular':
        params.sort_by = 'popularity.desc';
        params['vote_count.gte'] = '200';
        break;
      case 'top_rated':
        params.sort_by = 'vote_average.desc';
        params['vote_count.gte'] = '500';            // evita nota 10 com 3 votos
        break;
      case 'awarded':                                // aclamados: nota alta + muito voto
        params.sort_by = 'vote_average.desc';
        params['vote_count.gte'] = '3000';
        params['vote_average.gte'] = String(Math.max(f.minRating ?? 0, 7.5));
        break;
    }
    if (year != null) {
      if (apiType === 'movie') params.primary_release_year = String(year);
      else params.first_air_date_year = String(year);
    }
    return params;
  };

  const combos: Record<string, string>[] = [];
  for (const gp of genreParams) for (const y of years) combos.push(buildParams(gp, y));

  const results = await Promise.all(
    combos.map(p =>
      tmdbFetch<{ results: RawListItem[] }>(`/discover/${apiType}`, p)
        .then(d => (d.results || []).map(r => toSummary(r, apiType)))
        .catch(() => [] as MediaSummary[])
    )
  );

  const merged = results.flat();
  // multi-fetch (vários gêneros/anos) mistura listas → reordena por popularidade
  // aproximada (votos). Request único mantém a ordem da API.
  if (combos.length > 1) merged.sort((a, b) => (b.votes || 0) - (a.votes || 0));
  return dedupeWithPoster(merged);
}

function requireKey() {
  if (!API_KEY) {
    throw new Error('TMDB não configurado (VITE_TMDB_API_KEY ausente)');
  }
}

async function tmdbFetch<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  requireKey();
  const url = new URL(`${BASE}${path}`);
  url.searchParams.set('api_key', API_KEY as string);
  url.searchParams.set('language', 'pt-BR');
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

  const res = await fetch(url.toString());
  if (!res.ok) {
    throw new Error(`TMDB ${res.status}: ${res.statusText}`);
  }
  return res.json() as Promise<T>;
}

/** O que o sino precisa saber de um título (= a edge notify-releases): nome, último e próximo episódio (série) ou a
 *  data de estreia (filme). Usado pelo aviso do app do Windows (avisoDesktop.ts). */
export interface LancamentoTmdb {
  titulo: string;
  episodios?: { air_date: string; season_number: number; episode_number: number; name?: string }[];
  estreia?: string;
}
export async function getLancamento(tmdbId: number, type: TmdbMediaType): Promise<LancamentoTmdb> {
  type Ep = { air_date: string; season_number: number; episode_number: number; name?: string };
  const d = await tmdbFetch<{ name?: string; title?: string; release_date?: string; last_episode_to_air?: Ep | null; next_episode_to_air?: Ep | null }>(`/${type}/${tmdbId}`);
  return type === 'tv'
    ? { titulo: d.name || d.title || 'Série', episodios: [d.last_episode_to_air, d.next_episode_to_air].filter((e): e is Ep => !!e) }
    : { titulo: d.title || d.name || 'Filme', estreia: d.release_date || undefined };
}

interface RawSearchItem {
  id: number;
  title?: string;        // movie
  name?: string;         // tv
  release_date?: string; // movie
  first_air_date?: string; // tv
  poster_path?: string | null;
  overview?: string;
  vote_average?: number;
  vote_count?: number;
}

export async function searchTitle(query: string, type: TmdbMediaType): Promise<TmdbSearchResult[]> {
  const q = query.trim();
  if (!q) return [];
  const data = await tmdbFetch<{ results: RawSearchItem[] }>(`/search/${type}`, { query: q, include_adult: 'false' });
  return (data.results || []).slice(0, 12).map((r) => {
    const date = r.release_date || r.first_air_date;
    return {
      tmdbId: r.id,
      title: r.title || r.name || 'Sem título',
      year: date ? date.slice(0, 4) : undefined,
      posterUrl: posterUrl(r.poster_path),
      overview: r.overview || undefined,
      rating: r.vote_average || undefined,
      votes: r.vote_count || undefined,
      type,
    };
  });
}

// Busca combinada filme + série → MediaSummary[]
export async function searchMulti(query: string): Promise<MediaSummary[]> {
  const q = query.trim();
  if (!q) return [];
  const [movies, tvs] = await Promise.all([
    tmdbFetch<{ results: RawListItem[] }>(`/search/movie`, { query: q, include_adult: 'false' }),
    tmdbFetch<{ results: RawListItem[] }>(`/search/tv`, { query: q, include_adult: 'false' }),
  ]);
  const merged = [
    ...(movies.results || []).map(r => toSummary(r, 'movie')),
    ...(tvs.results || []).map(r => toSummary(r, 'tv')),
  ];
  // ordena por relevância aproximada (votos) e remove sem capa
  return dedupeWithPoster(merged).sort((a, b) => (b.votes || 0) - (a.votes || 0));
}

interface RawDetails {
  id: number;
  imdb_id?: string | null;
  title?: string;
  name?: string;
  poster_path?: string | null;
  overview?: string;
  release_date?: string; // movie
  first_air_date?: string; // tv
  runtime?: number;
  episode_run_time?: number[];
  last_episode_to_air?: { runtime?: number | null } | null;
  next_episode_to_air?: { runtime?: number | null } | null;
  vote_average?: number;
  vote_count?: number;
  original_language?: string;
  genres?: { id: number; name: string }[];
  external_ids?: { imdb_id?: string | null };
  seasons?: { season_number: number; episode_count: number }[];
  belongs_to_collection?: { id: number; name?: string; poster_path?: string | null } | null; // só filme
  release_dates?: { results?: RawReleaseDateCountry[] };
  content_ratings?: { results?: RawContentRatingCountry[] };
}

interface RawCollection {
  id: number;
  name?: string;
  overview?: string;
  poster_path?: string | null;
  parts?: RawListItem[];
}

// Filmes da coleção na ordem de lançamento. Fica de fora só o anúncio sem data E sem capa (ex.: "Jurassic World
// Liberation", 01/11/2026): não tem o que mostrar nem o que assistir. Lançamento futuro fica, como "Em breve".
export async function getCollection(id: number): Promise<TmdbCollection> {
  const d = await tmdbFetch<RawCollection>(`/collection/${id}`);
  const vistos = new Set<number>();
  const parts: MediaSummary[] = [];
  for (const p of d.parts || []) {
    if (vistos.has(p.id) || (!p.release_date && !p.poster_path)) continue;
    vistos.add(p.id);
    parts.push(toSummary(p, 'movie'));
  }
  return {
    id: d.id ?? id,
    name: nomeDaColecao(d.name || ''),
    overview: d.overview || undefined,
    posterUrl: posterUrl(d.poster_path, 'w342'),
    parts: ordemDeLancamento(parts),
  };
}

// ── Elenco (pedido dele 01/11/2026, foto aprovada): fileira de fotos redondas embaixo da sinopse ──
export interface TmdbCastMember { id: number; name: string; character?: string; profileUrl?: string }

export const ELENCO_MAX = 15;

interface RawCast { id: number; name: string; character?: string; profile_path?: string | null; roles?: { character?: string; episode_count?: number }[] }

// Filme: /credits (já vem na ordem de importância). Série/anime: /aggregate_credits = elenco de TODAS as temporadas;
// o personagem vem em roles[] — fica o papel com mais episódios.
export async function getCredits(tmdbId: number, type: TmdbMediaType): Promise<TmdbCastMember[]> {
  const path = type === 'movie' ? `/movie/${tmdbId}/credits` : `/tv/${tmdbId}/aggregate_credits`;
  const d = await tmdbFetch<{ cast?: RawCast[] }>(path);
  return (d.cast || []).slice(0, ELENCO_MAX).map(c => {
    const papel = c.character
      || [...(c.roles || [])].sort((a, b) => (b.episode_count || 0) - (a.episode_count || 0))[0]?.character;
    return {
      id: c.id,
      name: c.name,
      character: papel?.trim() || undefined,
      profileUrl: c.profile_path ? `${IMG_BASE}/w185${c.profile_path}` : undefined,
    };
  });
}

// Duração por episódio a partir de /tv/{id}: muitas séries modernas vêm com
// `episode_run_time: []` na TMDB (ex.: Percy Jackson, Anéis de Poder, Stranger Things).
// Usa os valores reais disponíveis sem nunca chutar 24 min falso.
export function duracaoEpisodio(
  d: Pick<RawDetails, 'episode_run_time' | 'last_episode_to_air' | 'next_episode_to_air'>,
): number {
  const validos = (d.episode_run_time || []).filter((n): n is number => typeof n === 'number' && n > 0);
  if (validos.length) return Math.round(validos.reduce((a, b) => a + b, 0) / validos.length);
  const last = d.last_episode_to_air?.runtime;
  if (typeof last === 'number' && last > 0) return Math.round(last);
  const next = d.next_episode_to_air?.runtime;
  if (typeof next === 'number' && next > 0) return Math.round(next);
  return 0;
}

// Mediana das durações reais dos episódios carregados da temporada — evita que um
// piloto/final especial (ex.: 50 min ou 2h09) distorça o "min/ep" do cabeçalho.
export function duracaoMedianaEpisodios(runtimes: (number | null | undefined)[]): number {
  const validos = runtimes.filter((n): n is number => typeof n === 'number' && n > 0).sort((a, b) => a - b);
  if (!validos.length) return 0;
  const meio = Math.floor(validos.length / 2);
  if (validos.length % 2 === 1) return Math.round(validos[meio]);
  return Math.round((validos[meio - 1] + validos[meio]) / 2);
}

export async function getDetails(tmdbId: number, type: TmdbMediaType): Promise<TmdbDetails> {
  const append = type === 'movie' ? 'external_ids,release_dates' : 'external_ids,content_ratings';
  const d = await tmdbFetch<RawDetails>(`/${type}/${tmdbId}`, { append_to_response: append });
  const genre = (d.genres || []).map((g) => g.name).join(', ') || undefined;
  const imdbId = d.imdb_id || d.external_ids?.imdb_id || undefined;
  const ageRating = type === 'movie'
    ? extrairClassificacaoFilme(d.release_dates?.results)
    : extrairClassificacaoSerie(d.content_ratings?.results);

  const details: TmdbDetails = {
    tmdbId: d.id,
    imdbId: imdbId || undefined,
    title: d.title || d.name || 'Sem título',
    posterUrl: posterUrl(d.poster_path),
    synopsis: d.overview || undefined,
    genre,
    rating: d.vote_average || undefined,
    votes: d.vote_count || undefined,
    originalLanguage: LANG_PT[d.original_language || ''] || (d.original_language ? d.original_language.toUpperCase() : undefined),
    releaseDate: d.release_date || d.first_air_date || undefined,
    ageRating,
  };

  if (type === 'movie') {
    details.runtime = d.runtime || undefined;
    const col = d.belongs_to_collection;
    if (col?.id) details.collection = { id: col.id, name: nomeDaColecao(col.name || ''), posterUrl: posterUrl(col.poster_path, 'w154') };
  } else {
    const epDur = duracaoEpisodio(d);
    details.seasons = (d.seasons || [])
      .filter((s) => s.season_number >= 1 && s.episode_count > 0)
      .map((s) => ({
        number: s.season_number,
        totalEpisodes: s.episode_count,
        episodeDuration: epDur,
      }));
  }

  return details;
}
