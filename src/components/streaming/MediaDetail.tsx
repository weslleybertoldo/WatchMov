import { useEffect, useLayoutEffect, useState, useCallback, useRef } from 'react';
import { MediaSummary, getDetails, getSeasonEpisodes, getRecommendations, chaveTmdb, duracaoMedianaEpisodios, type TmdbDetails, type TmdbEpisodeInfo, type TmdbCollectionRef } from '@/lib/tmdb';
import { WatchItem, Season, ProgressoRemoto } from '@/types/watch';
import { generateId } from '@/store/useWatchStore';
import { formatRating, upcomingLabel } from '@/lib/formatters';
import { ESTILO_CLASSIFICACAO } from '@/lib/classificacao';
import { pageCount, pageEpisodes, pageOfEpisode, defaultPage, loadEpisodePage, saveEpisodePage, seasonDone, loadSeason, saveSeason } from '@/lib/episodePages';
import { rotuloEpisodio, rotuloAbaEpisodios, numeroAbsoluto, encontrarInfoEpisodio, episodioParaFonte } from '@/lib/episodioNumero';
import { useSegurar } from '@/hooks/use-segurar';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import VideoPlayer from '@/components/VideoPlayer';
import { useAndroidBackButton } from '@/hooks/use-android-back';
import { ArrowLeft, Play, Check, CheckCheck, Eye, Star, Loader2, DownloadCloud, AlertCircle, Bell, BellOff, Bookmark, ChevronLeft, ChevronRight, CalendarClock, Cast, Folder } from 'lucide-react';
import { episodesWatched, isEpisodeWatched, lastStopped, continueLabel, continueProgress, continuarDe, proximoEpisodio } from '@/lib/watchProgress';
import { latestPosition } from '@/lib/streamCache';
import { adotarProgressoRemoto, posicaoAtual, posicoesComRemoto } from '@/lib/progressoRemoto';
import { montarSerie } from '@/lib/episodiosPlayer';
import { useDownloads, useDownloadList, movieKey, epKey, watchProgressOf, playDownloaded } from '@/lib/downloads';
import { useMp4All } from '@/lib/mp4Download';
import type { DownloadItem } from '@/lib/downloader';
import { toast } from 'sonner';
import { useNotify, setNotify } from '@/lib/notifications';
import { fichaDaBiblioteca } from '@/lib/favorites';
import { gravarFavorito } from '@/lib/gravarFavorito';
import MediaCard, { isUpcoming, isNew } from '@/components/streaming/MediaCard';
import { clearResumeNative, type CastNow } from '@/lib/nativePlayer';
import { isTv } from '@/lib/device';
import SendToTvDialog from '@/components/streaming/SendToTvDialog';
import CastRow from '@/components/streaming/CastRow';

interface StoreLike {
  data: { items: WatchItem[] };
  upsertLibraryItem: (m: {
    tmdbId: number; type: 'movie' | 'series'; title: string; imdbId?: string;
    posterUrl?: string; synopsis?: string; genre?: string; rating?: number;
    votes?: number; totalDuration?: number; seasons?: Season[];
  }) => Promise<WatchItem | null>;
  updateItem: (id: string, updates: Partial<WatchItem>) => void;
  incrementEpisode: (itemId: string, seasonId: string) => void;
  setEpisodeWatched: (itemId: string, seasonNumber: number, episode: number, watched: boolean) => void;
  setSeasonWatched?: (itemId: string, seasonNumber: number, watched: boolean) => void;
  setSeriesWatched?: (itemId: string, watched: boolean) => void;
  salvarProgresso: (itemId: string, p: ProgressoRemoto, final?: boolean) => void;
}

const SEGURAR_EP_MS = 3000;
const ATRASO_VISUAL_EP_MS = 1000;

interface EpCardProps {
  ep: number;
  label: string;
  seen: boolean;
  still?: string;
  emBreve: boolean;
  novo: boolean;
  espelhado: boolean;
  air?: string;
  runtime: number;
  prog: { watched: boolean; percent: number } | null;
  downloaded: boolean;
  dlItem?: DownloadItem;
  onPlay: () => void;
  onToggleWatched: () => void;
}

// Card de episódio: toque/clique curto abre o player; segurar por 3s (dedo, mouse ou OK da TV)
// alterna entre assistido e não assistido sem abrir o vídeo.
function EpCard({
  ep, label, seen, still, emBreve, novo, espelhado, air, runtime, prog, downloaded, dlItem, onPlay, onToggleWatched,
}: EpCardProps) {
  const [segurando, setSegurando] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const toggleRef = useRef(onToggleWatched);
  toggleRef.current = onToggleWatched;

  const segurar = useSegurar(() => toggleRef.current(), {
    duracaoMs: SEGURAR_EP_MS,
    atrasoVisualMs: ATRASO_VISUAL_EP_MS,
    aoIniciar: () => setSegurando(true),
    aoEncerrar: () => setSegurando(false),
  });

  useEffect(() => {
    const el = btnRef.current;
    if (!el) return;
    const onInicio = () => setSegurando(true);
    const onFim = () => setSegurando(false);
    const onTvSegurar = () => {
      setSegurando(false);
      toggleRef.current();
    };
    el.addEventListener('tv-segurar-inicio', onInicio);
    el.addEventListener('tv-segurar-fim', onFim);
    el.addEventListener('tv-segurar', onTvSegurar);
    return () => {
      el.removeEventListener('tv-segurar-inicio', onInicio);
      el.removeEventListener('tv-segurar-fim', onFim);
      el.removeEventListener('tv-segurar', onTvSegurar);
    };
  }, []);

  return (
    <button
      ref={btnRef}
      type="button"
      data-tv-hold={SEGURAR_EP_MS}
      data-tv-hold-delay={ATRASO_VISUAL_EP_MS}
      data-ep={ep}
      data-ep-label={label}
      data-ep-watched={seen ? '1' : '0'}
      data-holding={segurando ? '1' : undefined}
      {...segurar.handlers}
      onClick={() => {
        if (segurar.engolirClique()) return;
        onPlay();
      }}
      className={`relative aspect-video overflow-hidden rounded-lg flex items-center justify-center text-sm font-medium border transition select-none ${
        segurando
          ? 'border-primary ring-2 ring-primary/80 scale-[0.98]'
          : seen
            ? 'border-primary/40 bg-primary/10 text-primary'
            : 'border-border bg-muted/50 hover:border-primary text-foreground'
      }`}
    >
      {still && (
        <img src={still} alt={`Episódio ${label}`} loading="lazy" draggable={false}
          className={`absolute inset-0 w-full h-full object-cover ${emBreve ? 'opacity-40' : seen ? 'opacity-35 grayscale' : 'opacity-70'}`} />
      )}
      <span className={`relative z-10 ${still ? 'px-1.5 rounded bg-black/60 text-white' : ''}`}>{label}</span>
      {segurando && (
        <span className="absolute top-1 left-1 z-20 rounded bg-primary px-1.5 py-0.5 text-[9px] font-semibold leading-none text-primary-foreground shadow">
          {seen ? 'Removendo…' : 'Marcando…'}
        </span>
      )}
      {espelhado && (
        <span className="absolute top-0 inset-x-0 text-[8px] font-semibold py-0.5 rounded-t bg-primary text-primary-foreground">Espelhado</span>
      )}
      {/* Ainda não saiu: "Em breve 12/09" (data da TMDB). */}
      {emBreve && (
        <span className="absolute bottom-0 inset-x-0 z-10 flex items-center justify-center gap-1 text-[9px] font-semibold py-0.5 rounded-b bg-black/75 text-white/90">
          <CalendarClock className="w-2.5 h-2.5 shrink-0" /> {upcomingLabel(air)}
        </span>
      )}
      {novo && (
        <span className="absolute bottom-0 inset-x-0 text-[8px] font-semibold py-0.5 rounded-b bg-primary text-primary-foreground">Novo</span>
      )}
      {/* Assistido: badge com fundo — o check "chapado" sumia em cima da imagem do episódio. */}
      {seen && (
        <span className="absolute top-1 right-1 z-10 w-5 h-5 rounded-full bg-green-500 flex items-center justify-center shadow">
          <Check className="w-3.5 h-3.5 text-white" />
        </span>
      )}
      {/* Barra de progresso (sem tempo), como na aba Download. */}
      {!segurando && prog && !prog.watched && prog.percent > 0 && (
        <span className="absolute bottom-0 inset-x-0 z-10 h-1 bg-white/25">
          <span className="block h-full bg-primary" style={{ width: `${prog.percent}%` }} />
        </span>
      )}
      {/* Barra animada de 3s enquanto segura pra marcar/desmarcar o episódio. */}
      {segurando && (
        <span className="absolute bottom-0 inset-x-0 z-20 h-1.5 bg-black/55" data-hold-bar>
          <span className={`block h-full w-full animate-ep-hold ${seen ? 'bg-amber-400' : 'bg-green-400'}`} />
        </span>
      )}
      {/* Duração DESTE episódio (varia dentro da temporada) — canto inferior esquerdo, acima da barra de progresso e
          longe do ícone de download, que fica na direita. */}
      {!emBreve && runtime > 0 && (
        <span className="absolute bottom-1.5 left-1 z-10 rounded bg-black/70 px-1 py-0.5 text-[9px] leading-none text-white/90">
          {runtime}min
        </span>
      )}
      <EpDownloadBadge downloaded={downloaded} item={dlItem} />
    </button>
  );
}

// Anel de progresso do download (amarelo), no card do episódio. Sem % conhecido — fila — gira devagar.
function ProgressRing({ percent, inline }: { percent: number | null; inline?: boolean }) {
  const R = 9, C = 2 * Math.PI * R;
  return (
    <span className={`relative inline-flex items-center justify-center w-[22px] h-[22px] ${inline ? '' : 'mr-1'}`}>
      <svg viewBox="0 0 24 24" className={`absolute inset-0 w-full h-full -rotate-90 ${percent == null ? 'animate-spin' : ''}`}>
        <circle cx="12" cy="12" r={R} fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="2.5" />
        <circle cx="12" cy="12" r={R} fill="none" stroke="#facc15" strokeWidth="2.5" strokeLinecap="round"
          strokeDasharray={C} strokeDashoffset={C * (1 - (percent ?? 25) / 100)} />
      </svg>
      <DownloadCloud className="w-3 h-3 text-yellow-400" />
    </span>
  );
}

// Estado do download DESTE episódio, no canto do card:
//  • baixando  → nuvem AMARELA com anel de progresso fechando em volta
//  • concluído → nuvem branca (igual aos demais)
//  • falhou/parado → exclamação VERMELHA piscando
// Sem download nenhum, não desenha nada.
function EpDownloadBadge({ downloaded, item }: { downloaded: boolean; item?: DownloadItem }) {
  const state = item?.state;
  const baixando = !downloaded && (state === 'downloading' || state === 'queued' || state === 'restarting');
  const erro = !downloaded && (state === 'failed' || state === 'stopped');
  if (!downloaded && !baixando && !erro) return null;

  if (erro) {
    return (
      <span className="absolute bottom-1 right-1 z-10 animate-pulse" title={item?.reason || 'Falha no download'}>
        <AlertCircle className="w-4 h-4 text-red-500 drop-shadow" />
      </span>
    );
  }
  if (baixando) {
    const pct = item && item.percent >= 0 ? item.percent : null;
    return (
      <span className="absolute bottom-1 right-1 z-10 w-[22px] h-[22px] flex items-center justify-center">
        <ProgressRing percent={pct} inline />
      </span>
    );
  }
  return <DownloadCloud className="absolute bottom-1 right-1 z-10 w-4 h-4 text-white drop-shadow" />;
}

interface MediaDetailProps {
  media: MediaSummary;
  store: StoreLike;
  onBack: () => void;
  onOpen?: (m: MediaSummary) => void;   // abrir um relacionado
  onOpenCollection?: (c: TmdbCollectionRef) => void;   // "Faz parte da coleção X" → abre a pasta da saga
  autoPlay?: null | { season: number; episode: number };  // atalho "espelhando na TV"
  castNow?: CastNow | null;             // o que está espelhando agora (tag "Espelhado")
}

export default function MediaDetail({ media, store, onBack, onOpen, onOpenCollection, autoPlay, castNow }: MediaDetailProps) {
  const storeType: 'movie' | 'series' = media.type === 'tv' ? 'series' : 'movie';
  const isSeries = storeType === 'series';

  const [details, setDetails] = useState<TmdbDetails | null>(null);
  const [libItem, setLibItem] = useState<WatchItem | null>(
    store.data.items.find(i => i.tmdbId === media.tmdbId && i.type === storeType) ?? null
  );
  // Versão "viva" do store (reflete marcações de episódio/progresso em tempo real).
  const liveItem = store.data.items.find(i => i.tmdbId === media.tmdbId && i.type === storeType) ?? libItem;
  const [player, setPlayer] = useState<null | { season?: number; episode?: number; providerEpisode?: number }>(null);
  const [selSeason, setSelSeason] = useState(1);
  // Aba de episódios (12 por aba) da temporada aberta — ver episodePages.ts.
  const [epPage, setEpPage] = useState(0);
  const tabsRef = useRef<HTMLDivElement>(null);
  // Sinopse fechada em 2 linhas + "ver mais" (só quando há mais texto que isso).
  const [synOpen, setSynOpen] = useState(false);
  const [synOverflow, setSynOverflow] = useState(false);
  const synRef = useRef<HTMLParagraphElement>(null);
  const [loading, setLoading] = useState(true);
  const dls = useDownloads();
  const { items: dlItems } = useDownloadList();   // estado/progresso por episódio
  // Download em MP4 não passa pelo DownloadManager: sem isto, o episódio ficava sem
  // nuvem nem anel enquanto baixava (o arquivo só "existia" ao terminar).
  const mp4Lista = useMp4All();
  const mp4Como = (k: string): DownloadItem | undefined => {
    const m = mp4Lista.find(x => x.key === k);
    if (!m || m.state === 'done') return undefined;
    if (m.state === 'downloading' || m.state === 'converting') return { key: k, state: 'downloading', percent: m.percent };
    if (m.state === 'queued') return { key: k, state: 'queued', percent: -1 };
    return undefined;
  };
  const notifyOn = useNotify(media.tmdbId);
  const [sendOpen, setSendOpen] = useState(false);     // escolher a TV que abre este título
  const [confirmSerieOpen, setConfirmSerieOpen] = useState(false); // confirmação pra marcar/desmarcar a série inteira
  // Datas de exibição da temporada aberta → tags "Em breve"/"Novo" por episódio.
  const [seasonEps, setSeasonEps] = useState<TmdbEpisodeInfo[]>([]);
  const [related, setRelated] = useState<MediaSummary[]>([]);

  useEffect(() => {
    let alive = true;
    getDetails(media.tmdbId, media.type)
      .then(d => { if (alive) setDetails(d); })
      .catch(() => {})
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [media.tmdbId, media.type]);

  // Datas de exibição da temporada ABERTA: é o que diz se o episódio já foi ao ar
  // (a TMDB só traz air_date por episódio no endpoint da temporada).
  useEffect(() => {
    if (!isSeries || !details?.seasons?.length) { setSeasonEps([]); return; }
    let alive = true;
    setSeasonEps([]);
    getSeasonEpisodes(media.tmdbId, selSeason)
      .then(eps => { if (alive) setSeasonEps(eps); })
      .catch(() => {});
    return () => { alive = false; };
  }, [isSeries, details, media.tmdbId, selSeason]);

  // Relacionados (mesmo tipo do título aberto).
  useEffect(() => {
    let alive = true;
    setRelated([]);
    getRecommendations(media.tmdbId, media.type)
      .then(r => { if (alive) setRelated(r.slice(0, 20)); })
      .catch(() => {});
    return () => { alive = false; };
  }, [media.tmdbId, media.type]);

  // Abre na temporada LEMBRADA — a última que ele abriu neste título ("cliquei na T2,
  // saí e voltei → T2", igual às abas de eps) — ou, sem registro, na última assistida.
  // 1x; não sobrescreve escolha manual.
  const seasonInitRef = useRef(false);
  useEffect(() => {
    if (seasonInitRef.current || !details?.seasons?.length) return;
    const saved = loadSeason(media.tmdbId);
    const ls = liveItem ? lastStopped(liveItem) : null;
    if (saved != null && details.seasons.some(s => s.number === saved)) setSelSeason(saved);
    else if (ls && details.seasons.some(s => s.number === ls.season)) setSelSeason(ls.season);
    seasonInitRef.current = true;
  }, [details, liveItem, media.tmdbId]);
  const pickSeason = (n: number) => { setSelSeason(n); saveSeason(media.tmdbId, n); };

  // A TMDB ganhou temporada/episódios novos desde que a ficha nasceu? Completa a ficha
  // (1x por abertura). `upsertLibraryItem` nunca atualiza ficha existente, então marcar
  // episódio de temporada nova caía no no-op MARCAR_EP_SEM_TEMPORADA, e uma série
  // "terminada" (todos os eps vistos) não voltava pro Continuar assistindo quando saía
  // episódio novo. Só AUMENTA totais e ACRESCENTA temporadas — nunca apaga progresso.
  const seasonsSyncedRef = useRef(false);
  useEffect(() => {
    if (seasonsSyncedRef.current || !isSeries || !details?.seasons?.length || !liveItem) return;
    seasonsSyncedRef.current = true;
    const atuais = liveItem.seasons || [];
    let mudou = false;
    const merged: Season[] = atuais.map(s => {
      const t = details.seasons?.find(x => x.number === s.number);
      if (t && t.totalEpisodes > s.totalEpisodes) { mudou = true; return { ...s, totalEpisodes: t.totalEpisodes }; }
      return s;
    });
    for (const t of details.seasons) {
      if (atuais.some(s => s.number === t.number)) continue;
      mudou = true;
      merged.push({ id: generateId(), number: t.number, totalEpisodes: t.totalEpisodes, watchedEpisodes: 0, episodeDuration: t.episodeDuration, watchedList: [] });
    }
    if (mudou) {
      store.updateItem(liveItem.id, {
        seasons: merged.sort((a, b) => a.number - b.number),
        ...(liveItem.completed ? { completed: false } : {}),
      });
    }
  }, [details, isSeries, liveItem, store]);

  // Aba de episódios ao abrir a temporada: a LEMBRADA (voltou do player/da home com a
  // aba 4 aberta → aba 4) ou, sem registro, a do primeiro episódio não assistido.
  const liveItemRef = useRef(liveItem);
  useEffect(() => { liveItemRef.current = liveItem; });
  useEffect(() => {
    const s = details?.seasons?.find(x => x.number === selSeason);
    if (!s) return;
    const saved = loadEpisodePage(media.tmdbId, selSeason);
    if (saved != null && saved < pageCount(s.totalEpisodes)) { setEpPage(saved); return; }
    const live = liveItemRef.current?.seasons?.find(x => x.number === selSeason);
    setEpPage(defaultPage(s.totalEpisodes, live ? episodesWatched(live) : []));
  }, [details, selSeason, media.tmdbId]);
  const goPage = (p: number) => { setEpPage(p); saveEpisodePage(media.tmdbId, selSeason, p); };
  // Aba ativa sempre visível na faixa de abas (rola SÓ a faixa, na horizontal — nunca
  // a página, senão cada re-render puxaria a tela pra cá).
  useEffect(() => {
    const c = tabsRef.current;
    const el = c?.querySelector<HTMLElement>('[data-page-active="1"]');
    if (!c || !el) return;
    if (el.offsetLeft < c.scrollLeft || el.offsetLeft + el.offsetWidth > c.scrollLeft + c.clientWidth) {
      c.scrollTo({ left: Math.max(0, el.offsetLeft - 12) });
    }
  }, [epPage, selSeason, details]);

  // Sinopse: só mostra "ver mais" se, fechada em 2 linhas, sobrou texto escondido.
  useLayoutEffect(() => {
    const el = synRef.current;
    setSynOverflow(!!el && el.scrollHeight > el.clientHeight + 1);
  }, [details?.synopsis, synOpen]);

  // Fechar o player: se o episódio que ficou tocando (auto-avanço) mora em OUTRA aba da
  // temporada aberta, a aba segue pra ele; senão fica a que estava ("mantém a aba 4").
  const closePlayer = useCallback(() => {
    if (player?.season === selSeason && player.episode) {
      const p = pageOfEpisode(player.episode);
      if (p !== epPage) { setEpPage(p); saveEpisodePage(media.tmdbId, selSeason, p); }
    }
    setPlayer(null);
  }, [player, selSeason, epPage, media.tmdbId]);

  const handlePlayerBack = useCallback(async (): Promise<boolean> => {
    if (player) { closePlayer(); return true; }
    return false;
  }, [player, closePlayer]);
  useAndroidBackButton(handlePlayerBack);

  const ensureLib = useCallback(async (): Promise<WatchItem | null> => {
    if (libItem) return libItem;
    // A mesma ficha do menu de segurar a capa (favorites.ts).
    const created = await store.upsertLibraryItem(fichaDaBiblioteca(media, details));
    if (created) setLibItem(created);
    return created;
  }, [libItem, store, media, details]);

  // Marca o item como "assistido agora" pra entrar em Continuar assistindo
  // (players BR não disparam evento de progresso).
  const markWatched = (it: WatchItem | null) => {
    if (it) store.updateItem(it.id, { lastWatchedAt: new Date().toISOString() });
  };
  // Baixado toca do APARELHO, não do servidor: abre o reprodutor direto no arquivo
  // (mesmo caminho da aba Download). Sem isso, tocar num episódio já baixado abria a
  // tela do provedor — que é justamente o que baixar deveria evitar.
  const playMovie = async () => {
    const it = await ensureLib(); markWatched(it);
    // Outro aparelho parou o filme num ponto mais novo → o player abre ali (09/11/2026).
    const doBanco = liveItemRef.current ?? it;
    adotarProgressoRemoto(doBanco, media.tmdbId, 'movie', 0, 0, !!doBanco?.completed, clearResumeNative);
    const k = movieKey(media.tmdbId);
    // Só cai no servidor se o arquivo não abrir de fato (ex. MP4 apagado por fora).
    if (dls.has(k) && await playDownloaded(k)) return;
    setPlayer({});
  };
  const playEpisode = async (seasonNum: number, ep: number) => {
    const it = await ensureLib();
    markWatched(it); // entra em "Continuar assistindo"; NÃO marca assistido (só faltando 1 min ou manual)
    // Outro aparelho parou este episódio num ponto mais novo → o player abre ali (09/11/2026).
    const doBanco = liveItemRef.current ?? it;
    adotarProgressoRemoto(doBanco, media.tmdbId, 'tv', seasonNum, ep, isEpisodeWatched(doBanco, seasonNum, ep), clearResumeNative);
    const k = epKey(media.tmdbId, seasonNum, ep);
    if (dls.has(k) && await playDownloaded(k)) return;
    // Animes cuja TMDB usa numeração contínua entre temporadas (ex.: Naruto Shippuden T8 = 152..175,
    // One Piece T2 = 62..77, Hunter x Hunter T2 = 63..136): manda o episode_number real da TMDB pras
    // fontes para não repetir/cair no episódio errado, mantendo (seasonNum, ep) nas chaves internas.
    const absEp = numeroAbsoluto(details?.seasons, seasonNum, ep);
    const epsInfo = seasonNum === selSeason && seasonEps.length > 0
      ? seasonEps
      : await getSeasonEpisodes(media.tmdbId, seasonNum).catch(() => []);
    const provEp = episodioParaFonte(epsInfo, ep, absEp);
    setPlayer({ season: seasonNum, episode: ep, ...(provEp !== ep ? { providerEpisode: provEp } : {}) });
  };
  // Veio do atalho "espelhando na TV": abre direto o episódio/filme que está lá (1x).
  const autoPlayRef = useRef(false);
  useEffect(() => {
    if (autoPlayRef.current || !details) return;
    autoPlayRef.current = true;
    if (isSeries && autoPlay && autoPlay.episode > 0) {
      setSelSeason(autoPlay.season);
      playEpisode(autoPlay.season, autoPlay.episode);
    } else if (!isSeries && autoPlay) {
      playMovie();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [details, autoPlay, isSeries]);

  // Botão principal = servidores embed (filme retoma via resumeAt; série abre onde parou — `continuarDe`: o ep em
  // andamento ou o seguinte ao último assistido, mesmo com um sem ✓ lá atrás).
  const playMain = async () => {
    // Em andamento = o ponto mais novo entre este aparelho e o banco (outro aparelho pode ter tocado depois; 09/11/2026).
    if (isSeries) { const c = continuarDe(liveItem, posicaoAtual(liveItem) ?? latestPosition(media.tmdbId)); await playEpisode(c.season, c.episode); }
    else { await playMovie(); }
  };

  // Pastinha ao lado do título = favoritos. O sino segue a regra de sempre (gravarFavorito.ts): entrar LIGA (série
  // sempre; filme só antes da estreia), sair APAGA a inscrição. O estado vem do store (o menu de segurar a capa
  // também muda o favorito).
  // W4 do raio-x (02/11/2026): estado otimista — a pastinha e o olho mudam NO TOQUE; o título que ainda não está na
  // biblioteca (ensureLib grava no banco, 0,3–0,8 s no celular) confirma depois. Falhou → volta + aviso de erro.
  const [otimista, setOtimista] = useState<{ favorite?: boolean; completed?: boolean }>({});
  const toggleList = async () => {
    const next = !inList;
    setOtimista(o => ({ ...o, favorite: next }));
    const it = await ensureLib();
    if (!it) {
      setOtimista(o => ({ ...o, favorite: undefined }));
      toast.error('Não deu pra salvar agora. Tente de novo.');
      return;
    }
    gravarFavorito(store.updateItem, it, next, {
      tmdbId: media.tmdbId, type: media.type, title: media.title, posterUrl: media.posterUrl,
      emBreve: isUpcoming(details?.releaseDate),
    });
    setLibItem({ ...it, favorite: next });
    setOtimista(o => ({ ...o, favorite: undefined }));   // o store já tem o valor novo
  };
  const toggleWatchedMovie = async () => {
    const next = !movieWatched;
    setOtimista(o => ({ ...o, completed: next }));
    const it = await ensureLib();
    if (!it) {
      setOtimista(o => ({ ...o, completed: undefined }));
      toast.error('Não deu pra salvar agora. Tente de novo.');
      return;
    }
    store.updateItem(it.id, next ? { completed: true, watchedDuration: it.totalDuration || it.watchedDuration || 0, lastWatchedAt: new Date().toISOString() } : { completed: false });
    setOtimista(o => ({ ...o, completed: undefined }));
  };

  // Segurar 3s no card do episódio: marca como assistido ou remove de assistido.
  const toggleEpisodeWatched = async (seasonNum: number, ep: number, watched: boolean) => {
    const it = await ensureLib();
    if (!it) {
      toast.error('Não deu pra salvar agora. Tente de novo.');
      return;
    }
    store.setEpisodeWatched(it.id, seasonNum, ep, watched);
    const label = rotuloEpisodio(details?.seasons, seasonNum, ep);
    toast[watched ? 'success' : 'info'](
      watched ? `Episódio ${label} marcado como assistido` : `Episódio ${label} removido dos assistidos`,
    );
  };

  // Marcar ou desmarcar a temporada inteira selecionada.
  const toggleSeasonWatched = async (seasonNum: number, watched: boolean) => {
    const it = await ensureLib();
    if (!it) {
      toast.error('Não deu pra salvar agora. Tente de novo.');
      return;
    }
    if (store.setSeasonWatched) {
      store.setSeasonWatched(it.id, seasonNum, watched);
    } else if (it.seasons) {
      const seasons = it.seasons.map(s => {
        if (s.number !== seasonNum) return s;
        const list = watched ? Array.from({ length: Math.max(0, s.totalEpisodes) }, (_, i) => i + 1) : [];
        return { ...s, watchedList: list, watchedEpisodes: list.length, partialEpisodeTime: undefined };
      });
      store.updateItem(it.id, { seasons, lastWatchedAt: new Date().toISOString() });
    }
    toast[watched ? 'success' : 'info'](
      watched ? `Temporada ${seasonNum} marcada como assistida` : `Temporada ${seasonNum} removida dos assistidos`,
    );
  };

  // Marcar ou desmarcar a série inteira (todas as temporadas/episódios) — chamado após confirmação.
  const toggleSeriesWatched = async (watched: boolean) => {
    const it = await ensureLib();
    if (!it) {
      toast.error('Não deu pra salvar agora. Tente de novo.');
      return;
    }
    if (store.setSeriesWatched) {
      store.setSeriesWatched(it.id, watched);
    } else if (it.seasons) {
      const seasons = it.seasons.map(s => {
        const list = watched ? Array.from({ length: Math.max(0, s.totalEpisodes) }, (_, i) => i + 1) : [];
        return { ...s, watchedList: list, watchedEpisodes: list.length, partialEpisodeTime: undefined };
      });
      store.updateItem(it.id, { seasons, completed: watched, lastWatchedAt: watched ? new Date().toISOString() : undefined });
    }
    toast[watched ? 'success' : 'info'](
      watched ? `Série marcada como assistida (${totalEps} eps)` : 'Marcação da série removida',
    );
  };

  // Sino manual: funciona dentro ou fora da lista; desligar aqui mantém desligado
  // mesmo com o título nos Favoritos.
  const toggleNotify = () => {
    const on = !notifyOn;
    setNotify({ tmdbId: media.tmdbId, type: media.type, enabled: on, title: media.title, posterUrl: media.posterUrl });
    toast[on ? 'success' : 'info'](on ? 'Você será avisado' : 'Avisos desligados', {
      description: on
        ? (media.type === 'tv' ? 'Chega notificação quando sair episódio novo.' : 'Chega notificação quando estrear.')
        : 'Não vamos mais avisar sobre este título.',
    });
  };

  const onMovieProgress = (secs: number) => {
    if (!libItem) return;
    const mins = Math.min(Math.round(secs / 60), libItem.totalDuration || Infinity);
    store.updateItem(libItem.id, { watchedDuration: mins, lastWatchedAt: new Date().toISOString() });
  };
  // O minuto onde parou vai pro banco e vale nos outros aparelhos (pedido dele 09/11/2026, filme e série). O store
  // grava no máximo a cada 30 s (e quando o player fecha).
  const onPosicao = (p: { season?: number; episode?: number; positionMs: number; durationMs?: number; final: boolean }) => {
    const it = liveItemRef.current;
    if (!it) return;
    const s = isSeries ? (p.season ?? 0) : 0;
    const e = isSeries ? (p.episode ?? 0) : 0;
    if (isSeries && !(s > 0 && e > 0)) return;
    const ponto: ProgressoRemoto = { s, e, pos: Math.round(p.positionMs), ts: Date.now() };
    if (p.durationMs && p.durationMs > 0) ponto.dur = Math.round(p.durationMs);
    store.salvarProgresso(it.id, ponto, p.final);
  };
  const onMovieCompleted = () => {
    if (libItem) store.updateItem(libItem.id, { completed: true, watchedDuration: libItem.totalDuration, lastWatchedAt: new Date().toISOString() });
    setPlayer(null);
  };
  // "Assistido" que o player NATIVO reportou, endereçado pela chave que ele mandou
  // (`tmdbId:type:season:ep`) em vez de "o episódio que está no state". O player troca
  // de episódio sem re-renderizar o React, então usar o state marcava o ep errado.
  const setWatchedForKey = useCallback(async (key: string, v: boolean) => {
    const p = (key || '').split(':');
    if (Number(p[0]) !== media.tmdbId) return;   // evento de outro título → ignora
    if (p[1] === 'tv') {
      const seasonNum = Number(p[2]), ep = Number(p[3]);
      if (!liveItem || !seasonNum || !ep) return;
      store.setEpisodeWatched(liveItem.id, seasonNum, ep, v);
      return;
    }
    const it = await ensureLib();
    if (!it) return;
    store.updateItem(it.id, v
      ? { completed: true, watchedDuration: it.totalDuration || it.watchedDuration || 0, lastWatchedAt: new Date().toISOString() }
      : { completed: false });
  }, [media.tmdbId, liveItem, store, ensureLib]);

  // Avança pro próximo episódio. `markCurrent` = marcar o ATUAL como assistido antes de
  // seguir — só quando o vídeo terminou de verdade (onCompleted). O ⏭ (onNext) NÃO
  // marca: pular pro próximo não é ter assistido. Quem baixava episódio por episódio
  // no modo servidor (⤓ na lista de links → ⏭ pro seguinte) ficava com a temporada
  // "concluída" sem ter visto nada (Shangri-La E36/37/39/40, 03/09). Assistido =
  // faltar 1 min no player nativo, ✓ manual ou fim real do vídeo.
  const advanceEpisode = (markCurrent: boolean) => {
    if (!player?.season || !liveItem) { setPlayer(null); return; }
    if (markCurrent) store.setEpisodeWatched(liveItem.id, player.season, player.episode || 1, true);
    const seguinte = proximoEpisodio(liveItem.seasons, player.season, player.episode || 1);
    if (seguinte) playEpisode(seguinte.season, seguinte.episode);   // último da temporada → 1º da próxima
    else setPlayer(null);
  };
  const onSeriesCompleted = () => advanceEpisode(true);   // vídeo acabou → marca e segue
  const onSeriesNext = () => advanceEpisode(false);       // ⏭ → só segue

  // Painel "Episódios" do player nativo (pedido dele 06/11/2026): o que só o app sabe vai na abertura do player
  // (assistidos e progresso de cada temporada, chave da TMDB); escolher um episódio lá = abrir como pela página.
  const episodiosDoPlayer = isSeries ? {
    dados: () => {
      const temporadas = details?.seasons ?? [];
      if (!temporadas.length) return null;
      return JSON.stringify(montarSerie({
        tmdbId: media.tmdbId,
        chave: chaveTmdb(),
        temporadas,
        vistos: n => { const live = liveItemRef.current?.seasons?.find(x => x.number === n); return live ? episodesWatched(live) : []; },
        posicoes: posicoesComRemoto(liveItemRef.current, media.tmdbId),
      }));
    },
    tocar: (s: number, e: number) => { playEpisode(s, e); },
  } : undefined;

  const movieWatched = !isSeries && (otimista.completed ?? !!liveItem?.completed);
  const allSeriesDone = isSeries && !!(details?.seasons?.length) && details.seasons.every(s => {
    const live = liveItem?.seasons?.find(x => x.number === s.number);
    return seasonDone(s.totalEpisodes, live ? episodesWatched(live) : []);
  });

  const rating = formatRating(details?.rating ?? media.rating, details?.votes ?? media.votes);
  // Lançamento MM/AAAA (ex 05/2026) a partir da data completa do TMDB; cai no ano.
  const releaseLabel = (() => {
    const rd = details?.releaseDate;
    if (rd && /^\d{4}-\d{2}/.test(rd)) return `${rd.slice(5, 7)}/${rd.slice(0, 4)}`;
    return media.year;
  })();
  // Duração: filme = a do próprio filme; série/anime = mediana real dos episódios da
  // temporada carregada, com fallback para a duração da TMDB (sem chutar 24 min falso).
  const durationLabel = (() => {
    const mins = isSeries
      ? (duracaoMedianaEpisodios(seasonEps.map(e => e.runtime)) || details?.seasons?.[0]?.episodeDuration || 0)
      : (details?.runtime || 0);
    if (!mins || mins <= 0) return null;
    const h = Math.floor(mins / 60), m = mins % 60;
    const t = h > 0 ? (m > 0 ? `${h}h${String(m).padStart(2, '0')}` : `${h}h`) : `${m}min`;
    return isSeries ? `${t}/ep` : t;
  })();
  // Total de episódios da série (todas as temporadas da TMDB) — vai no cabeçalho de TODA
  // série, não só das já assistidas (que têm o "EP 3/24 | Temporada 1" do progresso).
  const totalEps = isSeries ? (details?.seasons ?? []).reduce((a, s) => a + s.totalEpisodes, 0) : 0;
  const inList = otimista.favorite ?? !!liveItem?.favorite;
  const resumeMins = !isSeries ? (liveItem?.watchedDuration || 0) : 0;
  const hasProgress = resumeMins > 0 || (isSeries && !!liveItem?.seasons?.some(s => episodesWatched(s).length > 0));
  const lastWatchedLabel = liveItem?.lastWatchedAt
    ? new Date(liveItem.lastWatchedAt).toLocaleDateString('pt-BR')
    : null;
  // Há próximo episódio pro player? Na mesma temporada ou, no último dela, o 1º da próxima (27/10/2026: no T4 E24
  // de Dois Homens e Meio o player ficava sem "próximo" e parava no fim).
  const hasNextEp = !!(player?.season && proximoEpisodio(liveItem?.seasons, player.season, player.episode || 1));

  return (
    <div className="pb-8">
      {/* Backdrop */}
      <div className="relative -mx-4 md:-mx-6 -mt-4 md:-mt-6">
        <div className="aspect-video w-full bg-muted overflow-hidden">
          {(media.backdropUrl || media.posterUrl) && (
            <img src={media.backdropUrl || media.posterUrl} alt="" className="w-full h-full object-cover" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-background via-background/40 to-transparent" />
        </div>
        <Button variant="ghost" size="icon" onClick={onBack} className="absolute top-3 left-3 h-9 w-9 bg-background/60 backdrop-blur">
          <ArrowLeft className="w-5 h-5" />
        </Button>
      </div>

      <div className="-mt-12 relative px-1 space-y-3">
        {/* Título + (à direita) marcador da Minha Lista e sino de avisos — pedido 07/09/2026:
            substituem os botões "+ Lista" e "Avisando" da linha de ações. */}
        <div className="flex items-start gap-2">
          <h1 className="flex-1 min-w-0 text-2xl font-bold text-foreground">{details?.title || media.title}</h1>
          <Button variant="ghost" size="icon" onClick={toggleList} data-inlist={inList ? '1' : undefined}
            className={`h-9 w-9 shrink-0 rounded-full bg-background/60 backdrop-blur ${inList ? 'text-primary' : 'text-foreground/80'}`}
            title={inList ? 'Nos favoritos — toque pra remover' : 'Salvar nos favoritos'} aria-label={inList ? 'Remover dos favoritos' : 'Salvar nos favoritos'}>
            <Bookmark className={`w-5 h-5 ${inList ? 'fill-current' : ''}`} />
          </Button>
          <Button variant="ghost" size="icon" onClick={toggleNotify} data-notify={notifyOn ? '1' : undefined}
            className={`h-9 w-9 shrink-0 rounded-full bg-background/60 backdrop-blur ${notifyOn ? 'text-primary' : 'text-foreground/80'}`}
            title={notifyOn ? 'Avisos ligados — toque pra desligar' : 'Avisar sobre novidades'} aria-label={notifyOn ? 'Desligar avisos' : 'Ligar avisos'}>
            {notifyOn ? <Bell className="w-5 h-5 fill-current" /> : <BellOff className="w-5 h-5" />}
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          {totalEps > 0 && <span>{totalEps} eps</span>}
          {/* Duração antes da data: filme = duração do filme; série/anime = por episódio. */}
          {durationLabel && <span>{durationLabel}</span>}
          {releaseLabel && <span>{releaseLabel}</span>}
          {isUpcoming(details?.releaseDate) ? (
            <span className="px-2 py-0.5 rounded bg-primary/20 text-primary text-xs font-medium">{upcomingLabel(details?.releaseDate)}</span>
          ) : isNew(details?.releaseDate) ? (
            <span className="px-2 py-0.5 rounded bg-primary text-primary-foreground text-xs font-medium">Novo</span>
          ) : null}
          {castNow?.tmdbId === media.tmdbId && !isSeries && (
            <span className="px-2 py-0.5 rounded bg-primary/20 text-primary text-xs font-medium">Espelhado</span>
          )}
          {rating && <span className="flex items-center gap-1 text-foreground font-medium"><Star className="w-4 h-4 fill-amber-400 text-amber-400" /> {rating}</span>}
          {details?.ageRating && (() => {
            const cls = ESTILO_CLASSIFICACAO[details.ageRating];
            return (
              <span data-classificacao={details.ageRating} title={cls.title} aria-label={cls.title}
                className={`inline-flex items-center justify-center min-w-[22px] h-5 px-1 rounded text-[11px] font-bold leading-none ${cls.className}`}>
                {details.ageRating}
              </span>
            );
          })()}
          <span className="px-2 py-0.5 rounded bg-muted text-xs">{isSeries ? 'Série' : 'Filme'}</span>
          {details?.originalLanguage && (
            <span className="px-2 py-0.5 rounded bg-muted text-xs">Áudio original: {details.originalLanguage}</span>
          )}
        </div>
        {lastWatchedLabel && (
          <p className="text-xs text-green-400">Visto por último em {lastWatchedLabel}</p>
        )}
        {liveItem && (() => {
          const contLabel = continueLabel(liveItem);
          const prog = continueProgress(liveItem);
          if (!contLabel && !prog) return null;
          return (
            <div className="space-y-1">
              {contLabel && <p className="text-xs font-medium text-foreground">{contLabel}</p>}
              {prog && (
                <div className="max-w-xs">
                  <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                    <div className="h-full bg-primary" style={{ width: `${Math.round(prog.pct * 100)}%` }} />
                  </div>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">{prog.label}</p>
                </div>
              )}
            </div>
          );
        })()}
        {details?.genre && (
          <div className="flex flex-wrap gap-1">
            {details.genre.split(',').map((g, i) => (
              <span key={i} className="text-[11px] px-2 py-0.5 rounded-full bg-primary/15 text-primary">{g.trim()}</span>
            ))}
          </div>
        )}

        {/* Ações — principal = servidores embed (retoma de onde parou). O botão Torrent
            (Stremio/debrid/WebTorrent) saiu em 09/2026: função descontinuada. */}
        <div className="flex flex-wrap gap-2 pt-1">
          <Button className="flex-1" onClick={playMain} data-tv-autofocus>
            <Play className="w-4 h-4 mr-1" /> {hasProgress ? 'Continuar' : 'Assistir'}
          </Button>
          {!isSeries && (
            /* Só o olho, sem o texto "Assistido" (pedido dele 01/11/2026); o nome fica no title/aria-label. */
            <Button variant={movieWatched ? 'default' : 'outline'} size="icon" className="shrink-0"
              title={movieWatched ? 'Marcado como assistido' : 'Marcar como assistido'}
              aria-label={movieWatched ? 'Marcado como assistido' : 'Marcar como assistido'} data-assistido-botao
              onClick={() => { void toggleWatchedMovie(); }}>
              {movieWatched ? <CheckCheck className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
            </Button>
          )}
          {isSeries && details?.seasons && details.seasons.length > 0 && (
            <Button
              variant={allSeriesDone ? 'default' : 'outline'}
              className="shrink-0 gap-1.5"
              title={allSeriesDone ? 'Série marcada como assistida — toque pra desmarcar' : 'Marcar série inteira como assistida'}
              aria-label={allSeriesDone ? 'Desmarcar série completa' : 'Marcar série completa'}
              data-marcar-serie
              onClick={() => setConfirmSerieOpen(true)}
            >
              {allSeriesDone ? <CheckCheck className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              <span>{allSeriesDone ? 'Série assistida' : 'Série toda'}</span>
            </Button>
          )}
          {/* Sem botão "Coleção" aqui (decisão dele 01/11/2026): na TV e no celular a pasta da saga abre pelo
              "Faz parte da coleção", embaixo do Elenco. */}
          {/* Abrir na TV (pedido dele 26/09/2026): no lugar do "Baixar eps"/"Baixar" — baixar ficou só no player.
              Na TV não aparece: ela é o destino. */}
          {!isTv() && (
            <Button variant="outline" size="icon" className="shrink-0" onClick={() => setSendOpen(true)}
              title="Abrir na TV" aria-label="Abrir na TV">
              <Cast className="w-5 h-5" />
            </Button>
          )}
        </div>

        {details?.synopsis && (
          <div>
            <p ref={synRef} className={`text-sm text-muted-foreground leading-relaxed ${synOpen ? '' : 'line-clamp-2'}`}>{details.synopsis}</p>
            {(synOverflow || synOpen) && (
              <button type="button" onClick={() => setSynOpen(o => !o)} className="mt-1 text-xs font-medium text-primary">
                {synOpen ? 'ver menos' : 'ver mais'}
              </button>
            )}
          </div>
        )}

        {/* Elenco embaixo da sinopse (pedido dele 01/11/2026, foto aprovada). */}
        <CastRow tmdbId={media.tmdbId} type={media.type} />

        {/* Coleção (pedido dele 01/11/2026): filme de uma saga/trilogia → a pasta com todos, na ordem de lançamento. */}
        {!isSeries && details?.collection && onOpenCollection && (() => {
          const col = details.collection;
          return (
            <button type="button" onClick={() => onOpenCollection(col)} data-faz-parte={col.id}
              className="w-full flex items-center gap-3 rounded-lg border border-border bg-muted/40 p-2 text-left hover:border-primary transition">
              <div className="w-10 shrink-0 aspect-[2/3] rounded overflow-hidden bg-muted flex items-center justify-center">
                {col.posterUrl
                  ? <img src={col.posterUrl} alt="" loading="lazy" draggable={false} className="w-full h-full object-cover" />
                  : <Folder className="w-4 h-4 text-muted-foreground" />}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-[11px] text-muted-foreground flex items-center gap-1"><Folder className="w-3 h-3" /> Faz parte da coleção</p>
                <p className="text-sm font-semibold text-foreground truncate">{col.name}</p>
              </div>
              <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
            </button>
          );
        })()}

        {loading && <div className="flex items-center gap-2 text-muted-foreground text-sm"><Loader2 className="w-4 h-4 animate-spin" /> Carregando detalhes…</div>}

        {/* Séries: temporadas/episódios */}
        {isSeries && details?.seasons && details.seasons.length > 0 && (
          <div className="space-y-3 pt-2">
            <div className="flex flex-wrap gap-2">
              {details.seasons.map(s => {
                // Temporada 100% assistida → botão verde (sem ✓ — pedido 07/09/2026; a aba de eps mantém o ✓).
                const live = liveItem?.seasons?.find(x => x.number === s.number);
                const done = seasonDone(s.totalEpisodes, live ? episodesWatched(live) : []);
                const active = selSeason === s.number;
                const cls = done
                  ? (active ? 'bg-green-600 text-white' : 'bg-green-500/15 text-green-400')
                  : (active ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground');
                return (
                  <button
                    key={s.number}
                    onClick={() => pickSeason(s.number)}
                    data-season-done={done ? '1' : undefined}
                    className={`px-3 py-1.5 rounded-lg text-sm ${cls}`}
                  >
                    T{s.number}
                  </button>
                );
              })}
            </div>
            {(() => {
              const s = details.seasons.find(x => x.number === selSeason) || details.seasons[0];
              const liveSeason = liveItem?.seasons?.find(x => x.number === s.number);
              const watched = liveSeason ? episodesWatched(liveSeason) : [];
              const allSeasonDone = seasonDone(s.totalEpisodes, watched);
              const pages = pageCount(s.totalEpisodes);
              const page = Math.min(epPage, pages - 1);
              return (
                <>
                  {/* Ação da temporada + dica discreta de segurar 3s no episódio. */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button
                      type="button"
                      variant={allSeasonDone ? 'secondary' : 'outline'}
                      size="sm"
                      className="h-8 gap-1.5 text-xs"
                      data-marcar-temporada={s.number}
                      onClick={() => { void toggleSeasonWatched(s.number, !allSeasonDone); }}
                    >
                      {allSeasonDone ? <CheckCheck className="w-3.5 h-3.5 text-green-400" /> : <Check className="w-3.5 h-3.5" />}
                      {allSeasonDone ? `Desmarcar T${s.number}` : `Marcar T${s.number} completa`}
                    </Button>
                    <span className="text-[11px] text-muted-foreground">Segure 3s no episódio pra marcar/desmarcar</span>
                  </div>
                  {/* Abas de 12 episódios ("1-12" na T1; "1-12 (152-163)" a partir da T2): ✓ na aba toda assistida,
                      setas pra avançar/voltar, aba aberta lembrada (episodePages.ts). */}
                  {pages > 1 && (
                    <div className="flex items-center gap-1">
                      <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" disabled={page === 0}
                        onClick={() => goPage(page - 1)} title="Aba anterior"><ChevronLeft className="w-4 h-4" /></Button>
                      <div ref={tabsRef} className="relative flex-1 flex gap-1.5 overflow-x-auto py-0.5 px-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                        {Array.from({ length: pages }, (_, p) => {
                          const done = pageEpisodes(p, s.totalEpisodes).every(e => watched.includes(e));
                          // ring-inset: o anel da aba ativa é desenhado DENTRO do botão — por
                          // fora, o overflow da faixa cortava a borda ("1-12" saía cortado).
                          return (
                            <button key={p} type="button" onClick={() => goPage(p)} data-page-active={p === page ? '1' : undefined}
                              className={`shrink-0 flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium ${p === page ? 'bg-primary/20 text-primary ring-1 ring-inset ring-primary' : 'bg-muted text-muted-foreground'}`}>
                              {rotuloAbaEpisodios(details.seasons, s.number, p, s.totalEpisodes)}
                              {done && <Check className="w-3 h-3 text-green-500" />}
                            </button>
                          );
                        })}
                      </div>
                      <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" disabled={page >= pages - 1}
                        onClick={() => goPage(page + 1)} title="Próxima aba"><ChevronRight className="w-4 h-4" /></Button>
                    </div>
                  )}
                  {/* Grid 16:9 com o frame do episódio (still da TMDB). Sem imagem,
                      cai no visual antigo: só o número no fundo neutro. */}
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                    {pageEpisodes(page, s.totalEpisodes).map(ep => {
                      const seen = watched.includes(ep);
                      const absEp = numeroAbsoluto(details.seasons, s.number, ep);
                      const label = rotuloEpisodio(details.seasons, s.number, ep);
                      // Data de exibição e capa (still): em animes longos (ex.: Naruto Shippuden T8),
                      // a TMDB devolve `episode_number` absoluto (152..175); `encontrarInfoEpisodio` casa ambos.
                      const info = encontrarInfoEpisodio(seasonEps, ep, absEp);
                      const air = info?.airDate;
                      const still = info?.stillUrl;
                      const emBreve = isUpcoming(air);
                      const novo = !emBreve && isNew(air);
                      const espelhado = castNow?.tmdbId === media.tmdbId
                        && castNow?.season === s.number && castNow?.episode === ep;
                      // Progresso do episódio (mesma fonte da aba Download) — só a barra.
                      const prog = watchProgressOf(epKey(media.tmdbId, s.number, ep));
                      const downloaded = dls.has(epKey(media.tmdbId, s.number, ep));
                      const dlItem = dlItems.get(epKey(media.tmdbId, s.number, ep)) ?? mp4Como(epKey(media.tmdbId, s.number, ep));
                      return (
                        <EpCard
                          key={ep}
                          ep={ep}
                          label={label}
                          seen={seen}
                          still={still}
                          emBreve={emBreve}
                          novo={novo}
                          espelhado={espelhado}
                          air={air}
                          runtime={info?.runtime || s.episodeDuration || 0}
                          prog={prog}
                          downloaded={downloaded}
                          dlItem={dlItem}
                          onPlay={() => playEpisode(s.number, ep)}
                          onToggleWatched={() => { void toggleEpisodeWatched(s.number, ep, !seen); }}
                        />
                      );
                    })}
                  </div>
                </>
              );
            })()}
          </div>
        )}

        {/* Relacionados: mesmo tipo do título aberto (filme→filmes, série/anime→séries). */}
        {onOpen && related.length > 0 && (
          <div className="space-y-2 pt-4">
            <h2 className="text-sm font-semibold text-muted-foreground">
              {isSeries ? 'Séries relacionadas' : 'Filmes relacionados'}
            </h2>
            <div className="flex gap-3 overflow-x-auto pb-2 -mx-1 px-1">
              {related.map(r => (
                <MediaCard key={`${r.type}-${r.tmdbId}`} media={r} onClick={() => onOpen(r)} />
              ))}
            </div>
          </div>
        )}
      </div>

      <SendToTvDialog media={media} open={sendOpen} onOpenChange={setSendOpen} />

      {isSeries && details?.seasons && details.seasons.length > 0 && (
        <AlertDialog open={confirmSerieOpen} onOpenChange={setConfirmSerieOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {allSeriesDone ? 'Desmarcar série completa?' : 'Marcar série completa como assistida?'}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {allSeriesDone
                  ? `Isso vai remover a marcação de todos os ${totalEps} episódios de ${details.title || media.title}.`
                  : `Isso vai marcar todos os ${totalEps} episódios (${details.seasons.length} temporadas) de ${details.title || media.title} como assistidos.`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancelar</AlertDialogCancel>
              <AlertDialogAction onClick={() => { void toggleSeriesWatched(!allSeriesDone); }}>
                {allSeriesDone ? 'Desmarcar tudo' : 'Marcar tudo'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}

      {player && (
        <VideoPlayer
          open={!!player}
          onClose={closePlayer}
          tmdbId={media.tmdbId}
          imdbId={libItem?.imdbId || details?.imdbId}
          type={media.type}
          season={player.season}
          episode={player.episode}
          providerEpisode={player.providerEpisode}
          title={isSeries && player.season ? `${media.title} — T${player.season} E${rotuloEpisodio(details?.seasons, player.season, player.episode || 1)}` : (details?.title || media.title)}
          posterUrl={media.posterUrl}
          resumeAt={resumeMins > 0 ? resumeMins * 60 : undefined}
          watched={isSeries ? (player.season ? isEpisodeWatched(liveItem, player.season, player.episode) : undefined) : movieWatched}
          onSetWatched={
            isSeries
              ? (player.season && liveItem ? (v: boolean) => store.setEpisodeWatched(liveItem.id, player.season!, player.episode || 1, v) : undefined)
              : async (v: boolean) => {
                  const it = await ensureLib();
                  if (it) store.updateItem(it.id, v ? { completed: true, watchedDuration: it.totalDuration || it.watchedDuration || 0, lastWatchedAt: new Date().toISOString() } : { completed: false });
                }
          }
          onSetWatchedFor={setWatchedForKey}
          onNext={isSeries && hasNextEp ? onSeriesNext : undefined}
          episodios={episodiosDoPlayer}
          onProgress={!isSeries ? onMovieProgress : undefined}
          onPosicao={onPosicao}
          onCompleted={isSeries ? onSeriesCompleted : onMovieCompleted}
        />
      )}
    </div>
  );
}
