import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { X, Tv, Copy, Smartphone, Layers, Check, Loader2, Maximize, Minimize, CheckSquare, Square, SkipForward, ChevronUp, Server, Sparkles, ListVideo, Download, Trash2, MoreVertical } from 'lucide-react';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { toast } from 'sonner';
import { PROVIDERS, rotuloDaFonte, type PlayerTarget } from '@/lib/players';
import { formatPosicao } from '@/lib/formatters';
import { watchStream, isNative, type SniffResult } from '@/lib/streamSniffer';
import { getEntry, getPosition, addStreams, setChosen, setServerMode, setStreamPosition, streamKey, qualityFromUrl, removeStream, markNativeMode, isEphemeralUrl, isExpiredUrl, canRecaptureAgain } from '@/lib/streamCache';
import { mergeCaptured, withCompletos, pickAutoOpen, isTrackOnly } from '@/lib/capturedList';
import { startResolver, stopResolver, resolverEnabled, resolverOnCooldown, resolverCooldownUntil, noteResolverResult, clearResolverCooldown, resolverSkipReason, budgetFor, onResolverEvent, pickResolverOption, proximaFonte, type ResolverSkip, type ResolverEvent } from '@/lib/resolver';
import { resolverSerieFshd, FSHD_PRAZO_MS } from '@/lib/fshdApi';
import { resolverMegaEmbed, MEGA_PRAZO_MS, type MegaResultado as ResultadoHttp } from '@/lib/megaembed';
import { pickDefaultServer, loadFavoriteServer } from '@/lib/favoriteServer';
import { playNative, loadNextNative, clearResumeNative, onPlayerProgress, onPlayerQuality, onPlayerWatched, onPlayerError, onPlayerNext } from '@/lib/nativePlayer';
import { deveAceitarProgresso } from '@/lib/progressoPlayer';
import { chaveOpcoesEpisodio, lerOpcoesServidores, salvarOpcoesServidor, atualizarOpcaoAtualServidor, serializarOpcoesServidores } from '@/lib/opcoesServidor';
import { listExternalApps, castToExternal, type ExternalApp } from '@/lib/externalCast';
import { enqueueDownload, removeDownload, isDownloaded, useDownloadItem, getDownloadMeta, saveDownloadMeta, movieKey, epKey } from '@/lib/downloads';
import { downloadsNative } from '@/lib/downloader';
import { isDesktop } from '@/lib/desktop';
import { downloadAsMp4, useMp4, removeMp4 } from '@/lib/mp4Download';
import { setLogProvider, logPlaybackError } from '@/lib/playbackLog';
import { textoDaBusca, BUSCA_TEMPO, type ResultadoBusca } from '@/lib/fonteTempo';
import { isTv } from '@/lib/device';
import { useAndroidBackButton } from '@/hooks/use-android-back';

// Sinaliza (entre remounts) que o usuário veio do "Próximo ep" — o novo ep abre
// no reprodutor se já tiver link capturado.
let pendingNextInPlayer = false;
// Sinaliza que o avanço veio especificamente de "Próximo episódio" (res.next) → começa do ZERO.
let pendingNextReset = false;

// isTrackOnly (FAIXA vs COMPLETO/MASTER) mora em @/lib/capturedList, junto com o COMPLETO
// sintetizado e o auto-abrir — regras puras, cobertas por teste.

// Rótulo colorido do provedor que gerou o link (carimbado na captura, ver o
// `provider: rr.provider || providerId` mais abaixo). Sai do próprio PROVIDERS: antes
// era um if chapado com SuperFlix e EmbedPlay, e as outras 4 fontes ficavam sem tag
// mesmo já tendo o campo preenchido. Link capturado antes do carimbo existir não tem
// `provider` e segue sem tag até ser recapturado — o host rotaciona, não dá pra inferir.
function providerTag(provider?: string): { label: string; color: string } | null {
  const p = provider ? PROVIDERS.find(x => x.id === provider) : undefined;
  return p ? { label: p.tag, color: p.color } : null;
}

// "Fonte 4" (o número da tela) — pro aviso do pulo automático.
function fonteN(id: string): string {
  const p = PROVIDERS.find(x => x.id === id);
  const n = p ? /Fonte\s+(\d+)/.exec(p.name)?.[1] : undefined;
  return n ? `Fonte ${n}` : (p?.tag ?? id);
}

interface ScreenCastPlugin { openCast(): Promise<void>; }
const ScreenCast = registerPlugin<ScreenCastPlugin>('ScreenCast');

interface ImmersivePlugin { enter(): Promise<void>; exit(): Promise<void>; toggleOrientation(): Promise<void>; }
const Immersive = registerPlugin<ImmersivePlugin>('Immersive');

interface VideoPlayerProps {
  open: boolean;
  onClose: () => void;
  tmdbId?: number;
  imdbId?: string;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  /** Número real na TMDB para os provedores quando a temporada tem numeração contínua (ex.: Naruto T8 E12 → 163). */
  providerEpisode?: number;
  title?: string;
  posterUrl?: string;
  resumeAt?: number;          // segundos (só VidAPI usa)
  onProgress?: (seconds: number) => void;
  // Ponto tocado (a cada ~5 s no player do APK/Windows e `final` ao fechar) → o minuto onde parou vai pro banco e vale
  // nos outros aparelhos (09/11/2026). `season`/`episode` = do episódio que estava tocando.
  onPosicao?: (p: { season?: number; episode?: number; positionMs: number; durationMs?: number; final: boolean }) => void;
  onCompleted?: () => void;
  watched?: boolean;               // assistido (episódio atual ou filme)
  onSetWatched?: (v: boolean) => void;  // define a marcação de assistido (true/false)
  // Marca por CHAVE (`tmdbId:type:season:ep`) em vez de "o episódio atual". O player
  // nativo troca de episódio sem recriar a Activity e sem re-renderizar o React, então
  // "atual" aqui podia ser outro ep — marcar o E24 marcava/desmarcava o E23.
  onSetWatchedFor?: (key: string, v: boolean) => void;
  onNext?: () => void;             // série: avança pro próximo episódio
  // Série: painel "Episódios" do player nativo (pedido dele 06/11/2026). `dados()` = o JSON que vai na abertura
  // (assistidos, progresso, chave da TMDB — com o player na frente a página não responde); `tocar` = abrir o
  // episódio escolhido lá (o player fecha e devolve "T:E").
  episodios?: { dados: () => string | null; tocar: (season: number, episode: number) => void };
}

export default function VideoPlayer(props: VideoPlayerProps) {
  const { open, onClose, tmdbId, imdbId, type, season, episode, providerEpisode, title, posterUrl, resumeAt, onProgress, onPosicao, onCompleted, watched, onSetWatched, onSetWatchedFor, onNext, episodios } = props;
  // Por ref: o listener do progresso é registrado UMA vez por episódio (re-registrar a cada render perdia eventos).
  const onPosicaoRef = useRef(onPosicao);
  onPosicaoRef.current = onPosicao;
  const lastSavedRef = useRef(0);
  const completedRef = useRef(false);
  const [castOpen, setCastOpen] = useState(false);
  const [extApps, setExtApps] = useState<ExternalApp[]>([]);   // players externos instalados (WVC/VLC/MX)
  const [sourceOpen, setSourceOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);   // menu ⋮ (tela cheia / espelhar)
  const [fullscreen, setFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const rootRef = useRef<HTMLDivElement>(null);

  // TV (Fire TV): o WebView da Amazon desenha o vídeo numa camada própria e soma a rolagem da página de trás do
  // player — com o título aberto lá embaixo o vídeo ia parar abaixo da tela (tela preta ao expandir, 26/09/2026).
  // Com o player aberto a página de trás fica no topo; ao fechar, volta pro mesmo lugar.
  useEffect(() => {
    if (!open || !isTv()) return;
    const y = window.scrollY;
    window.scrollTo(0, 0);
    return () => window.scrollTo(0, y);
  }, [open]);

  // Captura passiva (estilo Web Video Cast): o iframe do servidor toca normal e o
  // nativo observa o tráfego, ACUMULANDO todos os vídeos detectados (o usuário
  // escolhe qual — resolve anúncio/servidor interno). O escolhido toca no ExoPlayer
  // nativo e fica no cache (reabre direto + retoma de onde parou).
  const [capturedList, setCapturedList] = useState<SniffResult[]>([]);   // vídeos detectados
  const [pickerOpen, setPickerOpen] = useState(false);                   // lista pra escolher
  const [dlAsk, setDlAsk] = useState<SniffResult | null>(null);          // escolha do formato do download
  const [pickerTab, setPickerTab] = useState<'master' | 'faixa'>('master'); // aba do picker
  const [ownStream, setOwnStream] = useState<SniffResult | null>(null);  // escolhido
  const [preferIframe, setPreferIframe] = useState(false);               // ficar no servidor
  const playedRef = useRef(false);   // evita reabrir o ExoPlayer em loop
  // Auto-abrir no reprodutor (14/09/2026): dispara UMA vez por fonte (embedUrl) no 1º link
  // COMPLETO/MASTER capturado AO VIVO nesta abertura; nunca em faixa nem em link do cache.
  // Fica DESARMADO assim que o usuário escolhe "Servidor" (banner, picker ou botão do player
  // nativo) — regra dele: "se eu clicar em servidor, não é pra ficar me jogando".
  const autoArmedRef = useRef(false);
  const autoFiredRef = useRef<string | null>(null);        // embedUrl em que já disparou
  const freshKeysRef = useRef<Set<string>>(new Set());     // chaves capturadas ao vivo agora
  // Resolvedor OCULTO (pedido dele 14/09/2026: "quando clicar em assistir abra direto no
  // reprodutor"): enquanto resolve, o iframe do servidor NÃO monta — no lugar, "Procurando o
  // vídeo…". O link que o WebView oculto captura chega pelo mesmo streamFound e o auto-abrir
  // (efeito C) abre o reprodutor. Ver src/lib/resolver.ts e ResolverPlugin.java.
  const [resolving, setResolving] = useState(false);
  // "Aguarde…" do resolvedor quando ele roda pra RENOVAR o link ou trocar de servidor pelo popup do player (pedido dele
  // 17/10/2026): no lugar do "Procurando o vídeo…", com a posição de onde o reprodutor vai continuar.
  const [aviso, setAviso] = useState<string | null>(null);
  const [optProgress, setOptProgress] = useState<{ k: number; n: number; name: string; names: string[] } | null>(null);
  const lastOptRef = useRef<{ k: number; name: string } | null>(null);   // v4.61: opcao vencedora (persiste por titulo)
  const forcedOptRef = useRef<{ providerId: string; opt: number } | null>(null);   // opção escolhida na pasta do servidor
  const resolvingRef = useRef(false);
  useEffect(() => { resolvingRef.current = resolving; });
  const resolveTriedRef = useRef<string | null>(null);   // embedUrl em que já tentou (1×/fonte por abertura)
  // Pulo automático (estudo do Nuvio, item 1, 20/10/2026): fonte que diz "não tem" nesta abertura sai da busca e o app
  // tenta a próxima (1 → 2 → 3 → 4, dando a volta). `fonteInicialRef` = onde começou: sem nenhuma, volta pra ela.
  const semTituloRef = useRef<Set<string>>(new Set());
  const fonteInicialRef = useRef<string | null>(null);
  const [pulo, setPulo] = useState<{ de: string; para: string } | null>(null);
  // Busca em andamento no resolvedor (item 16, 20/10/2026): quando começou e em qual fonte, pra registrar quanto demorou.
  const buscaRef = useRef<{ fonte: string; t0: number; url: string } | null>(null);
  const registrarBusca = (resultado: ResultadoBusca, extra = '') => {
    const b = buscaRef.current;
    buscaRef.current = null;
    if (!b) return;
    const cause = textoDaBusca({ fonte: rotuloDaFonte(b.fonte) || b.fonte, resultado, ms: Date.now() - b.t0, extra: `${extra}${extra ? ' ' : ''}aparelho=${isTv() ? 'tv' : 'celular'}` });
    logPlaybackError({ url: b.url, code: 0, name: BUSCA_TEMPO, cause, title });
  };
  const cacheOpenRef = useRef(false);                     // abriu direto do cache (efeito A) → não resolve
  const recaptureAtRef = useRef(0);                       // quando pediu link novo sozinho pela última vez (0 = ainda não)
  const keepEngineRef = useRef(false);                    // link efêmero (/abyss/) tocando → o WebView oculto (motor) fica vivo
  // Espelho do stream atual: o listener de progresso precisa do valor NA HORA do
  // evento (a closure do state fica velha) pra descartar o progresso do ep anterior.
  const ownStreamRef = useRef<SniffResult | null>(null);
  useEffect(() => { ownStreamRef.current = ownStream; });
  // Player nativo ABERTO: o "Próximo episódio" entrega o link pra ele em vez de
  // abrir outra Activity (senão a sessão de espelhamento na TV se perde).
  const playerOpenRef = useRef(false);
  const awaitingNextRef = useRef(false);   // pediu o próximo ep (evento playerNext)
  // Episódio que está REALMENTE tocando no player (muda sem remontar o efeito) —
  // sem isso a posição final do último ep era gravada na chave do PRIMEIRO.
  const curEpRef = useRef<{ tmdbId?: number; type: 'movie' | 'tv'; season?: number; episode?: number }>({ tmdbId, type, season, episode });
  const onNextRef = useRef(onNext);
  useEffect(() => { onNextRef.current = onNext; });
  const episodiosRef = useRef(episodios);
  useEffect(() => { episodiosRef.current = episodios; });

  // Auto-oculta nossos controles após 4s (libera os controles do provedor embaixo).
  // Não esconde enquanto o dropdown de fonte está aberto.
  useEffect(() => {
    if (!open || !fullscreen || !controlsVisible || sourceOpen) return;
    const t = setTimeout(() => setControlsVisible(false), 4000);
    return () => clearTimeout(t);
  }, [open, fullscreen, controlsVisible, sourceOpen]);

  // Ao fechar/desmontar o player, restaura orientação e barras do sistema.
  useEffect(() => {
    if (!open) return;
    return () => {
      if (Capacitor.isNativePlatform()) { Immersive.exit().catch(() => {}); }
      else if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); }
    };
  }, [open]);

  const target: PlayerTarget = { tmdbId, imdbId, type, season, episode, providerEpisode };

  // Chave de download deste título/episódio (m:tmdbId / e:tmdbId:s:e). Se baixado,
  // o player nativo toca do cache (offline). O download é da MASTER escolhida.
  const dlKey = tmdbId == null ? null
    : (type === 'movie' ? movieKey(tmdbId)
      : (season != null && episode != null ? epKey(tmdbId, season, episode) : null));
  const dlItem = useDownloadItem(dlKey);
  // "Baixado" vale pros dois formatos: cache do Media3 OU MP4 em Movies/WatchMov.
  const mp4Item = useMp4(dlKey ?? '');
  const dlDone = dlItem?.state === 'completed' || mp4Item?.state === 'done';

  // ── "Assistido" vindo do nativo, endereçado por CHAVE ────────────────────────
  // Refs (padrão "latest ref") porque o listener nativo é registrado UMA vez e o
  // resultado do fechamento chega numa promise antiga: os dois precisam enxergar as
  // props de agora, não as do render em que foram criados.
  const setWatchedRef = useRef(onSetWatched);
  const setWatchedForRef = useRef(onSetWatchedFor);
  useEffect(() => {
    setWatchedRef.current = onSetWatched;
    setWatchedForRef.current = onSetWatchedFor;
  });
  // `key` = tmdbId:type:season:ep que o player nativo mandou. Sem ela (APK antigo, ou
  // filme, que não tem episódio) cai no comportamento antigo — "o atual".
  const applyWatched = (key: string | undefined, v: boolean) => {
    if (key && setWatchedForRef.current) { setWatchedForRef.current(key, v); return; }
    setWatchedRef.current?.(v);
  };
  // O download é do EPISÓDIO (1 por chave), mas foi feito a partir de UM link — só
  // esse mostra o progresso; os outros seguem oferecendo "baixar".
  const dlUrl = dlKey ? getDownloadMeta()[dlKey]?.url : undefined;
  const isDlLink = (u: string) => !!dlUrl && streamKey(dlUrl) === streamKey(u);
  const available = PROVIDERS.filter(p => p.build(target));
  // Lembra a fonte escolhida por título (tmdbId+type). Não muda o padrão global.
  const srcKey = `watchmov_src_${tmdbId ?? imdbId}_${type}`;
  const [providerId, setProviderId] = useState(() => {
    try {
      const saved = localStorage.getItem(srcKey);
      if (saved && available.some(p => p.id === saved)) return saved;
    } catch { /* ignore */ }
    // Padrão = servidor FAVORITO da aba Servidores (Painel, 07/09/2026); sem favorito,
    // Fonte 6 (EmbedMovies) → Fonte 2 (SuperFlix) → 1ª disponível pro título.
    // A fonte ESCOLHIDA pelo usuário num título (srcKey, acima) continua valendo.
    return pickDefaultServer(available, loadFavoriteServer()) ?? 'embedplayapi';
  });
  const provider = available.find(p => p.id === providerId) || available[0];
  const optKey = `watchmov_opt_${tmdbId ?? imdbId}_${type}_${providerId}`;
  const epOptsKey = chaveOpcoesEpisodio(tmdbId, imdbId, type, season, episode);
  // O provedor é escolha do JS — o registro global (playbackLog) não tem como saber.
  // Zera ao fechar pra não carimbar erro de episódio BAIXADO com a fonte antiga.
  useEffect(() => { setLogProvider(open ? (providerId ?? null) : null); }, [open, providerId]);

  // URL do embed do servidor (iframe, como hoje).
  let embedUrl: string | null = provider ? provider.build(target) : null;
  if (embedUrl && provider?.id === 'vidapi' && resumeAt && resumeAt > 0) {
    embedUrl += `&resumeAt=${Math.floor(resumeAt)}`;
  }

  // O stream capturado nos servidores toca no ExoPlayer nativo (headers Referer +
  // buffer); na web fica o iframe do servidor. (O <video> HTML5 do Stremio/torrent
  // saiu em 09/2026 junto com a função torrent.)
  const nativeOwn = isNative() && !!ownStream && !preferIframe;
  const src: string | null = nativeOwn ? (ownStream?.url ?? null) : embedUrl;

  // Ao abrir: carrega a lista salva; se há um último link escolhido, reabre nele
  // (ExoPlayer). O sniffer fica SEMPRE ativo no modo servidor, acumulando links
  // novos na lista salva (mesmo no meio do filme) — nunca perde os já achados.
  // (A) Auto-abrir do cache — SÓ ao abrir o TÍTULO (não depende de embedUrl, pra
  // trocar de provedor no servidor NÃO reabrir o reprodutor sozinho).
  useEffect(() => {
    if (!open) return;
    setPickerOpen(false); setPreferIframe(false); setOwnStream(null);
    playedRef.current = false;
    freshKeysRef.current = new Set(); autoFiredRef.current = null; resolveTriedRef.current = null; cacheOpenRef.current = false;
    recaptureAtRef.current = 0;
    semTituloRef.current = new Set(); fonteInicialRef.current = null; setPulo(null);
    if (!isNative()) return;
    // Veio do "Próximo episódio": este ep começa do ZERO. Limpa a posição salva nos
    // DOIS stores (streamCache + SharedPreferences do player) — as versões antigas
    // gravavam o tempo do ep anterior na chave deste, e a TV abria em 0:50:19.
    if (awaitingNextRef.current || pendingNextReset) {
      pendingNextReset = false;
      setStreamPosition(0, tmdbId, type, season, episode);
      clearResumeNative(`${tmdbId ?? 0}:${type}:${season ?? 0}:${episode ?? 0}`);
    }
    const entry = getEntry(tmdbId, type, season, episode);
    // Auto-abrir armado — salvo se da última vez ele preferiu o SERVIDOR neste título.
    autoArmedRef.current = entry?.lastMode !== 'server';
    // Só reabre no reprodutor se a última vez foi nele; senão fica no servidor.
    let toPlay: SniffResult | null = null;
    // Link com prazo vencido (expires= na URL) não reabre: o resolvedor pega um novo (24/09/2026).
    const fresh = (entry?.streams ?? []).filter(x => !isExpiredUrl(x.url) && !isEphemeralUrl(x.url));
    // Efêmero salvo por versão antiga (pedaço /sora/ do Abyss) não reabre: roda o resolvedor (25/09/2026).
    if (entry?.lastMode === 'native' && entry.chosenUrl && !isExpiredUrl(entry.chosenUrl) && !isEphemeralUrl(entry.chosenUrl)) {
      const ck = streamKey(entry.chosenUrl);
      toPlay = fresh.find(x => streamKey(x.url) === ck) || { url: entry.chosenUrl };
    } else if ((pendingNextInPlayer || awaitingNextRef.current) && fresh.length) {
      toPlay = fresh[0];        // veio do "Próximo" e o ep já tem link → reprodutor
    }
    if (toPlay) setOwnStream(toPlay);
    cacheOpenRef.current = !!toPlay;   // abriu direto do cache → o resolvedor não roda
    pendingNextInPlayer = false;
    // Player aberto esperando o próximo ep e este NÃO tem link capturado: avisa o
    // nativo na hora (sem url) pra ele cair no fluxo antigo em vez de esperar o
    // timeout — o app volta pro servidor e captura o link do ep novo.
    if (awaitingNextRef.current && !toPlay) loadNextNative({});
  }, [open, tmdbId, type, season, episode]);

  // O próximo episódio (mesma temporada) do ep que está TOCANDO já tem link capturado ou
  // está baixado? Lê do curEpRef (o player troca de ep in-place sem re-registrar o listener).
  const nextHasLink = () => {
    const cur = curEpRef.current;
    if (cur.type !== 'tv' || cur.tmdbId == null || cur.season == null || cur.episode == null) return false;
    const n = cur.episode + 1;
    return !!getEntry(cur.tmdbId, cur.type, cur.season, n)?.streams?.length || isDownloaded(epKey(cur.tmdbId, cur.season, n));
  };

  // "Próximo episódio" tocado DENTRO do player nativo: o player NÃO fecha mais —
  // avança o episódio aqui e devolve o link pra ele (a TV segue espelhando).
  // Assina UMA vez por abertura (via ref): se reassinasse a cada render, o handle
  // ainda não resolvido escaparia do cleanup e o listener duplicado PULARIA episódios.
  useEffect(() => {
    if (!open || !isNative()) return;
    let handle: { remove: () => void } | null = null;
    let dead = false;
    onPlayerNext?.((e) => {
      if (awaitingNextRef.current) return;   // clique repetido: já estamos avançando
      // Auto-avanço do minuto final (07/09/2026): só segue se o PRÓXIMO ep já tem link
      // capturado ou está baixado — senão responde "sem link" e o player fica no episódio
      // (não fecha, não abre o servidor). O ⏭ manual continua caindo no fluxo antigo.
      if (e?.auto && !nextHasLink()) { loadNextNative({}); return; }
      awaitingNextRef.current = true;
      onNextRef.current?.();
    })?.then(h => { handle = h; if (dead) h.remove(); });
    return () => { dead = true; handle?.remove(); awaitingNextRef.current = false; };
  }, [open]);

  // Link achado AO VIVO — pelo sniffer do WebView (B) ou por uma fonte resolvida por HTTP (R, Fonte 3 série) — entra
  // na lista do título, no cache e conta pro auto-abrir (C).
  const receberLink = (rr: SniffResult) => {
    // Carimba o PROVEDOR ativo na captura (o link nasceu do iframe deste provedor):
    // é o que a tag do picker mostra (SuperFlix/EmbedPlay), mais confiável que
    // adivinhar pelo host (que rotaciona).
    const r = { ...rr, provider: rr.provider || providerId, option: rr.option };
    // dedup pela chave (token muda) — atualiza a URL fresca em vez de duplicar, SEM perder
    // headers/quality (os headers levam o UA real do WebView pro replay do proxy; 14/09/2026).
    // + COMPLETO sintetizado (par vídeo/áudio do mesmo player, ver capturedList.ts): entra
    // na própria lista; recaptura do par ATUALIZA a entrada (mesma chave) em vez de duplicar.
    setCapturedList(prev => withCompletos(mergeCaptured(prev, r)));
    if (!r.ephemeral) addStreams([r], tmdbId, type, season, episode);   // efêmero (/abyss/) nunca persiste
    freshKeysRef.current.add(streamKey(r.url));   // capturado AO VIVO (conta pro auto-abrir)
  };

  // (B) Lista salva + captura passiva — roda também ao trocar de provedor (embedUrl),
  // acumulando links sem mexer no que já está tocando/escolhido.
  useEffect(() => {
    if (!open || !embedUrl || !isNative()) { setCapturedList([]); return; }
    setCapturedList(withCompletos((getEntry(tmdbId, type, season, episode)?.streams ?? []).filter(x => !isExpiredUrl(x.url))));
    let alive = true;
    let stop = () => {};
    watchStream(rr => {
      if (!alive) return;
      receberLink(rr);
    }, ({ url, quality }) => { if (alive) rotularQualidade(url, quality); })   // a resolução chega depois do link (20/10/2026)
      .then(fn => { if (alive) stop = fn; else fn(); });
    return () => { alive = false; stop(); };
  }, [open, embedUrl, tmdbId, type, season, episode]);

  // Resolução de um link já na lista (medida pelo sniffer depois de avisar o link, ou pelo ExoPlayer ao tocar):
  // rotula na lista e guarda junto do link salvo.
  function rotularQualidade(url: string, quality: string) {
    if (!quality) return;
    setCapturedList(prev => prev.map(s => streamKey(s.url) === streamKey(url) ? { ...s, quality } : s));
    addStreams([{ url, quality }], tmdbId, type, season, episode);
  }

  // Players externos instalados (pra oferecer no diálogo de cast).
  useEffect(() => {
    if (!open || !isNative()) return;
    listExternalApps().then(setExtApps).catch(() => {});
  }, [open]);

  // Escolhe um link → vira o "último aberto" (reabre nele) e toca no ExoPlayer.
  const chooseStream = (r: SniffResult) => {
    setPickerOpen(false); setPreferIframe(false);
    playedRef.current = false;
    // Link EFÊMERO (/abyss/ servido pela página oculta, 15/09/2026): não vai pro cache (morre com o app)
    // e o WebView oculto tem de continuar vivo (motor) — quem para ele é o fechar do título.
    keepEngineRef.current = !!r.ephemeral;
    if (r.ephemeral) { markNativeMode(tmdbId, type, season, episode); }
    else { addStreams([r], tmdbId, type, season, episode); setChosen(r.url, tmdbId, type, season, episode); }
    setOwnStream(r);
  };

  // Baixa (offline) a MASTER escolhida deste título/ep. A master baixada vira a
  // "lembrada" (chosenUrl) → ao reabrir, o player toca do cache. Já baixado = remove.
  const toggleDownload = (r: SniffResult) => {
    if (!dlKey) return;
    if (dlDone || (dlItem && dlItem.state !== 'removed')) { removeDownload(dlKey); toast.info('Download removido'); return; }
    // Fecha a lista de links antes: os dois modais ficam na mesma camada e o
    // "Como quer baixar?" nascia ATRÁS — parecia que o toque não fez nada.
    setPickerOpen(false);
    // App do Windows: um formato só (o .mp4 em Vídeos\WatchMov, que qualquer player abre), sem a pergunta.
    if (isDesktop()) { startStandardDownload(r); return; }
    setDlAsk(r);   // pergunta o formato: padrão (Media3) ou MP4
  };

  // Download padrão: cache do Media3 (retoma sozinho, aba Download, play offline).
  const startStandardDownload = (r: SniffResult) => {
    if (!dlKey) return;
    addStreams([r], tmdbId, type, season, episode);
    setChosen(r.url, tmdbId, type, season, episode);
    enqueueDownload(dlKey, {
      url: r.url, referer: r.referer, mime: r.mime, title,
      tmdbId: tmdbId!, type, posterUrl, season, ep: episode,
    });
    toast.success('Baixando…', { description: 'Acompanhe na aba Download ou na notificação.' });
  };

  // Download em MP4: arquivo real em Movies/WatchMov que qualquer app abre (Web
  // Video Cast, VLC, galeria) e a TV toca. Não entra na aba Download nem retoma.
  const startMp4Download = (r: SniffResult) => {
    if (!dlKey || tmdbId == null) return;
    // Registra o título mesmo sem passar pelo DownloadManager: é isso que faz o
    // episódio aparecer na aba Download e marcado como baixado no detalhe.
    addStreams([r], tmdbId, type, season, episode);
    saveDownloadMeta(dlKey, {
      tmdbId, type, title, posterUrl, season, ep: episode,
      url: r.url, referer: r.referer, mime: r.mime,
    });
    downloadAsMp4(dlKey, { url: r.url, referer: r.referer, mime: r.mime, title });
  };

  // Link novo pelo resolvedor oculto (mesma fonte), sem passar pelo servidor: o efeito (R) roda de novo e o
  // (C) reabre o reprodutor no 1º link capturado — na posição salva do título (24/09/2026).
  const reResolve = () => {
    setPickerOpen(false);
    setOwnStream(null);
    setPreferIframe(false);
    playedRef.current = false;
    cacheOpenRef.current = false;
    autoArmedRef.current = true;
    autoFiredRef.current = null;
    resolveTriedRef.current = null;
    freshKeysRef.current = new Set();
    setResolverRetry(n => n + 1);
  };

  // Assistir pelo servidor (iframe): grava que a última vez foi no servidor
  // (ao reabrir o título abre o servidor, não o reprodutor).
  const goServer = () => {
    setAviso(null);
    setPickerOpen(false);
    setOwnStream(null);
    setPreferIframe(true);
    playedRef.current = false;
    autoArmedRef.current = false;   // escolheu o SERVIDOR: o auto-abrir não te joga mais pro reprodutor
    setServerMode(tmdbId, type, season, episode);
  };

  // (C) Auto-abrir no reprodutor (pedido dele 14/09/2026): no modo servidor, o 1º link
  // COMPLETO/MASTER capturado ao vivo abre sozinho no ExoPlayer — uma vez por fonte
  // (autoFiredRef) e só enquanto armado (autoArmedRef): escolher "Servidor" em qualquer
  // lugar desarma até reabrir o título ("se eu clicar em servidor, não é pra ficar me jogando").
  useEffect(() => {
    if (!open || !isNative() || !embedUrl || ownStream || preferIframe) return;
    if (!autoArmedRef.current || autoFiredRef.current === embedUrl) return;
    const pick = pickAutoOpen(capturedList, freshKeysRef.current);
    if (!pick) return;
    autoFiredRef.current = embedUrl;
    chooseStream(pick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, embedUrl, ownStream, preferIframe, capturedList]);

  // (R) Resolvedor oculto (14/09/2026): ao abrir no servidor SEM link do cache, 1× por fonte, só se
  // armado (mesma regra do auto-abrir), ligado na aba Servidores e sem pausa da fonte (3 timeouts
  // seguidos → 2 h). Achou → o efeito (C) abre o reprodutor; não achou → servidor como sempre.
  // 15/09/2026: quando NÃO roda, diz POR QUÊ — chip na tela (resolverPaused) e RESOLVER_SKIP na aba
  // Bugs. Antes calava: a pausa de 24 h herdada da v4.52 fez ele "parecer desativado".
  // 26/09/2026: com o SERVIDOR escolhido (preferIframe) o resolvedor continua sem rodar, mas o motivo vira
  // 'server-mode' e o chip mostra o "Ligar" — sumia depois do ▣ Servidor do reprodutor e só voltava ao reabrir.
  const [resolverPaused, setResolverPaused] = useState<ResolverSkip>(null);
  const [resolverRetry, setResolverRetry] = useState(0);   // "Tentar agora" re-dispara este efeito
  useEffect(() => {
    const base = open && isNative() && !!embedUrl && !ownStream;
    if (!base) { setResolverPaused(null); if (resolvingRef.current && !ownStream) setResolving(false); return; }
    // Esta fonte já disse que não tem o título nesta abertura (pulo automático): não busca de novo.
    if (semTituloRef.current.has(providerId) && !preferIframe) {
      if (resolvingRef.current) setResolving(false);
      setResolverPaused('sem-titulo');
      return;
    }
    const reason = resolverSkipReason({
      enabled: resolverEnabled(), cacheOpen: cacheOpenRef.current, armed: autoArmedRef.current,
      cooldown: resolverOnCooldown(providerId), tried: resolveTriedRef.current === embedUrl, serverChosen: preferIframe,
    });
    if (reason) {
      if (resolvingRef.current) setResolving(false);
      setResolverPaused(reason === 'cache' ? null : reason);   // do cache o reprodutor já abre: sem aviso
      if (reason !== 'cache' && reason !== 'tried' && !preferIframe) {   // Servidor escolhido agora: não é diagnóstico
        const until = reason === 'cooldown' ? ' until=' + new Date(resolverCooldownUntil(providerId)).toISOString() : '';
        logPlaybackError({ url: embedUrl!, code: 0, name: 'RESOLVER_SKIP', cause: `reason=${reason}${until} provider=${providerId}`, title });
      }
      return;
    }
    setResolverPaused(null);
    resolveTriedRef.current = embedUrl!;
    setResolving(true); setOptProgress(null);
    buscaRef.current = { fonte: providerId, t0: Date.now(), url: embedUrl! };
    let t = 0;
    const iniciarWebView = () => {
      startResolver({ url: embedUrl!, referer: window.location.origin + '/', providerId, key: `${tmdbId ?? 0}:${type}:${season ?? 0}:${episode ?? 0}`, startOpt: (() => {
        const forcada = forcedOptRef.current;
        if (forcada && forcada.providerId === providerId && forcada.opt > 0) {
          forcedOptRef.current = null;
          return forcada.opt;
        }
        // EmbedPlay: começa SEMPRE pela 1ª da lista, que agora é a BYSE quando ela existe (pedido dele 17/10/2026); a opção
        // que venceu antes neste título não vale aqui (ela falava da ordem antiga, ABYS antes da BYSE).
        if (providerId === 'embedplayapi') return undefined;
        try { const v = parseInt(localStorage.getItem(optKey) || '', 10); return v > 0 ? v : undefined; } catch { return undefined; }
      })() }).catch(() => setResolving(false));
      t = window.setTimeout(() => {
        if (!resolvingRef.current) return;
        registrarBusca('estourou');
        setResolving(false); stopResolver(); noteResolverResult(providerId, false);
        setResolverPaused('tried');   // "Não achou o vídeo sozinho · Tentar de novo"
      }, Math.max(budgetFor(providerId), 210000) + 1500);   // v4.57: backstop; o fim real vem do resolverEvent{type:'timeout'} nativo (ciclo de opções pode passar do budget fixo). 25/09/2026: 150→210 s — a opção que mostra progresso (gate da Byse) ganha até +2×30 s
    };
    // Fontes por HTTP, sem WebView (20/10/2026, pedido dele "1 e 3"): a Fonte 3 na SÉRIE (API do site) e a Fonte 7
    // (MegaEmbed, filme e série). Achou → os links entram como os do sniffer, a melhor qualidade primeiro, e o (C) abre o
    // reprodutor nela; "não tem" → pula pra próxima fonte; o resto (limite 429, página fora do previsto, erro, prazo) → o
    // WebView de sempre, com o motivo na aba Bugs (RESOLVER_API).
    let vivo = true;
    let prazo = 0;
    const sinal = { cancelado: false };
    const epFonte = providerEpisode ?? episode;
    const epAbsoluto = providerEpisode && providerEpisode !== episode ? providerEpisode : undefined;
    const viaHttp: ((s: { cancelado: boolean }) => Promise<ResultadoHttp>) | null =
      providerId === 'fshd' && type === 'tv' && imdbId && season != null && epFonte != null
        ? s => resolverSerieFshd({ imdbId, season, episode: epFonte }, s).then((r): ResultadoHttp => (r.tipo === 'achou' ? { tipo: 'achou', links: [r.link] } : r))
        : providerId === 'megaembed' && tmdbId
          ? s => resolverMegaEmbed({ tmdbId, type, season, episode: epFonte, episodioAbsoluto: epAbsoluto }, s)
          : null;
    if (viaHttp) {
      const cair = (motivo: string) => {
        if (!vivo || sinal.cancelado) return;
        sinal.cancelado = true; window.clearTimeout(prazo);
        logPlaybackError({ url: embedUrl!, code: 0, name: 'RESOLVER_API', cause: `fonte=${providerId} webview motivo=${motivo}`, title });
        iniciarWebView();
      };
      prazo = window.setTimeout(() => cair('prazo'), providerId === 'megaembed' ? MEGA_PRAZO_MS : FSHD_PRAZO_MS);
      viaHttp(sinal).then(r => {
        if (!vivo || sinal.cancelado) return;
        if (r.tipo === 'webview') { cair(r.motivo); return; }
        window.clearTimeout(prazo);
        if (r.tipo === 'achou') r.links.forEach(receberLink);
        else pularFonteRef.current(providerId, r.motivo);
      }).catch(e => cair('erro ' + String(e).slice(0, 80)));
    } else iniciarWebView();
    // keep = o reprodutor abriu por link efêmero (/abyss/): a página oculta segue viva como motor.
    return () => { vivo = false; sinal.cancelado = true; window.clearTimeout(prazo); window.clearTimeout(t); stopResolver(keepEngineRef.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, embedUrl, ownStream, preferIframe, resolverRetry]);

  // v4.57: aviso "Procurando…" mostra a opção atual (Fonte 6: Opção 1 Blogger → 2 VIP Player). O nativo manda
  // resolverEvent{type:'option'} a cada troca e {type:'timeout'} quando TODAS as opções falham → aí cai no picker manual.
  useEffect(() => {
    if (!open || !isNative()) { setOptProgress(null); return; }
    let handle: PluginListenerHandle | null = null;
    let alive = true;
    onResolverEvent((e: ResolverEvent) => {
      if (e.type === 'option') {
        const names = e.names ?? [];
        setOptProgress({ k: e.k ?? 0, n: e.n ?? 0, name: e.name ?? '', names });
        if (e.k) lastOptRef.current = { k: e.k, name: e.name ?? '' };
        if (names.length > 0) salvarOpcoesServidor(epOptsKey, providerId, names, e.k);
      }
      else if (e.type === 'timeout') {
        setOptProgress(null);
        if (resolvingRef.current && !ownStreamRef.current) {
          registrarBuscaRef.current('estourou');
          setResolving(false); stopResolver(); noteResolverResult(providerId, false); setResolverPaused('unavailable');
        }
      }
      // A página da fonte disse que não tem o título (20/10/2026): não é falha do resolvedor (não conta pra pausa) —
      // pula pra próxima fonte na hora.
      else if (e.type === 'none') {
        setOptProgress(null);
        if (resolvingRef.current && !ownStreamRef.current) pularFonteRef.current(providerId, e.reason ?? '');
      }
    })?.then(h => { if (alive) handle = h; else h.remove(); });
    return () => { alive = false; handle?.remove(); };
  }, [open, providerId, epOptsKey]);

  // Pulo automático: a fonte `de` não tem o título → tenta a próxima (Fontes 1 a 4 e a 7, na ordem da tela, dando a volta).
  // A troca NÃO vira a fonte escolhida do título (srcKey): quem escolhe é ele; o pulo só procura. Nenhuma sobrando →
  // volta pra fonte em que começou e mostra "Nenhuma fonte tem este título".
  const pularFonte = (de: string, motivo: string) => {
    registrarBusca('nao-tem', motivo ? `motivo=${motivo}` : '');
    if (!fonteInicialRef.current) fonteInicialRef.current = de;
    semTituloRef.current.add(de);
    const para = proximaFonte(available.map(p => p.id), de, semTituloRef.current, id => resolverOnCooldown(id));
    setSourceOpen(false);
    autoFiredRef.current = null; resolveTriedRef.current = null; freshKeysRef.current = new Set();
    if (!para) {
      setResolving(false); stopResolver(); setPulo(null);
      setResolverPaused('sem-titulo');
      const ini = fonteInicialRef.current;
      if (ini && ini !== de) setProviderId(ini);
      return;
    }
    setPulo({ de, para });
    if (aviso) setAviso(`Aguarde, abrindo ${rotuloDaFonte(para) || 'a próxima fonte'}…`);
    setProviderId(para);
  };
  const pularFonteRef = useRef(pularFonte);
  const registrarBuscaRef = useRef(registrarBusca);
  useEffect(() => { pularFonteRef.current = pularFonte; registrarBuscaRef.current = registrarBusca; });

  // "Tentar agora"/"Ligar" no chip: esquece a pausa da fonte, re-arma o auto-abrir e roda de novo.
  // Sai do servidor escolhido e zera o "já abriu"/cache/links ao vivo desta abertura (26/09/2026): é o
  // mesmo estado de reabrir o título — senão, depois do ▣ Servidor, o resolvedor não roda e o reprodutor não reabre.
  const retryResolver = () => {
    clearResolverCooldown(providerId);
    setPreferIframe(false);
    autoArmedRef.current = true; resolveTriedRef.current = null;
    autoFiredRef.current = null; cacheOpenRef.current = false; freshKeysRef.current = new Set();
    semTituloRef.current = new Set(); fonteInicialRef.current = null; setPulo(null);   // tentar de novo vale pras fontes do pulo
    setResolverRetry(n => n + 1);
  };

  // Reprodutor abriu (auto-abrir ou escolha dele) enquanto resolvia → sucesso da fonte.
  useEffect(() => {
    if (!ownStream || !resolvingRef.current) return;
    const opcao = ownStream.option || lastOptRef.current?.name;
    registrarBusca('achou', opcao ? `opcao=${opcao.replace(/\s+/g, ' ').trim()}` : '');
    setResolving(false); stopResolver(!!ownStream.ephemeral); noteResolverResult(providerId, true); setPulo(null);
    try {
      const wk = lastOptRef.current?.k;
      if (wk && wk > 0) {
        localStorage.setItem(optKey, String(wk));
        atualizarOpcaoAtualServidor(epOptsKey, providerId, wk);
      }
    } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownStream]);

  // TV: a lista de fontes abre com o foco na fonte atual (sem toque, o foco ficava no botão lá embaixo).
  const sourceListRef = useRef<HTMLDivElement>(null);
  const moreListRef = useRef<HTMLDivElement>(null);
  const pickerDialogRef = useRef<HTMLDivElement>(null);
  const sourceBtnRef = useRef<HTMLButtonElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const pickerBtnRef = useRef<HTMLButtonElement>(null);

  const fecharSource = () => {
    setSourceOpen(false);
    requestAnimationFrame(() => sourceBtnRef.current?.focus({ preventScroll: true }));
  };
  const fecharMore = () => {
    setMoreOpen(false);
    requestAnimationFrame(() => moreBtnRef.current?.focus({ preventScroll: true }));
  };
  const fecharPicker = () => {
    setPickerOpen(false);
    requestAnimationFrame(() => pickerBtnRef.current?.focus({ preventScroll: true }));
  };

  useEffect(() => {
    if (!sourceOpen || !isTv()) return;
    const lista = sourceListRef.current;
    (lista?.querySelector<HTMLElement>('[data-atual]') ?? lista?.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
  }, [sourceOpen]);

  useEffect(() => {
    if (!moreOpen || !isTv()) return;
    moreListRef.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  }, [moreOpen]);

  useEffect(() => {
    if (!pickerOpen || !isTv()) return;
    pickerDialogRef.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  }, [pickerOpen]);

  // Voltar na TV/Android: com qualquer seletor/popup aberto no reprodutor/servidor, o 1º Voltar
  // só fecha o seletor (devolvendo foco ao botão); o próximo Voltar fecha o player.
  useAndroidBackButton(() => {
    if (!open) return false;
    if (castOpen) { setCastOpen(false); return true; }
    if (pickerOpen) { fecharPicker(); return true; }
    if (sourceOpen) { fecharSource(); return true; }
    if (moreOpen) { fecharMore(); return true; }
    return false;
  });

  useEffect(() => {
    if (!open || (!pickerOpen && !sourceOpen && !moreOpen)) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && e.key !== 'GoBack' && e.key !== 'BrowserBack') return;
      e.preventDefault();
      e.stopPropagation();
      if (pickerOpen) fecharPicker();
      else if (sourceOpen) fecharSource();
      else if (moreOpen) fecharMore();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, pickerOpen, sourceOpen, moreOpen]);

  // Fechou o título → o motor (WebView oculto do ABYS) morre com ele.
  useEffect(() => { if (!open) { keepEngineRef.current = false; stopResolver(false); } }, [open]);

  // Abre o ExoPlayer nativo pro stream escolhido (uma vez; [Continuar] reabre).
  useEffect(() => {
    if (!nativeOwn || !ownStream || playedRef.current) return;
    playedRef.current = true;
    setAviso(null);
    const startMs = getEntry(tmdbId, type, season, episode)?.positionMs ?? 0;
    // Auto-avanço ESCOPADO: se escolheu um MASTER, só avança entre masters; se
    // escolheu uma faixa, só entre faixas (não mistura completo com só-áudio/só-vídeo).
    const group = capturedList.filter(s => isTrackOnly(s.url) === isTrackOnly(ownStream.url));
    const opts = {
      url: ownStream.url, referer: ownStream.referer, mime: ownStream.mime, title, startMs,
      // Headers REAIS da captura → o proxy reenvia verbatim (CDNs que gateiam por
      // Origin/token respondiam 403 ao replay só-com-Referer).
      headers: ownStream.headers,
      offline: !!(dlKey && isDownloaded(dlKey) && streamKey(ownStream.url) === streamKey(getEntry(tmdbId, type, season, episode)?.chosenUrl || '')),
      downloaded: !!(dlKey && isDownloaded(dlKey)),   // indicador no topo (⤓ em destaque)
      urls: group.map(s => s.url), mimes: group.map(s => s.mime ?? ''),
      qualities: group.map(s => s.quality ?? ''), hasNext: !!onNext,
      // Série: botão "Episódios" na barra do player, com o que só o app sabe (06/11/2026).
      episodios: type === 'tv' ? (episodios?.dados() ?? undefined) : undefined,
      key: `${tmdbId ?? 0}:${type}:${season ?? 0}:${episode ?? 0}`, watched: !!watched,
      // IMDb da série: o player completa as marcas (abertura/créditos) da TheIntroDB com as da IntroDB (18/10/2026).
      imdbId,
      // Topo do player: "6 · EmbedMovies · Blogger" (servidor de onde o link veio + o player escolhido nele).
      fonte: rotuloDaFonte(ownStream.provider || providerId, ownStream.option || lastOptRef.current?.name),
      // Popup do botão do servidor: "Abrir servidores" + estes ("embedmovies|6 · EmbedMovies"), ✓ no atual,
      // mais as opções internas conhecidas de cada servidor com 2+ opções (pasta com ← Voltar).
      servidores: available.map(p => `${p.id}|${rotuloDaFonte(p.id)}`),
      servidorAtual: ownStream.provider || providerId,
      servidorOpcoes: serializarOpcoesServidores(lerOpcoesServidores(epOptsKey)),
    };
    // Veio do "Próximo episódio" com o player JÁ ABERTO: entrega o link pro player
    // vivo (não abre outra Activity) — assim o espelhamento na TV não se perde.
    if (playerOpenRef.current) {
      curEpRef.current = { tmdbId, type, season, episode };
      awaitingNextRef.current = false;
      loadNextNative(opts);
      return;
    }
    playerOpenRef.current = true;
    curEpRef.current = { tmdbId, type, season, episode };
    playNative(opts).then(res => {
      playerOpenRef.current = false;
      const advanced = awaitingNextRef.current;   // já trocou de ep aqui no JS
      awaitingNextRef.current = false;
      if (!res) return;
      // O episódio que estava tocando ao fechar pode NÃO ser o que abriu o player
      // (troca in-place) → grava posição/link na chave do ep certo.
      const ep = curEpRef.current;
      // Estado final de "assistido" vem no resultado (o evento ao vivo se perde com o
      // WebView em background) → fonte da verdade ao fechar; garante mark E unmark.
      // ⚠️ `res.watchedKey` é obrigatório aqui: este `.then` é da promise do episódio
      // que ABRIU o player, e o nativo pode ter trocado de ep no meio (loadNextInPlace).
      // Sem a chave, fechar depois de avançar aplicava o estado do ep NOVO no ANTERIOR
      // — marcava o já marcado e, pior, desmarcava o que você tinha acabado de marcar.
      if (typeof res.watched === 'boolean') applyWatched(res.watchedKey, res.watched);
      if (res.positionMs > 0) {
        setStreamPosition(res.positionMs, ep.tmdbId, ep.type, ep.season, ep.episode);
        onProgress?.(Math.floor(res.positionMs / 1000));
        onPosicaoRef.current?.({ season: ep.season, episode: ep.episode, positionMs: res.positionMs, final: true,
          durationMs: getPosition(ep.tmdbId, ep.type, ep.season, ep.episode)?.durationMs });
      }
      // Link venceu/caiu no meio do filme (403/410/prazo da URL, ou nenhum link da lista tocou): pega link
      // NOVO pelo resolvedor e reabre na posição salva acima (espelhando, o player reabre já mandando pra TV).
      // De novo em menos de 3 min = o link novo nem tocou → servidor; depois disso vale outro (filme longo).
      if (res.recapture) {
        setCapturedList([]);
        const agora = Date.now();
        if (!canRecaptureAgain(recaptureAtRef.current, agora)) goServer();
        else { recaptureAtRef.current = agora; reResolve(); setAviso('Aguarde, pegando um link novo…'); }
        return;
      }
      // Escolheu outro servidor (ou opção na pasta do servidor) no popup do player: troca a fonte (e força a opção,
      // se escolhida) e o resolvedor pega o link dela; o (C) reabre o reprodutor na posição salva acima.
      if (res.serverId) {
        const opt = res.serverOpt && res.serverOpt > 0 ? res.serverOpt : 0;
        forcedOptRef.current = opt > 0 ? { providerId: res.serverId, opt } : null;
        if (opt > 0) {
          try { localStorage.setItem(`watchmov_opt_${tmdbId ?? imdbId}_${type}_${res.serverId}`, String(opt)); } catch { /* ignore */ }
        }
        setCapturedList([]); pickSource(res.serverId); reResolve();
        const optNome = opt > 0 ? lerOpcoesServidores(epOptsKey)[res.serverId]?.names[opt - 1] : '';
        const rotulo = rotuloDaFonte(res.serverId) || 'o servidor';
        setAviso(`Aguarde, abrindo ${optNome ? `${rotulo} · ${optNome}` : rotulo}…`);
        return;
      }
      if (res.server) { goServer(); return; }                 // "Abrir servidores" → modo servidor
      // Escolheu um episódio no painel "Episódios" do player (06/11/2026): abre o escolhido como pela página da série
      // (onde parou; link salvo ou resolvedor) e ele volta pro reprodutor sozinho, como no "Próximo".
      if (res.episodio) {
        const [s, e] = res.episodio.split(':').map(Number);
        if (s > 0 && e > 0 && episodiosRef.current) {
          // Já assistido = do zero (a posição salva é a do fim: abria nos créditos e a contagem pulava pro seguinte).
          if (res.episodioVisto) setStreamPosition(0, tmdbId, type, s, e);
          pendingNextInPlayer = true; episodiosRef.current.tocar(s, e); return;
        }
      }
      // O player fechou pedindo o próximo ep. Se o JS JÁ tinha avançado (in-place que
      // não achou link), NÃO avança de novo — senão pularia um episódio.
      if (res.next) { if (!advanced) { pendingNextInPlayer = true; pendingNextReset = true; onNext?.(); } return; }
      // Guarda o link atual — efêmero (/abyss/) guarda só o MODO (sem URL: o link morre com o app).
      if (res.url) { if (isEphemeralUrl(res.url)) markNativeMode(ep.tmdbId, ep.type, ep.season, ep.episode); else setChosen(res.url, ep.tmdbId, ep.type, ep.season, ep.episode); }
      onClose();   // Voltar → fecha direto (volta pro detalhe), sem placeholder
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nativeOwn, ownStream]);

  const continueNative = () => { playedRef.current = false; setOwnStream(s => (s ? { ...s } : s)); };

  // Salva a posição que o ExoPlayer reporta a cada ~5s (retomar de onde parou).
  useEffect(() => {
    if (!open || !isNative()) return;
    let handle: { remove: () => void } | null = null;
    let cancelado = false;
    const expectedKey = `${tmdbId ?? 0}:${type}:${season ?? 0}:${episode ?? 0}`;
    onPlayerProgress?.(({ url, positionMs, durationMs, key }) => {
      // Só salva se o progresso for DESTE episódio com link ativo (ver deveAceitarProgresso):
      // ao avançar, o player anterior ainda pode mandar eventos enquanto ownStream=null no ep novo.
      if (!deveAceitarProgresso({
        awaitingNext: awaitingNextRef.current,
        currentUrl: ownStreamRef.current?.url,
        expectedKey,
        eventUrl: url,
        eventKey: key,
        positionMs,
      })) return;
      setStreamPosition(positionMs, tmdbId, type, season, episode, durationMs);
      onPosicaoRef.current?.({ season, episode, positionMs, durationMs, final: false });
    })?.then(h => {
      handle = h;
      if (cancelado) { h.remove(); handle = null; }
    });
    return () => { cancelado = true; handle?.remove(); };
  }, [open, tmdbId, type, season, episode]);

  // "Assistido" reportado pelo player nativo (botão ou faltando 1 min pro fim).
  // Deps SÓ [open], de propósito: `onSetWatched` é uma arrow NOVA a cada render do
  // MediaDetail (que re-renderiza sozinho — polling de download, useMp4All, store), e
  // com ela nas deps o listener era removido e re-registrado o tempo todo. Como
  // addListener é assíncrono, o evento que caísse nessa janela era descartado pelo
  // Capacitor — era isso que fazia "cliquei e não marcou" acontecer só às vezes.
  useEffect(() => {
    if (!open || !isNative()) return;
    let handle: { remove: () => void } | null = null;
    let cancelado = false;
    onPlayerWatched?.(({ watched: w, key }) => applyWatched(key, w))?.then(h => {
      handle = h;
      // Desmontou antes do addListener resolver: o cleanup rodou com handle=null e o
      // listener ficaria pendurado pra sempre (evento duplicado no player seguinte).
      if (cancelado) { h.remove(); handle = null; }
    });
    return () => { cancelado = true; handle?.remove(); };
  }, [open]);

  // Aprende a resolução real do link (do ExoPlayer) e rotula na lista.
  useEffect(() => {
    if (!open || !isNative()) return;
    let handle: { remove: () => void } | null = null;
    onPlayerQuality?.(({ url, quality }) => rotularQualidade(url, quality))?.then(h => { handle = h; });
    return () => { handle?.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tmdbId, type, season, episode]);

  // Registra no banco (aba "Bugs") todo erro de reprodução do player nativo, com o
  // motivo REAL (código/causa/HTTP) — pra entender por que os links não tocam.
  useEffect(() => {
    if (!open || !isNative()) return;
    let handle: { remove: () => void } | null = null;
    onPlayerError?.((e) => {
      // Tira da lista SÓ o que é morte permanente: expirado (403/410), sumiu (404, 17/10/2026: reabria morto no dia
      // seguinte), muro WebView-only (451) ou manifesto malformado (code 3002). 500/timeout/rede são temporários →
      // mantém (o auto-avanço só pula na hora).
      const permanent = e.httpCode === 403 || e.httpCode === 404 || e.httpCode === 410 || e.httpCode === 451 || e.code === 3002;
      if (e.url && permanent) {
        removeStream(e.url, tmdbId, type, season, episode);
        setCapturedList(prev => prev.filter(s => streamKey(s.url) !== streamKey(e.url!)));
      }
      // O INSERT na aba Bugs saiu daqui: mora em playbackLog.ts, registrado no boot
      // pelo Index. Ficando só aqui, todo erro de episódio BAIXADO se perdia — o
      // playDownloaded abre o player sem montar este componente. Aqui sobra só a
      // lógica de lista, que é do picker e não faz sentido fora dele.
    })?.then(h => { handle = h; });
    return () => { handle?.remove(); };
    // tmdbId/type/season/episode nas deps: o callback usa essas chaves pra remover o
    // link e registrar o erro — sem elas, trocar de episódio com o player aberto
    // gravava/removia no episódio ANTERIOR.
  }, [open, providerId, title, tmdbId, type, season, episode]);

  useEffect(() => {
    if (!open) return;
    completedRef.current = false;
    lastSavedRef.current = resumeAt ?? 0;

    const handler = (event: MessageEvent) => {
      const data = event.data;
      if (!data || data.type !== 'PLAYER_EVENT' || !data.data) return;
      const { player_status, player_progress } = data.data as { player_status?: string; player_progress?: number };
      const secs = typeof player_progress === 'number' ? player_progress : 0;
      if (player_status === 'completed') {
        if (!completedRef.current) { completedRef.current = true; onCompleted?.(); }
        return;
      }
      if (secs > 0 && Math.abs(secs - lastSavedRef.current) >= 30) {
        lastSavedRef.current = secs;
        onProgress?.(secs);
      }
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, providerId, season, episode]);

  if (!open) return null;

  const qrUrl = src ? `https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(src)}` : '';

  const tryCast = async () => {
    if (Capacitor.isNativePlatform()) {
      // Servidor = iframe cross-origin: não dá pra "cast" o vídeo (DLNA/Chromecast).
      // O caminho é ESPELHAR A TELA — a TV mostra a WebView tocando (a ideia original).
      try {
        await ScreenCast.openCast();
        toast.info('Espelhar tela', { description: 'Ative Espelhamento/Smart View e escolha sua TV — o vídeo do servidor aparece nela. Se a TV não listar, use o atalho "Transmitir/Smart View" nas configurações rápidas.' });
      } catch {
        toast.error('Abra pelas configurações rápidas', { description: 'Puxe a barra de cima e toque em Espelhar tela / Smart View / Transmitir, e escolha a TV.' });
      }
      return;
    }
    const w = window as unknown as { PresentationRequest?: new (urls: string[]) => { start: () => Promise<unknown> } };
    if (typeof w.PresentationRequest === 'function') {
      try { await new w.PresentationRequest([src!]).start(); toast.success('Transmitindo para a TV'); return; } catch { /* fallback */ }
    }
    setCastOpen(true);
  };

  // Player externo (WVC/VLC/MX): manda o link CAPTURADO (ou direto) + Referer.
  const castExt = async (app: ExternalApp) => {
    const s = ownStream || capturedList[0] || null;
    const url = s?.url || null;
    if (!url) { toast.error('Sem link direto ainda', { description: 'Dê play no servidor uma vez pra capturar o vídeo; depois abra no app externo.' }); return; }
    // synth:// só o nosso proxy entende — pra app externo, o botão fica DENTRO do reprodutor
    // (que entrega o link pelo proxy na LAN).
    if (s?.synthetic) { toast.info('Link montado pelo app', { description: 'Pra abrir este COMPLETO num app externo, use o botão de app externo dentro do reprodutor.' }); return; }
    const mime = url.includes('.m3u8') || url.includes('/m3/') || url.includes('master') ? 'application/x-mpegURL' : url.includes('.mpd') ? 'application/dash+xml' : 'video/*';
    const ok = await castToExternal({ pkg: app.pkg, url, title, referer: s?.referer, ua: 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36', mime });
    if (ok) { setCastOpen(false); toast.success(`Enviado pro ${app.name}`); } else { toast.error(`Não consegui abrir no ${app.name}`); }
  };

  const copyLink = async () => {
    try { await navigator.clipboard.writeText(src!); toast.success('Link copiado', { description: 'Cole no navegador da sua TV LG.' }); }
    catch { toast.error('Não foi possível copiar', { description: src || '' }); }
  };

  const pickSource = (id: string) => {
    setAviso(null);
    setProviderId(id);
    try { localStorage.setItem(srcKey, id); } catch { /* ignore */ }
    setSourceOpen(false);
    completedRef.current = false;
    lastSavedRef.current = 0;
  };

  // Tela cheia imersiva (oculta barras + entalhe). Nativo: plugin; web: Fullscreen API.
  const toggleFullscreen = async () => {
    const next = !fullscreen;
    setFullscreen(next);
    setControlsVisible(!next); // em tela cheia começa sem a barra; tap mostra
    if (Capacitor.isNativePlatform()) {
      try { await (next ? Immersive.enter() : Immersive.exit()); } catch { /* ignore */ }
      return;
    }
    try {
      if (next) await rootRef.current?.requestFullscreen?.();
      else if (document.fullscreenElement) await document.exitFullscreen();
    } catch { /* ignore */ }
  };

  // Resolvedor NÃO rodou (pausa da fonte / "Servidor" neste título / desligado / não achou) → diz por quê e deixa
  // tentar (15/09/2026). Sumia calado e parecia "desativado". Vale também com o Servidor escolhido (26/09/2026).
  // Celular: logo abaixo da barra do topo (top-14), sem cobrir o título nem os botões. TV: DENTRO da barra, ao lado
  // dos Links (26/09/2026, pedido dele) — solto por cima, cobria o topo da página do servidor e a setinha não ia lá.
  const chipResolvedor = !nativeOwn && !resolving && !!src && !!resolverPaused && resolverPaused !== 'unavailable' && resolverPaused !== 'sem-titulo' && isNative() ? (
    <div className={`${isTv() ? 'mr-1' : 'absolute left-1/2 -translate-x-1/2 top-14 z-30 shadow-lg'} flex items-center gap-2 rounded-full bg-card/95 border border-border px-3 py-1.5 text-xs animate-fade-in`} data-resolver-paused={resolverPaused}>
      <span className="text-muted-foreground">
        {resolverPaused === 'cooldown' ? `Resolvedor em pausa nesta fonte até ${new Date(resolverCooldownUntil(providerId)).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
          : resolverPaused === 'server-mode' ? 'Abrir sozinho desligado neste título'
          : resolverPaused === 'off' ? 'Resolvedor desligado (Painel → Servidores)'
          : resolverPaused === 'unavailable' ? 'Não está disponível nesta fonte. Troque de fonte.'
          : 'Não achou o vídeo sozinho'}
      </span>
      {resolverPaused !== 'off' && (
        resolverPaused === 'unavailable' ? (
          <Button size="sm" variant="secondary" className="h-6 px-2 text-xs" onClick={() => setSourceOpen(true)}>Trocar fonte</Button>
        ) : (
        <Button size="sm" variant="secondary" className="h-6 px-2 text-xs" onClick={retryResolver}>
          {resolverPaused === 'server-mode' ? 'Ligar' : resolverPaused === 'tried' ? 'Tentar de novo' : 'Tentar agora'}
        </Button>
        )
      )}
    </div>
  ) : null;

  return (
    <div ref={rootRef} className={`fixed inset-0 z-[60] bg-black animate-fade-in ${fullscreen ? '' : 'flex flex-col'}`}>
      {/* Em tela cheia (paisagem): faixa fina revela os controles ocultos. */}
      {fullscreen && !controlsVisible && (
        <button aria-hidden onClick={() => setControlsVisible(true)} className="absolute top-0 inset-x-0 h-12 z-10" />
      )}
      {/* Retrato: barra fixa no topo (vídeo abaixo, sem sobrepor controles do provedor).
          Tela cheia: overlay translúcido com auto-ocultar. */}
      <div className={fullscreen
        ? `absolute top-0 inset-x-0 z-20 flex items-center justify-between px-3 py-2 bg-gradient-to-b from-black/90 via-black/70 to-transparent transition-opacity duration-200 ${controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'}`
        : 'relative z-20 shrink-0 flex items-center justify-between px-3 py-2 bg-black/95'}>
        <span className="text-sm text-white/90 truncate flex-1">{title || 'Player'}</span>
        <div className="flex items-center gap-1 shrink-0">
          {isTv() && chipResolvedor}
          {/* Botão SEMPRE visível: lista de links capturados (escolher / servidor). */}
          <Button ref={pickerBtnRef} variant="ghost" size="icon" className="relative h-9 w-9 text-white/80 hover:text-white hover:bg-white/10"
            title="Links do vídeo" onClick={() => setPickerOpen(true)}>
            <ListVideo className="w-5 h-5" />
            {capturedList.length > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full bg-primary text-primary-foreground text-[10px] font-bold flex items-center justify-center">{capturedList.length}</span>
            )}
          </Button>
          <div className="relative">
            <Button ref={sourceBtnRef} variant="ghost" size="icon" className="h-9 w-9 text-white/80 hover:text-white hover:bg-white/10" title="Trocar fonte" onClick={() => setSourceOpen(o => !o)}>
              <Layers className="w-5 h-5" />
            </Button>
            {sourceOpen && (
              <>
                <div aria-hidden="true" className="fixed inset-0 z-20" onClick={fecharSource} />
                <div ref={sourceListRef} role="menu" aria-label="Fontes" data-tv-popup className="fixed left-1/2 -translate-x-1/2 top-14 z-30 bg-card border border-border rounded-lg py-1 w-56 max-w-[90vw] shadow-xl">
                  <p className="px-3 py-1 text-[10px] text-muted-foreground">Fontes (troque se estiver em inglês ou não carregar)</p>
                  {available.map(p => (
                    <button key={p.id} type="button" onClick={() => pickSource(p.id)} data-atual={p.id === providerId ? '1' : undefined} className="w-full flex items-center justify-between px-3 py-2 text-sm text-foreground hover:bg-secondary">
                      {p.name}
                      {p.id === providerId && <Check className="w-4 h-4 text-primary" />}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          {onSetWatched && (
            <Button variant="ghost" size="icon" className={`h-9 w-9 hover:text-white hover:bg-white/10 ${watched ? 'text-primary' : 'text-white/80'}`} title={watched ? 'Assistido (toque pra desmarcar)' : 'Marcar como assistido'} onClick={() => onSetWatched(!watched)}>
              {watched ? <CheckSquare className="w-5 h-5" /> : <Square className="w-5 h-5" />}
            </Button>
          )}
          {onNext && (
            <Button variant="ghost" size="icon" className="h-9 w-9 text-white/80 hover:text-white hover:bg-white/10" title="Próximo episódio" onClick={onNext}>
              <SkipForward className="w-5 h-5" />
            </Button>
          )}
          {/* Tela cheia e espelhar saíram da barra (estava cheia demais) e viraram
              um menu ⋮ — as duas ações continuam a um toque de distância. */}
          <div className="relative">
            <Button ref={moreBtnRef} variant="ghost" size="icon" className="h-9 w-9 text-white/80 hover:text-white hover:bg-white/10" title="Mais opções" onClick={() => setMoreOpen(o => !o)}>
              <MoreVertical className="w-5 h-5" />
            </Button>
            {moreOpen && (
              <>
                <div aria-hidden="true" className="fixed inset-0 z-20" onClick={fecharMore} />
                <div ref={moreListRef} role="menu" aria-label="Mais opções" data-tv-popup className="absolute right-0 top-11 z-30 bg-card border border-border rounded-lg py-1 w-52 shadow-xl">
                  <button type="button" onClick={() => { fecharMore(); toggleFullscreen(); }} className="w-full flex items-center gap-2 px-3 py-2 text-sm text-foreground hover:bg-secondary">
                    {fullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
                    {fullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
                  </button>
                  {!isTv() && (   // na TV o vídeo já está na tela grande
                    <button type="button" onClick={() => { fecharMore(); tryCast(); }} className="w-full flex items-center gap-2 px-3 py-2 text-sm text-foreground hover:bg-secondary">
                      <Tv className="w-4 h-4" /> Espelhar para TV
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
          {fullscreen && (
            <Button variant="ghost" size="icon" className="h-9 w-9 text-white/80 hover:text-white hover:bg-white/10" title="Ocultar controles" onClick={() => setControlsVisible(false)}>
              <ChevronUp className="w-5 h-5" />
            </Button>
          )}
          <Button variant="ghost" size="icon" className="h-9 w-9 text-white/80 hover:text-white hover:bg-white/10" onClick={onClose}>
            <X className="w-5 h-5" />
          </Button>
        </div>
      </div>

      <div className={fullscreen ? 'absolute inset-0' : 'flex-1 min-h-0'}>
        {nativeOwn ? (
          <div className="w-full h-full flex flex-col items-center justify-center gap-4 text-white/80 text-sm px-6 text-center">
            <Sparkles className="w-8 h-8 text-primary" />
            <p className="text-white">Tocando no seu player</p>
            <p className="text-white/50 text-xs">Fechou o player? Use os botões abaixo.</p>
            <div className="flex flex-wrap gap-2 justify-center">
              <Button size="sm" onClick={continueNative}>Continuar</Button>
              <Button size="sm" variant="outline" onClick={() => setPickerOpen(true)}>Trocar link</Button>
              <Button size="sm" variant="ghost" className="text-white/70" onClick={goServer}>Servidor</Button>
            </div>
          </div>
        ) : !src ? (
          <div className="w-full h-full flex items-center justify-center text-white/70 text-sm">Sem fonte disponível para este título.</div>
        ) : resolving ? (
          <div className="w-full h-full flex flex-col items-center justify-center gap-4 text-white/80 text-sm px-6 text-center">
            <Loader2 className="w-8 h-8 text-primary animate-spin" />
            {pulo && pulo.para === providerId && (
              <p className="text-amber-300 text-xs" data-pulo={pulo.de}>{fonteN(pulo.de)} não tem este título — tentando a {fonteN(pulo.para)}</p>
            )}
            <p className="text-white">{aviso ?? `Procurando o vídeo em ${provider?.name ?? 'servidor'}…`}</p>
            {aviso && (getEntry(tmdbId, type, season, episode)?.positionMs ?? 0) > 0 && (
              <p className="text-white/70 text-xs">Continua de onde parou ({formatPosicao(getEntry(tmdbId, type, season, episode)!.positionMs!)})</p>
            )}
            {optProgress && optProgress.n > 0 && (
              <p className="text-white/70 text-xs">Opção {optProgress.k}/{optProgress.n}{optProgress.name ? ` · ${optProgress.name}` : ''}</p>
            )}
            {optProgress && optProgress.names && optProgress.names.length > 0 && (
              <div className="flex flex-wrap gap-2 justify-center max-w-xs">
                {optProgress.names.map((nm, i) => (
                  <Button key={i} size="sm" variant={optProgress.k === i + 1 ? 'default' : 'outline'} className="h-7 px-2 text-xs"
                    onClick={() => { pickResolverOption(i + 1); try { localStorage.setItem(optKey, String(i + 1)); } catch { /* ignore */ } }}>
                    {nm || `Opção ${i + 1}`}
                  </Button>
                ))}
              </div>
            )}
            <p className="text-white/50 text-xs">Abre sozinho no reprodutor quando achar. Se demorar, você pode abrir o servidor.</p>
            <div className="flex flex-wrap gap-2 justify-center">
              {/* Escolheu o SERVIDOR → desarma o auto-abrir (regra dele: "não é pra ficar me jogando") e deixa o "Ligar" à vista. */}
              <Button size="sm" variant="outline" onClick={() => { autoArmedRef.current = false; setResolving(false); stopResolver(); setResolverPaused('server-mode'); }}>Abrir servidor</Button>
              <Button size="sm" variant="ghost" className="text-white/70" onClick={() => setSourceOpen(true)} data-tv-autofocus>Trocar fonte</Button>
            </div>
          </div>
        ) : resolverPaused === 'unavailable' || resolverPaused === 'sem-titulo' ? (
          <div className="w-full h-full flex flex-col items-center justify-center gap-4 text-white/80 text-sm px-6 text-center" data-resolver-paused={resolverPaused}>
            {resolverPaused === 'sem-titulo' ? (
              <>
                <p className="text-white">Nenhuma fonte tem este título</p>
                <p className="text-white/50 text-xs">Disseram que não têm: {[...semTituloRef.current].map(fonteN).join(', ')}. Tente outra fonte ou abra o servidor.</p>
              </>
            ) : (
              <>
                <p className="text-white">Não identificou vídeo, troque de fonte</p>
                <p className="text-white/50 text-xs">Tente outra fonte. Se preferir, abra o servidor desta fonte.</p>
              </>
            )}
            <div className="flex flex-wrap gap-2 justify-center">
              <Button size="sm" onClick={() => setSourceOpen(true)} data-tv-autofocus>Trocar fonte</Button>
              <Button size="sm" variant="ghost" className="text-white/70" onClick={() => { autoArmedRef.current = false; setResolverPaused('server-mode'); }}>Abrir servidor</Button>
            </div>
          </div>
        ) : (
          <iframe
            key={src}
            src={src}
            title={title || 'VideoPlayer'}
            data-tv-setinha   // TV: ↓ num botão da barra de cima liga a setinha (tvNav.ts)
            className="w-full h-full border-0"
            allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
            allowFullScreen
            referrerPolicy="origin"
          />
        )}
      </div>

      {!isTv() && chipResolvedor}

      {/* Banner: vídeo(s) capturado(s) em background enquanto assiste no servidor. */}
      {!nativeOwn && !preferIframe && !resolving && capturedList.length > 0 && (
        <div className="absolute left-1/2 -translate-x-1/2 bottom-6 z-30 w-[92%] max-w-md bg-card border border-primary/40 rounded-xl shadow-2xl p-3 flex items-center gap-3 animate-fade-in">
          <Sparkles className="w-5 h-5 text-primary shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-foreground">{capturedList.length === 1 ? 'Vídeo pronto no seu player' : `${capturedList.length} vídeos detectados`}</p>
            <p className="text-xs text-muted-foreground">Controles, buffer, espelhar e baixar offline.</p>
          </div>
          <Button size="sm" variant="ghost" className="shrink-0" onClick={() => { autoArmedRef.current = false; setPreferIframe(true); }}>Servidor</Button>
          <Button size="sm" className="shrink-0" onClick={() => capturedList.length === 1 ? chooseStream(capturedList[0]) : setPickerOpen(true)}>
            {capturedList.length === 1 ? 'Reproduzir' : 'Escolher'}
          </Button>
        </div>
      )}

      {/* Formato do download: cache do Media3 (padrão) ou MP4 solto no aparelho. */}
      {dlAsk && (
        <div className="absolute inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={() => setDlAsk(null)}>
          <div className="bg-card border border-border rounded-xl w-full max-w-md overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between p-3 border-b border-border">
              <h3 className="font-semibold text-foreground text-sm">Como quer baixar?</h3>
              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setDlAsk(null)}><X className="w-4 h-4" /></Button>
            </div>
            <button onClick={() => { const r = dlAsk; setDlAsk(null); startStandardDownload(r); }}
              className="w-full text-left px-3 py-3 hover:bg-secondary border-b border-border/40">
              <p className="text-sm text-foreground flex items-center gap-2"><Download className="w-4 h-4 text-primary" /> Media3 (.exo)</p>
              <p className="text-[11px] text-muted-foreground mt-0.5">Retoma sozinho se cair, aparece na aba Download e toca offline aqui. Outros apps não enxergam.</p>
            </button>
            <button onClick={() => { const r = dlAsk; setDlAsk(null); startMp4Download(r); }}
              className="w-full text-left px-3 py-3 hover:bg-secondary">
              <p className="text-sm text-foreground flex items-center gap-2"><Tv className="w-4 h-4 text-green-400" /> MP4 em Movies/WatchMov</p>
              <p className="text-[11px] text-muted-foreground mt-0.5">Arquivo que o Web Video Cast, VLC e a galeria abrem — é o que a TV toca. Segue com o app fechado; se parar no meio, recomeça do zero.</p>
            </button>
          </div>
        </div>
      )}

      {/* Lista de vídeos detectados (escolher qual reproduzir). */}
      {pickerOpen && (
        <div className="absolute inset-0 z-40 bg-black/80 flex items-center justify-center p-4" onClick={fecharPicker}>
          <div ref={pickerDialogRef} role="dialog" aria-modal="true" aria-label="Links do vídeo" data-tv-popup className="bg-card border border-border rounded-xl w-full max-w-md max-h-[70vh] overflow-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between p-3 border-b border-border sticky top-0 bg-card">
              <h3 className="font-semibold text-foreground text-sm">Links do vídeo ({capturedList.length})</h3>
              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={fecharPicker}><X className="w-4 h-4" /></Button>
            </div>
            <button onClick={goServer} className="w-full flex items-center gap-2 text-left px-3 py-2.5 hover:bg-secondary border-b border-border/40">
              <Server className="w-4 h-4 text-muted-foreground" />
              <span className="text-sm text-foreground">Assistir pelo servidor</span>
            </button>
            {capturedList.length === 0 ? (
              <p className="text-xs text-muted-foreground p-4 text-center">Nenhum link ainda. Dê play no servidor e aguarde — os links aparecem aqui.</p>
            ) : (() => {
              const masters = capturedList.filter(s => !isTrackOnly(s.url));
              const tracks = capturedList.filter(s => isTrackOnly(s.url));
              const hasBoth = masters.length > 0 && tracks.length > 0;
              const shown = !hasBoth ? capturedList : (pickerTab === 'master' ? masters : tracks);
              return (
                <>
                  {hasBoth && (
                    <div className="flex border-b border-border sticky top-[41px] bg-card z-10">
                      <button onClick={() => setPickerTab('master')} className={`flex-1 py-2 text-xs font-medium ${pickerTab === 'master' ? 'text-primary border-b-2 border-primary' : 'text-muted-foreground'}`}>Completos ({masters.length})</button>
                      <button onClick={() => setPickerTab('faixa')} className={`flex-1 py-2 text-xs font-medium ${pickerTab === 'faixa' ? 'text-primary border-b-2 border-primary' : 'text-muted-foreground'}`}>Faixas ({tracks.length})</button>
                    </div>
                  )}
                  {shown.map((s) => {
                    const gi = capturedList.indexOf(s) + 1;
                    const chosen = ownStream?.url === s.url;
                    const kind = s.mime?.includes('mpegurl') ? 'HLS' : s.mime?.includes('dash') ? 'DASH' : 'MP4';
                    const track = isTrackOnly(s.url);
                    return (
                      <div key={s.url} className="w-full flex items-center gap-1 px-3 py-2.5 hover:bg-secondary border-b border-border/40">
                        <button onClick={() => chooseStream(s)} className="flex-1 min-w-0 text-left flex items-center gap-2">
                          <div className="flex-1 min-w-0">
                            <p className="text-sm text-foreground">
                              Link {gi} <span className="text-[10px] text-muted-foreground">({kind})</span>
                              <span className={`text-[10px] ml-1 font-semibold ${track ? 'text-amber-400' : 'text-green-400'}`}>{s.synthetic ? 'COMPLETO' : s.ephemeral ? 'DIRETO' : track ? 'FAIXA' : 'MASTER'}</span>
                              {/* De qual provedor veio o link (carimbado na captura). */}
                              {providerTag(s.provider) && (
                                <span className="text-[10px] ml-1 font-semibold px-1 rounded" style={{ color: providerTag(s.provider)!.color }}>
                                  {providerTag(s.provider)!.label}
                                </span>
                              )}
                              {s.option && <span className="text-[10px] ml-1 text-muted-foreground">· {s.option}</span>}
                              {(s.quality || qualityFromUrl(s.url)) && <span className="text-[10px] text-primary ml-1">{s.quality || qualityFromUrl(s.url)}</span>}
                            </p>
                            <p className="text-[11px] text-muted-foreground truncate">{s.synthetic ? 'vídeo + áudio do mesmo servidor, montados pelo app' : s.ephemeral ? 'direto do player da fonte (só com o app aberto; sem download)' : s.url}</p>
                          </div>
                          {chosen && <Check className="w-4 h-4 text-primary shrink-0" />}
                        </button>
                        {!track && !s.ephemeral && dlKey && downloadsNative() && (() => {
                          const mine = isDlLink(s.url);          // este link é o do download?
                          const busy = !!dlItem && dlItem.state !== 'removed';
                          if (busy && !mine) return null;         // outro link já está baixando
                          return (
                            <button onClick={(e) => { e.stopPropagation(); toggleDownload(s); }} className="shrink-0 w-9 h-9 flex items-center justify-center rounded hover:bg-background/60"
                              title={dlDone ? 'Baixado — toque pra remover' : 'Baixar (offline)'}>
                              {dlDone ? <Trash2 className="w-4 h-4 text-green-400" />
                                : dlItem?.state === 'downloading' ? <span className="text-[10px] font-semibold text-primary">{dlItem.percent >= 0 ? `${dlItem.percent}%` : '…'}</span>
                                : busy ? <Loader2 className="w-4 h-4 animate-spin text-primary" />
                                : <Download className="w-4 h-4 text-muted-foreground" />}
                            </button>
                          );
                        })()}
                      </div>
                    );
                  })}
                </>
              );
            })()}
          </div>
        </div>
      )}

      {castOpen && (
        <div className="absolute inset-0 z-10 bg-black/80 flex items-end sm:items-center justify-center p-4" onClick={() => setCastOpen(false)}>
          <div className="bg-card border border-border rounded-xl p-5 w-full max-w-sm space-y-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-foreground flex items-center gap-2"><Tv className="w-4 h-4" /> Espelhar para TV</h3>
              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setCastOpen(false)}><X className="w-4 h-4" /></Button>
            </div>
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground flex items-center gap-1.5"><Smartphone className="w-3.5 h-3.5" /> Espelhamento de tela (TV LG, Samsung etc.)</p>
              <p className="text-xs text-muted-foreground">No celular, abra <b>Espelhamento de tela</b> / <b>Smart View</b> e selecione sua TV LG. Depois volte aqui e dê play.</p>
            </div>
            {extApps.length > 0 && (
              <div className="border-t border-border pt-3 space-y-2">
                <p className="text-xs text-muted-foreground">Abrir em app externo (casta pra TV melhor que DLNA):</p>
                <div className="grid grid-cols-2 gap-2">
                  {extApps.map(a => (
                    <Button key={a.id} variant="secondary" size="sm" onClick={() => castExt(a)}>{a.name}</Button>
                  ))}
                </div>
              </div>
            )}
            <div className="border-t border-border pt-3 space-y-2">
              <p className="text-xs text-muted-foreground">Ou abra direto no navegador da TV LG (webOS):</p>
              <div className="flex justify-center"><img src={qrUrl} alt="QR do link" className="rounded-lg bg-white p-1" width={160} height={160} /></div>
              <Button variant="outline" size="sm" className="w-full" onClick={copyLink}><Copy className="w-4 h-4 mr-1" /> Copiar link</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
