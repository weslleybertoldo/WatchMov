import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { AppData, Section, WatchItem, Season, DashboardStats, ProgressoRemoto } from '@/types/watch';
import { supabase } from '@/lib/supabase';
import { escondidoDoContinuar, isSeriesFinished } from '@/lib/watchProgress';
import { deveGravar, normalizarProgresso, type UltimaGravacao } from '@/lib/progressoRemoto';
import { escritasDoBanco } from '@/lib/escritasBanco';
import { paginaVisivel } from '@/hooks/use-pagina-visivel';
import { PLAYER_NATIVO_EVENTO } from '@/lib/nativePlayer';
import { Capacitor } from '@capacitor/core';
import { toast } from 'sonner';

// ── Helpers ──

export function generateId(): string {
  return crypto.randomUUID();
}

interface DbSectionRow {
  id: string;
  user_id: string;
  name: string;
  icon: string | null;
  created_at: string;
}

interface DbItemRow {
  id: string;
  user_id: string;
  section_id: string | null;
  title: string;
  type: 'movie' | 'series';
  total_duration: number | null;
  watched_duration: number | null;
  completed: boolean | null;
  seasons: Season[] | null;
  comment: string | null;
  last_watched_at: string | null;
  continue_hidden_at?: string | null;
  progress?: unknown;
  created_at: string;
  tmdb_id: number | null;
  imdb_id: string | null;
  poster_url: string | null;
  synopsis: string | null;
  genre: string | null;
  favorite: boolean | null;
  rating: number | null;
  votes: number | null;
}

function dbSectionToLocal(row: DbSectionRow): Section {
  return {
    id: row.id,
    name: row.name,
    icon: row.icon || '📁',
    createdAt: row.created_at,
  };
}

function dbItemToLocal(row: DbItemRow): WatchItem {
  return {
    id: row.id,
    sectionId: row.section_id ?? undefined,
    title: row.title,
    type: row.type,
    totalDuration: row.total_duration ?? undefined,
    watchedDuration: row.watched_duration ?? 0,
    completed: row.completed ?? false,
    seasons: row.seasons ?? undefined,
    comment: row.comment ?? undefined,
    lastWatchedAt: row.last_watched_at ?? undefined,
    continueHiddenAt: row.continue_hidden_at ?? undefined,
    progress: normalizarProgresso(row.progress),
    createdAt: row.created_at,
    tmdbId: row.tmdb_id ?? undefined,
    imdbId: row.imdb_id ?? undefined,
    posterUrl: row.poster_url ?? undefined,
    synopsis: row.synopsis ?? undefined,
    genre: row.genre ?? undefined,
    favorite: row.favorite ?? false,
    rating: row.rating ?? undefined,
    votes: row.votes ?? undefined,
  };
}

// Erro de REDE (offline) ≠ erro de banco: sem internet o app segue funcionando com
// o cache local (downloads/continuar assistindo), então mostra aviso de modo offline
// em vez de "TypeError: Failed to fetch".
function isNetworkError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const msg = error instanceof Error ? error.message
    : (typeof error === 'object' && error && 'message' in error ? String((error as { message: unknown }).message) : '');
  return /failed to fetch|networkerror|network request failed|load failed/i.test(msg);
}

function reportDbError(action: string, error: unknown) {
  console.error(`[WatchStore] ${action}:`, error);
  if (isNetworkError(error)) {
    toast.info('Sem internet — modo offline', { description: 'Seus downloads continuam disponíveis.', id: 'offline' });
    return;
  }
  const msg = error instanceof Error ? error.message : (typeof error === 'object' && error && 'message' in error ? String((error as { message: unknown }).message) : 'erro desconhecido');
  toast.error(`Falha ao ${action}`, { description: msg });
}

// Cache local da biblioteca — permite "Continuar assistindo"/Minha Lista offline.
const CACHE_KEY = 'watchmov_store_cache';
function readCache(userId: string): AppData | null {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    return c && c.userId === userId ? { sections: c.sections, items: c.items } : null;
  } catch { return null; }
}
function writeCache(userId: string, d: AppData) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ userId, ...d })); } catch { /* quota */ }
}

// Releitura da biblioteca ao voltar pra tela (minuto onde parou em todos os aparelhos, 09/11/2026).
export const RELER_DEPOIS_DE_MS = 60_000;   // só depois de 1 min fora
export const RELER_ESPERA_MS = 3_000;       // espera assentar (o player fechando grava ✓/posição) e entre tentativas

const DEFAULT_SECTIONS = [
  { name: 'Filmes', icon: '🎬' },
  { name: 'Series', icon: '📺' },
  { name: 'Animes', icon: '⛩️' },
];

// ── Store Hook ──

export function useWatchStore(userId?: string) {
  // W1 do raio-x (02/11/2026): a biblioteca guardada no aparelho entra JÁ no 1º desenho. Antes era lida num efeito: o
  // Início desenhava um spinner, depois a tela inteira de novo (na TV, um desenho a mais na abertura).
  const inicialRef = useRef<{ userId?: string; data: AppData | null } | null>(null);
  if (inicialRef.current === null) inicialRef.current = { userId, data: userId ? readCache(userId) : null };
  const [data, setData] = useState<AppData>(() => inicialRef.current?.data ?? { sections: [], items: [] });
  const [loading, setLoading] = useState(() => !inicialRef.current?.data);
  const loadedRef = useRef(false);
  const itemsRef = useRef<WatchItem[]>([]);

  // Keep ref in sync to avoid stale closures in increment/decrement
  useEffect(() => {
    itemsRef.current = data.items;
  }, [data.items]);

  // ── Load from Supabase ──
  // `descartar` (releitura ao voltar pra tela): perguntado quando a resposta chega — true = joga fora (gravou algo no meio).
  const loadFromDB = useCallback(async (opts?: { descartar?: () => boolean }): Promise<boolean> => {
    if (!userId) return false;

    // Hidrata do cache ANTES da rede: offline a home/continuar assistindo aparecem.
    // (Na 1ª carga do mesmo usuário ele já entrou no 1º desenho — não troca o objeto à toa.)
    const inicial = inicialRef.current;
    const jaNaTela = !!inicial?.data && inicial.userId === userId && !loadedRef.current;
    const cached = jaNaTela ? inicial!.data : readCache(userId);
    if (cached && !loadedRef.current && !jaNaTela) { setData(cached); setLoading(false); }

    const [secRes, itemRes] = await Promise.all([
      supabase.from('wm_sections').select('*').eq('user_id', userId).order('created_at'),
      supabase.from('wm_items').select('*').eq('user_id', userId).order('created_at'),
    ]);

    if (secRes.error) reportDbError('carregar secoes', secRes.error);
    if (itemRes.error) reportDbError('carregar itens', itemRes.error);

    // Falhou a rede: mantém o que veio do cache (não zera a tela).
    if ((secRes.error || itemRes.error) && cached) { setLoading(false); return false; }
    // Releitura: algo gravou enquanto lia → a resposta pode estar sem essa gravação; fica o que está na tela.
    if (opts?.descartar?.()) return false;

    let sections = (secRes.data || []).map(dbSectionToLocal);
    const items = (itemRes.data || []).map(dbItemToLocal);

    // Seed default sections for new users
    if (sections.length === 0 && !loadedRef.current && !secRes.error) {
      const inserts = DEFAULT_SECTIONS.map(s => ({
        user_id: userId,
        name: s.name,
        icon: s.icon,
      }));
      const { data: inserted, error } = await supabase.from('wm_sections').insert(inserts).select();
      if (error) reportDbError('criar secoes padrao', error);
      if (inserted) sections = inserted.map(dbSectionToLocal);
    }

    loadedRef.current = true;
    if (opts?.descartar) {
      // Releitura: igual ao que está na tela = mesmo estado (não redesenha as fileiras; a TV tem 1 GB).
      setData(prev => (JSON.stringify(prev.items) === JSON.stringify(items) && JSON.stringify(prev.sections) === JSON.stringify(sections))
        ? prev : { sections, items });
    } else {
      setData({ sections, items });
    }
    setLoading(false);
    return true;
  }, [userId]);

  // Espelha a biblioteca no cache local a cada mudança (inclui progresso/assistido)
  // → offline a home e "Continuar assistindo" continuam populadas.
  useEffect(() => {
    if (!userId || (data.sections.length === 0 && data.items.length === 0)) return;
    writeCache(userId, data);
  }, [userId, data]);

  useEffect(() => {
    loadedRef.current = false;
    const inicial = inicialRef.current;
    if (!(inicial?.data && inicial.userId === userId)) setLoading(true);
    loadFromDB().finally(() => { if (inicialRef.current) inicialRef.current = { userId: inicialRef.current.userId, data: null }; });
  }, [loadFromDB, userId]);

  // ── Section CRUD ──

  const addSection = useCallback(async (name: string, icon?: string) => {
    if (!userId) return;
    const { data: inserted, error } = await supabase
      .from('wm_sections')
      .insert({ user_id: userId, name, icon: icon || '📁' })
      .select()
      .single();
    if (error || !inserted) {
      reportDbError('adicionar secao', error);
      return;
    }
    setData(prev => ({
      ...prev,
      sections: [...prev.sections, dbSectionToLocal(inserted)],
    }));
  }, [userId]);

  const updateSection = useCallback(async (id: string, updates: Partial<Section>) => {
    const dbUpdates: { name?: string; icon?: string } = {};
    if (updates.name !== undefined) dbUpdates.name = updates.name;
    if (updates.icon !== undefined) dbUpdates.icon = updates.icon;
    // optimistic
    setData(prev => ({
      ...prev,
      sections: prev.sections.map(s => s.id === id ? { ...s, ...updates } : s),
    }));
    const { error } = await supabase.from('wm_sections').update(dbUpdates).eq('id', id);
    if (error) {
      reportDbError('atualizar secao', error);
      loadFromDB();
    }
  }, [loadFromDB]);

  const deleteSection = useCallback(async (id: string) => {
    // optimistic — FK ON DELETE CASCADE remove os itens automaticamente
    setData(prev => ({
      ...prev,
      sections: prev.sections.filter(s => s.id !== id),
      items: prev.items.filter(i => i.sectionId !== id),
    }));
    const { error } = await supabase.from('wm_sections').delete().eq('id', id);
    if (error) {
      reportDbError('excluir secao', error);
      loadFromDB();
    }
  }, [loadFromDB]);

  // ── Item CRUD ──

  const addItem = useCallback(async (item: Omit<WatchItem, 'id' | 'createdAt'>) => {
    if (!userId) return;
    const row = {
      user_id: userId,
      section_id: item.sectionId ?? null,
      title: item.title,
      type: item.type,
      total_duration: item.totalDuration ?? null,
      watched_duration: item.watchedDuration ?? 0,
      completed: item.completed ?? false,
      seasons: item.seasons ?? null,
      comment: item.comment ?? null,
      tmdb_id: item.tmdbId ?? null,
      imdb_id: item.imdbId ?? null,
      poster_url: item.posterUrl ?? null,
      synopsis: item.synopsis ?? null,
      genre: item.genre ?? null,
      favorite: item.favorite ?? false,
      rating: item.rating ?? null,
      votes: item.votes ?? null,
    };
    const { data: inserted, error } = await supabase.from('wm_items').insert(row).select().single();
    if (error || !inserted) {
      reportDbError('adicionar item', error);
      return;
    }
    setData(prev => ({
      ...prev,
      items: [...prev.items, dbItemToLocal(inserted)],
    }));
  }, [userId]);

  const updateItem = useCallback(async (id: string, updates: Partial<WatchItem>) => {
    const dbUpdates: Record<string, unknown> = {};
    if (updates.sectionId !== undefined) dbUpdates.section_id = updates.sectionId;
    if (updates.title !== undefined) dbUpdates.title = updates.title;
    if (updates.totalDuration !== undefined) dbUpdates.total_duration = updates.totalDuration;
    if (updates.watchedDuration !== undefined) dbUpdates.watched_duration = updates.watchedDuration;
    if (updates.completed !== undefined) dbUpdates.completed = updates.completed;
    if (updates.seasons !== undefined) dbUpdates.seasons = updates.seasons;
    if (updates.comment !== undefined) dbUpdates.comment = updates.comment;
    if (updates.lastWatchedAt !== undefined) dbUpdates.last_watched_at = updates.lastWatchedAt;
    if (updates.continueHiddenAt !== undefined) dbUpdates.continue_hidden_at = updates.continueHiddenAt;
    if (updates.tmdbId !== undefined) dbUpdates.tmdb_id = updates.tmdbId;
    if (updates.imdbId !== undefined) dbUpdates.imdb_id = updates.imdbId;
    if (updates.posterUrl !== undefined) dbUpdates.poster_url = updates.posterUrl;
    if (updates.synopsis !== undefined) dbUpdates.synopsis = updates.synopsis;
    if (updates.genre !== undefined) dbUpdates.genre = updates.genre;
    if (updates.favorite !== undefined) dbUpdates.favorite = updates.favorite;
    if (updates.rating !== undefined) dbUpdates.rating = updates.rating;
    if (updates.votes !== undefined) dbUpdates.votes = updates.votes;

    // optimistic
    setData(prev => ({
      ...prev,
      items: prev.items.map(i => i.id === id ? { ...i, ...updates } : i),
    }));
    const { error } = await supabase.from('wm_items').update(dbUpdates).eq('id', id);
    if (error) {
      reportDbError('atualizar item', error);
      loadFromDB();
    }
  }, [loadFromDB]);

  const deleteItem = useCallback(async (id: string) => {
    // optimistic
    setData(prev => ({
      ...prev,
      items: prev.items.filter(i => i.id !== id),
    }));
    const { error } = await supabase.from('wm_items').delete().eq('id', id);
    if (error) {
      reportDbError('excluir item', error);
      loadFromDB();
    }
  }, [loadFromDB]);

  // ── Episode tracking ──
  // Anti-race: serializa writes por itemId em uma fila simples (last-write-wins
  // intencional, mas garante que reads usem a ultima versao do estado).
  const writeQueueRef = useRef<Map<string, Promise<void>>>(new Map());

  const enqueueItemWrite = useCallback((itemId: string, op: () => Promise<void>) => {
    const prev = writeQueueRef.current.get(itemId) ?? Promise.resolve();
    const next = prev
      .then(op)
      .catch((err) => {
        console.error(`[WatchStore] write queue ${itemId}:`, err);
      })
      .finally(() => {
        // Limpa entrada se for a ultima da fila (evita vazamento do Map).
        if (writeQueueRef.current.get(itemId) === next) {
          writeQueueRef.current.delete(itemId);
        }
      });
    writeQueueRef.current.set(itemId, next);
    return next;
  }, []);

  // ── Minuto onde parou em todos os aparelhos (pedido dele 09/11/2026) ──
  // Grava só a coluna `progress` (nunca o `seasons`: não disputa com as marcações) e sem mexer na tela — o ponto deste
  // aparelho já está no streamCache e é mais novo que o da memória. No máximo uma vez a cada 30 s por título
  // (`deveGravar`); `final` = o player fechou. Falha (sem internet) só vai pro console: é melhor esforço, e a próxima
  // gravação leva o ponto novo.
  const ultimaGravacaoRef = useRef<Map<string, UltimaGravacao>>(new Map());
  const salvarProgresso = useCallback((itemId: string, p: ProgressoRemoto, final = false) => {
    const agora = Date.now();
    const ultima = ultimaGravacaoRef.current.get(itemId);
    if (!deveGravar(ultima, p, agora, final)) return;
    // O fechar do player não traz a duração: fica a da última gravação do mesmo episódio (sem ela, a barra do outro
    // aparelho ficava vazia e só o tempo aparecia).
    if (!p.dur && ultima?.dur && ultima.s === p.s && ultima.e === p.e) p = { ...p, dur: ultima.dur };
    ultimaGravacaoRef.current.set(itemId, { s: p.s, e: p.e, pos: p.pos, em: agora, dur: p.dur });
    void supabase.from('wm_items').update({ progress: p }).eq('id', itemId).then(({ error }) => {
      if (error) console.warn('[WatchStore] salvar progresso:', error.message);
    });
  }, []);

  // Voltou pra tela depois de 1 min fora (app no fundo ou player nativo na frente) → relê a biblioteca: outro aparelho
  // pode ter andado (o minuto onde parou, os ✓). Antes ela só era lida ao abrir o app do zero — o app aberto no fundo
  // ficava com a lista velha. Nunca no meio de uma gravação (a resposta podia vir sem ela e a próxima marcação regravaria
  // o `seasons` sem o ✓): espera 3 s, confere de novo e tenta até 5 vezes.
  useEffect(() => {
    if (!userId) return;
    let foraDesde = paginaVisivel() ? 0 : Date.now();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const livre = () => escritasDoBanco().emVoo === 0 && writeQueueRef.current.size === 0;
    const tentar = (n: number) => {
      timer = null;
      if (!paginaVisivel()) return;
      const antes = escritasDoBanco().total;
      const repetir = () => { if (n < 5) timer = setTimeout(() => tentar(n + 1), RELER_ESPERA_MS); };
      if (!livre()) { repetir(); return; }
      void loadFromDB({ descartar: () => !livre() || escritasDoBanco().total !== antes }).then(ok => { if (!ok) repetir(); });
    };
    const mudou = () => {
      if (!paginaVisivel()) { if (!foraDesde) foraDesde = Date.now(); return; }
      if (!foraDesde) return;
      const fora = Date.now() - foraDesde;
      foraDesde = 0;
      if (fora < RELER_DEPOIS_DE_MS || timer) return;
      timer = setTimeout(() => tentar(1), RELER_ESPERA_MS);
    };
    document.addEventListener('visibilitychange', mudou);
    window.addEventListener(PLAYER_NATIVO_EVENTO, mudou);
    return () => {
      document.removeEventListener('visibilitychange', mudou);
      window.removeEventListener(PLAYER_NATIVO_EVENTO, mudou);
      if (timer) clearTimeout(timer);
    };
  }, [userId, loadFromDB]);

// Todas as temporadas conhecidas têm 100% dos episódios assistidos?
function todasTemporadasVistas(seasons: Season[] | undefined): boolean {
  const validas = (seasons || []).filter(s => (s.totalEpisodes || 0) > 0);
  if (!validas.length) return false;
  return validas.every(s => {
    const list = s.watchedList ?? Array.from({ length: s.watchedEpisodes || 0 }, (_, i) => i + 1);
    const seen = new Set(list.filter(e => e >= 1 && e <= s.totalEpisodes));
    return seen.size >= s.totalEpisodes;
  });
}

  const incrementEpisode = useCallback(async (itemId: string, seasonId: string) => {
    let updatedSeasons: Season[] | undefined;
    let updatedCompleted = false;
    const lastWatchedAt = new Date().toISOString();

    setData(prev => {
      const items = prev.items.map(item => {
        if (item.id !== itemId || !item.seasons) return item;
        const seasons = item.seasons.map(s => {
          if (s.id !== seasonId || s.watchedEpisodes >= s.totalEpisodes) return s;
          return { ...s, watchedEpisodes: s.watchedEpisodes + 1 };
        });
        updatedSeasons = seasons;
        updatedCompleted = todasTemporadasVistas(seasons);
        return { ...item, seasons, completed: updatedCompleted, lastWatchedAt };
      });
      return { ...prev, items };
    });

    if (updatedSeasons) {
      const seasonsSnapshot = updatedSeasons;
      const completedSnapshot = updatedCompleted;
      enqueueItemWrite(itemId, async () => {
        // Re-read latest from ref to send the freshest version, mitigating
        // out-of-order writes on rapid increment/decrement clicks.
        const current = itemsRef.current.find(i => i.id === itemId);
        const seasons = current?.seasons ?? seasonsSnapshot;
        const completed = current ? todasTemporadasVistas(current.seasons) : completedSnapshot;
        const { error } = await supabase.from('wm_items')
          .update({ seasons, completed, last_watched_at: lastWatchedAt })
          .eq('id', itemId);
        if (error) {
          reportDbError('salvar episodio', error);
          loadFromDB();
        }
      });
    }
  }, [enqueueItemWrite, loadFromDB]);

  // Marca/desmarca um episódio específico (por número de temporada + episódio).
  // Mantém watchedEpisodes = watchedList.length pra stats/seletor de "continuar".
  const setEpisodeWatched = useCallback(async (itemId: string, seasonNumber: number, episode: number, watched: boolean) => {
    const lastWatchedAt = new Date().toISOString();
    // A marcação abaixo é um NO-OP SILENCIOSO quando a ficha não tem a temporada: o
    // map devolve tudo igual, sem erro e sem aviso, e o usuário fica achando que
    // clicou errado. Acontece com ficha nascida antes de a TMDB carregar as temporadas
    // (upsertLibraryItem nunca completa uma ficha existente). Não dá pra criar a
    // temporada aqui — não sabemos o total de episódios — mas dá pra PARAR de sumir.
    const fichaAtual = itemsRef.current.find(i => i.id === itemId);
    if (fichaAtual && !(fichaAtual.seasons || []).some(s => s.number === seasonNumber)) {
      supabase.from('wm_playback_errors').insert({
        title: fichaAtual.title || itemId,
        error_name: 'MARCAR_EP_SEM_TEMPORADA',
        error_cause: `temporada ${seasonNumber} não existe na ficha (tentando ${watched ? 'marcar' : 'desmarcar'} o ep ${episode}) — marcação ignorada; a ficha nasceu sem a lista de temporadas`,
        app_version: __APP_VERSION__,
        platform: Capacitor.isNativePlatform() ? 'android' : 'web',
      }).then(({ error }) => { if (error) console.warn('[bugs] log temporada ausente falhou', error.message); });
    }
    // Aplica a marcação de forma PURA — a mesma função serve pro state e pro banco.
    const aplicar = (seasons: Season[] | undefined): Season[] | undefined => seasons?.map(s => {
      if (s.number !== seasonNumber) return s;
      const base = s.watchedList ?? Array.from({ length: s.watchedEpisodes || 0 }, (_, i) => i + 1);
      const set = new Set(base);
      if (watched) set.add(episode); else set.delete(episode);
      const list = Array.from(set).sort((a, b) => a - b);
      return { ...s, watchedList: list, watchedEpisodes: list.length };
    });
    // ⚠️ O payload do banco é calculado AQUI (último estado conhecido + esta marcação) e o
    // itemsRef é atualizado NA HORA. Antes o payload era lido de itemsRef DENTRO da fila de
    // escrita, e o ref só é sincronizado num useEffect (depois do render): chamado por
    // evento do player NATIVO (Capacitor, fora de evento React), a escrita rodava ANTES do
    // render e mandava a lista VELHA de episódios pro banco — o ✓ aparecia na tela e no
    // cache local, mas o Supabase ficava sem ele, e ao reabrir/atualizar o app o banco
    // vencia ("o E37 estava concluído e quando atualizei saiu", 03/09). Clique na web
    // (evento React) não sofria: o effect é flushado na hora — por isso remarcar à mão
    // "funcionava". Com a fila serializada por item, mandar o snapshot desta chamada é
    // seguro: a próxima marcação parte do ref já atualizado (superconjunto).
    let nextSeasons = fichaAtual ? aplicar(fichaAtual.seasons) : undefined;
    let nextCompleted = fichaAtual ? todasTemporadasVistas(nextSeasons) : false;
    if (fichaAtual && nextSeasons) {
      const atualizadas = nextSeasons;
      const comp = nextCompleted;
      itemsRef.current = itemsRef.current.map(i => i.id === itemId ? { ...i, seasons: atualizadas, completed: comp, lastWatchedAt } : i);
    }
    setData(prev => {
      const items = prev.items.map(item => {
        if (item.id !== itemId || !item.seasons) return item;
        const seasons = aplicar(item.seasons) ?? item.seasons;
        const completed = todasTemporadasVistas(seasons);
        if (!nextSeasons) { nextSeasons = seasons; nextCompleted = completed; }   // ficha recém-criada, ainda fora do ref
        return { ...item, seasons, completed, lastWatchedAt };
      });
      return { ...prev, items };
    });
    if (nextSeasons) {
      const snapshot = nextSeasons;
      const comp = nextCompleted;
      enqueueItemWrite(itemId, async () => {
        const { error } = await supabase.from('wm_items')
          .update({ seasons: snapshot, completed: comp, last_watched_at: lastWatchedAt }).eq('id', itemId);
        if (error) { reportDbError('salvar episodio', error); loadFromDB(); }
      });
    }
  }, [enqueueItemWrite, loadFromDB]);

  // Marca/desmarca TODOS os episódios de uma temporada em uma única gravação.
  const setSeasonWatched = useCallback(async (itemId: string, seasonNumber: number, watched: boolean) => {
    const lastWatchedAt = new Date().toISOString();
    const aplicar = (seasons: Season[] | undefined): Season[] | undefined => seasons?.map(s => {
      if (s.number !== seasonNumber) return s;
      const list = watched ? Array.from({ length: Math.max(0, s.totalEpisodes) }, (_, i) => i + 1) : [];
      return { ...s, watchedList: list, watchedEpisodes: list.length, partialEpisodeTime: undefined };
    });

    const fichaAtual = itemsRef.current.find(i => i.id === itemId);
    let nextSeasons = fichaAtual ? aplicar(fichaAtual.seasons) : undefined;
    let nextCompleted = fichaAtual ? todasTemporadasVistas(nextSeasons) : false;
    if (fichaAtual && nextSeasons) {
      const atualizadas = nextSeasons;
      const comp = nextCompleted;
      itemsRef.current = itemsRef.current.map(i => i.id === itemId ? { ...i, seasons: atualizadas, completed: comp, lastWatchedAt } : i);
    }
    setData(prev => ({
      ...prev,
      items: prev.items.map(item => {
        if (item.id !== itemId || !item.seasons) return item;
        const seasons = aplicar(item.seasons) ?? item.seasons;
        const completed = todasTemporadasVistas(seasons);
        if (!nextSeasons) { nextSeasons = seasons; nextCompleted = completed; }
        return { ...item, seasons, completed, lastWatchedAt };
      }),
    }));
    if (nextSeasons) {
      const snapshot = nextSeasons;
      const comp = nextCompleted;
      enqueueItemWrite(itemId, async () => {
        const { error } = await supabase.from('wm_items')
          .update({ seasons: snapshot, completed: comp, last_watched_at: lastWatchedAt }).eq('id', itemId);
        if (error) { reportDbError('salvar temporada', error); loadFromDB(); }
      });
    }
  }, [enqueueItemWrite, loadFromDB]);

  // Marca/desmarca TODOS os episódios de TODAS as temporadas da série em uma única gravação.
  const setSeriesWatched = useCallback(async (itemId: string, watched: boolean) => {
    const lastWatchedAt = watched ? new Date().toISOString() : undefined;
    const aplicar = (seasons: Season[] | undefined): Season[] | undefined => seasons?.map(s => {
      const list = watched ? Array.from({ length: Math.max(0, s.totalEpisodes) }, (_, i) => i + 1) : [];
      return { ...s, watchedList: list, watchedEpisodes: list.length, partialEpisodeTime: undefined };
    });
    const fichaAtual = itemsRef.current.find(i => i.id === itemId);
    let nextSeasons = fichaAtual ? aplicar(fichaAtual.seasons) : undefined;
    if (fichaAtual && nextSeasons) {
      const atualizadas = nextSeasons;
      itemsRef.current = itemsRef.current.map(i => i.id === itemId ? { ...i, seasons: atualizadas, completed: watched, lastWatchedAt } : i);
    }
    setData(prev => ({
      ...prev,
      items: prev.items.map(item => {
        if (item.id !== itemId || !item.seasons) return item;
        const seasons = aplicar(item.seasons) ?? item.seasons;
        if (!nextSeasons) nextSeasons = seasons;
        return { ...item, seasons, completed: watched, lastWatchedAt };
      }),
    }));
    if (nextSeasons) {
      const snapshot = nextSeasons;
      enqueueItemWrite(itemId, async () => {
        const { error } = await supabase.from('wm_items')
          .update({ seasons: snapshot, completed: watched, last_watched_at: lastWatchedAt ?? null }).eq('id', itemId);
        if (error) { reportDbError('salvar serie completa', error); loadFromDB(); }
      });
    }
  }, [enqueueItemWrite, loadFromDB]);

  // Remove o item de "Continuar assistindo" (zera progresso).
  const clearProgress = useCallback(async (itemId: string) => {
    let newSeasons: Season[] | undefined;
    setData(prev => ({
      ...prev,
      items: prev.items.map(i => {
        if (i.id !== itemId) return i;
        newSeasons = i.seasons?.map(s => ({ ...s, watchedList: [], watchedEpisodes: 0, partialEpisodeTime: undefined }));
        return { ...i, watchedDuration: 0, completed: false, lastWatchedAt: undefined, seasons: newSeasons };
      }),
    }));
    enqueueItemWrite(itemId, async () => {
      const current = itemsRef.current.find(i => i.id === itemId);
      const { error } = await supabase.from('wm_items')
        .update({ watched_duration: 0, completed: false, last_watched_at: null, seasons: current?.seasons ?? newSeasons })
        .eq('id', itemId);
      if (error) { reportDbError('remover do continuar', error); loadFromDB(); }
    });
  }, [enqueueItemWrite, loadFromDB]);

  const decrementEpisode = useCallback(async (itemId: string, seasonId: string) => {
    let updatedSeasons: Season[] | undefined;
    let updatedCompleted = false;
    const lastWatchedAt = new Date().toISOString();

    setData(prev => {
      const items = prev.items.map(item => {
        if (item.id !== itemId || !item.seasons) return item;
        const seasons = item.seasons.map(s => {
          if (s.id !== seasonId || s.watchedEpisodes <= 0) return s;
          return { ...s, watchedEpisodes: s.watchedEpisodes - 1 };
        });
        updatedSeasons = seasons;
        updatedCompleted = todasTemporadasVistas(seasons);
        return { ...item, seasons, completed: updatedCompleted, lastWatchedAt };
      });
      return { ...prev, items };
    });

    if (updatedSeasons) {
      const seasonsSnapshot = updatedSeasons;
      const completedSnapshot = updatedCompleted;
      enqueueItemWrite(itemId, async () => {
        const current = itemsRef.current.find(i => i.id === itemId);
        const seasons = current?.seasons ?? seasonsSnapshot;
        const completed = current ? todasTemporadasVistas(current.seasons) : completedSnapshot;
        const { error } = await supabase.from('wm_items')
          .update({ seasons, completed, last_watched_at: lastWatchedAt })
          .eq('id', itemId);
        if (error) {
          reportDbError('salvar episodio', error);
          loadFromDB();
        }
      });
    }
  }, [enqueueItemWrite, loadFromDB]);

  const resetSeason = useCallback(async (itemId: string, seasonId: string) => {
    let updatedSeasons: Season[] | undefined;

    setData(prev => {
      const items = prev.items.map(item => {
        if (item.id !== itemId || !item.seasons) return item;
        const seasons = item.seasons.map(s =>
          s.id === seasonId ? { ...s, watchedEpisodes: 0, watchedList: [], partialEpisodeTime: undefined } : s
        );
        updatedSeasons = seasons;
        return { ...item, seasons, completed: todasTemporadasVistas(seasons) };
      });
      return { ...prev, items };
    });

    if (updatedSeasons) {
      const snapshot = updatedSeasons;
      const comp = todasTemporadasVistas(snapshot);
      enqueueItemWrite(itemId, async () => {
        const { error } = await supabase.from('wm_items').update({ seasons: snapshot, completed: comp }).eq('id', itemId);
        if (error) {
          reportDbError('zerar temporada', error);
          loadFromDB();
        }
      });
    }
  }, [enqueueItemWrite, loadFromDB]);

  const resetItem = useCallback(async (itemId: string) => {
    let dbUpdate: Record<string, unknown> | undefined;

    setData(prev => {
      const items = prev.items.map(item => {
        if (item.id !== itemId) return item;
        if (item.type === 'movie') {
          dbUpdate = { watched_duration: 0, completed: false };
          return { ...item, watchedDuration: 0, completed: false };
        }
        const seasons = item.seasons?.map(s => ({ ...s, watchedEpisodes: 0, watchedList: [], partialEpisodeTime: undefined }));
        dbUpdate = { seasons, completed: false };
        return { ...item, seasons, completed: false };
      });
      return { ...prev, items };
    });

    if (dbUpdate) {
      const snapshot = dbUpdate;
      enqueueItemWrite(itemId, async () => {
        const { error } = await supabase.from('wm_items').update(snapshot).eq('id', itemId);
        if (error) {
          reportDbError('resetar item', error);
          loadFromDB();
        }
      });
    }
  }, [enqueueItemWrite, loadFromDB]);

  // ── Biblioteca de streaming (itens por título TMDB, sem seção) ──

  const upsertLibraryItem = useCallback(async (media: {
    tmdbId: number;
    type: 'movie' | 'series';
    title: string;
    imdbId?: string;
    posterUrl?: string;
    synopsis?: string;
    genre?: string;
    rating?: number;
    votes?: number;
    totalDuration?: number;
    seasons?: Season[];
  }): Promise<WatchItem | null> => {
    if (!userId) return null;
    const existing = itemsRef.current.find(i => i.tmdbId === media.tmdbId && i.type === media.type);
    if (existing) return existing;
    const row = {
      user_id: userId,
      section_id: null,
      title: media.title,
      type: media.type,
      total_duration: media.totalDuration ?? null,
      watched_duration: 0,
      completed: false,
      seasons: media.seasons ?? null,
      comment: null,
      tmdb_id: media.tmdbId,
      imdb_id: media.imdbId ?? null,
      poster_url: media.posterUrl ?? null,
      synopsis: media.synopsis ?? null,
      genre: media.genre ?? null,
      favorite: false,
      rating: media.rating ?? null,
      votes: media.votes ?? null,
    };
    const { data: inserted, error } = await supabase.from('wm_items').insert(row).select().single();
    if (error || !inserted) {
      reportDbError('adicionar a biblioteca', error);
      return null;
    }
    const item = dbItemToLocal(inserted);
    // Atualiza o ref na hora: chamadas logo após `await upsertLibraryItem` (ex.: segurar 3s num
    // episódio de série nova, marcar temporada/série) já encontram a ficha e gravam no banco.
    itemsRef.current = [...itemsRef.current, item];
    setData(prev => ({ ...prev, items: [...prev.items, item] }));
    return item;
  }, [userId]);

  // Selectors de streaming
  // Inclui também itens só abertos (lastWatchedAt) — players BR não disparam evento
  // de progresso/conclusão, então séries não acumulariam watchedEpisodes.
  // Série/anime só sai quando 100% dos episódios estão assistidos (isSeriesFinished);
  // filme usa `completed`. Assim, desmarcar 1 ep ou sair temporada nova nunca deixa a série escondida.
  // W2 do raio-x (02/11/2026): as duas listas só são refeitas quando a biblioteca muda — eram listas novas a cada
  // desenho e as fileiras do Início (memo) redesenhariam todas as capas à toa.
  const continueWatching = useMemo(() => data.items
    .filter(i => {
      const concluido = i.type === 'series' ? isSeriesFinished(i) : !!i.completed;
      return !concluido && !escondidoDoContinuar(i) && ((i.watchedDuration || 0) > 0 || (i.seasons?.some(s => s.watchedEpisodes > 0) ?? false) || !!i.lastWatchedAt);
    })
    .sort((a, b) => (b.lastWatchedAt ? new Date(b.lastWatchedAt).getTime() : 0) - (a.lastWatchedAt ? new Date(a.lastWatchedAt).getTime() : 0)), [data.items]);

  const myList = useMemo(() => data.items
    .filter(i => i.favorite)
    .sort((a, b) => (b.lastWatchedAt ? new Date(b.lastWatchedAt).getTime() : 0) - (a.lastWatchedAt ? new Date(a.lastWatchedAt).getTime() : 0)), [data.items]);

  // ── Stats ──

  const getStats = useCallback((): DashboardStats => {
    const items = data.items;
    const series = items.filter(i => i.type === 'series');
    const movies = items.filter(i => i.type === 'movie');

    let totalEpisodesWatched = 0;
    let totalTimeWatched = 0;
    let totalTimeRemaining = 0;
    let completedItems = 0;

    series.forEach(s => {
      s.seasons?.forEach(season => {
        totalEpisodesWatched += season.watchedEpisodes;
        totalTimeWatched += season.watchedEpisodes * season.episodeDuration;
        const remaining = (season.totalEpisodes - season.watchedEpisodes) * season.episodeDuration;
        if (season.partialEpisodeTime) {
          totalTimeWatched += season.partialEpisodeTime;
          totalTimeRemaining += Math.max(0, remaining - season.partialEpisodeTime);
        } else {
          totalTimeRemaining += remaining;
        }
      });
      const allDone = s.seasons?.every(se => se.watchedEpisodes >= se.totalEpisodes);
      if (allDone && s.seasons && s.seasons.length > 0) completedItems++;
    });

    movies.forEach(m => {
      const watched = m.watchedDuration || 0;
      const total = m.totalDuration || 0;
      totalTimeWatched += watched;
      totalTimeRemaining += Math.max(0, total - watched);
      if (m.completed || watched >= total) completedItems++;
    });

    return {
      totalItems: items.length,
      totalSeries: series.length,
      totalMovies: movies.length,
      totalEpisodesWatched,
      totalTimeWatched,
      totalTimeRemaining: Math.max(0, totalTimeRemaining),
      completedItems,
    };
  }, [data.items]);

  return {
    data,
    loading,
    addSection, updateSection, deleteSection,
    addItem, updateItem, deleteItem,
    incrementEpisode, decrementEpisode,
    setEpisodeWatched, setSeasonWatched, setSeriesWatched, clearProgress,
    resetSeason, resetItem,
    getStats,
    upsertLibraryItem,
    salvarProgresso,
    continueWatching,
    myList,
  };
}
