package com.weslley.watchmov;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import java.util.HashMap;
import java.util.Map;

/**
 * Player nativo (Media3/ExoPlayer) — como o Web Video Cast. Toca a URL capturada
 * com Referer/User-Agent + buffer, em tela cheia edge-to-edge, com barra de ações
 * que some junto com os controles e um seletor pra trocar de link sem sair.
 */
@UnstableApi
public class PlayerActivity extends Activity implements MediaNotificationService.Controller {

    public static final String EXTRA_URL = "url";
    public static final String EXTRA_URLS = "urls";
    public static final String EXTRA_MIMES = "mimes";
    public static final String EXTRA_QUALITIES = "qualities";
    public static final String EXTRA_REFERER = "referer";
    public static final String EXTRA_UA = "ua";
    public static final String EXTRA_MIME = "mime";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_START_MS = "startMs";
    public static final String EXTRA_KEY = "resumeKey";
    public static final String EXTRA_HAS_NEXT = "hasNext";
    public static final String EXTRA_WATCHED = "watched";
    public static final String EXTRA_OFFLINE = "offline";
    public static final String EXTRA_FONTE = "fonte";             // "6 · EmbedMovies · Blogger" (servidor · player)
    public static final String EXTRA_SERVIDORES = "servidores";   // ["embedmovies|6 · EmbedMovies", …] (popup do servidor)
    public static final String EXTRA_SERVIDOR_ATUAL = "servidorAtual";
    public static final String EXTRA_SERVIDOR_OPCOES = "servidorOpcoes"; // ["embedmovies|1|Blogger\tVIP Player", …]
    public static final String EXTRA_DOWNLOADED = "downloaded";   // ep tem download concluído
    public static final String EXTRA_IMDB = "imdbId";             // IMDb da série: marcas da IntroDB (18/10/2026)
    public static final String EXTRA_EPISODIOS = "episodios";     // série com o painel "Episódios" (06/11/2026)
    private static final long WATCHED_THRESHOLD_MS = 60000;   // "visto" quando falta 1 min pro fim
    private static final long AUTO_NEXT_THRESHOLD_MS = 30000; // auto-avanço pro próximo ep quando faltam 30 s (pedido 07/09/2026; era 1 min)
    public static final String RESUME_PREFS = "watchmov_resume";
    public static final String RESULT_POSITION = "positionMs";
    public static final String RESULT_URL = "url";
    public static final String RESULT_NEXT = "next";
    public static final String RESULT_SERVER = "server";
    public static final String RESULT_RECAPTURE = "recapture";
    public static final String RESULT_SERVER_ID = "serverId";      // servidor escolhido no popup (o app troca e resolve)
    public static final String RESULT_SERVER_OPT = "serverOpt";    // opção (1-based) escolhida na pasta do servidor
    public static final String RESULT_EPISODIO = "episodio";       // "T:E" escolhido no painel Episódios (o app abre)
    public static final String RESULT_EPISODIO_VISTO = "episodioVisto";   // …e ele já foi assistido (começa do zero)
    public static final String RESULT_WATCHED = "watched";
    // De QUAL episódio o "assistido" acima está falando (tmdbId:type:season:ep). Sem
    // isto o JS aplicava a marcação no ep que ABRIU o player: depois de um "Próximo"
    // (in-place ou reabrindo), marcar o ep novo marcava — ou DESMARCAVA — o anterior.
    public static final String RESULT_WATCHED_KEY = "watchedKey";

    // Activity VIVA (só existe uma). O "Próximo episódio" NÃO fecha mais o player:
    // o JS resolve o link do próximo ep e entrega aqui (loadNextInPlace) — assim a
    // sessão DLNA/Chromecast, o proxy e o overlay nunca se perdem na troca.
    private static PlayerActivity current;
    public static PlayerActivity current() { return current; }

    private ExoPlayer player;
    private DefaultTrackSelector trackSelector;
    private TextView qualityBtn;                  // qualidade na barra de baixo ("720p"; toque = lista)
    private int alturaEscolhida = 0;              // qualidade escolhida na lista (0 = Auto)
    private View nextBtn;                         // ⏭ próximo episódio, na barra de baixo (player novo)
    private View voltarBtn;                       // ← da barra de cima do controller (player novo)
    private long setaEm;                          // última ↑/← do controle da TV (elapsedRealtime)
    private boolean voltarPorSeta;                // o foco chegou no ← por ↑/← dele (não largado pelo Android)
    private Button nextCastBtn;                   // "Próximo episódio ▶|" do overlay do cast
    private TextView wmTitleTv;                   // título dentro do controller
    private OkHttpDataSource.Factory httpFactory; // headers (Referer) do ep atual
    private PlayerView view;
    private TextView status;
    private String currentUrl;
    private String mMime;                         // mime do ep ATUAL (muda no loadNext)
    private String mTitle;                        // título do ep ATUAL (muda no loadNext)
    private boolean awaitingNext = false;         // pediu o próximo ep ao JS, esperando resposta
    private boolean autoNextDone = false;         // auto-avanço (faltando 30 s) já disparou neste ep
    private boolean autoNextPending = false;      // auto-avanço em voo: sem link do próximo → fica no ep (não fecha)
    private boolean localOnly = false;            // abriu OUTRO ep com a TV espelhando e escolheu "Não": toca só aqui
    private String[] urls;
    private boolean errorHandled = false; // evita tratar o MESMO link 2x (ExoPlayer às vezes emite erro repetido)
    // O link atual toca SEM imagem (o aparelho não tem decodificador pro vídeo) e já foi tratado. Sem troca de link,
    // o aviso fica fixo na tela (o READY/BUFFERING não mexe nele).
    private boolean semImagem = false;
    // Teto de qualidade por filme/série NESTE aparelho (26/09/2026): altura que tocou sem imagem aqui.
    private static final String TETO_PREFS = "wm_teto_video";
    // Último áudio escolhido no ⚙ Áudio (estudo do Nuvio, item 13, 20/10/2026): o idioma vale pros próximos vídeos
    // deste aparelho quando eles tiverem essa faixa (ex.: Fonte 4 = Português + English).
    private static final String AUDIO_PREFS = "wm_audio_preferido";
    // Chute inicial da internet pro HLS adaptativo (07/11/2026): 12 Mb/s × 0,7 de margem do player = cabe uma faixa 1080p
    // comum (5–6 Mb/s) → abre na maior qualidade; a medição real assume depois (desce se não sustentar).
    static final long BITRATE_INICIAL_BPS = 12_000_000L;
    private boolean everReady = false;    // o link atual já tocou (READY) → erro/buffering depois disso é "no meio"
    // Engasgos (buffering depois de já ter tocado) → aba Bugs como PLAYER_ENGASGOU, no máx. 1×/min (24/09/2026:
    // "fica engasgando no 1080p" não deixava rastro nenhum).
    private long stallStartMs = 0, stallTotalMs = 0, lastStallReportMs = 0, stallBufAheadMs = 0;
    private int stallCount = 0;
    private long seekAtMs = 0;            // seek do usuário: o buffering logo depois não é engasgo
    private final java.util.HashSet<String> triedUrls = new java.util.HashSet<>(); // links que já falharam (não repetir)
    private String[] mimes;
    private String[] qualities;
    private String mReferer;
    private boolean offline = false;              // item baixado → toca do cache (CacheDataSource)
    private boolean downloaded = false;           // ep tem download concluído (só indicador)
    private Button dlBtn;                         // "⤓" no topo: destaque = baixado
    private TextView sourceTv;                    // "Baixado"/"Servidor" na barra de baixo
    private Button castWatchedBtn;                // "concluído" no overlay do espelhamento
    private boolean hasNext = false;
    private boolean watched = false;              // estado atual do "assistido"
    private boolean userUnwatched = false;        // desmarcou manual → não auto-marcar de novo
    private android.widget.ImageButton watchedBtn;
    private TextView fonteTv, assistidoTv;        // player novo: servidor · player (topo) e "✓ Assistido" (barra)
    private String fonteRotulo;
    private String[] servidores;                  // popup do servidor: "id|rótulo" dos servidores do título
    private String servidorAtual;
    private String[] servidorOpcoes;              // sublista ("pasta") de opções internas por servidor
    private android.widget.ImageButton shareBtn;   // enviar o vídeo pra outro app (WVC/VLC)
    private android.widget.ImageButton downloadBtn; // baixar o link atual (Media3/.exo x MP4)
    private boolean resultSaved = false;
    private String resumeKey;
    private android.content.SharedPreferences resumePrefs;
    private final android.os.Handler progressHandler = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable progressTick = new Runnable() {
        @Override public void run() {
            // Pediu próximo episódio: não salva nem envia progresso do ep anterior enquanto aguarda
            // a troca (evita gravar o minuto final do ep anterior na chave do próximo no JS).
            if (awaitingNext) return;
            // Salva a posição a cada 5s (robusto — não depende só do fechar).
            saveResume();
            // Espelhando, posição/duração são as da TV (curPosMs/curDurMs) — o player local
            // fica pausado onde o cast começou; reportar ELE deixava o episódio "na metade"
            // no app mesmo com a TV nos minutos finais (bug 03/09).
            long pos = curPosMs(), dur = curDurMs();
            if (pos > 0) NativePlayerPlugin.reportProgress(currentUrl, pos, dur, resumeKey);
            // "Assistido" automático: quando falta ≤1 min pro fim (na TV também).
            if (!watched && !userUnwatched && dur > WATCHED_THRESHOLD_MS && pos >= dur - WATCHED_THRESHOLD_MS) setWatched(true);
            // Faltando 30 s AVANÇA pro próximo episódio (player local E espelhamento; pedido
            // 07/09/2026 — antes era junto com o ✓, faltando 1 min) — só se o JS achar link
            // capturado/baixado do próximo; sem link o player fica no episódio
            // (autoNextPending → stayOnEpisode). 1x por ep.
            // Player novo (17/10/2026): tocando AQUI quem avança é a contagem de 10 s (marcasTick: créditos ou
            // faltando 40 s → pula faltando 30 s); estes 30 s automáticos ficam só pro espelhamento.
            if (castMode != CAST_NONE && hasNext && !autoNextDone && !awaitingNext && dur > AUTO_NEXT_THRESHOLD_MS && pos >= dur - AUTO_NEXT_THRESHOLD_MS) {
                autoNextDone = true;
                requestNext(castMode != CAST_NONE, true);
            }
            refreshMediaNotification();   // posição fresca na barra de progresso da notificação
            progressHandler.postDelayed(this, 5000);
        }
    };

    private final float[] speeds = {1f, 1.25f, 1.5f, 2f, 0.5f};
    private int speedIdx = 0;
    private final int[] resizeModes = {
        AspectRatioFrameLayout.RESIZE_MODE_FIT,
        AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
        AspectRatioFrameLayout.RESIZE_MODE_FILL,
    };
    private final String[] resizeNames = { "Ajustar", "Zoom", "Esticar" };
    private int resizeIdx = 0;
    private boolean landscape = true;
    private boolean tvMode = false;               // Fire TV / Android TV: teclas do controle (dispatchKeyEvent)

    // Player novo (17/10/2026): marcas do episódio (TheIntroDB), "Pular abertura", contagem do próximo e painel ⚙.
    private PlayerMarcas marcas = PlayerMarcas.VAZIO;
    private PlayerMarcas.Contagem contagem = new PlayerMarcas.Contagem();
    private String marcasChave;                   // de qual episódio são as `marcas` (resposta atrasada não vale)
    private PlayerMarcas marcasTheIntroDb = PlayerMarcas.VAZIO, marcasIntroDb = PlayerMarcas.VAZIO;   // as 2 bases
    private String imdbId;                        // IMDb da série (o mesmo nos próximos episódios): chave da IntroDB
    private Button pularBtn;                      // "Pular abertura" / "Pular resumo"
    private LinearLayout proximoCard;             // "Próximo episódio em 10 s"
    private TextView proximoTxt;
    private Button proximoAgoraBtn, proximoCancelarBtn;
    private FrameLayout painel;                   // ⚙: o que saiu da barra (qualidade, velocidade, tela…)
    private View painelCard;
    private android.widget.GridLayout painelGrade;
    private static okhttp3.OkHttpClient marcasHttp;
    // Painel "Episódios" (pedido dele 06/11/2026): botão na barra de baixo (só em série) e a lista da temporada.
    private TextView episodiosBtn;
    private EpisodiosPainel episodios;
    private EpisodiosDados.Serie serieEps;         // o que o app mandou na abertura (assistidos, progresso, TMDB)
    private String episodioEscolhido;             // "T:E" escolhido no painel → volta no resultado pro app abrir
    private boolean episodioEscolhidoVisto;
    private final java.util.Map<String, Boolean> vistosNaSessao = new java.util.HashMap<>();   // marcados aqui dentro
    private static final android.util.LruCache<String, String> TMDB_TEMPORADAS = new android.util.LruCache<>(12);
    // "Cancelar" do "Pular abertura/resumo" (pedido dele 06/11/2026): o trecho cancelado não mostra mais o botão.
    private LinearLayout pularLinha;
    private Button pularCancelarBtn;
    private long puloCanceladoDe = -1, puloCanceladoAte = -1;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        // Tela cheia de verdade: vídeo ocupa tudo (inclusive sob o entalhe), sem barras.
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        if (Build.VERSION.SDK_INT >= 28) {
            getWindow().getAttributes().layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }
        WindowInsetsControllerCompat ctrl = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        ctrl.hide(WindowInsetsCompat.Type.systemBars());
        ctrl.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);

        current = this;
        currentUrl = getIntent().getStringExtra(EXTRA_URL);
        if (currentUrl == null) { finish(); return; }
        mMime = getIntent().getStringExtra(EXTRA_MIME);
        mTitle = getIntent().getStringExtra(EXTRA_TITLE);
        // O proxy precisa do Context pra servir content:// (MP4 exportado) pra TV, e do
        // título só pra rotular os eventos que ele mesmo emite na aba Bugs.
        ProxyServer.ensure(getApplicationContext());
        ProxyServer.currentTitle = mTitle;
        urls = getIntent().getStringArrayExtra(EXTRA_URLS);
        mimes = getIntent().getStringArrayExtra(EXTRA_MIMES);
        qualities = getIntent().getStringArrayExtra(EXTRA_QUALITIES);
        // ABYS (25/09/2026): a qualidade maior chegou (/abyss/add) antes da tela abrir → já começa nela.
        // Teto (26/09/2026): nunca na altura que já tocou sem imagem neste aparelho pra esse filme/série.
        int bestAbyss = LiveQuality.bestIndex(currentUrl, urls, qualities, tetoVideo(getIntent().getStringExtra(EXTRA_KEY)));
        if (bestAbyss >= 0) currentUrl = urls[bestAbyss];
        final String referer = getIntent().getStringExtra(EXTRA_REFERER);
        mReferer = referer;
        final String ua = getIntent().getStringExtra(EXTRA_UA);
        final long startMs = getIntent().getLongExtra(EXTRA_START_MS, 0);
        hasNext = getIntent().getBooleanExtra(EXTRA_HAS_NEXT, false);
        watched = getIntent().getBooleanExtra(EXTRA_WATCHED, false);
        offline = getIntent().getBooleanExtra(EXTRA_OFFLINE, false);
        downloaded = getIntent().getBooleanExtra(EXTRA_DOWNLOADED, false) || offline;
        resumePrefs = getSharedPreferences(RESUME_PREFS, MODE_PRIVATE);
        resumeKey = getIntent().getStringExtra(EXTRA_KEY);
        imdbId = getIntent().getStringExtra(EXTRA_IMDB);
        fonteRotulo = getIntent().getStringExtra(EXTRA_FONTE);
        servidores = getIntent().getStringArrayExtra(EXTRA_SERVIDORES);
        servidorAtual = getIntent().getStringExtra(EXTRA_SERVIDOR_ATUAL);
        servidorOpcoes = getIntent().getStringArrayExtra(EXTRA_SERVIDOR_OPCOES);
        long savedPos = resumeKey != null ? resumePrefs.getLong(resumeKey, 0) : 0;
        // Reabriu o título que a TV está tocando: a posição é a DA TV (o serviço seguiu lendo com o player fechado).
        // A salva é a do fechar — 25/09/2026 a TV voltou de 13:11 pra 6:51 ao reabrir.
        long tvPos = activeCastMode != CAST_NONE && resumeKey != null && resumeKey.equals(activeCastKey) ? MediaNotificationService.castPosMs() : 0;
        final long resolvedStart = tvPos > 3000 ? tvPos : savedPos > 3000 ? savedPos : startMs;
        if (resumeKey != null) resizeIdx = resumePrefs.getInt(resumeKey + "_resize", 0);   // modo de tela salvo por título

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        final boolean tv = TvMode.isTv(this);
        tvMode = tv;

        // PlayerView com controller customizado (wm_player_control_view.xml): título +
        // botões assistido/espelhar ficam DENTRO da barra de baixo, junto de legenda/config.
        view = (PlayerView) getLayoutInflater().inflate(R.layout.wm_player_view, root, false);
        view.setKeepScreenOn(true);
        view.setResizeMode(resizeModes[resizeIdx]);
        view.setControllerShowTimeoutMs(tv ? 8000 : 3500);   // TV: dá tempo de achar o botão com o controle
        root.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        wmTitleTv = view.findViewById(R.id.wm_title);
        wmTitleTv.setText(mTitle);

        sourceTv = view.findViewById(R.id.wm_source);
        watchedBtn = view.findViewById(R.id.wm_watched);
        watchedBtn.setColorFilter(watched ? Color.parseColor("#4ADE80") : Color.WHITE);
        watchedBtn.setOnClickListener(v -> toggleWatched());
        fonteTv = view.findViewById(R.id.wm_fonte);
        assistidoTv = view.findViewById(R.id.wm_assistido);
        assistidoTv.setOnClickListener(v -> toggleWatched());
        updateWatchedUi();

        castBtn = view.findViewById(R.id.wm_cast);
        castBtn.setColorFilter(Color.WHITE);
        castBtn.setOnClickListener(v -> onCastButton());

        shareBtn = view.findViewById(R.id.wm_share);
        shareBtn.setOnClickListener(v -> onShareButton());
        refreshShareBtn();

        // Na TV o vídeo já está na tela grande: sem espelhar pra outra TV e sem mandar pra outro app.
        if (tv) { castBtn.setVisibility(View.GONE); shareBtn.setVisibility(View.GONE); }

        downloadBtn = view.findViewById(R.id.wm_download);
        if (downloadBtn != null) {
            downloadBtn.setColorFilter(Color.WHITE);
            downloadBtn.setOnClickListener(v -> onDownloadButton());
        }

        // Player novo (17/10/2026, "muito mais limpo e fluido … igual da Netflix"): as 10 pílulas de texto de cima
        // saíram. Voltar/título/espelhar ficam na barra de cima DO controller; próximo/servidor/⚙ na de baixo; o resto
        // (qualidade, velocidade, tela, áudio, links, +1 min, assistido, baixar, enviar, girar) no painel do ⚙.
        voltarBtn = view.findViewById(R.id.wm_back);
        voltarBtn.setOnClickListener(v -> finishWithResult(false, false));
        voltarBtn.setOnFocusChangeListener((v, tem) ->
            voltarPorSeta = tem && android.os.SystemClock.elapsedRealtime() - setaEm < 400);
        view.findViewById(R.id.wm_server).setOnClickListener(v -> abrirServidores());
        view.findViewById(R.id.wm_more).setOnClickListener(v -> abrirPainel());
        nextBtn = view.findViewById(R.id.wm_next);
        // ⏭ no fim do ep (créditos ou últimos 40 s, onde a contagem aparece) = "Assistir agora": marca assistido e vai.
        // Antes disso só pula pro próximo, sem marcar (como sempre foi) — mas pausa na hora (pedido dele 18/10/2026:
        // "quando eu clicar em próx eps ele precisa pausar e avançar de eps"; o vídeo seguia tocando enquanto o link
        // do próximo carregava).
        nextBtn.setOnClickListener(v -> {
            if (player != null && marcas.naJanelaDaContagem(player.getCurrentPosition(), player.getDuration())) irProximo("⏭");
            else {
                if (player != null && castMode == CAST_NONE) {
                    player.pause();
                    android.util.Log.i("WatchMov", "⏭ no meio: pausou em " + player.getCurrentPosition() + " ms");
                }
                requestNext(false);
            }
        });
        nextBtn.setVisibility(hasNext ? View.VISIBLE : View.GONE);
        // Episódios (só série, pedido dele 06/11/2026): logo depois do ⏭. Na TV com o nome; no celular só o ícone (a
        // barra é estreita). A temporada que está tocando já é buscada aqui (TMDB), pra lista abrir sem esperar.
        episodiosBtn = view.findViewById(R.id.wm_episodios);
        final int[] tempEp = EpisodiosDados.temporadaEpisodio(resumeKey);
        serieEps = EpisodiosDados.serieDoApp(getIntent().getStringExtra(EXTRA_EPISODIOS));
        final boolean temEpisodios = serieEps != null && tempEp != null;
        episodiosBtn.setVisibility(temEpisodios ? View.VISIBLE : View.GONE);
        if (!tv) { episodiosBtn.setText(""); episodiosBtn.setCompoundDrawablePadding(0); }
        episodiosBtn.setOnClickListener(v -> abrirEpisodios());
        if (temEpisodios) {
            episodios = new EpisodiosPainel(this, root, tv, new EpisodiosPainel.Acoes() {
                @Override public boolean pedirTemporada(int temporada) { carregarTemporada(temporada); return true; }
                @Override public void tocar(int temporada, int episodio, boolean visto) { escolherEpisodio(temporada, episodio, visto); }
                @Override public void fechou(boolean escolheu) {
                    // TV: volta pros controles com o foco no botão (de onde veio), como o ⚙.
                    if (escolheu || !tvMode || view == null) return;
                    view.showController();
                    episodiosBtn.requestFocus();
                }
            });
            carregarTemporada(tempEp[0]);   // já busca a temporada que está tocando: o painel abre sem esperar
        }
        // Qualidade na barra, depois do ⏭ (pedido dele 17/10/2026: "Na barra de baixo precisa aparecer a qualidade
        // também, ex: 720p" e "clicando … as qualidades disponíveis … Só as que realmente tiver disponíveis").
        qualityBtn = view.findViewById(R.id.wm_quality);
        qualityBtn.setOnClickListener(v -> showQuality());

        // A barra de cima some JUNTO com o resto: o Media3 anima o alfa do exo_controls_background ao mostrar e
        // esconder os controles, e ela copia esse alfa a cada quadro (sem isso sumia seca no fim da animação).
        final View fundoCtrl = view.findViewById(androidx.media3.ui.R.id.exo_controls_background);
        final View topoCtrl = view.findViewById(R.id.wm_top_bar);
        if (fundoCtrl != null && topoCtrl != null) {
            view.getViewTreeObserver().addOnPreDrawListener(() -> {
                if (topoCtrl.getAlpha() != fundoCtrl.getAlpha()) topoCtrl.setAlpha(fundoCtrl.getAlpha());
                return true;
            });
        }
        // TV: os controles voltaram com o foco largado (no ← ou no vídeo) → foco no play, como ao abrir.
        if (tv) view.getViewTreeObserver().addOnPreDrawListener(() -> {
            if (view.isControllerFullyVisible() && focoLargado()) focarPlayTv();
            return true;
        });
        view.setControllerVisibilityListener((PlayerView.ControllerVisibilityListener) visibility -> {
            if (tv && visibility == View.VISIBLE && getCurrentFocus() == null) focarPlayTv();
            // Controles sumiram com a contagem ou o "Pular" na tela: o foco vai pra eles (o OK é deles e o destaque
            // mostra isso). Sem isso, o cartão que apareceu com os controles na tela ficava sem destaque.
            if (tv && visibility != View.VISIBLE && !painelAberto() && !episodiosAberto()) {
                if (proximoNaTela()) proximoAgoraBtn.requestFocus();
                else if (pularNaTela()) pularBtn.requestFocus();
            }
        });

        status = new TextView(this);
        status.setTextColor(Color.WHITE);
        status.setTextSize(15);
        status.setShadowLayer(6, 0, 0, Color.BLACK);
        status.setText("Carregando vídeo…");
        // Abaixo do play (antes ficava em cima dele: "Carregando vídeo…" aparecia atrás dos botões do meio).
        FrameLayout.LayoutParams statusLp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
        statusLp.topMargin = dp(120);
        root.addView(status, statusLp);
        montarPularEProximo(root);
        carregarMarcas(resumeKey);

        // Overlay de controle remoto (some por padrão; aparece ao espelhar).
        castOverlay = new FrameLayout(this);
        castOverlay.setBackgroundColor(Color.parseColor("#E6000000"));
        castOverlay.setClickable(true);
        castOverlay.setVisibility(View.GONE);
        LinearLayout castCol = new LinearLayout(this);
        castCol.setOrientation(LinearLayout.VERTICAL);
        castCol.setGravity(Gravity.CENTER_HORIZONTAL);   // vertical: distribuído por espaçadores (abaixo)
        castCol.setPadding(0, 96, 0, 72);
        castStatusTv = new TextView(this);
        castStatusTv.setTextColor(Color.WHITE); castStatusTv.setTextSize(18); castStatusTv.setGravity(Gravity.CENTER);
        castStatusTv.setMaxWidth((int) (getResources().getDisplayMetrics().widthPixels * 0.92));   // "<título> — Reproduzindo…" quebra linha em vez de cortar
        castTimeTv = new TextView(this);
        castTimeTv.setTextColor(Color.parseColor("#B0FFFFFF")); castTimeTv.setTextSize(14); castTimeTv.setGravity(Gravity.CENTER);
        castTimeTv.setPadding(0, 12, 0, 24);
        LinearLayout castRow = new LinearLayout(this);
        castRow.setOrientation(LinearLayout.HORIZONTAL); castRow.setGravity(Gravity.CENTER);
        // castMsg em cada toque: se a faixa do topo NÃO aparecer, o toque não chegou
        // ao botão (problema de UI); se aparecer e a TV não reagir, é o comando UPnP.
        Button rew60 = pill("−60s", v -> { castMsg("−60s…", 1500); remoteSeekBy(-60000); });
        Button rew10 = pill("−10s", v -> { castMsg("−10s…", 1500); remoteSeekBy(-10000); });
        castPlayBtn = pill(SYM_PAUSE, v -> { castMsg(dlnaPaused ? "Continuar…" : "Pausar…", 1500); remotePlayPause(); });
        Button ff10 = pill("+10s", v -> { castMsg("+10s…", 1500); remoteSeekBy(10000); });
        Button ff60 = pill("+60s", v -> { castMsg("+60s…", 1500); remoteSeekBy(60000); });
        for (Button b : new Button[]{ rew60, rew10, castPlayBtn, ff10, ff60 }) {
            b.setTextSize(24); b.setPadding(40, 30, 40, 30);  // botões maiores (pedido 07/09)
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.setMargins(10, 0, 10, 0); b.setLayoutParams(lp);
        }
        castRow.addView(rew60); castRow.addView(rew10); castRow.addView(castPlayBtn); castRow.addView(ff10); castRow.addView(ff60);
        // Rolável na horizontal pra caber todos os botões (não cortar o +60s).
        android.widget.HorizontalScrollView castRowScroll = new android.widget.HorizontalScrollView(this);
        castRowScroll.setHorizontalScrollBarEnabled(false);
        castRowScroll.addView(castRow);
        // Linha 2 (abaixo de voltar/pausar/avançar): QUALIDADE na TV + VOLUME da TV.
        // Qualidade: o proxy entrega UMA variante pro cast (a TV não faz ABR) — por
        // padrão a maior; aqui dá pra BAIXAR se a internet não sustentar e voltar pra Máx.
        // Volume: "−"/"+" = ±10 % direto na TV; "Volume" mostra/esconde a barra; soltar a
        // barra manda pra TV (RenderingControl no DLNA, CastSession no Chromecast).
        // Layout pedido: [Qualidade: 720p]   (afastado)   [−] [Volume] [+]
        castQualityBtn = pill("Qualidade: Máx", v -> showCastQuality());
        volDownBtn = pill("−", v -> remoteVolumeBy(-10));
        volBtn = pill("Volume", v -> toggleVolumeBar());
        volUpBtn = pill("+", v -> remoteVolumeBy(10));
        LinearLayout castRow2 = new LinearLayout(this);
        castRow2.setOrientation(LinearLayout.HORIZONTAL); castRow2.setGravity(Gravity.CENTER);
        // Margens SIMÉTRICAS (sem topMargin no botão): com gravity CENTER o LinearLayout
        // posiciona pelo centro + topMargin, e o botão saía pelo fundo da linha — o
        // HorizontalScrollView cortava "Qualidade / − Volume +" pela metade (print 07/09).
        // O afastamento da linha 1 fica no container (row2Lp.topMargin, abaixo).
        for (Button b : new Button[]{ castQualityBtn, volDownBtn, volBtn, volUpBtn }) {
            b.setTextSize(20); b.setPadding(36, 24, 36, 24);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.setMargins(10, 0, 10, 0); b.setLayoutParams(lp);
        }
        // −/+ colados no "Volume" (leem como um grupo) e mais largos pra acertar com o dedo.
        for (Button b : new Button[]{ volDownBtn, volUpBtn }) {
            b.setPadding(54, 24, 54, 24);
            ((LinearLayout.LayoutParams) b.getLayoutParams()).setMargins(5, 0, 5, 0);
        }
        View volGap = new View(this);   // afasta o grupo Qualidade do grupo Volume
        castRow2.addView(castQualityBtn);
        castRow2.addView(volGap, new LinearLayout.LayoutParams(56, 1));
        castRow2.addView(volDownBtn); castRow2.addView(volBtn); castRow2.addView(volUpBtn);
        // Rolável como a linha 1 (não cortar o "+" em tela estreita); fillViewport centraliza.
        android.widget.HorizontalScrollView castRow2Scroll = new android.widget.HorizontalScrollView(this);
        castRow2Scroll.setHorizontalScrollBarEnabled(false);
        castRow2Scroll.setFillViewport(true);
        castRow2Scroll.addView(castRow2);
        LinearLayout.LayoutParams row2Lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        row2Lp.topMargin = 26;   // afastamento da linha 1 (antes era margem nos botões e cortava)
        volSeek = new android.widget.SeekBar(this);
        volSeek.setMax(100);
        volSeek.setVisibility(View.GONE);
        volSeek.setOnSeekBarChangeListener(new android.widget.SeekBar.OnSeekBarChangeListener() {
            @Override public void onStartTrackingTouch(android.widget.SeekBar sb) { volSeeking = true; }
            @Override public void onStopTrackingTouch(android.widget.SeekBar sb) {
                volSeeking = false;
                // Soltou a barra → esse passa a ser o volume conhecido; um "+" logo depois soma daqui.
                volKnown = true; remoteVolTarget = sb.getProgress(); remoteVolAppliedAt = android.os.SystemClock.elapsedRealtime();
                remoteVolumeSet(sb.getProgress());
            }
            @Override public void onProgressChanged(android.widget.SeekBar sb, int p, boolean fromUser) { if (fromUser) castMsg(volumeLabel(p), 900); }
        });
        // Próximo episódio SEM derrubar a TV: NÃO fecha mais a Activity. Pede o link do
        // próximo ep ao JS (evento playerNext) e troca a mídia AQUI (loadNextInPlace) —
        // a sessão DLNA/Chromecast continua viva, então não tem o que "reconectar".
        nextCastBtn = pill("Próximo episódio " + SYM_NEXT, v -> requestNext(true));
        nextCastBtn.setVisibility(hasNext ? View.VISIBLE : View.GONE);

        // Marcar concluído SEM sair do espelhamento (mesmo efeito do ✓ do reprodutor).
        // Não mexe na posição do player local — só na marcação.
        castWatchedBtn = pill("✓ Marcar como concluído", v -> {
            userUnwatched = watched;            // desmarcou na mão → não auto-marcar de novo
            setWatched(!watched);
            castMsg(watched ? "Marcado como concluído" : "Desmarcado", 2500);
        });

        Button stopCast = pill("Parar espelhamento", v -> {
            castMsg("Parando espelhamento…", 2500);
            if (castMode == CAST_CC && castSessionManager != null) castSessionManager.endCurrentSession(true);
            else stopCasting(true);
        });
        // Barra de progresso arrastável (controla o remoto: DLNA/CC).
        castSeek = new android.widget.SeekBar(this);
        castSeek.setMax(1000);
        castSeek.setOnSeekBarChangeListener(new android.widget.SeekBar.OnSeekBarChangeListener() {
            @Override public void onStartTrackingTouch(android.widget.SeekBar sb) { castSeeking = true; }
            @Override public void onStopTrackingTouch(android.widget.SeekBar sb) { castSeeking = false; remoteSeekTo((long) sb.getProgress() * 1000); }
            @Override public void onProgressChanged(android.widget.SeekBar sb, int p, boolean fromUser) {}
        });
        LinearLayout.LayoutParams seekLp = new LinearLayout.LayoutParams((int) (getResources().getDisplayMetrics().widthPixels * 0.7), ViewGroup.LayoutParams.WRAP_CONTENT);
        // Botões centralizados (fillViewport evita o scroll "colar" o conteúdo à
        // esquerda) e "Parar espelhamento" mais abaixo, separado dos controles.
        castRowScroll.setFillViewport(true);
        // Linha 3 (pedido 07/09/2026): "✓ Marcar como concluído" e "Próximo episódio ►|" LADO A
        // LADO, centralizados; sem próximo (filme/último ep) o botão some e o concluído fica só.
        // Rolável como as outras linhas pra não cortar em tela estreita.
        LinearLayout castRow3 = new LinearLayout(this);
        castRow3.setOrientation(LinearLayout.HORIZONTAL); castRow3.setGravity(Gravity.CENTER);
        for (Button b : new Button[]{ castWatchedBtn, nextCastBtn }) {
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.setMargins(10, 0, 10, 0); b.setLayoutParams(lp);
        }
        castRow3.addView(castWatchedBtn); castRow3.addView(nextCastBtn);
        android.widget.HorizontalScrollView castRow3Scroll = new android.widget.HorizontalScrollView(this);
        castRow3Scroll.setHorizontalScrollBarEnabled(false);
        castRow3Scroll.setFillViewport(true);
        castRow3Scroll.addView(castRow3);
        LinearLayout.LayoutParams row3Lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        row3Lp.topMargin = 32;
        LinearLayout.LayoutParams stopLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        stopLp.gravity = Gravity.CENTER_HORIZONTAL; stopLp.topMargin = 40;
        stopCast.setLayoutParams(stopLp);
        castCol.addView(castStatusTv); castCol.addView(castTimeTv); castCol.addView(castSeek, seekLp);
        // Contorno em todos os botões do overlay (pedido 07/09/2026).
        for (Button b : new Button[]{ rew60, rew10, castPlayBtn, ff10, ff60, castQualityBtn, volDownBtn, volBtn, volUpBtn, nextCastBtn, castWatchedBtn, stopCast }) {
            b.setBackground(pillBg(true));
        }
        // Ordem pedida: avançar/pausar → qualidade + volume (barra abaixo) → concluído +
        // próximo episódio (mesma linha) → parar espelhamento. Layout 07/09/2026: título e
        // barra no ALTO, controles no meio, concluído/parar EMBAIXO — os dois espaçadores
        // com peso repartem a altura que sobra; em tela baixa vira rolagem (ScrollView).
        LinearLayout.LayoutParams volLp = new LinearLayout.LayoutParams((int) (getResources().getDisplayMetrics().widthPixels * 0.6), ViewGroup.LayoutParams.WRAP_CONTENT);
        volLp.topMargin = 14;
        castCol.addView(new View(this), new LinearLayout.LayoutParams(1, 0, 1f));
        castCol.addView(castRowScroll); castCol.addView(castRow2Scroll, row2Lp); castCol.addView(volSeek, volLp);
        castCol.addView(new View(this), new LinearLayout.LayoutParams(1, 0, 1f));
        castCol.addView(castRow3Scroll, row3Lp); castCol.addView(stopCast);
        android.widget.ScrollView castScroll = new android.widget.ScrollView(this);
        castScroll.setFillViewport(true);
        castScroll.setVerticalScrollBarEnabled(false);
        castScroll.addView(castCol, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        castOverlay.addView(castScroll, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(castOverlay, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // Avisos do espelhamento (procurando TVs, enviando, proxy, erros) numa faixa
        // FIXA NO TOPO — antes eram Toasts, que tapavam o vídeo e sumiam rápido.
        // Fica acima do "Reproduzindo na TV" e funciona mesmo com o overlay escondido.
        castMsgTv = new TextView(this);
        castMsgTv.setTextColor(Color.WHITE);
        castMsgTv.setTextSize(13);
        castMsgTv.setGravity(Gravity.CENTER);
        castMsgTv.setPadding(24, 14, 24, 14);
        castMsgTv.setBackgroundColor(Color.parseColor("#CC000000"));
        castMsgTv.setVisibility(View.GONE);
        FrameLayout.LayoutParams msgLp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP);
        msgLp.topMargin = 90;   // abaixo da barra superior (Voltar/Servidor/…)
        root.addView(castMsgTv, msgLp);

        setContentView(root);
        updateSourceUi();
        updateWatchedUi();

        // Inicializa o Cast cedo: registra o provider do Google Cast no MediaRouter
        // ainda no onCreate, senão selecionar a rota conecta no MediaRouter mas NÃO
        // cria a CastSession (fica preso em "conectando" sem onSessionStarted).
        // Registra o listener já aqui p/ o botão refletir o estado desde o início.
        try {
            com.google.android.gms.cast.framework.CastContext cc = com.google.android.gms.cast.framework.CastContext.getSharedInstance(this);
            registerCastListener(cc);
            com.google.android.gms.cast.framework.CastSession cur = cc.getSessionManager().getCurrentCastSession();
            if (cur != null && cur.isConnected()) { castConnected = true; updateCastButton(true); }
        } catch (Exception ignored) {}

        // DataSource baseado em OkHttp (como o Web Video Cast): o OkHttp descomprime
        // gzip transparente. Vários players BR (SuperFlix/EmbedPlay) servem o m3u8 como
        // text/plain GZIP e o DefaultHttpDataSource do ExoPlayer NÃO descomprime o
        // manifest → o parser recebe bytes gzip e falha "Input does not start with
        // #EXTM3U" (ERROR_CODE_PARSING_MANIFEST_MALFORMED). OkHttp resolve isso.
        final String defUa = ProxyServer.userAgent();   // UA real do WebView (o proxy reenvia o mesmo)
        // Timeouts: via proxy o tempo até o 1º byte inclui o CDN da fonte; com os 10 s
        // padrão do OkHttp uma fonte lenta virava ERROR_CODE_IO_NETWORK_CONNECTION_FAILED
        // (SocketTimeoutException, caso 10/09/2026) e recarga, em vez de buffering. A
        // leitura fica ACIMA dos 30 s do upstream do proxy: quem desiste é o proxy, com
        // 504 dizendo a causa, e o player refaz o pedaço (PatientLoadErrorPolicy).
        okhttp3.OkHttpClient okClient = new okhttp3.OkHttpClient.Builder()
            .dns(AppDns.get())   // DoH → sistema (o player fala com o proxy local, mas vale pra qualquer URL direta)
            .followRedirects(true).followSslRedirects(true)
            .connectTimeout(20, java.util.concurrent.TimeUnit.SECONDS)
            .readTimeout(35, java.util.concurrent.TimeUnit.SECONDS)
            .build();
        OkHttpDataSource.Factory http = new OkHttpDataSource.Factory(okClient)
            .setUserAgent(ua != null ? ua : defUa);
        httpFactory = http;
        applyRefererHeaders(referer);

        // Buffer maior p/ o HLS via proxy (cada segmento é um round-trip extra):
        // acumula mais antes de tocar e, sobretudo, ~15s após rebuffer → menos
        // travadas/paradas pra carregar. prioritizeTime = garante os 50 s mínimos.
        // TETO DE MEMÓRIA (24/09/2026): o buffer mora no heap Java (256 MB neste aparelho) e sem teto ia a
        // 180 s / ~140 MB no 1080p — com o motor /abyss/ e o download junto o processo passava de 500 MB,
        // o sistema paginava e o vídeo engasgava. 48 MiB ≈ 80 s de 1080p; acima dos 50 s mínimos para no teto.
        // Começa com 10 s prontos (eram 5): o motor /abyss/ entrega os 1ºs pedaços juntos (pump paralelo) e o
        // filme abre pré-carregado em vez de engasgar logo no início (pedido dele, 25/09/2026).
        // TV (W4, 26/09/2026): box de 1 GB e Fire TV Stick de ~900 MB → metade: 30–60 s e teto de 24 MiB (≈ 40 s de
        // 1080p). Na box o sistema matava processos com ele assistindo ("Low on memory", ZRAM trocando = engasgo).
        final boolean tvBuf = TvMode.isTv(this);
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
            .setBufferDurationsMs(tvBuf ? 30000 : 50000, tvBuf ? 60000 : 120000, 10000, 15000)
            .setTargetBufferBytes((tvBuf ? 24 : 48) * 1024 * 1024)
            .setPrioritizeTimeOverSizeThresholds(true)
            .build();

        trackSelector = new DefaultTrackSelector(this);
        // ARQUIVO local (content:// do MP4 exportado, file://): o OkHttp não sabe abrir
        // esses esquemas e o player morria em ERROR_CODE_FAILED_RUNTIME_CHECK; o
        // DefaultDataSource resolve content/file/asset além de http.
        // Offline (cache Media3): CacheDataSource, sem rede. Online: OkHttp (descomprime
        // o gzip do m3u8).
        boolean arquivoLocal = currentUrl != null && !isNetUrl(currentUrl);
        // Fonte lenta: 6 tentativas por pedaço em erro de rede (padrão 3); erro HTTP
        // (link morto) mantém 3 — ver PatientLoadErrorPolicy.
        PatientLoadErrorPolicy retries = new PatientLoadErrorPolicy();
        androidx.media3.exoplayer.source.MediaSource.Factory msFactory = (arquivoLocal
            ? new DefaultMediaSourceFactory(new androidx.media3.datasource.DefaultDataSource.Factory(this))
            : offline
                ? new DefaultMediaSourceFactory(DownloadUtil.getPlaybackCacheFactory(this))
                : new DefaultMediaSourceFactory(http))
            .setLoadErrorHandlingPolicy(retries);
        // HLS com várias qualidades começa na MAIOR (07/11/2026, pedido dele: "Re: Zero tem 720p mas abre 360p"): sem isso o
        // player chutava a internet pela tabela do país e começava no 360p, só subindo depois. Com o chute alto ele abre na
        // maior faixa e, se a internet não sustentar, desce sozinho (o "Auto" continua adaptativo).
        androidx.media3.exoplayer.upstream.DefaultBandwidthMeter banda =
            new androidx.media3.exoplayer.upstream.DefaultBandwidthMeter.Builder(this)
                .setInitialBitrateEstimate(BITRATE_INICIAL_BPS)
                .build();
        player = new ExoPlayer.Builder(this)
            .setMediaSourceFactory(msFactory)
            .setLoadControl(loadControl)
            .setTrackSelector(trackSelector)
            .setBandwidthMeter(banda)
            .setSeekBackIncrementMs(10000)
            .setSeekForwardIncrementMs(10000)
            .build();
        String audioPreferido = getSharedPreferences(AUDIO_PREFS, MODE_PRIVATE).getString("idioma", null);
        if (audioPreferido != null) player.setTrackSelectionParameters(player.getTrackSelectionParameters()
            .buildUpon().setPreferredAudioLanguage(audioPreferido).build());
        view.setPlayer(player);

        player.addListener(new androidx.media3.common.Player.Listener() {
            @Override public void onVideoSizeChanged(VideoSize size) {
                if (size.height > 0) {
                    int largura = QualidadeDaImagem.larguraExibida(size.width, size.pixelWidthHeightRatio);
                    String q = QualidadeDaImagem.rotulo(largura, size.height);   // 1920×804 = "1080p" (classe, não a altura)
                    qualityBtn.setText(q);
                    localVideoH = size.height;   // MP4 no cast: é a altura do arquivo (não tem variantes)
                    localVideoW = largura;
                    NativePlayerPlugin.reportQuality(currentUrl, q);
                }
            }
            @Override public void onIsPlayingChanged(boolean isPlaying) { refreshMediaNotification(); }
            @Override public void onPositionDiscontinuity(androidx.media3.common.Player.PositionInfo oldPos,
                                                          androidx.media3.common.Player.PositionInfo newPos, int reason) {
                if (reason == androidx.media3.common.Player.DISCONTINUITY_REASON_SEEK) seekAtMs = System.currentTimeMillis();
            }
            // Aparelho sem decodificador pro vídeo (26/09/2026: box sem AV1 — a Fonte 1 em 1080p tocava só o som,
            // tela preta). O ExoPlayer não escolhe a faixa de vídeo e segue com o áudio, sem erro nenhum.
            // Espelhando, quem mostra a imagem é a TV — não mexe.
            @Override public void onTracksChanged(Tracks tracks) {
                ajustarLegendaPadrao(tracks);
                if (semImagem || activeCastMode != CAST_NONE) return;
                if (!tracks.containsType(C.TRACK_TYPE_VIDEO) || tracks.isTypeSupported(C.TRACK_TYPE_VIDEO, true)) return;
                semImagem = true;
                tratarSemImagem(tracks);
            }
            @Override public void onPlayerError(PlaybackException error) {
                // Detalha o motivo (código + causa: ex. "Response code: 403", codec, etc.)
                // pra diagnosticar o SuperFlix — o Weslley manda esse texto.
                String cause = error.getCause() != null ? (" — " + error.getCause().getClass().getSimpleName()
                    + (error.getCause().getMessage() != null ? ": " + error.getCause().getMessage() : "")) : "";
                // O erro técnico só aparece quando nada mais vai ser tentado (último ramo abaixo); tentando outro link
                // ou pegando um novo, a tela mostra o "Aguarde…" com o círculo (pedido dele 17/10/2026).
                final String msg = "Erro: " + error.getErrorCodeName() + " (" + error.errorCode + ")" + cause;
                // Registra o motivo REAL no banco (aba "Bugs") — cause já tem classe+msg.
                String causeTxt = error.getCause() != null
                    ? error.getCause().getClass().getSimpleName()
                      + (error.getCause().getMessage() != null ? ": " + error.getCause().getMessage() : "")
                    : null;
                int httpCode = (error.getCause() instanceof androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException)
                    ? ((androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException) error.getCause()).responseCode : 0;
                // Anexa o diagnóstico do proxy (o que o upstream REALMENTE devolveu) —
                // pra achar a causa do SuperFlix no device via wm_playback_errors.
                String causeFull = (causeTxt == null ? "" : causeTxt) + " || proxy{" + ProxyServer.lastDiag + "}";
                NativePlayerPlugin.reportError(currentUrl, error.errorCode, httpCode, error.getErrorCodeName(),
                    causeFull, mMime, mReferer, mTitle);
                // AUTO-AVANÇA: o link falhou (inclui muro 451, googlevideo 403, 500, etc.)
                // → tenta sozinho o PRÓXIMO link ainda não tentado. NÃO vai pro Servidor
                // automaticamente. Se acabarem os links, fica no player com aviso (o user
                // decide: ▣ Servidor ou Links). errorHandled evita tratar o mesmo link 2x.
                if (errorHandled) return;
                errorHandled = true;
                // Onde parou: o próximo link é o MESMO vídeo (outra opção/qualidade) → continua daqui, não do 0.
                final long posAtError = Math.max(0, player.getCurrentPosition());
                final long agora = System.currentTimeMillis();
                final int total = urls != null ? urls.length : 0;
                final int failedIdx = linkIndex();   // 0-based do link que falhou
                if (currentUrl != null) triedUrls.add(currentUrl);
                String nextUrl = null, nextMime = null; int nextIdx = -1;
                if (urls != null) {
                    // Segue a sequência PRA FRENTE a partir do link que falhou: escolheu o
                    // 6 e falhou → tenta 7, 8, 9… NÃO volta pro 1 (se o user quisesse o 1
                    // teria escolhido o 1). Acabou a lista → para. Se o link atual não está
                    // em urls[] (failedIdx<0), começa do início.
                    for (int i = Math.max(failedIdx + 1, 0); i < urls.length; i++) {
                        if (urls[i] != null && !triedUrls.contains(urls[i]) && !isTrackOnly(urls[i]) && !LinkExpiry.isExpired(urls[i], agora)) {
                            nextUrl = urls[i]; nextIdx = i;
                            nextMime = (mimes != null && i < mimes.length) ? mimes[i] : null;
                            break;
                        }
                    }
                }
                String falhou = "Link " + (failedIdx >= 0 ? (failedIdx + 1) : "?") + "/" + total + " falhou";
                if (nextUrl != null) {
                    status.setText(falhou + " — tentando " + (nextIdx + 1) + "/" + total + "…");
                    android.util.Log.i("WatchMov", "outro link: " + falhou + " (http " + httpCode + ") → " + (nextIdx + 1) + "/" + total);
                    mostrarAguarde("Aguarde, tentando o link " + (nextIdx + 1) + " de " + total + "…");
                    final String nu = nextUrl, nm = nextMime;
                    progressHandler.postDelayed(() -> playUrl(nu, nm, posAtError), 700);
                } else if (!offline && LinkExpiry.shouldRecapture(httpCode, LinkExpiry.isExpired(currentUrl, agora), everReady)) {
                    // Link venceu ou caiu no meio do filme e não sobrou outro: o app pega um link NOVO pelo
                    // resolvedor e reabre nesta posição (finishWithResult salva) — antes parava aqui (24/09/2026).
                    android.util.Log.i("WatchMov", "link novo: " + falhou + " (http " + httpCode + ", tocou=" + everReady + ") em " + posAtError + " ms");
                    status.setText(falhou + " — pegando um link novo…");
                    mostrarAguarde("Aguarde, pegando um link novo…");
                    progressHandler.postDelayed(() -> finishWithResult(false, false, true), 900);
                } else {
                    esconderAguarde();
                    status.setText(falhou + ". Nenhum link tocou — troque de servidor (barra de baixo) ou de link (⚙ › Links).");
                    status.setVisibility(View.VISIBLE);
                    android.widget.Toast.makeText(PlayerActivity.this, msg, android.widget.Toast.LENGTH_LONG).show();
                }
            }
            @Override public void onPlaybackStateChanged(int state) {
                refreshMediaNotification();
                noteStall(state);
                if (state == androidx.media3.common.Player.STATE_READY) esconderAguarde();   // o link novo/seguinte tocou
                if (semImagem) return;   // o aviso de "sem imagem" fica na tela
                if (state == androidx.media3.common.Player.STATE_READY || state == androidx.media3.common.Player.STATE_ENDED) status.setVisibility(View.GONE);
                else if (state == androidx.media3.common.Player.STATE_BUFFERING && !aguardeNaTela()) {
                    int i = linkIndex(), n = urls != null ? urls.length : 0;
                    status.setText(n > 1 && i >= 0 ? "Carregando vídeo… (link " + (i + 1) + "/" + n + ")" : "Carregando vídeo…");
                    status.setVisibility(View.VISIBLE);
                }
            }
        });

        // Abrindo já espelhando: NÃO inicia o vídeo local — os dois puxariam o MESMO
        // HLS pelo MESMO proxy e a TV perdia banda/conexão logo após a troca. Vale pra
        // QUALQUER sessão viva, não só a que veio do "Próximo": abrir um episódio
        // diferente do espelhado deixava celular e TV tocando em paralelo.
        // DLNA sem controller é sessão fantasma (não dá pra mandar mídia) → local toca.
        castSilentStart = activeCastMode != CAST_NONE
            && (activeCastMode != CAST_DLNA || activeDlnaCtrl != null);
        playUrl(currentUrl, mMime, resolvedStart);

        // Veio do "Próximo episódio" com a TV conectada: reenvia a NOVA mídia pro mesmo
        // dispositivo (sem desconectar) e segue espelhando.
        if (castFollowNext || activeCastMode != CAST_NONE) {
            NativePlayerPlugin.reportError(currentUrl, 0, 0, "PLAYER_ABERTO_CAST",
                "[recast] abriu: follow=" + castFollowNext + " activeCastMode=" + activeCastMode
                + " ctrl=" + (activeDlnaCtrl != null) + " key=" + resumeKey + " activeKey=" + activeCastKey
                + " relink=" + (castRelinkKey != null),
                mMime, mReferer, mTitle);
        }
        // Link novo pedido pelo travamento no meio do espelhamento (midFilmTick): reabriu no MESMO título em até
        // 5 min → manda o link novo pra TV na posição salva. Fora disso a marca é velha e só é descartada.
        final boolean relink = castRelinkKey != null && castRelinkKey.equals(resumeKey)
            && android.os.SystemClock.elapsedRealtime() - castRelinkAt < CastStall.RELINK_VALID_MS;
        castRelinkKey = null;
        if (relink) {
            if (activeCastMode == CAST_DLNA && activeDlnaCtrl != null) {
                NativePlayerPlugin.reportError(currentUrl, 0, 0, "CAST_LINK_NOVO",
                    "[meio] link novo → TV em " + resolvedStart + "ms", mMime, mReferer, mTitle);
                recastStopFirst = true;
                recastStatusMsg = "Retomando na TV com o link novo…";
                recastCurrent(resolvedStart);
            } else {
                NativePlayerPlugin.reportError(currentUrl, 0, 0, "CAST_LINK_NOVO_SEM_SESSAO",
                    "[meio] link novo chegou, mas a sessão da TV se perdeu (activeCastMode=" + activeCastMode + ")",
                    mMime, mReferer, mTitle);
            }
        }
        else if (castFollowNext) {
            castFollowNext = false;
            if (activeCastMode != CAST_NONE) {
                recastCurrent();
            } else {
                // Diagnóstico: veio do "Próximo" mas o estado do cast se perdeu no
                // caminho (é o que faz o usuário ter de reconectar) → registra pra ler.
                NativePlayerPlugin.reportError(currentUrl, 0, 0, "RECAST_SEM_SESSAO",
                    "[recast] castFollowNext=true mas activeCastMode=NONE (estado do cast perdido ao trocar de episódio)",
                    mMime, mReferer, mTitle);
            }
        }
        // Retoma o espelhamento se voltamos pro MESMO título e há cast ativo (o vídeo
        // segue na TV): reabre o overlay/controles sem re-castar (pausa o local de novo).
        else if (activeCastMode != CAST_NONE && resumeKey != null && resumeKey.equals(activeCastKey)) {
            if (activeCastMode == CAST_DLNA && activeDlnaCtrl != null) {
                // A fonte que a TV puxa pode ter morrido ao reabrir: o link ABYS é da página oculta, e a volta ao
                // player resolve de novo e encerra a sessão antiga (18:59 de 25/09/2026: "abyss: sessão encerrada",
                // a TV tocou o que tinha no buffer e parou) → manda o link novo já.
                final boolean fonteMorta = activeCastUrl != null && !activeCastUrl.equals(currentUrl) && !ProxyServer.abyssAlive(activeCastUrl);
                startCasting(CAST_DLNA, activeDlnaCtrl);
                if (fonteMorta) {
                    NativePlayerPlugin.reportError(currentUrl, 0, 0, "CAST_FONTE_TROCADA",
                        "[reaberto] a fonte da TV fechou (" + activeCastUrl + ") → link novo em " + resolvedStart + "ms", mMime, mReferer, mTitle);
                    recastStopFirst = true;
                    recastStatusMsg = "Retomando na TV com o link novo…";
                    recastCurrent(resolvedStart);
                } else {
                    // Vigia também aqui (antes só no 1º envio e no recast): TV que já parou ou trava depois é vista.
                    armCastWatchdog("reaberto", resolvedStart);
                    castStall.expect(castSentAtMs, resolvedStart, false);
                }
            } else if (activeCastMode == CAST_CC) {
                try {
                    com.google.android.gms.cast.framework.CastSession cs = com.google.android.gms.cast.framework.CastContext.getSharedInstance(this).getSessionManager().getCurrentCastSession();
                    if (cs != null && cs.isConnected()) startCasting(CAST_CC, null);
                } catch (Exception ignored) {}
            }
        }
        // Episódio DIFERENTE do que está na TV (abriu o próximo pela lista, sem passar
        // pelo "Próximo episódio"): antes isto não caía em ramo NENHUM — a TV continuava
        // no episódio velho, o celular tocava o novo em paralelo e `activeCastKey` ficava
        // mentindo pro app inteiro (castStatus/getCastNow → tag "Espelhado" e o "Marcar
        // como concluído" do overlay falavam do ep errado). Agora reaponta a sessão.
        else if (activeCastMode != CAST_NONE && resumeKey != null) {
            // Pedido 07/09/2026: espelhando o ep 2 e abriu o ep 3 pela lista → PERGUNTA antes
            // de trocar a TV. "Sim" = troca (o que já fazia); "Não" = toca só no celular e a
            // TV segue no que estava. (O "Próximo episódio" continua trocando direto.)
            askSwitchCast(resolvedStart);
        }

        // Notificação de mídia (barra + tela bloqueada): ⏯ e, em série, ⏭ — controla o
        // local OU a TV com o celular bloqueado/em outro app. Vive enquanto o player vive.
        MediaNotificationService.setController(this);
        ensureNotifPermission();
        refreshMediaNotification();
        ResolverPlugin.levarMotorPara(this);   // motor ABYS (página oculta) vivo com o player na frente
    }

    // ── Abriu OUTRO episódio com a TV espelhando: pergunta antes de trocar ──────────
    private void askSwitchCast(final long startMs) {
        String alvo = "este vídeo";
        try {
            String[] p = resumeKey.split(":");   // tmdbId:type:season:ep
            int ep = p.length >= 4 ? Integer.parseInt(p[3]) : 0;
            if ("tv".equals(p[1]) && ep > 0) alvo = "o episódio " + ep;
        } catch (Exception ignored) {}
        android.app.AlertDialog dlg = new android.app.AlertDialog.Builder(this)
            .setMessage("Deseja espelhar " + alvo + " agora?")
            .setPositiveButton("Sim", (d, w) -> takeOverCast(startMs))
            .setNegativeButton("Não", (d, w) -> playLocalOnly())
            .setOnCancelListener(d -> playLocalOnly())
            .create();
        dlg.setOnShowListener(d -> centerDialogButtons(dlg));   // Sim/Não no centro (pedido 07/09/2026)
        dlg.show();
    }

    // Centraliza os botões de um AlertDialog. No tema desta Activity (Theme.Black, diálogo
    // clássico) os botões ficam encostados à esquerda; a barra é um LinearLayout horizontal
    // (button1/button3/button2 + espaçadores) — zera os pesos, esconde os espaçadores e
    // centraliza. Funciona também com a barra Material (ButtonBarLayout é LinearLayout).
    private static void centerDialogButtons(android.app.AlertDialog dlg) {
        try {
            Button pos = dlg.getButton(android.content.DialogInterface.BUTTON_POSITIVE);
            if (pos == null || !(pos.getParent() instanceof LinearLayout)) return;
            LinearLayout bar = (LinearLayout) pos.getParent();
            for (int i = 0; i < bar.getChildCount(); i++) {
                View c = bar.getChildAt(i);
                if (c instanceof Button) {
                    if (c.getVisibility() != View.VISIBLE) continue;
                    LinearLayout.LayoutParams lp = (LinearLayout.LayoutParams) c.getLayoutParams();
                    lp.width = ViewGroup.LayoutParams.WRAP_CONTENT; lp.weight = 0f; lp.gravity = Gravity.CENTER;
                    lp.leftMargin = 12; lp.rightMargin = 12;
                    ((Button) c).setMinWidth(220);
                    c.setLayoutParams(lp);
                } else {
                    c.setVisibility(View.GONE);   // espaçadores (leftSpacer/rightSpacer/Space)
                }
            }
            bar.setGravity(Gravity.CENTER);
        } catch (Exception ignored) {}
    }

    // "Sim": esta tela assume a sessão e manda a NOVA mídia pra TV (comportamento anterior).
    private void takeOverCast(long startMs) {
        boolean assumiu = false;
        if (activeCastMode == CAST_DLNA && activeDlnaCtrl != null) {
            startCasting(CAST_DLNA, activeDlnaCtrl);   // regrava activeCastKey = resumeKey
            recastCurrent(startMs);                    // …e manda a NOVA mídia pra TV
            assumiu = true;
        } else if (activeCastMode == CAST_CC) {
            try {
                com.google.android.gms.cast.framework.CastSession cs = com.google.android.gms.cast.framework.CastContext.getSharedInstance(this).getSessionManager().getCurrentCastSession();
                if (cs != null && cs.isConnected()) {
                    startCasting(CAST_CC, null);
                    recastCurrent(startMs);
                    assumiu = true;
                }
            } catch (Exception ignored) {}
        }
        if (!assumiu) {
            // Sessão fantasma (Chromecast já desconectado): sem isto a tela ficaria
            // muda e parada, porque o local foi silenciado lá em cima.
            activeCastMode = CAST_NONE; activeCastKey = null; activeCastTitle = null;
            CastSessionStore.clear(this);
            playLocalOnly();
            localOnly = false;   // não há mais sessão pra preservar
        }
    }

    // "Não": toca só no celular. A sessão da TV (activeCast*) fica intacta e esta tela não
    // a toca — nem no "Próximo", nem no minuto final (ver localOnly).
    private void playLocalOnly() {
        localOnly = true;
        castSilentStart = false;
        if (player != null) { player.setVolume(1f); player.setPlayWhenReady(true); }
    }

    // Toggle do botão "assistido": marca (e pula) ou desmarca. As 3 formas de marcar convergem aqui/no tick: botão,
    // assistir até faltar 1 min, ou o checkbox do overlay (via JS). Pulo (18/10/2026, escolha dele "2"): com próximo
    // episódio tocando aqui vai pro ponto do popup (créditos ou faltando 40 s) e o popup de 10 s abre na hora, com os
    // créditos seguindo — no zero pausa e passa (irProximo). Sem próximo/espelhando: faltando 1 min, como antes.
    private void toggleWatched() {
        if (!watched) {
            setWatched(true);
            if (player != null) {
                boolean comPopup = hasNext && castMode == CAST_NONE && !awaitingNext;
                long alvo = marcas.pontoDoAssistido(player.getCurrentPosition(), player.getDuration(), comPopup);
                android.util.Log.i("WatchMov", "assistido: pulo pra " + alvo + " ms" + (comPopup ? " (popup)" : ""));
                if (alvo >= 0) player.seekTo(alvo);
                if (comPopup) {
                    // A contagem só anda tocando: na TV ele pausa (OK) pra chegar no botão, então volta a tocar aqui.
                    player.play();
                    contagem.rearmar();
                    // Na TV o foco vai pro "Assistir agora" na hora (mostrarProximo só foca com os controles saindo). O
                    // buffering do pulo traz os controles de volta por uns segundos; o popup fica acima da barra.
                    view.hideController();
                    atualizarMarcas();
                }
            }
        } else {
            userUnwatched = true; // desmarcou de propósito → não deixa o tick re-marcar
            setWatched(false);
        }
    }

    private void setWatched(boolean w) {
        if (watched == w) return;
        watched = w;
        if (resumeKey != null) vistosNaSessao.put(resumeKey, w);
        android.util.Log.i("WatchMov", "assistido: " + w + " (" + resumeKey + ")");
        if (watchedBtn != null) watchedBtn.setColorFilter(w ? Color.parseColor("#4ADE80") : Color.WHITE);
        updateWatchedUi();
        NativePlayerPlugin.reportWatched(w, resumeKey);   // sempre com a chave do ep ATUAL
    }

    private void updateWatchedUi() {
        // Pedido dele 17/10/2026: "Quando não tiver assistido vai aparecer 'Não assistido' sem o check"; assistido = ✓ verde.
        if (assistidoTv != null) {
            assistidoTv.setText(watched ? "✓ Assistido" : "Não assistido");
            assistidoTv.setTextColor(watched ? Color.parseColor("#4ADE80") : Color.parseColor("#B3FFFFFF"));
        }
        if (castWatchedBtn == null) return;
        castWatchedBtn.setText(watched ? "✓ Concluído" : "✓ Marcar como concluído");
        castWatchedBtn.setTextColor(watched ? Color.parseColor("#4ADE80") : Color.WHITE);
    }

    // De onde o vídeo vem AGORA (barra de baixo) e se o episódio está baixado (topo).
    private void updateSourceUi() {
        if (fonteTv != null) {
            // Do aparelho = cache offline, ou ep baixado aberto sem servidor (MP4 da aba Downloads).
            boolean semFonte = fonteRotulo == null || fonteRotulo.isEmpty();
            boolean doAparelho = offline || (downloaded && semFonte);
            fonteTv.setText(doAparelho ? "Baixado no aparelho" : fonteRotulo);
            fonteTv.setTextColor(doAparelho ? Color.parseColor("#4ADE80") : Color.parseColor("#E6FFFFFF"));
            fonteTv.setVisibility(doAparelho || !semFonte ? View.VISIBLE : View.GONE);
        }
        if (sourceTv != null) {
            // "downloaded" cobre o MP4 local, que roda com offline=false (não passa pelo
            // proxy) mas é tão baixado quanto o cache.
            boolean doAparelho = offline || downloaded;
            sourceTv.setText(doAparelho ? "Baixado" : "Servidor");
            sourceTv.setTextColor(doAparelho ? Color.parseColor("#4ADE80") : Color.parseColor("#B0FFFFFF"));
        }
        if (dlBtn != null) {
            dlBtn.setText(downloaded ? "⤓ Baixado" : "⤓");
            dlBtn.setTextColor(downloaded ? Color.parseColor("#4ADE80") : Color.parseColor("#66FFFFFF"));
        }
    }

    private void saveResume() {
        if (resumeKey == null || resumePrefs == null) return;
        long pos = curPosMs();
        if (pos > 3000) resumePrefs.edit().putLong(resumeKey, pos).apply();
    }

    // Posição/duração do que o usuário está VENDO: a TV quando espelhando (o player local
    // fica pausado/mudo onde o cast começou), senão o player local. É o que vale pra salvar
    // o "continuar de onde parou", reportar progresso ao app e marcar assistido automático.
    private long curPosMs() {
        if (castMode != CAST_NONE && lastRemotePosMs > 0) return lastRemotePosMs;
        return player != null ? Math.max(0, player.getCurrentPosition()) : 0;
    }

    private long curDurMs() {
        if (castMode != CAST_NONE) return castDurMs();
        return player != null && player.getDuration() > 0 ? player.getDuration() : 0;
    }

    // Duração do que está espelhado. A TV (DLNA) às vezes devolve TrackDuration ERRADO —
    // "Dia D" 05/09: overlay em "2:23:47 / 1:03:51", barra estourada e o "assistido"
    // automático (falta 1 min pro fim) disparando com 1h de filme. O player local carregou
    // o MESMO stream (pausado/mudo onde o cast começou) e a duração dele vem do manifesto →
    // no DLNA ela manda; a da TV só entra quando o local não sabe (não abriu). Chromecast
    // continua com o RemoteMediaClient (confiável). Se esta tela abriu OUTRO título com a
    // sessão viva (activeCastKey ≠ resumeKey), o local não fala da mídia da TV → só TV.
    // E nunca menor que a posição. Espelhando ABYS o local fica parado (CastLocal): vale a duração que ele já sabia.
    private long castDurMs() {
        boolean mesmaMidia = activeCastKey == null || activeCastKey.equals(resumeKey);
        long local = mesmaMidia && player != null && player.getDuration() > 0 ? player.getDuration() : 0;
        long guardada = resumeKey != null && resumeKey.equals(activeCastDurKey) ? activeCastDurMs : 0;
        return CastLocal.duracao(castMode == CAST_DLNA, local, mesmaMidia ? guardada : 0, lastRemoteDurMs, lastRemotePosMs);
    }

    // ABYS (25/09/2026): qualidade que terminou de medir com o player já aberto (a 1ª pronta abriu o filme).
    // Entra no fim da lista (menu "Qualidade") e, se for MAIOR que a que está tocando, troca sozinho na mesma
    // posição — decisão dele ("1"). Só do mesmo motor (/abyss/<sid>/) e fora do espelhamento (a TV recarregaria).
    public void offerQuality(String url, String mime, String quality) {
        if (url == null || urls == null || currentUrl == null || !LiveQuality.sameEngine(currentUrl, url)) return;
        for (String u : urls) if (url.equals(u)) return;
        int n = urls.length;
        String[] nu = java.util.Arrays.copyOf(urls, n + 1); nu[n] = url;
        String[] nm = java.util.Arrays.copyOf(mimes != null ? mimes : new String[n], n + 1); nm[n] = mime;
        String[] nq = java.util.Arrays.copyOf(qualities != null ? qualities : new String[n], n + 1); nq[n] = quality;
        int cur = linkIndex();
        String curLabel = cur >= 0 && cur < nq.length && nq[cur] != null && !nq[cur].isEmpty() ? nq[cur] : qualityFromUrl(currentUrl);
        urls = nu; mimes = nm; qualities = nq;
        if (player == null || activeCastMode != CAST_NONE || !LiveQuality.shouldSwitch(curLabel, quality, tetoVideo(resumeKey))) return;
        long pos = player.getCurrentPosition();
        android.widget.Toast.makeText(this, "Trocando pra " + quality, android.widget.Toast.LENGTH_SHORT).show();
        playUrl(url, mime, pos);
    }

    // Posição (0-based) do link atual dentro de urls[] — pro contador "X/N".
    private int linkIndex() {
        if (urls == null || currentUrl == null) return -1;
        for (int i = 0; i < urls.length; i++) if (currentUrl.equals(urls[i])) return i;
        return -1;
    }

    // Teto salvo pro filme/série dessa chave do "continuar" (0 = sem teto) — ver LiveQuality.capKey.
    private int tetoVideo(String key) {
        String k = LiveQuality.capKey(key);
        return k == null ? 0 : getSharedPreferences(TETO_PREFS, MODE_PRIVATE).getInt(k, 0);
    }

    // O link atual toca sem imagem (26/09/2026, box sem AV1). ABYS: guarda o teto do filme/série neste aparelho e
    // desce pra maior qualidade abaixo do mesmo motor, na mesma posição. Sem opção abaixo (ou outra fonte) → aviso.
    private void tratarSemImagem(Tracks tracks) {
        String mime = null;
        for (Tracks.Group g : tracks.getGroups()) {
            if (g.getType() == C.TRACK_TYPE_VIDEO && g.length > 0) { mime = g.getTrackFormat(0).sampleMimeType; break; }
        }
        int h = LiveQuality.currentHeight(currentUrl, urls, qualities);
        int teto = 0, idx = -1;
        String k = LiveQuality.capKey(resumeKey);
        if (LiveQuality.abyssSid(currentUrl) != null && h > 0) {
            teto = LiveQuality.mergeCap(tetoVideo(resumeKey), h);
            if (k != null && teto > 0) getSharedPreferences(TETO_PREFS, MODE_PRIVATE).edit().putInt(k, teto).apply();
            idx = LiveQuality.bestIndex(currentUrl, urls, qualities, teto);
        }
        String destino = idx < 0 ? null
            : qualities != null && idx < qualities.length && qualities[idx] != null && !qualities[idx].isEmpty()
                ? qualities[idx] : qualityFromUrl(urls[idx]);
        NativePlayerPlugin.reportError(currentUrl, 0, 0, "VIDEO_SEM_IMAGEM",
            "[tv] mime=" + mime + " h=" + h + " teto=" + teto + " chave=" + k + " → " + (destino != null ? destino : "aviso"),
            mMime, mReferer, mTitle);
        if (destino != null) {
            android.widget.Toast.makeText(this, "Este aparelho não mostra o " + h + "p — trocando pra " + destino,
                android.widget.Toast.LENGTH_LONG).show();
            playUrl(urls[idx], mimes != null && idx < mimes.length ? mimes[idx] : null, Math.max(0, player.getCurrentPosition()));
        } else {
            status.setText("Este aparelho não mostra a imagem deste vídeo. Troque de servidor (barra de baixo) ou de link (⚙ › Links).");
            status.setVisibility(View.VISIBLE);
        }
    }

    private void playUrl(String url, String mime, long startMs) {
        currentUrl = url;
        everReady = false; stallStartMs = 0;
        ProxyServer.currentTitle = mTitle;   // rótulo dos eventos que o proxy emite (CAST_MASTER_INFO)
        errorHandled = false; // novo link → volta a permitir tratar erro
        semImagem = false;    // …e a conferir se ele mostra imagem
        // Link novo = qualidade entregue desconhecida até o proxy/player dizerem.
        localVideoH = 0; localVideoW = 0; castDeliveredH = 0; castDeliveredW = 0; fileHeightPending = false;
        updateCastQualityLabel();
        // /abyss/ (proxy local alimentado pela página oculta, 15/09/2026): é MP4 e o sniff de 512 B
        // travaria esperando o 1º pedaço chegar do Service Worker → prepara direto.
        if (url != null && url.contains("/abyss/")) { prepare(url, MimeTypes.VIDEO_MP4, startMs); return; }
        // O mime capturado nem sempre chega certo (SuperFlix/EmbedPlay servem HLS como
        // text/plain em master.txt/`/m3/` sem extensão). Se o mime já diz HLS/DASH,
        // usa direto; senão SNIFFA os bytes reais (OkHttp descomprime gzip) e decide
        // pelo conteúdo (#EXTM3U=HLS, ftyp=mp4) — fonte da verdade, não depende da
        // captura. Roda em thread e prepara na UI.
        final String mimeLc = mime != null ? mime.toLowerCase() : "";
        if (mimeLc.contains("mpegurl")) { prepare(url, MimeTypes.APPLICATION_M3U8, startMs); return; }
        if (mimeLc.contains("dash"))    { prepare(url, MimeTypes.APPLICATION_MPD, startMs); return; }
        status.setText("Carregando vídeo…"); status.setVisibility(View.VISIBLE);
        new Thread(() -> {
            String resolved = sniffMime(url);
            runOnUiThread(() -> { if (url.equals(currentUrl)) prepare(url, resolved, startMs); });
        }).start();
    }

    // Descobre o tipo pelo conteúdo real (o servidor mente na extensão/Content-Type).
    private String sniffMime(String url) {
        try {
            okhttp3.OkHttpClient c = new okhttp3.OkHttpClient();
            okhttp3.Request rq = new okhttp3.Request.Builder().url(url)
                .header("User-Agent", "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36")
                .header("Range", "bytes=0-511").build();
            try (okhttp3.Response rp = c.newCall(rq).execute()) {
                String ct = rp.header("Content-Type", "");
                if (ct != null && ct.toLowerCase().contains("mpegurl")) return MimeTypes.APPLICATION_M3U8;
                if (ct != null && ct.toLowerCase().contains("dash+xml")) return MimeTypes.APPLICATION_MPD;
                byte[] b = rp.body() != null ? rp.body().bytes() : new byte[0];
                String head = new String(b, 0, Math.min(b.length, 256));
                if (head.contains("#EXTM3U")) return MimeTypes.APPLICATION_M3U8;
                if (head.contains("<MPD") || head.contains("dash")) return MimeTypes.APPLICATION_MPD;
            }
        } catch (Exception ignored) {}
        // fallback pela extensão
        String p = url.split("\\?")[0].toLowerCase();
        if (p.endsWith(".m3u8") || p.contains("master") || p.contains("/m3/")) return MimeTypes.APPLICATION_M3U8;
        if (p.endsWith(".mpd")) return MimeTypes.APPLICATION_MPD;
        return MimeTypes.VIDEO_MP4;
    }

    private void prepare(String url, String mimeType, long startMs) {
        if (player == null) return;
        // HLS: toca via ProxyServer local (127.0.0.1). Vários CDNs BR (SuperFlix) servem
        // o m3u8 gzip/text-plain que o ExoPlayer recebe cru → "Input does not start with
        // #EXTM3U" (MANIFEST_MALFORMED). O proxy descomprime, garante #EXTM3U e reescreve
        // os segmentos (mesmo caminho que o cast já usa OK). MP4 toca direto.
        // Offline: baixamos via proxy (chaves de cache = URLs proxied) → toca sempre pelo
        // proxy pra bater no cache. Online: HLS via proxy, MP4 direto.
        // Instrumentação: com que tempo o player LOCAL abriu e em que chave — pra
        // separar "a TV pulou" de "o app mandou a posição errada".
        NativePlayerPlugin.reportError(url, 0, 0, "PLAYER_START",
            "[play] startMs=" + startMs + " key=" + resumeKey + " offline=" + offline
            + " silent=" + castSilentStart, mimeType, mReferer, mTitle);
        // Arquivo local (content:// do MP4 exportado, file://) NÃO passa pelo proxy: o
        // proxy só sabe falar HTTP e devolvia ERROR_CODE_IO_BAD_HTTP_STATUS ao tentar
        // "baixar" um content://.
        boolean rede = isNetUrl(url);
        String playUri = (rede && (offline || MimeTypes.APPLICATION_M3U8.equals(mimeType)))
            ? ProxyServer.local(url, mReferer) : url;
        MediaItem item = new MediaItem.Builder().setUri(playUri).setMimeType(mimeType).build();
        player.setMediaItem(item);
        if (startMs > 0) player.seekTo(startMs);
        player.setPlayWhenReady(!castSilentStart);
        if (castSilentStart) player.setVolume(0f);
        // TV tocando fonte de 1 leitor (ABYS): o prepare() mesmo em silêncio abria leitor na sessão da TV e derrubava
        // o dela (25/09/2026 21:07: "leitor substituído" → TV parada 18 s depois → recarga). Carrega ao parar de espelhar.
        if ((castSilentStart || castMode != CAST_NONE) && CastLocal.umLeitor(url)) localPendente = true;
        else { localPendente = false; player.prepare(); }
        progressHandler.removeCallbacks(progressTick);
        progressHandler.postDelayed(progressTick, 5000);
        progressHandler.removeCallbacks(marcasTick);
        progressHandler.postDelayed(marcasTick, 500);
    }

    // Qualidade real do vídeo: lê as resoluções das faixas HLS e deixa escolher
    // (Auto = adaptativo). Trava a resolução via setMaxVideoSize.
    private void showQuality() {
        if (player == null) return;
        List<Integer> heights = new ArrayList<>();
        java.util.Map<Integer, Integer> larguras = new java.util.HashMap<>();
        for (Tracks.Group g : player.getCurrentTracks().getGroups()) {
            if (g.getType() != androidx.media3.common.C.TRACK_TYPE_VIDEO) continue;
            for (int i = 0; i < g.length; i++) {
                androidx.media3.common.Format f = g.getTrackFormat(i);
                int h = f.height;
                if (h > 0 && !heights.contains(h)) {
                    heights.add(h);
                    larguras.put(h, QualidadeDaImagem.larguraExibida(f.width, f.pixelWidthHeightRatio));
                }
            }
        }
        Collections.sort(heights, Collections.reverseOrder());
        // Escolher continua pela ALTURA de verdade; o que aparece é a classe da imagem (1920×804 = "1080p").
        // Duas alturas com o mesmo rótulo ficam só com a maior.
        final List<Integer> alturas = new ArrayList<>();
        final List<String> rotulos = new ArrayList<>();
        for (int h : heights) {
            String r = QualidadeDaImagem.rotulo(larguras.get(h), h);
            if (!rotulos.contains(r)) { alturas.add(h); rotulos.add(r); }
        }
        // MP4 em várias qualidades (ABYS: /abyss/<sid>/480p|720p|1080p.mp4): o ExoPlayer não tem faixas
        // adaptativas aqui — "qualidade" = trocar de LINK na mesma posição (rótulos em qualities[]).
        if (alturas.size() <= 1 && urls != null && urls.length > 1 && allLabeled(qualities, urls.length)) { showLinks(); return; }
        if (alturas.size() <= 1) {
            String so = alturas.isEmpty() ? String.valueOf(qualityBtn.getText()) : rotulos.get(0);
            android.widget.Toast.makeText(this, "Este vídeo só tem " + so, android.widget.Toast.LENGTH_SHORT).show();
            return;
        }
        // Só as que o vídeo tem (faixas reais do HLS), com ✓ na escolhida; "Auto" = o player escolhe sozinho.
        final String[] labels = new String[alturas.size() + 1];
        labels[0] = (alturaEscolhida == 0 ? "✓ " : "") + "Auto";
        for (int i = 0; i < alturas.size(); i++) labels[i + 1] = (alturaEscolhida == alturas.get(i) ? "✓ " : "") + rotulos.get(i);
        new AlertDialog.Builder(this)
            .setTitle("Qualidade")
            .setItems(labels, (d, i) -> {
                if (i == 0) {
                    alturaEscolhida = 0;
                    trackSelector.setParameters(trackSelector.buildUponParameters().clearVideoSizeConstraints());
                    qualityBtn.setText("Auto");
                } else {
                    int h = alturas.get(i - 1);
                    alturaEscolhida = h;
                    trackSelector.setParameters(trackSelector.buildUponParameters().setMaxVideoSize(Integer.MAX_VALUE, h).setMinVideoSize(0, h));
                    qualityBtn.setText(rotulos.get(i - 1));
                }
            })
            .show();
    }

    // Resolução pela URL (heurística) — só pra rotular os links na lista.
    private static String qualityFromUrl(String url) {
        if (url == null) return "";
        String p = url.split("\\?")[0].toLowerCase();
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("(\\d{3,4})p(?:[^0-9]|$)").matcher(p);
        if (m.find()) return m.group(1) + "p";
        m = java.util.regex.Pattern.compile("(\\d{3,4})x(\\d{3,4})").matcher(p);
        if (m.find()) return QualidadeDaImagem.rotulo(Integer.parseInt(m.group(1)), Integer.parseInt(m.group(2)));
        m = java.util.regex.Pattern.compile("[/_-](240|360|480|540|576|720|1080|1440|2160)[/_.-]").matcher(p);
        if (m.find()) return m.group(1) + "p";
        return "";
    }

    // Todos os n primeiros links têm rótulo de qualidade? (ABYS emite 720p/480p/1080p → o botão de
    // qualidade vira a lista de links.)
    private static boolean allLabeled(String[] q, int n) {
        if (q == null || q.length < n) return false;
        for (int i = 0; i < n; i++) if (q[i] == null || q[i].isEmpty()) return false;
        return true;
    }

    // Espelhar na TV: Chromecast, DLNA, espelhamento + players externos instalados
    // (Web Video Cast/VLC/MX) que recebem a URL atual (com Referer) e castam melhor.
    private void castToTv() {
        java.util.List<String> labels = new java.util.ArrayList<>();
        labels.add("Chromecast (Google Cast)");
        labels.add("Enviar para a TV (DLNA)");
        labels.add("Espelhar tela (qualquer formato)");
        final java.util.List<String> extPkgs = new java.util.ArrayList<>();
        android.content.pm.PackageManager pm = getPackageManager();
        for (String[] a : ExternalCastPlugin.APPS) {
            try { pm.getPackageInfo(a[1], 0); labels.add(a[2]); extPkgs.add(a[1]); } catch (Exception ignored) {}
        }
        new AlertDialog.Builder(this)
            .setTitle("Espelhar na TV")
            .setItems(labels.toArray(new String[0]), (d, i) -> {
                if (i == 0) castViaChromecast();
                else if (i == 1) castViaDlna();
                else if (i == 2) openScreenMirror();
                else openInExternal(extPkgs.get(i - 3));
            }).show();
    }

    private static final String UA_HANDOFF = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";

    // Detecta faixa ISOLADA (só vídeo ou só áudio): /m3/ = variante de vídeo,
    // /md/ = faixa de áudio. Sozinhas dão "sem som"/"só áudio" — não mandar.
    private static boolean isTrackOnly(String u) {
        String l = u.toLowerCase();
        return l.contains("/m3/") || l.contains("/md/") || l.contains("index-f") || l.matches(".*-v\\d-a\\d.*");
    }

    // Verde = este episódio já tem MP4 exportado (é só abrir no app externo).
    private void refreshShareBtn() {
        if (shareBtn == null) return;
        String key = ExportUtil.downloadKeyFromResume(resumeKey);
        boolean ready = key != null && ExportUtil.exported(this, key) != null;
        shareBtn.setColorFilter(ready ? Color.parseColor("#4ADE80") : Color.WHITE);
    }

    // Enviar pra outro app (Web Video Cast/VLC/MX). BAIXADO: converte num MP4 real em
    // Movies/WatchMov e abre o chooser — é o que faz a TV tocar, já que receptor DLNA
    // não engole HLS e o arquivo do download (SimpleCache em Android/data) é invisível
    // pros outros apps. NÃO baixado: manda a URL, como o handoff sempre fez.
    private void onShareButton() {
        final String key = ExportUtil.downloadKeyFromResume(resumeKey);
        if (!downloaded || key == null) { shareStreamUrl(); return; }
        android.net.Uri ready = ExportUtil.exported(this, key);
        if (ready != null) { ExportUtil.openWith(this, ready, mTitle); return; }
        if (ExportUtil.isRunning()) { castMsg("Já tem uma conversão em andamento…", 3000); return; }
        new AlertDialog.Builder(this)
            .setTitle("Enviar pra outro app")
            .setMessage("Converto o vídeo baixado num MP4 (fica em Movies/WatchMov) e abro o Web Video Cast/VLC — aí a TV toca direto. Leva alguns minutos; deixe o app aberto.")
            .setPositiveButton("Converter", (d, w) -> startExport(key))
            .setNeutralButton("Só mandar o link", (d, w) -> shareStreamUrl())
            .setNegativeButton("Cancelar", null)
            .show();
    }

    private void startExport(String key) {
        castMsg("Convertendo pra MP4…", 0);
        ExportUtil.start(this, key, mTitle, new ExportUtil.Cb() {
            @Override public void progress(int p) {
                castMsg(p >= 0 ? "Convertendo pra MP4… " + p + "%" : "Convertendo pra MP4…", 0);
            }
            @Override public void done(android.net.Uri uri, String name) {
                castMsg("Pronto: " + name, 4000);
                refreshShareBtn();
                ExportUtil.openWith(PlayerActivity.this, uri, mTitle);
            }
            @Override public void failed(String why) {
                castMsg("Não consegui converter: " + why, 7000);
            }
        });
    }

    // Baixar o link ATUAL direto do player (mesma escolha do ⤓ em "Links do vídeo"):
    // Media3 (.exo, cache que retoma e toca offline) OU MP4 (Movies/WatchMov, abre em
    // qualquer app). Reusa ExportUtil (MP4) e o mesmo enqueue do DownloaderPlugin (.exo).
    private void onDownloadButton() {
        if (currentUrl == null) { castMsg("Sem link pra baixar", 2500); return; }
        final String key = ExportUtil.downloadKeyFromResume(resumeKey);
        if (key == null) { castMsg("Não dá pra baixar este item", 2500); return; }
        new AlertDialog.Builder(this)
            .setTitle("Como quer baixar?")
            .setItems(new CharSequence[]{ "Media3 (.exo)", "MP4 em Movies/WatchMov" }, (d, which) -> {
                if (which == 0) dlAsMedia3(key); else dlAsMp4(key);
            })
            .setNegativeButton("Cancelar", null)
            .show();
    }

    private void dlAsMp4(String key) {
        castMsg("Baixando em MP4…", 3000);
        ExportUtil.startFromUrl(this, key, currentUrl, mReferer, mMime, mTitle, new ExportUtil.Cb() {
            @Override public void progress(int p) {}
            @Override public void done(android.net.Uri uri, String name) { castMsg("MP4 salvo: " + name, 4000); refreshShareBtn(); }
            @Override public void failed(String why) { castMsg("Falha no MP4: " + why, 6000); }
        });
    }

    private void dlAsMedia3(String key) {
        try {
            String proxied = ProxyServer.local(currentUrl, mReferer);
            androidx.media3.exoplayer.offline.DownloadRequest.Builder b =
                new androidx.media3.exoplayer.offline.DownloadRequest.Builder(key, android.net.Uri.parse(proxied));
            if (mMime != null && mMime.toLowerCase().contains("mpegurl")) b.setMimeType(MimeTypes.APPLICATION_M3U8);
            if (mTitle != null) b.setData(mTitle.getBytes());
            // false: ver DownloaderPlugin.resumePending (primeiro plano aqui derrubava o app).
            androidx.media3.exoplayer.offline.DownloadService.sendAddDownload(
                this, WatchDownloadService.class, b.build(), false);
            castMsg("Baixando… acompanhe na aba Download", 4000);
        } catch (Exception e) { castMsg("Falha ao baixar: " + e, 6000); }
    }

    // Sem arquivo exportado: manda a URL (HLS vai pelo proxy da LAN, com áudio PT) pro
    // app que o usuário escolher no chooser.
    private void shareStreamUrl() {
        if (currentUrl == null) { castMsg("Sem link", 2500); return; }
        try {
            String url = currentUrl;
            String m = (mMime == null || mMime.isEmpty()) ? "video/*" : mMime;
            String lu = url.toLowerCase();
            boolean hls = m.toLowerCase().contains("mpegurl")
                || lu.contains(".m3u8") || lu.contains(".txt") || lu.contains("master")
                || lu.contains("/m3/") || lu.contains("playlist");
            if (hls) {
                if (!url.contains("/s?u=")) {
                    String ip = localIp();
                    if (ip != null) url = ProxyServer.lan(url, mReferer, ip);
                }
                if ("video/*".equals(m)) m = "application/x-mpegURL";
            }
            android.content.Intent view = new android.content.Intent(android.content.Intent.ACTION_VIEW);
            view.setDataAndType(android.net.Uri.parse(url), m);
            if (mTitle != null) view.putExtra("title", mTitle);
            view.putExtra("secure_uri", true);
            android.os.Bundle hb = new android.os.Bundle();
            if (mReferer != null && !mReferer.isEmpty()) hb.putString("Referer", mReferer);
            hb.putString("User-Agent", UA_HANDOFF);
            view.putExtra("headers", hb);
            view.putExtra("com.android.browser.headers", hb);
            view.putExtra("android.media.intent.extra.HTTP_HEADERS", hb);
            android.content.Intent chooser = android.content.Intent.createChooser(view, "Abrir com");
            chooser.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(chooser);
        } catch (Exception e) {
            castMsg("Não consegui abrir: " + e.getMessage(), 5000);
        }
    }

    // Handoff pro player externo. Manda a(s) MASTER (playlist completa áudio+vídeo);
    // ignora as faixas isoladas (/m3/,/md/) que sozinhas só têm vídeo OU áudio.
    private void openInExternal(String pkg) {
        if (currentUrl == null) { android.widget.Toast.makeText(this, "Sem link", android.widget.Toast.LENGTH_SHORT).show(); return; }
        final java.util.List<String> us = new java.util.ArrayList<>();
        final java.util.List<String> ms = new java.util.ArrayList<>();
        if (urls != null) {
            for (int i = 0; i < urls.length; i++) {
                String u = urls[i];
                if (u == null || isTrackOnly(u)) continue;
                us.add(u); ms.add(mimes != null && i < mimes.length ? mimes[i] : null);
            }
        }
        if (us.isEmpty()) { us.add(currentUrl); ms.add(mMime); }
        final android.os.Handler h = new android.os.Handler(android.os.Looper.getMainLooper());
        for (int i = 0; i < us.size(); i++) {
            final int idx = i;
            h.postDelayed(() -> fireExternal(pkg, us.get(idx), ms.get(idx), idx), idx * 700L);
        }
    }

    private void fireExternal(String pkg, String url, String mime, int idx) {
        try {
            String m = (mime == null || mime.isEmpty())
                ? ((url.contains(".m3u8") || url.contains("master") || url.contains(".txt")) ? "application/x-mpegURL" : "video/*")
                : mime;
            // Áudio em PORTUGUÊS também no app externo (WVC/VLC/MX): manda pelo proxy
            // da LAN com &ap=pt — o mesmo caminho do DLNA, que REMOVE as faixas de
            // áudio não-PT do master (senão o player externo pega o inglês, que vem
            // marcado como DEFAULT no HLS). Sem IP de Wi-Fi, cai na URL original.
            String lu = url.toLowerCase();
            boolean hls = m.toLowerCase().contains("mpegurl")
                || lu.contains(".m3u8") || lu.contains(".txt") || lu.contains("master")
                || lu.contains("/m3/") || lu.contains("playlist");
            if (hls && !url.contains("/s?u=")) {          // não re-proxiar o que já é proxy
                String ip = localIp();
                if (ip != null) url = ProxyServer.lan(url, mReferer, ip);
            }
            android.content.Intent intent = new android.content.Intent(android.content.Intent.ACTION_VIEW);
            intent.setPackage(pkg);
            intent.setDataAndType(android.net.Uri.parse(url), m);
            String t = mTitle;
            intent.putExtra("title", (t != null ? t : "") + (idx > 0 ? " #" + (idx + 1) : ""));
            intent.putExtra("secure_uri", true);
            android.os.Bundle hb = new android.os.Bundle();
            if (mReferer != null && !mReferer.isEmpty()) hb.putString("Referer", mReferer);
            hb.putString("User-Agent", UA_HANDOFF);
            intent.putExtra("headers", hb);
            intent.putExtra("com.android.browser.headers", hb);
            intent.putExtra("android.media.intent.extra.HTTP_HEADERS", hb);
            if (idx == 0) intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
            // Registra a URL REAL entregue ao app externo — sem isso não dá pra saber
            // se o áudio veio errado por falta do ap=pt ou porque o player externo
            // ignora faixa alternativa de áudio.
            if (idx == 0) NativePlayerPlugin.reportError(url, 0, 0, "HANDOFF_EXTERNO",
                "[handoff] pkg=" + pkg + " mime=" + m, m, mReferer, mTitle);
            startActivity(intent);
        } catch (Exception e) {
            if (idx == 0) android.widget.Toast.makeText(this, "Não consegui abrir: " + e.getMessage(), android.widget.Toast.LENGTH_LONG).show();
        }
    }

    // Espelhamento de tela do sistema (Miracast/Smart View): quem DECODIFICA é o
    // ExoPlayer do celular; a TV só reproduz a tela → toca QUALQUER formato, inclusive
    // os que o receptor DLNA da LG e o Chromecast recusam (MKV/HEVC/HLS raro). Custo:
    // qualidade/latência um pouco piores e o celular fica dedicado. Abre a tela do SO
    // (o usuário escolhe a TV e volta ao vídeo).
    private void openScreenMirror() {
        for (String a : new String[]{ "android.settings.CAST_SETTINGS", "android.settings.WIFI_DISPLAY_SETTINGS", android.provider.Settings.ACTION_DISPLAY_SETTINGS }) {
            try {
                startActivity(new Intent(a));
                android.widget.Toast.makeText(this, "Escolha sua TV em Espelhamento/Smart View e volte ao vídeo.", android.widget.Toast.LENGTH_LONG).show();
                return;
            } catch (Exception ignored) {}
        }
        android.widget.Toast.makeText(this, "Abra o espelhamento pelas Configurações rápidas do Android (Smart View/Transmitir).", android.widget.Toast.LENGTH_LONG).show();
    }

    // ---- Chromecast (Google Cast) ----
    private com.google.android.gms.cast.framework.SessionManager castSessionManager;
    private com.google.android.gms.cast.framework.SessionManagerListener<com.google.android.gms.cast.framework.CastSession> castSessionListener;
    private boolean castConnected = false;
    private boolean castMediaCbSet = false;
    private android.widget.ImageButton castBtn;

    // Cor do botão espelhar: verde quando há sessão Cast ativa, branco quando não.
    private void updateCastButton(boolean connected) {
        if (castBtn != null) castBtn.setColorFilter(connected ? Color.parseColor("#4ADE80") : Color.WHITE);
    }

    // Clique no botão espelhar: se já tem Cast conectado, oferece desconectar;
    // senão abre a caixa de escolha (Chromecast/DLNA).
    private void onCastButton() {
        // Já espelhando (Chromecast OU DLNA) → oferece parar; senão abre a escolha.
        if (castMode != CAST_NONE) {
            new AlertDialog.Builder(this).setTitle("Espelhando na TV")
                .setMessage("Parar o espelhamento?")
                .setPositiveButton("Parar", (d, w) -> {
                    if (castMode == CAST_CC && castSessionManager != null) castSessionManager.endCurrentSession(true);
                    else stopCasting(true);
                })
                .setNegativeButton("Cancelar", null).show();
            return;
        }
        castToTv();
    }

    // ---- Espelhamento: controle remoto da TV (o player local pausa) ----
    static final int CAST_NONE = 0, CAST_CC = 1, CAST_DLNA = 2;   // package-private: CastSessionStore/MediaNotificationService leem
    private int castMode = CAST_NONE;
    // Sessão de cast ATIVA no nível do app (sobrevive ao fechar o player): permite
    // retomar o overlay/controles ao reabrir o MESMO título, sem re-castar.
    private static int activeCastMode = CAST_NONE;
    private static String activeDlnaCtrl;
    private static String activeCastKey;
    private static String activeCastTitle;     // o que está na TV (pro atalho do topo do app)
    private static String activeCastUrl;       // fonte que a TV está puxando (a do último envio aceito)
    private static long activeCastDurMs;       // duração que o player local sabia antes de parar (espelhando ABYS)…
    private static String activeCastDurKey;    // …e de qual título ela é

    /** Espelhamento ativo? (sobrevive ao fechar o player — os estados são estáticos.) */
    public static boolean isCasting() { return activeCastMode != CAST_NONE; }
    public static String castKey() { return activeCastKey; }
    public static String castTitle() { return activeCastTitle; }
    public static String castUrl() { return activeCastUrl; }

    /**
     * Processo NOVO com a TV ainda tocando (MediaNotificationService.restoreIfAlive): repõe
     * os estáticos que castSilentStart/castStatus leem — o app volta a mostrar "espelhando
     * na TV" e o player, ao abrir o mesmo episódio, reassume sem re-castar.
     */
    static void restoreCastSession(CastSessionStore.Session s) {
        if (s == null) return;
        activeCastMode = s.mode;
        activeDlnaCtrl = s.mode == CAST_DLNA ? s.dlnaCtrl : null;
        activeDlnaRenderCtrl = s.renderCtrl;
        activeCastKey = s.key; activeCastTitle = s.title;
        activeCastUrl = s.url;
    }

    /** "Parar" na notificação com o app fechado / TV parou sozinha: sessão encerrada. */
    static void clearActiveCast() {
        activeCastMode = CAST_NONE; activeDlnaCtrl = null; activeDlnaRenderCtrl = null;
        activeCastKey = null; activeCastTitle = null; activeCastUrl = null; activeCastDurMs = 0; activeCastDurKey = null;
    }

    // Grava a sessão de cast em prefs (CastSessionStore): é o que deixa o serviço seguir
    // sozinho com o app fechado e o app reassumir num processo novo. Chamado em todo
    // startCasting (1º cast, recast, troca de episódio) — sempre com a URL/chave atuais.
    private void saveCastSession() {
        if (castMode == CAST_NONE || currentUrl == null) return;
        CastSessionStore.Session s = new CastSessionStore.Session();
        s.mode = castMode;
        s.dlnaCtrl = castMode == CAST_DLNA ? dlnaCtrl : null;
        s.renderCtrl = activeDlnaRenderCtrl;
        s.url = currentUrl; s.referer = mReferer; s.mime = mMime; s.title = mTitle; s.key = resumeKey;
        s.tvIp = castTvIp; s.qualityH = castQualityH; s.hasNext = hasNext;
        s.offline = offline; s.downloaded = downloaded;
        CastSessionStore.save(this, s);
    }
    // "Próximo episódio" tocado no overlay do cast: a TV NÃO é desconectada — ao
    // reabrir com o novo episódio, reenviamos a mídia pro mesmo dispositivo.
    private static boolean castFollowNext = false;
    // Travou no meio do espelhamento e o link morreu: o player fecha pedindo link novo ao app (mesmo caminho do
    // player local) e guarda de qual título/quando — a próxima abertura dele já manda o link novo pra TV (25/09/2026).
    private static String castRelinkKey = null;
    private static long castRelinkAt = 0;
    private boolean castSilentStart = false;   // abriu já espelhando → não toca local
    private boolean localPendente = false;     // player local com o vídeo posto mas sem prepare() (espelhando ABYS)
    // Símbolos de TEXTO (não emoji): ⏸/▶ caíam na fonte de emoji colorida do Android.
    private static final String SYM_PAUSE = "❚❚", SYM_PLAY = "►", SYM_NEXT = "►|";
    private long recastAtMs = 0;               // instante do recast (p/ diagnosticar queda)
    private boolean recastDropReported = false;
    private int recastRetries = 0;             // 1 reenvio automático por episódio (sem loop)
    private long recastTargetMs = 0;           // posição que PEDIMOS no último recast
    private volatile boolean recastPending = false;  // recast em voo: a TV ainda reporta a mídia VELHA
    private boolean posVelhaReportada = false; // registra 1x por troca que a TV devolveu a posição antiga
    private String dlnaCtrl;
    private boolean dlnaPaused = false;
    private long lastRemotePosMs = 0, lastRemoteDurMs = 0;
    // Geração da sessão de cast: incrementa a cada start/stop. O poll DLNA captura a
    // geração e só atualiza/reagenda se ainda for a mesma — evita que uma thread de
    // poll em voo (de uma sessão anterior) reagende um segundo laço em paralelo.
    private int castGen = 0;
    private FrameLayout castOverlay;
    private TextView castStatusTv, castTimeTv;
    private Button castPlayBtn;
    private Button castQualityBtn;             // "Qualidade: Máx/720p" no overlay do cast
    private int castQualityH = 0;              // altura escolhida pro cast (0 = maior bandwidth)
    private int castQualityW = 0;              // largura dessa variante (só pro rótulo: 1920×804 = "1080p")
    private int castDeliveredH = 0;            // altura que a TV está RECEBENDO (proxy no HLS; arquivo no MP4)
    private int castDeliveredW = 0;            // largura do que a TV recebe (0 = não sei: o rótulo fica pela altura)
    private int localVideoH = 0;               // altura reportada pelo player local (onVideoSizeChanged)
    private int localVideoW = 0;               // largura de exibição reportada junto
    private boolean fileHeightPending = false; // já tem thread lendo a altura do arquivo (MediaMetadataRetriever)
    private Button volBtn;                     // "Volume" — mostra/esconde a barra
    private Button volDownBtn, volUpBtn;       // "−"/"+" do overlay: ±10 % do volume da TV
    private android.widget.SeekBar volSeek;    // 0–100 → volume da TV
    private boolean volSeeking = false;
    private boolean volKnown = false;          // volSeek já reflete o volume REAL da TV nesta sessão
    // Volume relativo (−/+): alvo do último ajuste e quando foi aplicado — toques em
    // sequência SOMAM a partir do alvo (mesmo padrão de remoteSeekTarget/remoteSeekAppliedAt).
    private volatile int remoteVolTarget = -1;
    private volatile long remoteVolAppliedAt = 0;
    private String dlnaRenderCtrl;             // controlURL do RenderingControl (volume) da sessão atual
    private static String activeDlnaRenderCtrl;
    // ---- Vigia do envio (1º cast e recast) — diagnóstico do "conecta e fica carregando" ----
    private long castSentAtMs = 0;             // elapsedRealtime em que a TV ACEITOU o envio (0 = nada em vigia)
    private final CastStall castStall = new CastStall();   // TV parou/congelou NO MEIO do filme (depois do vigia do envio)
    private long castLastResendAt = -1;        // último reenvio do mesmo link por travamento (elapsedRealtime; -1 = nenhum)
    private int castResends = 0;               // reenvios do mesmo link nesta abertura
    private String recastStatusMsg = null;     // texto do overlay no próximo recast (null = "Enviando próximo episódio…")
    private long castSentWallMs = 0;           // mesmo instante em epoch (o log de acesso do proxy usa epoch)
    private String castSentOrigem = "";        // "inicial" | "recast"
    private String castTvIp = null;            // IP da TV (host do controlUrl) → filtra o tráfego dela no proxy
    private final StringBuilder castStateLog = new StringBuilder();   // "+0.8s TRANSITIONING, +4.1s PLAYING"
    private String castLastState = null;
    private boolean castStateReported = false, castTrafficReported = false, castStuckHandled = false;
    private boolean recastStopFirst = false;   // próximo recast manda Stop antes (reenvio de TV travada)
    // Seek relativo (±10s/±60s): alvo do último seek e quando foi aplicado — toques em
    // sequência somam a partir do alvo, e o poll não sobrescreve a posição por ~3s.
    private volatile long remoteSeekTarget = 0, remoteSeekAppliedAt = 0;
    private final Object remoteSeekLock = new Object();
    private TextView castMsgTv;                 // faixa de avisos do cast (topo da tela)
    private final Runnable hideCastMsg = () -> { if (castMsgTv != null) castMsgTv.setVisibility(View.GONE); };

    // Aviso do espelhamento no TOPO (substitui os Toasts). ms<=0 = fica fixo.
    private void castMsg(String text, long ms) {
        if (castMsgTv == null) { android.widget.Toast.makeText(this, text, android.widget.Toast.LENGTH_LONG).show(); return; }
        castMsgTv.setText(text);
        castMsgTv.setVisibility(View.VISIBLE);
        progressHandler.removeCallbacks(hideCastMsg);
        if (ms > 0) progressHandler.postDelayed(hideCastMsg, ms);
    }

    private android.widget.SeekBar castSeek;
    private boolean castSeeking = false;

    private com.google.android.gms.cast.framework.media.RemoteMediaClient rmc() {
        com.google.android.gms.cast.framework.CastSession s = castSessionManager != null ? castSessionManager.getCurrentCastSession() : null;
        return s != null ? s.getRemoteMediaClient() : null;
    }

    // Conectou: pausa o player local e mostra o overlay de controle da TV.
    // Fonte de 1 leitor (ABYS, 25/09/2026): o player local lendo a mesma sessão da TV derrubava o leitor dela
    // ("abyss: leitor substituído" → TV parada → recarga). Para de carregar (stop mantém item e posição) e guarda a
    // duração que ele já sabia; volta a carregar em stopCasting (ou em retomarLocal, se a TV recusar). true = parou.
    private boolean pararLocalSeUmLeitor(String url) {
        if (player == null || localPendente || !CastLocal.umLeitor(url)) return false;
        long d = player.getDuration();
        if (d > 0) { activeCastDurMs = d; activeCastDurKey = resumeKey; }
        player.pause(); player.stop();
        localPendente = true;
        return true;
    }

    // A TV recusou o envio: o player local volta de onde estava.
    private void retomarLocal(long posMs) {
        if (player == null || !localPendente) return;
        localPendente = false;
        if (posMs > 0) player.seekTo(posMs);
        player.prepare(); player.setPlayWhenReady(true);
    }

    private void startCasting(int mode, String ctrl) {
        castGen++; // nova sessão — invalida qualquer poll da sessão anterior
        castMode = mode; dlnaCtrl = ctrl; dlnaPaused = false;
        dlnaRenderCtrl = mode == CAST_DLNA ? activeDlnaRenderCtrl : null;   // volume (RenderingControl) da TV escolhida
        castTvIp = mode == CAST_DLNA ? hostOf(ctrl) : null;   // pra filtrar o tráfego da TV no proxy
        remoteSeekTarget = 0; remoteSeekAppliedAt = 0;
        remoteVolTarget = -1; remoteVolAppliedAt = 0; volKnown = false;   // volume relativo recomeça na sessão nova
        if (volSeek != null) volSeek.setVisibility(View.GONE);
        activeCastMode = mode; activeDlnaCtrl = (mode == CAST_DLNA ? ctrl : null); activeCastKey = resumeKey; // p/ retomar ao voltar
        activeCastTitle = mTitle;
        saveCastSession();   // sobrevive ao fechar o app (serviço headless) e à morte do processo (reabrir)
        // Pausa E muta o local: às vezes só o pause não pegava (continuava tocando) e
        // o áudio do celular disputava foco com a TV → oscilava. Mudo garante silêncio.
        if (player != null) { player.pause(); player.setPlayWhenReady(false); player.setVolume(0f); }
        pararLocalSeUmLeitor(currentUrl);   // pausado, o ExoPlayer seguia enchendo o buffer na sessão ABYS da TV
        updateCastButton(true); // botão verde (conectado) nos 2 modos
        if (castStatusTv != null) setCastStatus(mode == CAST_CC ? "Reproduzindo no Chromecast" : "Reproduzindo na TV (DLNA)");
        // IP do proxy num Toast (o texto do overlay corta) — pro teste do /ping.
        String ip = localIp();
        // Sem IP de Wi-Fi a TV não alcança o celular → aviso ACIONÁVEL. O endereço do
        // proxy era diagnóstico interno (não diz nada pro usuário) → removido.
        if (ip == null) castMsg("Conecte o celular no mesmo Wi-Fi da TV", 8000);
        if (castOverlay != null) castOverlay.setVisibility(View.VISIBLE);
        // DESLIGA o controller do player local: ele fica por cima do overlay e ENGOLE
        // os toques (pausar/avançar/parar espelhamento não respondiam). hideController
        // sozinho não basta — ele reaparece ao tocar na tela.
        if (view != null) { view.hideController(); view.setUseController(false); }
        updatePlayIcon(true);
        progressHandler.removeCallbacks(castPoll);
        progressHandler.postDelayed(castPoll, 800);
        refreshCastDeliveredHeight();   // "Qualidade: 720p" assim que o proxy/arquivo souber
        refreshMediaNotification();     // notificação passa a falar da TV
    }

    // Seek no DLNA COM CONFIRMAÇÃO. Um Seek logo após o Play é recusado/ignorado
    // (a TV ainda está abrindo o stream) e o erro era engolido por catch vazio → a
    // TV começava do ZERO mesmo com o celular em 47:59. Agora insiste até a posição
    // reportada bater com o alvo e, se não bater, registra o motivo.
    // Roda em background (faz sleeps) — chamar de dentro de uma thread.
    private void seekWithRetry(final String ctrl, final long targetMs, final String origem) {
        // Sessão/mídia deste seek. Se trocar de episódio no meio, este laço TEM que
        // morrer: ele insiste ~10s e estava arrastando o episódio NOVO de volta pro
        // tempo do anterior (o vídeo "brigava" entre 00:00 e o tempo herdado).
        final int gen = castGen;
        // Espera a TV SAIR de TRANSITIONING (até ~15s) antes do 1º Seek: seek durante o
        // carregamento reinicia o pipeline em várias TVs (tela preta por segundos) e é
        // recusado à toa — o laço antigo mandava o 1º Seek 1,2s após o Play.
        long waitStart = android.os.SystemClock.elapsedRealtime();
        String estado = "?";
        for (int w = 0; w < 15; w++) {
            if (gen != castGen) return;
            try {
                String[] ti = DlnaCastPlugin.getTransportInfoSync(ctrl);
                estado = ti[0] + (ti[1] != null && !ti[1].isEmpty() && !"OK".equals(ti[1]) ? "/" + ti[1] : "");
                if ("PLAYING".equals(ti[0]) || "PAUSED_PLAYBACK".equals(ti[0])) break;
                if (ti[1] != null && ti[1].toUpperCase().contains("ERROR")) break;   // não vai tocar — não insiste
            } catch (Exception e) { estado = "sem-resposta"; }
            try { Thread.sleep(1000); } catch (InterruptedException ignored) {}
        }
        long esperou = android.os.SystemClock.elapsedRealtime() - waitStart;
        NativePlayerPlugin.reportError(currentUrl, 0, 0, "SEEK_TV",
            "[seek] origem=" + origem + " alvo=" + targetMs + "ms gen=" + gen + " esperouPlaying=" + esperou + "ms estadoTV=" + estado, mMime, mReferer, mTitle);
        String lastErr = null;
        for (int i = 0; i < 6; i++) {
            try { Thread.sleep(i == 0 ? 500 : 1800); } catch (InterruptedException ignored) {}
            if (gen != castGen) {   // trocou de episódio/sessão → este seek é do ep anterior
                NativePlayerPlugin.reportError(currentUrl, 0, 0, "SEEK_TV_CANCELADO",
                    "[seek] origem=" + origem + " alvo=" + targetMs + "ms abortado (gen " + gen + "→" + castGen + ")",
                    mMime, mReferer, mTitle);
                return;
            }
            try { DlnaCastPlugin.seekSync(ctrl, targetMs); lastErr = null; }
            catch (Exception e) { lastErr = e.getMessage() != null ? e.getMessage() : e.toString(); continue; }
            try {
                long[] pd = DlnaCastPlugin.getPositionSync(ctrl);
                if (pd != null && Math.abs(pd[0] - targetMs) < 20000) return;   // chegou
            } catch (Exception ignored) {}
        }
        final String fe = lastErr;
        runOnUiThread(() -> {
            castMsg("A TV não aceitou continuar de onde parou — use a barra pra ajustar", 7000);
            NativePlayerPlugin.reportError(currentUrl, 0, 0, "CAST_SEEK_FALHOU",
                "[seek] origem=" + origem + " alvo=" + targetMs + "ms erro=" + fe, mMime, mReferer, mTitle);
        });
    }

    // Troca a mídia NA TV sem derrubar a conexão: o DLNA aceita um novo
    // SetAVTransportURI no mesmo controlUrl (é o que o "Próximo episódio" usa).
    // No Chromecast, o load() na sessão viva faz o mesmo papel.
    private void recastCurrent() { recastCurrent(0); }

    private void recastCurrent(final long startFromMs) {
        if (currentUrl == null) return;
        if (activeCastMode == CAST_DLNA && activeDlnaCtrl != null) {
            final String ctrl = activeDlnaCtrl;
            final String ip = localIp();
            final String castUrl = ip != null ? ProxyServer.lan(currentUrl, mReferer, ip, castQualityH) : currentUrl;
            final String tt = mTitle;
            final String t = tt != null ? tt : "WatchMov";
            final String srcUrl = currentUrl, srcRef = mReferer;
            final int qH = castQualityH;
            // Reenvio de TV travada/parada: manda Stop antes (reseta o transporte da TV).
            final boolean stopFirstNow = recastStopFirst; recastStopFirst = false;
            startCasting(CAST_DLNA, ctrl);                 // overlay + pausa o local já
            // Zera o tempo do remoto (senão o overlay mostra o do episódio anterior) e
            // só arma o vigia DEPOIS que o castSync foi aceito — antes ele lia a TV
            // no meio do próprio Stop→SetAVTransportURI→Play e logava "STOPPED" à toa.
            lastRemotePosMs = 0; lastRemoteDurMs = 0;
            recastAtMs = 0; castSentAtMs = 0;
            recastDropReported = false;
            recastTargetMs = startFromMs;
            // Enquanto o recast está em voo a TV ainda responde pela mídia ANTERIOR:
            // aceitar essa posição fazia o watchdog reenviar o episódio novo NO TEMPO
            // DO ANTERIOR (o vídeo "brigava": ia pro 0 e voltava pro tempo herdado).
            recastPending = true;
            NativePlayerPlugin.reportError(currentUrl, 0, 0, "RECAST_ENVIADO",
                "[recast] alvo=" + startFromMs + "ms retries=" + recastRetries + " stopFirst=" + stopFirstNow + " q=" + (qH > 0 ? qH + "p" : "max") + " url=" + castUrl, mMime, mReferer, mTitle);
            if (castStatusTv != null) setCastStatus(recastStatusMsg != null ? recastStatusMsg : "Enviando próximo episódio pra TV…");
            recastStatusMsg = null;
            new Thread(() -> {
                // Pré-aquece o master pelo proxy: a LG SONDA a URL antes de responder o
                // SetAVTransportURI — com stream online frio isso estourava o timeout
                // ("[recast] timeout" com a TV em "Loading media resource…").
                final String warm = ProxyServer.prewarm(srcUrl, srcRef, qH);
                // A TV costuma recusar logo após o Stop do episódio anterior
                // ("Transition not available"): espera e TENTA DE NOVO. NÃO derruba a
                // conexão em falha — o usuário não deve precisar reconectar.
                String err = null; String res = "";
                for (int i = 0; i < 3; i++) {
                    try { Thread.sleep(i == 0 ? 900 : 2000); } catch (InterruptedException ignored) {}
                    // stopFirst=false: troca a mídia SEM parar a TV (o Stop é o que a
                    // fazia "cair e reconectar"); só para se ela recusar a troca.
                    try { DlnaCastPlugin.CastResult cr = DlnaCastPlugin.castSync(ctrl, castUrl, t, stopFirstNow); res = cr.toString(); err = null; break; }
                    catch (DlnaCastPlugin.CastException ce) { err = ce.getMessage(); res = ce.result.toString(); }
                    catch (Exception e) { err = e.getMessage() != null ? e.getMessage() : e.toString(); }
                }
                final String fe = err, fres = res;
                runOnUiThread(() -> {
                    if (fe == null) {
                        activeCastUrl = srcUrl;
                        armCastWatchdog("recast", startFromMs);   // vigia: estado/tráfego/travou
                        NativePlayerPlugin.reportError(srcUrl, 0, 0, "RECAST_ACEITO",
                            "[recast] " + fres + " " + warm, mMime, srcRef, tt);
                        if (castStatusTv != null) setCastStatus("Reproduzindo na TV (DLNA)");
                    } else {
                        // Mantém o espelhamento ativo (a TV segue pareada) e registra o
                        // motivo real pra diagnóstico — o usuário pode tocar de novo.
                        if (castStatusTv != null) setCastStatus("A TV recusou o próximo episódio — toque em Próximo de novo");
                        castMsg("TV recusou o episódio: " + fe + " — toque em Próximo de novo", 8000);
                        NativePlayerPlugin.reportError(srcUrl, 0, 0, "RECAST_DLNA_FALHOU",
                            "[recast] " + fe + " | " + fres + " " + warm, mMime, srcRef, tt);
                        if (stopFirstNow && castMode == CAST_DLNA) {
                            new Thread(() -> { try { DlnaCastPlugin.controlSync(ctrl, "Stop"); } catch (Exception ignored) {} }).start();
                            armCastWatchdog("recast-falhou", startFromMs);
                            castStall.expect(castSentAtMs, startFromMs, false);
                        }
                    }
                });
                if (err == null && startFromMs > 3000) seekWithRetry(ctrl, startFromMs, "recast");
                recastPending = false;
            }).start();
        } else if (activeCastMode == CAST_CC) {
            try {
                com.google.android.gms.cast.framework.CastSession cs =
                    com.google.android.gms.cast.framework.CastContext.getSharedInstance(this).getSessionManager().getCurrentCastSession();
                if (cs != null && cs.isConnected()) loadOnCast(cs);
            } catch (Exception ignored) {}
        }
    }

    // Parou/desconectou: esconde o overlay e volta a tocar local na posição da TV.
    private void stopCasting(boolean resumeLocal) {
        if (castMode == CAST_NONE) return;
        final long tvPos = lastRemotePosMs;
        if (castMode == CAST_DLNA && dlnaCtrl != null) {
            final String c = dlnaCtrl;
            new Thread(() -> {
                try { DlnaCastPlugin.controlSync(c, "Stop"); }
                catch (Exception e) { final String m = String.valueOf(e.getMessage()); runOnUiThread(() -> castMsg("TV recusou parar: " + m, 6000)); }
            }).start();
        }
        castGen++; // encerra a sessão — o poll em voo não reagenda
        castMode = CAST_NONE; dlnaCtrl = null;
        castSentAtMs = 0; recastAtMs = 0; castTvIp = null;   // desarma o vigia
        dlnaRenderCtrl = null; activeDlnaRenderCtrl = null;
        remoteVolTarget = -1; remoteVolAppliedAt = 0; volKnown = false;
        if (volSeek != null) volSeek.setVisibility(View.GONE);
        activeCastMode = CAST_NONE; activeDlnaCtrl = null; activeCastKey = null; activeCastTitle = null; activeCastUrl = null; activeCastDurMs = 0; activeCastDurKey = null; // sessão encerrada
        CastSessionStore.clear(this);             // encerrada de verdade → nada pra restaurar ao reabrir
        updateCastButton(false); // volta o botão pro branco (desconectado)
        progressHandler.removeCallbacks(castPoll);
        if (castOverlay != null) castOverlay.setVisibility(View.GONE);
        if (view != null) view.setUseController(true);      // devolve os controles locais
        progressHandler.removeCallbacks(hideCastMsg);
        if (castMsgTv != null) castMsgTv.setVisibility(View.GONE);   // some com a faixa
        castSilentStart = false;                  // sem espelho, o local volta a tocar
        if (player != null) player.setVolume(1f); // restaura o áudio local
        if (localPendente && player != null) { localPendente = false; if (tvPos > 0) player.seekTo(tvPos); player.prepare(); }
        if (resumeLocal && player != null) { if (tvPos > 0) player.seekTo(tvPos); player.setPlayWhenReady(true); }
        castDeliveredH = 0; castDeliveredW = 0; updateCastQualityLabel();   // próximo cast recomeça sem valor velho
        refreshMediaNotification();               // notificação volta a falar do local
    }

    private void remotePlayPause() {
        if (castMode == CAST_CC) {
            com.google.android.gms.cast.framework.media.RemoteMediaClient r = rmc();
            if (r == null) return;
            if (r.isPlaying()) r.pause(); else r.play();
        } else if (castMode == CAST_DLNA && dlnaCtrl != null) {
            final String c = dlnaCtrl; final boolean pause = !dlnaPaused; dlnaPaused = pause;
            updatePlayIcon(!pause);
            new Thread(() -> {
                try { DlnaCastPlugin.controlSync(c, pause ? "Pause" : "Play"); }
                catch (Exception e) { final String m = String.valueOf(e.getMessage()); runOnUiThread(() -> castMsg("TV recusou " + (pause ? "pausar" : "continuar") + ": " + m, 6000)); }
            }).start();
        }
    }

    private void remoteSeekBy(long deltaMs) {
        if (castMode == CAST_CC) {
            com.google.android.gms.cast.framework.media.RemoteMediaClient r = rmc();
            if (r == null) return;
            long target = Math.max(0, r.getApproximateStreamPosition() + deltaMs);
            r.seek(new com.google.android.gms.cast.MediaSeekOptions.Builder().setPosition(target).build());
        } else if (castMode == CAST_DLNA && dlnaCtrl != null) {
            final String c = dlnaCtrl; final int gen = castGen;
            new Thread(() -> {
                // Serializado: toques em sequência SOMAM (+10 +10 = +20) a partir do alvo
                // anterior, em vez de recalcular todos do mesmo ponto velho.
                synchronized (remoteSeekLock) {
                    if (gen != castGen) return;
                    long base = lastRemotePosMs; String fonte = "poll";
                    long agora = android.os.SystemClock.elapsedRealtime();
                    if (remoteSeekTarget > 0 && agora - remoteSeekAppliedAt < 4000) { base = remoteSeekTarget; fonte = "alvo-anterior"; }
                    else {
                        // Posição FRESCA da TV: a do poll tinha até ~3s de atraso (ou era 0 logo
                        // após conectar) → −10s virava "voltar pro início" e +10s às vezes
                        // andava PRA TRÁS. Era o "botão de 10s não funciona".
                        try { long[] pd = DlnaCastPlugin.getPositionSync(c); if (pd != null && pd[0] > 0) { base = pd[0]; fonte = "tv"; } } catch (Exception ignored) {}
                    }
                    final long target = Math.max(0, base + deltaMs);
                    String err = null;
                    try { DlnaCastPlugin.seekSync(c, target); remoteSeekTarget = target; remoteSeekAppliedAt = android.os.SystemClock.elapsedRealtime(); }
                    catch (Exception e) { err = e.getMessage() != null ? e.getMessage() : e.toString(); }
                    final long fb = base; final String ff = fonte, fe = err;
                    runOnUiThread(() -> {
                        if (gen != castGen) return;
                        if (fe == null) {
                            lastRemotePosMs = target;   // otimista: a UI acompanha na hora
                            if (castTimeTv != null) castTimeTv.setText(fmtClock(lastRemotePosMs) + " / " + fmtClock(castDurMs()));
                            updateCastSeek();
                        } else castMsg("TV recusou avançar/voltar: " + fe, 6000);
                        NativePlayerPlugin.reportError(currentUrl, 0, 0, "SEEK_REMOTO",
                            "[seek] delta=" + deltaMs + "ms base=" + fb + "ms(" + ff + ") alvo=" + target + "ms " + (fe == null ? "ok" : "erro=" + fe),
                            mMime, mReferer, mTitle);
                    });
                }
            }).start();
        }
    }

    private void remoteSeekTo(long absMs) {
        if (castMode == CAST_CC) {
            com.google.android.gms.cast.framework.media.RemoteMediaClient r = rmc();
            if (r != null) r.seek(new com.google.android.gms.cast.MediaSeekOptions.Builder().setPosition(Math.max(0, absMs)).build());
        } else if (castMode == CAST_DLNA && dlnaCtrl != null) {
            final String c = dlnaCtrl; final long t = Math.max(0, absMs);
            castStall.expect(android.os.SystemClock.elapsedRealtime(), t, true);   // pulou de propósito: referência = alvo, mesmo 00:00
            new Thread(() -> { try { DlnaCastPlugin.seekSync(c, t); } catch (Exception ignored) {} }).start();
        }
    }

    private static String hostOf(String url) {
        try { return url != null ? new java.net.URL(url).getHost() : null; } catch (Exception e) { return null; }
    }

    // Arma o vigia depois que a TV ACEITOU um envio (SetAVTransportURI+Play OK) —
    // no 1º cast E na troca de episódio. Antes só o recast tinha vigia: tela preta ou
    // "carregando" pra sempre no primeiro espelhamento não deixava rastro.
    private void armCastWatchdog(String origem, long targetMs) {
        castSentAtMs = android.os.SystemClock.elapsedRealtime();
        castSentWallMs = System.currentTimeMillis();
        recastAtMs = castSentAtMs;
        castSentOrigem = origem;
        recastTargetMs = targetMs;
        recastDropReported = false;
        castStateLog.setLength(0); castLastState = null;
        castStateReported = false; castTrafficReported = false; castStuckHandled = false;
        castStall.reset(castSentAtMs);
    }

    // Um ciclo do vigia (chamado pelo poll DLNA, na UI). Registra a linha do tempo de
    // estados da TV, o tráfego que ela fez no proxy e reage:
    //  • TV PAROU (STOPPED/NO_MEDIA…) após 6s de carência → RECAST_TV_PAROU + reenvia 1x
    //  • TV PRESA em "carregando" (TRANSITIONING/sem resposta/ERROR) por 30s →
    //    CAST_TV_TRAVADA + reenvia 1x COM Stop
    //  • TV não pediu NADA ao celular em 20s → aviso de rede (IP/roteador isolando)
    // Devolve true quando disparou um reenvio (o chamador não reagenda o poll: o
    // startCasting do recast já faz isso).
    private boolean watchdogTick(String fst, String fstatus, long[] f) {
        if (castSentAtMs <= 0) return false;
        long since = android.os.SystemClock.elapsedRealtime() - castSentAtMs;
        boolean erroTv = fstatus != null && fstatus.toUpperCase().contains("ERROR");
        String cur = (fst == null ? "sem-resposta" : (fst.isEmpty() ? "vazio" : fst))
            + (fstatus != null && !fstatus.isEmpty() && !"OK".equals(fstatus) ? "/" + fstatus : "");
        if (!cur.equals(castLastState)) {
            castLastState = cur;
            if (castStateLog.length() > 0) castStateLog.append(", ");
            castStateLog.append('+').append(since / 1000).append('.').append((since % 1000) / 100).append("s ").append(cur);
        }
        boolean playingOk = "PLAYING".equals(fst) && !erroTv;
        long pos = f != null ? f[0] : -1, dur = f != null ? f[1] : -1;
        // Linha do tempo: fecha quando a TV está tocando de verdade (posição andando),
        // em 30s, ou quando ela reporta erro.
        if (!castStateReported && ((playingOk && pos > 1000 && since > 2000) || since > 30000 || erroTv)) {
            castStateReported = true;
            NativePlayerPlugin.reportError(currentUrl, 0, 0, "CAST_TV_ESTADO",
                "[tv] origem=" + castSentOrigem + " " + castStateLog + " | pos=" + pos + "ms dur=" + dur + "ms" + (erroTv ? " ⚠ TV reportou erro" : ""),
                mMime, mReferer, mTitle);
        }
        // Tráfego da TV no proxy — 20s após o envio (ou já, se a TV reportou erro).
        // Nenhum pedido = TV não alcança o celular (rede). Só master = não engoliu a
        // playlist. Master+variante sem segmentos = host dos segmentos. Segmentos e
        // sem PLAYING = formato/Content-Type.
        if (!castTrafficReported && (since > 20000 || erroTv)) {
            castTrafficReported = true;
            String tr = ProxyServer.trafficSummary(castSentWallMs - 3000, castTvIp);
            String trAll = ProxyServer.trafficSummary(castSentWallMs - 3000, null);
            NativePlayerPlugin.reportError(currentUrl, 0, 0, "CAST_TRAFEGO_TV",
                "[proxy] origem=" + castSentOrigem + " tvIp=" + castTvIp + " estadoTV=" + cur + " || tv{" + tr + "} || todos{" + trAll + "}",
                mMime, mReferer, mTitle);
            if (!playingOk && tr.startsWith("req=0")) {
                String ipL = localIp();
                castMsg("A TV não buscou o vídeo no celular (IP " + ipL + "). Confira se os dois estão no mesmo Wi-Fi; teste http://" + ipL + ":8099/ping no navegador da TV", 12000);
            }
        }
        // PAROU de verdade após carência de 6s (o próprio castSync faz Stop→Set→Play,
        // então logo depois a TV reporta STOPPED sem ter caído) → reenvia 1x.
        if (!recastDropReported && since > 6000 && since < 40000
            && fst != null && !fst.isEmpty() && !"PLAYING".equals(fst) && !"TRANSITIONING".equals(fst)
            && !"PAUSED_PLAYBACK".equals(fst)) {
            recastDropReported = true;
            NativePlayerPlugin.reportError(currentUrl, 0, 0, "RECAST_TV_PAROU",
                "[" + castSentOrigem + "] TV state=" + cur + " apos " + since + "ms pos=" + lastRemotePosMs + " | " + castStateLog,
                mMime, mReferer, mTitle);
            if (recastRetries < 1) {
                recastRetries++;
                castMsg("A TV parou o vídeo — reenviando…", 5000);
                // Reenvia no ALVO que pedimos (0 na troca de episódio) — usar
                // lastRemotePosMs levava o ep novo pro tempo do anterior.
                recastStopFirst = true;
                recastCurrent(recastTargetMs);
                return true;
            }
            castMsg("A TV parou o vídeo — toque em Próximo/Espelhar de novo", 8000);
        }
        // PRESA em "carregando" (TRANSITIONING, sem resposta ou erro) por 30s sem
        // nunca tocar → reenvia 1x com Stop (reseta o transporte da TV).
        if (!castStuckHandled && since > 30000 && since < 90000 && !playingOk && !"PAUSED_PLAYBACK".equals(fst)
            && (fst == null || fst.isEmpty() || "TRANSITIONING".equals(fst) || erroTv)) {
            castStuckHandled = true;
            NativePlayerPlugin.reportError(currentUrl, 0, 0, "CAST_TV_TRAVADA",
                "[" + castSentOrigem + "] TV em " + cur + " ha " + since + "ms sem tocar | " + castStateLog,
                mMime, mReferer, mTitle);
            if (recastRetries < 1) {
                recastRetries++;
                castMsg("A TV ficou carregando — reenviando com Stop…", 5000);
                recastStopFirst = true;
                recastCurrent(recastTargetMs);
                return true;
            }
            castMsg("A TV não começou a tocar — toque em Espelhar de novo ou baixe a qualidade", 8000);
        }
        return false;
    }

    // TV parou ou congelou NO MEIO do filme — depois da janela do vigia acima, que só olha os primeiros ~90 s
    // (casos de 16–19/09/2026 na aba Bugs: posição parada com a TV "tocando"; link da Fonte 6 já em 410).
    // Link morto → fecha pedindo link NOVO ao app, que reabre o player já mandando pra TV na mesma posição;
    // travou com o link bom → reenvia o mesmo na posição. Parou sem erro no proxy = controle da TV → só avisa.
    // Devolve true quando reenviou ou fechou (o chamador não reagenda o poll).
    private boolean midFilmTick(String fst, long[] f) {
        if (castSentAtMs <= 0 || recastPending || awaitingNext || isFinishing()) return false;
        final long now = android.os.SystemClock.elapsedRealtime();
        // Parou logo depois do envio: quem cuida é o vigia do envio (reenvia 1×) — aqui não conta.
        if (now - castSentAtMs < CastStall.WATCHDOG_STOP_MS && ("STOPPED".equals(fst) || "NO_MEDIA_PRESENT".equals(fst))) return false;
        final long dur = castDurMs();
        CastStall.Event ev = castStall.onPoll(now, fst, f != null ? f[0] : -1, dur, dlnaPaused);
        if (ev == CastStall.Event.NONE) return false;
        final long wall = System.currentTimeMillis();
        final int upErr = ProxyServer.lastErrorStatus(wall - 90_000, castTvIp);
        final boolean expired = LinkExpiry.isExpired(currentUrl, wall);
        CastStall.Action act = CastStall.decide(ev, expired, upErr, castLastResendAt < 0 ? -1 : now - castLastResendAt, castResends, castStall.sinceSeek(now));
        if (act == CastStall.Action.RELINK && (offline || resumeKey == null)) act = CastStall.Action.RESEND;   // arquivo baixado não tem link novo
        NativePlayerPlugin.reportError(currentUrl, 0, upErr, ev == CastStall.Event.FROZEN ? "CAST_TV_CONGELOU" : "CAST_TV_CAIU",
            "[meio] acao=" + act + " pos=" + lastRemotePosMs + "ms dur=" + dur + "ms estado=" + fst + " vencido=" + expired
            + " erroProxy=" + upErr + " reenvios=" + castResends
            + " || tv{" + ProxyServer.trafficSummary(wall - 90_000, castTvIp) + "}", mMime, mReferer, mTitle);
        if (act == CastStall.Action.RESEND) {
            castResends++; castLastResendAt = now;
            castMsg(ev == CastStall.Event.FROZEN ? "A TV travou — retomando…" : "A TV parou — retomando…", 5000);
            recastStopFirst = true;
            recastStatusMsg = "Retomando na TV…";
            recastCurrent(lastRemotePosMs);
            return true;
        }
        if (act == CastStall.Action.RELINK) {
            castMsg("O link parou de responder — pegando um link novo…", 6000);
            castRelinkKey = resumeKey; castRelinkAt = now;
            finishWithResult(false, false, true);   // o app pega link novo e reabre na posição da TV (curPosMs)
            return true;
        }
        castMsg("A TV parou o vídeo — toque em Espelhar de novo pra continuar", 8000);
        return false;
    }

    // Status do overlay COM o título do que está na TV:
    // "Shangri-La Frontier — T1 E35 — Reproduzindo na TV (DLNA)".
    private void setCastStatus(String s) {
        if (castStatusTv == null) return;
        String t = mTitle != null && !mTitle.isEmpty() ? mTitle + " — " : "";
        castStatusTv.setText(t + s);
    }

    // "Volume": mostra a barra já com o volume ATUAL da TV (GetVolume); esconder = tocar de
    // novo. Soltar a barra → remoteVolumeSet.
    private void toggleVolumeBar() {
        if (volSeek == null) return;
        if (castMode == CAST_NONE) { castMsg("Só vale com a TV conectada", 2500); return; }
        if (volSeek.getVisibility() == View.VISIBLE) { volSeek.setVisibility(View.GONE); return; }
        if (castMode == CAST_DLNA && dlnaRenderCtrl == null) {
            castMsg("Esta TV não expõe controle de volume por DLNA (RenderingControl) — use o controle dela", 6000);
            NativePlayerPlugin.reportError(currentUrl, 0, 0, "CAST_VOLUME_INDISPONIVEL", "[volume] TV sem RenderingControl ctrl=" + dlnaCtrl, mMime, mReferer, mTitle);
            return;
        }
        volSeek.setVisibility(View.VISIBLE);
        if (castMode == CAST_CC) {
            try {
                com.google.android.gms.cast.framework.CastSession s = castSessionManager != null ? castSessionManager.getCurrentCastSession() : null;
                if (s != null) { volSeek.setProgress((int) Math.round(s.getVolume() * 100)); volKnown = true; }
            } catch (Exception ignored) {}
            return;
        }
        castMsg("Lendo volume da TV…", 1500);
        final String rc = dlnaRenderCtrl; final int gen = castGen;
        new Thread(() -> {
            int v = -1; String err = null;
            try { v = DlnaCastPlugin.getVolumeSync(rc); } catch (Exception e) { err = e.getMessage() != null ? e.getMessage() : e.toString(); }
            final int fv = v; final String fe = err;
            runOnUiThread(() -> {
                if (gen != castGen || volSeek == null) return;
                if (fv >= 0) { if (!volSeeking) volSeek.setProgress(fv); volKnown = true; castMsg(volumeLabel(fv), 1500); }
                else if (fe != null) {
                    castMsg("Não consegui ler o volume: " + fe, 4000);
                    NativePlayerPlugin.reportError(currentUrl, 0, 0, "CAST_VOLUME_FALHOU", "[volume] GetVolume erro=" + fe, mMime, mReferer, mTitle);
                }
            });
        }).start();
    }

    private void remoteVolumeSet(final int vol) {
        if (castMode == CAST_CC) {
            try {
                com.google.android.gms.cast.framework.CastSession s = castSessionManager != null ? castSessionManager.getCurrentCastSession() : null;
                if (s != null) s.setVolume(vol / 100.0);
                castMsg(volumeLabel(vol), 1200);
            } catch (Exception e) { castMsg("Chromecast recusou volume: " + e.getMessage(), 4000); }
            return;
        }
        if (castMode != CAST_DLNA || dlnaRenderCtrl == null) return;
        final String rc = dlnaRenderCtrl;
        new Thread(() -> {
            String err = null;
            try { DlnaCastPlugin.setVolumeSync(rc, vol); } catch (Exception e) { err = e.getMessage() != null ? e.getMessage() : e.toString(); }
            final String fe = err;
            runOnUiThread(() -> {
                if (fe == null) castMsg(volumeLabel(vol), 1200);
                else {
                    castMsg("TV recusou volume: " + fe, 5000);
                    NativePlayerPlugin.reportError(currentUrl, 0, 0, "CAST_VOLUME_FALHOU", "[volume] SetVolume " + vol + " erro=" + fe, mMime, mReferer, mTitle);
                }
            });
        }).start();
    }

    // "−"/"+" do overlay: ±10 % do volume da TV sem abrir a barra. Base = alvo do último
    // toque (se foi há <4s → toques em sequência SOMAM), senão a barra (se já reflete a
    // TV), senão lê na TV antes de aplicar. Mesmas guardas do toggleVolumeBar.
    private void remoteVolumeBy(final int delta) {
        if (castMode == CAST_NONE) { castMsg("Só vale com a TV conectada", 2500); return; }
        if (castMode == CAST_DLNA && dlnaRenderCtrl == null) {
            castMsg("Esta TV não expõe controle de volume por DLNA (RenderingControl) — use o controle dela", 6000);
            NativePlayerPlugin.reportError(currentUrl, 0, 0, "CAST_VOLUME_INDISPONIVEL", "[volume] TV sem RenderingControl ctrl=" + dlnaCtrl, mMime, mReferer, mTitle);
            return;
        }
        long agora = android.os.SystemClock.elapsedRealtime();
        if (remoteVolTarget >= 0 && agora - remoteVolAppliedAt < 4000) { applyVolumeDelta(remoteVolTarget, delta); return; }
        if (volKnown && volSeek != null) { applyVolumeDelta(volSeek.getProgress(), delta); return; }
        if (castMode == CAST_CC) {
            int cur = 50;
            try {
                com.google.android.gms.cast.framework.CastSession s = castSessionManager != null ? castSessionManager.getCurrentCastSession() : null;
                if (s != null) cur = (int) Math.round(s.getVolume() * 100);
            } catch (Exception ignored) {}
            applyVolumeDelta(cur, delta);
            return;
        }
        castMsg("Lendo volume da TV…", 1500);
        final String rc = dlnaRenderCtrl; final int gen = castGen;
        new Thread(() -> {
            int v = -1; String err = null;
            try { v = DlnaCastPlugin.getVolumeSync(rc); } catch (Exception e) { err = e.getMessage() != null ? e.getMessage() : e.toString(); }
            final int fv = v; final String fe = err;
            runOnUiThread(() -> {
                if (gen != castGen) return;
                if (fv >= 0) applyVolumeDelta(fv, delta);
                else {
                    castMsg("Não consegui ler o volume: " + fe, 4000);
                    NativePlayerPlugin.reportError(currentUrl, 0, 0, "CAST_VOLUME_FALHOU", "[volume] GetVolume (−/+) erro=" + fe, mMime, mReferer, mTitle);
                }
            });
        }).start();
    }

    private void applyVolumeDelta(int base, int delta) {
        final int target = Math.max(0, Math.min(100, base + delta));
        remoteVolTarget = target; remoteVolAppliedAt = android.os.SystemClock.elapsedRealtime();
        volKnown = true;
        if (volSeek != null && !volSeeking) volSeek.setProgress(target);
        castMsg(volumeLabel(target), 1200);   // remoteVolumeSet repete o mesmo texto ao confirmar (sem piscar) ou mostra "TV recusou volume"
        remoteVolumeSet(target);
    }

    // Rótulo do botão = qualidade ATUAL na TV: a variante que o proxy ENTREGOU (HLS) ou
    // a altura do arquivo (MP4). Enquanto ninguém confirmou (segundos após o envio) cai
    // na escolhida pelo usuário; sem nada = "Máx" (padrão: maior bandwidth). Antes
    // mostrava "Máx" fixo — não dizia se a TV estava em 720p ou 360p.
    private void updateCastQualityLabel() {
        if (castQualityBtn == null) return;
        String q = castDeliveredH > 0 ? QualidadeDaImagem.rotulo(castDeliveredW, castDeliveredH)
            : castQualityH > 0 ? QualidadeDaImagem.rotulo(castQualityW, castQualityH) : "Máx";
        castQualityBtn.setText("Qualidade: " + q);
    }

    // Descobre a altura que a TV está recebendo e atualiza o rótulo quando mudar.
    // HLS: o proxy registra a variante que serviu no master do cast (prewarm já
    // preenche; a TV pede o master logo após o SetAVTransportURI). MP4/arquivo: não há
    // variantes — usa a altura que o player local reportou ou lê o arquivo (thread).
    private void refreshCastDeliveredHeight() {
        if (castMode == CAST_NONE || currentUrl == null) return;
        int h = ProxyServer.deliveredHeight(currentUrl), w = ProxyServer.deliveredWidth(currentUrl);
        if (h <= 0 && !isHlsCurrent()) {
            if (localVideoH > 0) { h = localVideoH; w = localVideoW; }
            else if (!fileHeightPending) { fileHeightPending = true; readFileHeightAsync(currentUrl); }
        }
        if (h != castDeliveredH || w != castDeliveredW) { castDeliveredH = h; castDeliveredW = w; updateCastQualityLabel(); }
    }

    private void readFileHeightAsync(final String url) {
        new Thread(() -> {
            int h = 0, w = 0;
            android.media.MediaMetadataRetriever mr = new android.media.MediaMetadataRetriever();
            try {
                if (url.startsWith("content://")) mr.setDataSource(this, android.net.Uri.parse(url));
                else if (url.startsWith("file://")) mr.setDataSource(new java.net.URI(url).getPath());
                else return;   // MP4 de rede: ler custaria baixar — fica com o player local (onVideoSizeChanged)
                String s = mr.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT);
                if (s != null) h = Integer.parseInt(s.trim());
                s = mr.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH);
                if (s != null) w = Integer.parseInt(s.trim());
            } catch (Exception ignored) {
            } finally {
                try { mr.release(); } catch (Exception ignored) {}
                final int fh = h, fw = w;
                runOnUiThread(() -> {
                    fileHeightPending = false;
                    if (fh > 0 && url.equals(currentUrl) && castMode != CAST_NONE && localVideoH <= 0) { localVideoH = fh; localVideoW = fw; }
                    refreshCastDeliveredHeight();
                });
            }
        }).start();
    }

    // URL de REDE (passa pelo proxy): http(s) ou o master sintetizado synth:// (ver
    // SynthMaster/ProxyServer) — sem isso o synth caía em "arquivo local" (DefaultDataSource,
    // sem proxy) e morria em ERROR_CODE_FAILED_RUNTIME_CHECK.
    static boolean isNetUrl(String u) {
        return u != null && (u.startsWith("http://") || u.startsWith("https://") || u.startsWith("synth://"));
    }

    // O link ATUAL é HLS (master com variantes) ou arquivo único (MP4/content://)?
    private boolean isHlsCurrent() {
        String url = currentUrl;
        boolean rede = isNetUrl(url);
        String lu = url != null ? url.toLowerCase() : "";
        return rede && ((mMime != null && mMime.toLowerCase().contains("mpegurl"))
            || lu.contains(".m3u8") || lu.contains("master") || lu.contains("/m3/") || lu.contains(".txt") || lu.contains("playlist"));
    }

    // Qualidade NA TV. O proxy entrega UMA variante pro cast (a TV não faz ABR):
    // padrão = maior bandwidth. Aqui lista as alturas do master + "Máxima"; escolher
    // reenvia a mídia atual pra TV (mesma sessão) na posição em que ela está, com
    // q=<altura> na URL — a TV recarrega já na qualidade nova.
    private void showCastQuality() {
        if (castMode == CAST_NONE) { castMsg("Só vale com a TV conectada", 2500); return; }
        final String url = currentUrl;
        if (!isHlsCurrent()) {
            castMsg("Este vídeo é arquivo único (MP4" + (castDeliveredH > 0 ? " em " + QualidadeDaImagem.rotulo(castDeliveredW, castDeliveredH) : "") + ") — não tem variantes de qualidade", 4000);
            return;
        }
        castMsg("Lendo qualidades do vídeo…", 0);
        final String ref = mReferer;
        new Thread(() -> {
            java.util.List<int[]> vars = ProxyServer.variantsOf(url);
            if (vars.isEmpty()) { ProxyServer.prewarm(url, ref, 0); vars = ProxyServer.variantsOf(url); }
            final java.util.List<int[]> fv = vars;
            runOnUiThread(() -> {
                progressHandler.removeCallbacks(hideCastMsg);
                if (castMsgTv != null) castMsgTv.setVisibility(View.GONE);
                if (fv.isEmpty()) { castMsg("Não achei variantes no master deste link", 4000); return; }
                final String[] labels = new String[fv.size() + 1];
                labels[0] = "Máxima (padrão)" + (castQualityH == 0 && castDeliveredH > 0 ? " = " + QualidadeDaImagem.rotulo(castDeliveredW, castDeliveredH) : "") + (castQualityH == 0 ? "   ✓" : "");
                for (int i = 0; i < fv.size(); i++) {
                    int[] v = fv.get(i);   // {altura, bandwidth, largura}: escolhe pela altura, mostra a classe
                    labels[i + 1] = (v[0] > 0 ? QualidadeDaImagem.rotulo(v[2], v[0]) : "?") + "  ·  " + (v[1] / 1000) + " kbps" + (castQualityH == v[0] ? "   ✓" : "");
                }
                new AlertDialog.Builder(this).setTitle("Qualidade na TV").setItems(labels, (d, i) -> {
                    int h = i == 0 ? 0 : fv.get(i - 1)[0];
                    if (h == castQualityH) return;
                    castQualityH = h;
                    castQualityW = i == 0 ? 0 : fv.get(i - 1)[2];
                    // Até a TV pedir o master de novo, o valor "entregue" é o da qualidade
                    // anterior → esquece e mostra a escolhida; o poll confirma depois.
                    castDeliveredH = 0; castDeliveredW = 0; ProxyServer.forgetDelivered(url);
                    updateCastQualityLabel();
                    castMsg("Trocando qualidade na TV…", 4000);
                    NativePlayerPlugin.reportError(url, 0, 0, "CAST_QUALIDADE",
                        "[qualidade] escolhida=" + (h > 0 ? h + "p" : "max") + " posTV=" + lastRemotePosMs + "ms castMode=" + castMode, mMime, ref, mTitle);
                    // Mesma sessão, nova URL (q=) — DLNA via recast; Chromecast via load().
                    recastCurrent(lastRemotePosMs);
                }).show();
            });
        }).start();
    }

    private void updatePlayIcon(boolean playing) {
        if (castPlayBtn != null) castPlayBtn.setText(playing ? SYM_PAUSE : SYM_PLAY);
        refreshMediaNotification();   // ⏯ da notificação acompanha o estado real da TV
    }

    // Reflete a posição do remoto na barra (em segundos); não mexe enquanto o user arrasta.
    private void updateCastSeek() {
        if (castSeek == null || castSeeking) return;
        int dur = (int) (castDurMs() / 1000);
        if (dur > 0) { castSeek.setMax(dur); castSeek.setProgress((int) (lastRemotePosMs / 1000)); }
    }

    // "Volume ▮▮▮▮▯▯▯▯▯▯ 40" — símbolos de texto (pedido 07/09/2026: sem emoji no overlay).
    private static String volumeLabel(int vol) {
        int v = Math.max(0, Math.min(100, vol));
        int cheios = Math.round(v / 10f);
        StringBuilder sb = new StringBuilder("Volume ");
        for (int i = 0; i < 10; i++) sb.append(i < cheios ? '▮' : '▯');
        return sb.append(' ').append(v).toString();
    }

    private String fmtClock(long ms) {
        long s = Math.max(0, ms) / 1000;
        return String.format(java.util.Locale.US, "%d:%02d:%02d", s / 3600, (s % 3600) / 60, s % 60);
    }

    // Atualiza o tempo no overlay (CC lê do RemoteMediaClient; DLNA faz GetPositionInfo).
    private final Runnable castPoll = new Runnable() {
        @Override public void run() {
            if (castMode == CAST_CC) {
                com.google.android.gms.cast.framework.media.RemoteMediaClient r = rmc();
                if (r != null) { lastRemotePosMs = r.getApproximateStreamPosition(); lastRemoteDurMs = r.getStreamDuration(); updatePlayIcon(r.isPlaying()); }
                if (castTimeTv != null) castTimeTv.setText(fmtClock(lastRemotePosMs) + " / " + fmtClock(castDurMs()));
                updateCastSeek();
                refreshCastDeliveredHeight();
                progressHandler.postDelayed(this, 1000);
            } else if (castMode == CAST_DLNA && dlnaCtrl != null) {
                final String c = dlnaCtrl;
                final int gen = castGen;
                // Poll SERIALIZADO: agenda o próximo ciclo só DEPOIS que este terminar.
                // O postDelayed fixo (antigo) não esperava a thread anterior → quando a
                // TV demorava (TRANSITIONING no início) as chamadas SOAP empilhavam e
                // afogavam o controle UPnP da TV → travava/dava timeout. Serializando,
                // no máximo 1 par de chamadas fica em voo por vez.
                new Thread(() -> {
                    long[] pd; try { pd = DlnaCastPlugin.getPositionSync(c); } catch (Exception e) { pd = null; }
                    // Estado + STATUS: "ERROR_OCCURRED" é a TV dizendo que tentou e falhou
                    // (formato/rede) — separa "carregando" de "quebrou".
                    String[] ti; try { ti = DlnaCastPlugin.getTransportInfoSync(c); } catch (Exception e) { ti = null; }
                    final long[] f = pd; final String fst = ti != null ? ti[0] : null; final String fstatus = ti != null ? ti[1] : null;
                    runOnUiThread(() -> {
                        if (castMode != CAST_DLNA || gen != castGen) return; // sessão trocou/encerrou
                        // Logo após um ±10s/±60s a TV ainda devolve a posição antiga por 1–2
                        // ciclos → não deixa o poll puxar a barra de volta.
                        boolean seekRecente = remoteSeekAppliedAt > 0 && android.os.SystemClock.elapsedRealtime() - remoteSeekAppliedAt < 3000;
                        if (recastPending) {
                            // Posição que a TV devolve aqui é da mídia ANTERIOR — descarta.
                            if (f != null && f[0] > 0 && !posVelhaReportada) {
                                posVelhaReportada = true;
                                NativePlayerPlugin.reportError(currentUrl, 0, 0, "POS_TV_VELHA",
                                    "[recast] TV ainda reportando " + f[0] + "ms (mídia anterior) — ignorado",
                                    mMime, mReferer, mTitle);
                            }
                        } else if (f != null && (f[0] > 0 || f[1] > 0)) {
                            if (!seekRecente) lastRemotePosMs = f[0];
                            if (f[1] > 0) lastRemoteDurMs = f[1];
                        }
                        // Só PAUSED_PLAYBACK é pausa real. PLAYING e TRANSITIONING (a TV
                        // ainda carregando) contam como tocando — senão o ícone virava ▶
                        // no início enquanto a TV só estava abrindo o stream.
                        if (fst != null && !fst.isEmpty()) { dlnaPaused = "PAUSED_PLAYBACK".equals(fst); updatePlayIcon(!dlnaPaused); }
                        // Vigia do envio (1º cast E troca de episódio): linha do tempo de
                        // estados, tráfego da TV no proxy, reenvio se parou/travou.
                        if (watchdogTick(fst, fstatus, f)) return;   // reenviou → startCasting já reagendou o poll
                        if (midFilmTick(fst, f)) return;             // travou no meio → reenviou (idem) ou fechou pedindo link novo
                        if (castTimeTv != null) castTimeTv.setText(fmtClock(lastRemotePosMs) + " / " + fmtClock(castDurMs()));
                        updateCastSeek();
                        refreshCastDeliveredHeight();   // proxy já serviu o master → "Qualidade: 720p"
                        progressHandler.postDelayed(castPoll, 1500); // próximo ciclo só agora
                    });
                }).start();
            }
        }
    };

    private void castViaChromecast() {
        final com.google.android.gms.cast.framework.CastContext castContext;
        try {
            castContext = com.google.android.gms.cast.framework.CastContext.getSharedInstance(this);
        } catch (Exception e) {
            android.widget.Toast.makeText(this, "Chromecast indisponível (atualize o Google Play Services).", android.widget.Toast.LENGTH_LONG).show();
            return;
        }
        // Já conectado numa sessão? carrega direto.
        com.google.android.gms.cast.framework.CastSession cur = castContext.getSessionManager().getCurrentCastSession();
        if (cur != null && cur.isConnected()) { registerCastListener(castContext); loadOnCast(cur); return; }

        // Descobre os dispositivos Cast na rede (mDNS) e lista num AlertDialog (o tema
        // desta Activity não é AppCompat, então evitamos o chooser nativo do Cast SDK).
        final androidx.mediarouter.media.MediaRouter router = androidx.mediarouter.media.MediaRouter.getInstance(this);
        final androidx.mediarouter.media.MediaRouteSelector selector = new androidx.mediarouter.media.MediaRouteSelector.Builder()
            .addControlCategory(com.google.android.gms.cast.CastMediaControlIntent.categoryForCast(
                com.google.android.gms.cast.CastMediaControlIntent.DEFAULT_MEDIA_RECEIVER_APPLICATION_ID))
            .build();
        final androidx.mediarouter.media.MediaRouter.Callback cb = new androidx.mediarouter.media.MediaRouter.Callback() {};
        router.addCallback(selector, cb, androidx.mediarouter.media.MediaRouter.CALLBACK_FLAG_PERFORM_ACTIVE_SCAN);
        castMsg("Procurando Chromecast na rede…", 0);

        progressHandler.postDelayed(() -> {
            final List<androidx.mediarouter.media.MediaRouter.RouteInfo> routes = new ArrayList<>();
            for (androidx.mediarouter.media.MediaRouter.RouteInfo r : router.getRoutes()) {
                if (r.matchesSelector(selector) && !r.isDefaultOrBluetooth()) routes.add(r);
            }
            router.removeCallback(cb);
            if (routes.isEmpty()) {
                android.widget.Toast.makeText(this, "Nenhum Chromecast encontrado — confira se está no mesmo Wi-Fi.", android.widget.Toast.LENGTH_LONG).show();
                return;
            }
            String[] names = new String[routes.size()];
            for (int i = 0; i < routes.size(); i++) names[i] = routes.get(i).getName();
            new AlertDialog.Builder(this).setTitle("Chromecast").setItems(names, (d, i) -> {
                registerCastListener(castContext);
                castConnected = false;
                castMsg("Conectando a " + routes.get(i).getName() + "…", 0);
                routes.get(i).select();
                // Se em 25s não abrir sessão, provavelmente a TV não tem Cast integrado
                // (ou a conexão Cast falhou — vale tentar de novo).
                progressHandler.postDelayed(() -> {
                    if (!castConnected) android.widget.Toast.makeText(this, "Não conectou. Tente de novo; se persistir, essa TV pode não ter Chromecast/Google Cast integrado (TV só-DLNA use a opção DLNA).", android.widget.Toast.LENGTH_LONG).show();
                }, 25000);
            }).show();
        }, 4000);
    }

    private void registerCastListener(com.google.android.gms.cast.framework.CastContext castContext) {
        castSessionManager = castContext.getSessionManager();
        if (castSessionListener != null) return;
        castSessionListener = new com.google.android.gms.cast.framework.SessionManagerListener<com.google.android.gms.cast.framework.CastSession>() {
            @Override public void onSessionStarted(com.google.android.gms.cast.framework.CastSession s, String id) { castConnected = true; updateCastButton(true); loadOnCast(s); }
            @Override public void onSessionResumed(com.google.android.gms.cast.framework.CastSession s, boolean w) { castConnected = true; updateCastButton(true); loadOnCast(s); }
            @Override public void onSessionStartFailed(com.google.android.gms.cast.framework.CastSession s, int err) {
                castConnected = true; // já respondeu (com falha) — não dispara o timeout
                updateCastButton(false);
                android.widget.Toast.makeText(PlayerActivity.this, "Falha ao conectar no Chromecast (código " + err + ").", android.widget.Toast.LENGTH_LONG).show();
            }
            @Override public void onSessionStarting(com.google.android.gms.cast.framework.CastSession s) {
                castMsg("Estabelecendo sessão Cast…", 0);
            }
            @Override public void onSessionEnding(com.google.android.gms.cast.framework.CastSession s) {}
            @Override public void onSessionEnded(com.google.android.gms.cast.framework.CastSession s, int e) { castConnected = false; updateCastButton(false); stopCasting(true); }
            @Override public void onSessionResuming(com.google.android.gms.cast.framework.CastSession s, String id) {}
            @Override public void onSessionResumeFailed(com.google.android.gms.cast.framework.CastSession s, int e) {}
            @Override public void onSessionSuspended(com.google.android.gms.cast.framework.CastSession s, int r) { castConnected = false; updateCastButton(false); }
        };
        castSessionManager.addSessionManagerListener(castSessionListener, com.google.android.gms.cast.framework.CastSession.class);
    }

    private void loadOnCast(com.google.android.gms.cast.framework.CastSession session) {
        com.google.android.gms.cast.framework.media.RemoteMediaClient rmc = session.getRemoteMediaClient();
        if (rmc == null) { android.widget.Toast.makeText(this, "Chromecast conectou, mas o player remoto não respondeu.", android.widget.Toast.LENGTH_LONG).show(); return; }
        // Diagnóstico: se o receiver falhar ao tocar (fica "carregando" e vai a IDLE/erro),
        // avisa que foi formato/rede em vez de travar mudo.
        if (!castMediaCbSet) {
            castMediaCbSet = true;
            rmc.registerCallback(new com.google.android.gms.cast.framework.media.RemoteMediaClient.Callback() {
                @Override public void onStatusUpdated() {
                    com.google.android.gms.cast.framework.media.RemoteMediaClient r = rmc();
                    if (r != null && r.getPlayerState() == com.google.android.gms.cast.MediaStatus.PLAYER_STATE_IDLE
                        && r.getIdleReason() == com.google.android.gms.cast.MediaStatus.IDLE_REASON_ERROR) {
                        android.widget.Toast.makeText(PlayerActivity.this, "Chromecast: erro ao reproduzir o vídeo (formato/rede não suportado pelo receiver).", android.widget.Toast.LENGTH_LONG).show();
                    }
                }
            });
        }
        final String title = mTitle;
        // O Chromecast busca a URL sozinho e o CDN costuma bloquear (IP/fingerprint)
        // ou servir HLS gzip que o receiver não parseia → fica "carregando". Serve
        // pela LAN: o Chromecast busca do celular (refaz fetch com headers, descomprime
        // gzip, reescreve o HLS). Fallback = URL direta se não achar o IP.
        final String ip = localIp();
        // content:// (MP4 exportado) também passa pelo proxy: o Chromecast só fala HTTP.
        final String castUrl = ip != null ? ProxyServer.lan(currentUrl, mReferer, ip, castQualityH) : currentUrl;
        final String castCt = castContentType(currentUrl);
        final long startPos = player != null ? player.getCurrentPosition() : 0;
        castMsg("Enviando vídeo pro Chromecast…", 0);
        // Detecta TS vs fMP4 (.m4s / #EXT-X-MAP) num thread — o Default Media Receiver
        // dá tela preta se o hlsVideoSegmentFormat estiver errado. Depois carrega na UI.
        new Thread(() -> {
            final String vf = castCt.contains("mpegurl") ? detectHlsVideoFormat(currentUrl, mReferer)
                                                          : com.google.android.gms.cast.HlsVideoSegmentFormat.MPEG2_TS;
            runOnUiThread(() -> {
                com.google.android.gms.cast.MediaMetadata md = new com.google.android.gms.cast.MediaMetadata(com.google.android.gms.cast.MediaMetadata.MEDIA_TYPE_MOVIE);
                md.putString(com.google.android.gms.cast.MediaMetadata.KEY_TITLE, title != null ? title : "WatchMov");
                com.google.android.gms.cast.MediaInfo.Builder mib = new com.google.android.gms.cast.MediaInfo.Builder(castUrl)
                    .setStreamType(com.google.android.gms.cast.MediaInfo.STREAM_TYPE_BUFFERED)
                    .setContentType(castCt)
                    .setMetadata(md);
                if (castCt.contains("mpegurl")) {
                    boolean fmp4 = com.google.android.gms.cast.HlsVideoSegmentFormat.FMP4.equals(vf);
                    mib.setHlsVideoSegmentFormat(vf)
                       .setHlsSegmentFormat(fmp4 ? com.google.android.gms.cast.HlsSegmentFormat.FMP4
                                                 : com.google.android.gms.cast.HlsSegmentFormat.TS);
                }
                com.google.android.gms.cast.MediaLoadRequestData req = new com.google.android.gms.cast.MediaLoadRequestData.Builder()
                    .setMediaInfo(mib.build()).setAutoplay(true).setCurrentTime(startPos).build();
                rmc.load(req).setResultCallback(result -> {
                    if (result.getStatus().isSuccess()) {
                        castMsg("Tocando no Chromecast — o app vira controle.", 5000);
                        startCasting(CAST_CC, null);
                    } else {
                        android.widget.Toast.makeText(this, "Chromecast conectou mas recusou o vídeo (código " + result.getStatus().getStatusCode() + "). Formato pode não ser suportado.", android.widget.Toast.LENGTH_LONG).show();
                    }
                });
            });
        }).start();
    }

    // TS (MPEG2_TS) por padrão; fMP4 se a playlist tiver #EXT-X-MAP ou segmentos .m4s.
    // Retorna uma constante String @HlsVideoSegmentFormat (não é enum no Cast SDK).
    private String detectHlsVideoFormat(String url, String referer) {
        try {
            okhttp3.OkHttpClient c = new okhttp3.OkHttpClient();
            String body = fetchText(c, url, referer);
            if (body == null) return com.google.android.gms.cast.HlsVideoSegmentFormat.MPEG2_TS;
            if (body.contains("#EXT-X-STREAM-INF")) { // master → busca a 1ª variante
                String variant = firstUri(body, url);
                if (variant != null) { String b2 = fetchText(c, variant, referer); if (b2 != null) body = b2; }
            }
            if (body.contains("#EXT-X-MAP") || body.toLowerCase().contains(".m4s"))
                return com.google.android.gms.cast.HlsVideoSegmentFormat.FMP4;
        } catch (Exception ignored) {}
        return com.google.android.gms.cast.HlsVideoSegmentFormat.MPEG2_TS;
    }

    private String fetchText(okhttp3.OkHttpClient c, String url, String referer) {
        try {
            okhttp3.Request.Builder rb = new okhttp3.Request.Builder().url(url)
                .header("User-Agent", "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36");
            if (referer != null && !referer.isEmpty()) rb.header("Referer", referer);
            try (okhttp3.Response rp = c.newCall(rb.build()).execute()) {
                return rp.body() != null ? rp.body().string() : null;
            }
        } catch (Exception e) { return null; }
    }

    private String firstUri(String playlist, String baseUrl) {
        for (String line : playlist.split("\n")) {
            String t = line.trim();
            if (t.isEmpty() || t.startsWith("#")) continue;
            try { return t.startsWith("http") ? t : new java.net.URL(new java.net.URL(baseUrl), t).toString(); }
            catch (Exception e) { return null; }
        }
        return null;
    }

    private String castContentType(String url) {
        String p = url != null ? url.split("\\?")[0].toLowerCase() : "";
        if (p.endsWith(".m3u8") || p.contains("master") || p.contains("/m3/") || p.endsWith(".txt")) return "application/x-mpegurl";
        if (p.endsWith(".mpd")) return "application/dash+xml";
        return "video/mp4";
    }

    // ---- DLNA / UPnP (fallback) ----
    // Espelhar na TV: descobre DLNA → escolhe → manda a URL atual (a TV toca).
    private void castViaDlna() {
        castMsg("Procurando TVs na rede…", 0);
        new Thread(() -> {
            final java.util.List<DlnaCastPlugin.Device> devs = DlnaCastPlugin.discoverSync(this, 6000);
            final String ipCel = localIp();
            // Registra SEMPRE (achou ou não). Era o buraco: a tentativa de conectar não
            // deixava rastro nenhum na aba Bugs — só Toast que sumia.
            NativePlayerPlugin.reportError(currentUrl, 0, 0, "DLNA_DESCOBERTA",
                "[dlna] " + DlnaCastPlugin.lastDiscoverySummary + " ipCelular=" + ipCel + (ipCel == null ? " (SEM Wi-Fi: a TV não alcança o celular)" : ""),
                mMime, mReferer, mTitle);
            runOnUiThread(() -> {
                if (devs.isEmpty()) {
                    String msg = DlnaCastPlugin.lastRawResponses == 0
                        ? "Nenhuma resposta na rede — ative o compartilhamento/DLNA na TV e use o mesmo Wi-Fi (roteador pode isolar dispositivos)."
                        : "Recebi " + DlnaCastPlugin.lastRawResponses + " respostas, mas nenhuma TV com DLNA compatível.";
                    castMsg(msg, 9000);
                    return;
                }
                String[] names = new String[devs.size()];
                for (int i = 0; i < devs.size(); i++) names[i] = devs.get(i).name + "  (" + devs.get(i).ip() + ")";
                new AlertDialog.Builder(this).setTitle("Enviar para a TV").setItems(names, (d, i) -> {
                    final DlnaCastPlugin.Device dev = devs.get(i);
                    final long castFromMs = player != null ? player.getCurrentPosition() : 0; // continua de onde estava
                    final String srcUrl = currentUrl, srcRef = mReferer, srcTitle = mTitle;
                    final int qH = castQualityH;
                    // A TV já lê o vídeo no SetAVTransportURI/Play: com fonte de 1 leitor (ABYS) o local para antes.
                    final boolean pausouLocal = pararLocalSeUmLeitor(srcUrl);
                    castMsg("Enviando para " + dev.name + "…", 0);
                    new Thread(() -> {
                        // A TV não alcança a URL do CDN (punycode/HLS) nem um content:// →
                        // serve pela LAN: a TV busca do celular (que refaz o fetch com headers,
                        // descomprime gzip, reescreve o HLS e fatia o MP4 exportado com Range).
                        // Fallback = URL direta.
                        final String ip = localIp();
                        final String castUrl = ip != null ? ProxyServer.lan(srcUrl, srcRef, ip, qH) : srcUrl;
                        // Pré-aquece o master pelo proxy: a LG sonda a URL ANTES de responder o
                        // SetAVTransportURI — frio, estourava o timeout ("Read timed out").
                        final String warm = ProxyServer.prewarm(srcUrl, srcRef, qH);
                        runOnUiThread(() -> castMsg("Enviando para " + dev.name + "… (a TV está lendo o vídeo)", 0));
                        String err = null; DlnaCastPlugin.CastResult cr = null;
                        long tSend = System.currentTimeMillis();
                        try { cr = DlnaCastPlugin.castSync(dev.controlUrl, castUrl, srcTitle != null ? srcTitle : "WatchMov"); }
                        catch (DlnaCastPlugin.CastException ce) { err = ce.getMessage(); cr = ce.result; }
                        catch (Exception e) { err = e.getMessage() != null ? e.getMessage() : e.toString(); }
                        final long ms = System.currentTimeMillis() - tSend;
                        final String ferr = err, fres = cr != null ? cr.toString() : "";
                        String base = "[dlna] tv=" + dev.name + "@" + dev.ip() + " ipCelular=" + ip + " q=" + (qH > 0 ? qH + "p" : "max")
                            + " volume=" + (dev.renderUrl != null ? "sim" : "NAO(sem RenderingControl)")
                            + " posLocal=" + castFromMs + "ms " + fres + " total=" + ms + "ms " + warm + " url=" + castUrl;
                        if (ferr == null) NativePlayerPlugin.reportError(srcUrl, 0, 0, "DLNA_CONECTADO", base, mMime, srcRef, srcTitle);
                        else {
                            NativePlayerPlugin.reportError(srcUrl, 0, 0, "DLNA_FALHOU", "erro=" + ferr + " " + base, mMime, srcRef, srcTitle);
                            // A TV já pode ter aceitado a mídia antes do Play estourar: sem Stop ela fica "Conectando
                            // <título>" com o celular já desconectado (25/09/2026).
                            try { DlnaCastPlugin.controlSync(dev.controlUrl, "Stop"); } catch (Exception ignored) {}
                        }
                        // Mostra o overlay JÁ (o seek leva alguns segundos) e SÓ DEPOIS
                        // dispara o seek: o startCasting incrementa o castGen, e o
                        // seekWithRetry usa esse gen como guarda — disparado antes, ele
                        // abortava sozinho e a TV começava do zero (o 1º espelhamento
                        // tem que continuar de onde o celular estava).
                        runOnUiThread(() -> {
                            castMsg(ferr == null ? "Tocando na TV — o app vira controle" : "TV recusou: " + ferr, ferr == null ? 4000 : 10000);
                            if (ferr != null) { if (pausouLocal) retomarLocal(castFromMs); return; }
                            activeDlnaRenderCtrl = dev.renderUrl;      // volume da TV (RenderingControl), se ela expõe
                            startCasting(CAST_DLNA, dev.controlUrl);
                            activeCastUrl = srcUrl;
                            armCastWatchdog("inicial", castFromMs);   // vigia: estado/tráfego/travou (antes só no recast)
                            // Continua na posição atual do reprodutor (ex.: 30min → abre em
                            // 30min). COM retry+confirmação: o Seek logo após o Play é
                            // recusado enquanto a TV carrega — sem insistir, ela tocava do 0.
                            if (castFromMs > 3000) {
                                new Thread(() -> seekWithRetry(dev.controlUrl, castFromMs, "inicial")).start();
                            }
                        });
                    }).start();
                }).show();
            });
        }).start();
    }

    // IP que a TV/Chromecast (no Wi-Fi) consegue alcançar. ANTES pegava o 1º IPv4
    // não-loopback — que num aparelho com dados móveis podia ser a interface de
    // celular (rmnet) → a TV não alcançava e dava "resource not found"/trava.
    private String localIp() {
        // 1) IP do Wi-Fi direto (o correto p/ a TV na mesma rede).
        try {
            android.net.wifi.WifiManager wm = (android.net.wifi.WifiManager) getApplicationContext().getSystemService(android.content.Context.WIFI_SERVICE);
            if (wm != null && wm.getConnectionInfo() != null) {
                int ip = wm.getConnectionInfo().getIpAddress(); // little-endian
                if (ip != 0) return String.format(java.util.Locale.US, "%d.%d.%d.%d", ip & 0xff, (ip >> 8) & 0xff, (ip >> 16) & 0xff, (ip >> 24) & 0xff);
            }
        } catch (Exception ignored) {}
        // 2) Fallback: endereço site-local (192.168/10/172.16-31), pulando loopback/celular.
        try {
            for (java.util.Enumeration<java.net.NetworkInterface> en = java.net.NetworkInterface.getNetworkInterfaces(); en.hasMoreElements();) {
                java.net.NetworkInterface ni = en.nextElement();
                if (ni.isLoopback() || !ni.isUp()) continue;
                for (java.util.Enumeration<java.net.InetAddress> ia = ni.getInetAddresses(); ia.hasMoreElements();) {
                    java.net.InetAddress a = ia.nextElement();
                    if (a instanceof java.net.Inet4Address && a.isSiteLocalAddress()) return a.getHostAddress();
                }
            }
        } catch (Exception ignored) {}
        return null; // sem IP LAN confiável → chamador usa a URL direta
    }

    private void showLinks() {
        if (urls == null || urls.length == 0) return;
        String[] labels = new String[urls.length];
        for (int i = 0; i < urls.length; i++) {
            String m = (mimes != null && i < mimes.length && mimes[i] != null) ? mimes[i] : "";
            String tag = m.contains("mpegurl") ? "HLS" : m.contains("dash") ? "DASH" : "MP4";
            String q = (qualities != null && i < qualities.length && qualities[i] != null && !qualities[i].isEmpty()) ? qualities[i] : qualityFromUrl(urls[i]);
            labels[i] = "Link " + (i + 1) + " (" + tag + ")" + (q.isEmpty() ? "" : " " + q) + (urls[i].equals(currentUrl) ? "  ✓" : "");
        }
        final long pos = player != null ? player.getCurrentPosition() : 0;   // continua no mesmo tempo
        new AlertDialog.Builder(this)
            .setTitle(allLabeled(qualities, urls.length) ? "Qualidade" : "Trocar link")
            .setItems(labels, (d, i) -> playUrl(urls[i], mimes != null && i < mimes.length ? mimes[i] : null, pos))
            .show();
    }

    // Referer/Origin do episódio ATUAL nos requests do player (muda no loadNextInPlace).
    private void applyRefererHeaders(String referer) {
        if (httpFactory == null) return;
        Map<String, String> headers = new HashMap<>();
        if (referer != null && !referer.isEmpty()) {
            headers.put("Referer", referer);
            try { headers.put("Origin", new java.net.URL(referer).getProtocol() + "://" + new java.net.URL(referer).getHost()); } catch (Exception ignored) {}
        }
        httpFactory.setDefaultRequestProperties(headers);
    }

    // "Próximo episódio": pede o link do próximo ao JS SEM fechar o player. Se o JS
    // não responder (ex.: o ep ainda não tem link capturado → precisa do servidor),
    // cai no comportamento antigo (fecha devolvendo "next") depois do timeout.
    private void requestNext(boolean fromCast) { requestNext(fromCast, false); }

    // `auto` = disparado pelo minuto final (progressTick). Sem link do próximo, o auto NÃO
    // cai no fluxo antigo (fechar o player e abrir o servidor) — fica no episódio.
    private void requestNext(boolean fromCast, boolean auto) {
        if (awaitingNext) return;
        // Qualquer pedido do próximo (⏭ da barra, "Próximo episódio" do espelhamento, notificação) faltando até 2 min
        // marca o atual — o Continuar voltava num ep visto até os créditos (20/10/2026). Desmarcado à mão fica.
        if (!watched && !userUnwatched && marcas.proximoMarcaAssistido(curPosMs(), curDurMs())) setWatched(true);
        if (fromCast) {
            castMsg(auto ? "Avançando pro próximo episódio na TV…" : "Trocando de episódio na TV…", 4000);
            NativePlayerPlugin.reportError(currentUrl, 0, 0, "NEXT_CAST_CLICADO",
                "[recast] " + (auto ? "auto (falta 1 min)" : "clique") + ": castMode=" + castMode + " activeCastMode=" + activeCastMode
                + " ctrl=" + (activeDlnaCtrl != null), mMime, mReferer, mTitle);
        }
        saveResume();   // garante a posição do ep que está saindo na chave DELE
        autoNextPending = auto;
        if (!NativePlayerPlugin.requestNext(auto)) {
            if (auto) { autoNextPending = false; return; }   // ninguém pra resolver o link → fica no ep
            finishWithResult(true, false); return;
        }
        awaitingNext = true;
        progressHandler.removeCallbacks(progressTick);
        status.setText("Carregando próximo episódio…");
        status.setVisibility(View.VISIBLE);
        if (castStatusTv != null && castMode != CAST_NONE) setCastStatus("Carregando próximo episódio…");
        progressHandler.postDelayed(nextTimeout, 9000);
    }

    // O JS não devolveu o próximo ep a tempo (sem link capturado) → fluxo antigo.
    private final Runnable nextTimeout = new Runnable() {
        @Override public void run() {
            if (!awaitingNext) return;
            awaitingNext = false;
            if (autoNextPending) { stayOnEpisode(); return; }   // auto sem resposta: fica no ep
            castFollowNext = activeCastMode != CAST_NONE && !localOnly;   // reabre já espelhando
            finishWithResult(true, false);
        }
    };

    // Auto-avanço sem link do próximo: desfaz o "Carregando próximo episódio…" e segue no ep.
    private void stayOnEpisode() {
        autoNextPending = false;
        progressHandler.removeCallbacks(nextTimeout);
        progressHandler.removeCallbacks(progressTick);
        progressHandler.postDelayed(progressTick, 5000);
        if (status != null) status.setVisibility(View.GONE);
        if (castStatusTv != null && castMode != CAST_NONE) setCastStatus(castMode == CAST_CC ? "Reproduzindo no Chromecast" : "Reproduzindo na TV (DLNA)");
    }

    // Troca o episódio SEM recriar a Activity: o player toca o novo link e, se há
    // espelhamento ativo, a mesma sessão recebe a nova mídia. url == null significa
    // que o JS não achou link pro próximo ep → cai no fluxo antigo (fecha o player).
    public void loadNextInPlace(final String url, final String referer, final String mime,
                                final String title, final String[] nUrls, final String[] nMimes,
                                final String[] nQualities, final boolean nHasNext, final String key,
                                final long startMs, final boolean nOffline, final boolean nWatched,
                                final boolean nDownloaded, final String nFonte,
                                final String[] nServidorOpcoes, final String nServidorAtual) {
        runOnUiThread(() -> {
            progressHandler.removeCallbacks(nextTimeout);
            if (!awaitingNext) return;
            awaitingNext = false;
            if (url == null || url.isEmpty()) {   // JS não resolveu (sem link capturado/baixado)
                if (autoNextPending) { stayOnEpisode(); return; }   // auto: fica no episódio
                castFollowNext = activeCastMode != CAST_NONE && !localOnly;   // comportamento antigo
                finishWithResult(true, false);
                return;
            }
            autoNextPending = false; autoNextDone = false;   // episódio novo: os 30 s finais dele valem de novo
            saveResume();                       // posição final do ep anterior
            resumeKey = key;                    // a partir daqui salva na chave do NOVO ep
            // AVANÇAR = COMEÇAR DO ZERO. Não herda posição salva do ep seguinte: a TV
            // abria o ep novo em 0:50:19 (o tempo do anterior, gravado na chave errada
            // pelas versões antigas). Retomar de onde parou continua valendo quando o
            // usuário ABRE o episódio pela lista — só o "Próximo" começa do início.
            if (resumeKey != null && resumePrefs != null) resumePrefs.edit().remove(resumeKey).apply();
            // Player novo: episódio novo = contagem nova, botões fora da tela e as marcas DELE.
            contagem = new PlayerMarcas.Contagem();
            esconderProximo(); esconderPular();
            carregarMarcas(key);
            puloCanceladoDe = -1; puloCanceladoAte = -1;   // episódio novo: o "Pular" dele aparece de novo
            final long start = 0;
            mReferer = referer;
            applyRefererHeaders(referer);
            mMime = mime; mTitle = title;
            urls = nUrls; mimes = nMimes; qualities = nQualities;
            hasNext = nHasNext; offline = nOffline; downloaded = nDownloaded || nOffline; fonteRotulo = nFonte;
            servidorOpcoes = nServidorOpcoes;
            if (nServidorAtual != null && !nServidorAtual.isEmpty()) servidorAtual = nServidorAtual;
            watched = nWatched; userUnwatched = false;
            updateSourceUi(); updateWatchedUi();
            triedUrls.clear(); errorHandled = false;
            if (wmTitleTv != null) wmTitleTv.setText(title);
            if (activeCastMode != CAST_NONE && !localOnly) { activeCastKey = key; activeCastTitle = title; }
            if (watchedBtn != null) watchedBtn.setColorFilter(watched ? Color.parseColor("#4ADE80") : Color.WHITE);
            refreshShareBtn();                  // o novo ep pode não ter MP4 exportado
            if (nextBtn != null) nextBtn.setVisibility(hasNext ? View.VISIBLE : View.GONE);
            if (nextCastBtn != null) nextCastBtn.setVisibility(hasNext ? View.VISIBLE : View.GONE);
            // Zera o tempo do remoto: o overlay mostrava o tempo do ep ANTERIOR (a TV
            // devolve 0/0 enquanto carrega e o poll só sobrescreve com valor > 0).
            lastRemotePosMs = 0; lastRemoteDurMs = 0; recastRetries = 0;
            recastTargetMs = 0; posVelhaReportada = false;
            remoteSeekTarget = 0; remoteSeekAppliedAt = 0;
            if (castTimeTv != null) castTimeTv.setText(fmtClock(0) + " / " + fmtClock(0));
            updateCastSeek();
            // Espelhando: o local NÃO toca (os dois puxariam o mesmo HLS pelo mesmo
            // proxy). Parar o espelhamento devolve o áudio/play local.
            castSilentStart = activeCastMode != CAST_NONE && !localOnly;   // localOnly: esta tela não mexe na TV
            // Teto do aparelho (26/09/2026): o próximo episódio já abre abaixo da altura que não mostra imagem aqui.
            String nextUrl = url, nextMime = mime;
            int teto = castSilentStart ? 0 : tetoVideo(key);
            if (teto > 0 && LiveQuality.currentHeight(url, urls, qualities) >= teto) {
                int b = LiveQuality.bestIndex(url, urls, qualities, teto);
                if (b >= 0) { nextUrl = urls[b]; nextMime = mimes != null && b < mimes.length ? mimes[b] : mime; }
            }
            playUrl(nextUrl, nextMime, start);
            if (activeCastMode != CAST_NONE && !localOnly) recastCurrent(start);
            refreshMediaNotification();   // título/⏭ do novo episódio
        });
    }

    // Buffering DEPOIS de já ter tocado = engasgo. Não contam: o 1º carregamento de cada link (everReady zera
    // no playUrl) e a espera logo depois de um seek do usuário (seekAtMs).
    private void noteStall(int state) {
        if (player == null) return;
        long now = System.currentTimeMillis();
        if (state == androidx.media3.common.Player.STATE_READY) {
            everReady = true;
            if (stallStartMs > 0) {
                long dur = now - stallStartMs; stallStartMs = 0;
                stallCount++; stallTotalMs += dur;
                if (now - lastStallReportMs >= 60_000) {
                    lastStallReportMs = now;
                    String tipo = currentUrl == null ? "?" : currentUrl.contains("/abyss/") ? "abyss" : (mMime != null && mMime.toLowerCase().contains("mpegurl")) || currentUrl.toLowerCase().contains(".m3u8") ? "hls" : "outro";
                    NativePlayerPlugin.reportError(currentUrl, 0, 0, "PLAYER_ENGASGOU",
                        "[engasgo] " + dur + "ms agora | total " + stallCount + "x/" + (stallTotalMs / 1000) + "s nesta sessão"
                            + " | pos=" + (player.getCurrentPosition() / 1000) + "s bufAntes=" + stallBufAheadMs + "ms"
                            + " | tipo=" + tipo + " altura=" + localVideoH + "p offline=" + offline,
                        mMime, mReferer, mTitle);
                }
            }
        } else if (state == androidx.media3.common.Player.STATE_BUFFERING && everReady && stallStartMs == 0 && now - seekAtMs > 2000) {
            stallStartMs = now;
            stallBufAheadMs = Math.max(0, player.getBufferedPosition() - player.getCurrentPosition());
        } else if (state == androidx.media3.common.Player.STATE_ENDED || state == androidx.media3.common.Player.STATE_IDLE) {
            stallStartMs = 0;
        }
    }

    private void finishWithResult(boolean next, boolean server) { finishWithResult(next, server, false); }

    private void finishWithResult(boolean next, boolean server, boolean recapture) { finishWithResult(next, server, recapture, null); }

    private void finishWithResult(boolean next, boolean server, boolean recapture, String serverId) {
        finishWithResult(next, server, recapture, serverId, 0);
    }

    private void finishWithResult(boolean next, boolean server, boolean recapture, String serverId, int serverOpt) {
        saveResume();
        Intent data = new Intent();
        data.putExtra(RESULT_POSITION, curPosMs());   // espelhando = posição da TV
        data.putExtra(RESULT_URL, currentUrl);
        data.putExtra(RESULT_NEXT, next);
        data.putExtra(RESULT_SERVER, server);
        data.putExtra(RESULT_RECAPTURE, recapture);
        data.putExtra(RESULT_SERVER_ID, serverId);
        if (serverOpt > 0) data.putExtra(RESULT_SERVER_OPT, serverOpt);
        if (episodioEscolhido != null) {
            data.putExtra(RESULT_EPISODIO, episodioEscolhido);
            data.putExtra(RESULT_EPISODIO_VISTO, episodioEscolhidoVisto);
        }
        data.putExtra(RESULT_WATCHED, watched); // estado final do "assistido" (fonte da verdade no fechar)
        data.putExtra(RESULT_WATCHED_KEY, resumeKey);   // …e de qual episódio ele é
        setResult(RESULT_OK, data);
        resultSaved = true;
        finish();
    }

    // Botão do servidor (pedido dele 17/10/2026) + pasta de opções internas (17/12/2026):
    // popup com "Abrir servidores" e os servidores do título. Servidor com 2+ opções conhecidas
    // abre a sublista com "← Voltar" e as opções (✓ na atual); clicar na atual busca de novo e
    // clicar em outra já troca direto pra ela. Sem lista, abre a aba de servidores direto.
    private void abrirServidores() {
        final PlayerServidores p = PlayerServidores.de(servidores, servidorAtual, servidorOpcoes);
        if (p.soAbrirServidores()) { finishWithResult(false, true); return; }
        new AlertDialog.Builder(this)
            .setTitle("Servidor")
            .setItems(p.nomes, (d, w) -> {
                if (p.ids[w] == null) { finishWithResult(false, true); return; }
                String escolhido = p.ids[w];
                if (p.temPasta(escolhido)) {
                    abrirOpcoesDoServidor(p, escolhido);
                    return;
                }
                android.util.Log.i("WatchMov", "servidor: " + servidorAtual + " → " + escolhido);
                finishWithResult(false, false, false, escolhido, 0);
            })
            .show();
    }

    private void abrirOpcoesDoServidor(final PlayerServidores p, final String serverId) {
        final PlayerServidores.Sublista sub = p.pastaDe(serverId);
        if (sub == null) {
            finishWithResult(false, false, false, serverId, 0);
            return;
        }
        new AlertDialog.Builder(this)
            .setTitle(sub.titulo)
            .setItems(sub.itens, (d, w) -> {
                int opt = sub.indices[w];
                if (opt == 0) { abrirServidores(); return; }
                android.util.Log.i("WatchMov", "servidor: " + servidorAtual + " → " + serverId + " opção #" + opt);
                finishWithResult(false, false, false, serverId, opt);
            })
            .show();
    }

    // Voltar (player novo, 17/10/2026 — pedido dele: "com os botões aparecendo … deveria só minimizar os botões" e
    // "com a tela minimizada aí sim ele deveria voltar"). Painel ⚙ e contagem do próximo fecham antes; esconder os
    // controles é só na TV (no celular o voltar segue saindo, como antes).
    @Override
    public void onBackPressed() {
        int acao = PlayerMarcas.acaoDoVoltar(painelAberto() || episodiosAberto(), proximoNaTela(), pularNaTela(),
            view != null && view.isControllerFullyVisible(), tvMode, castMode != CAST_NONE);
        // 0 sai · 1 fecha painel · 2 cancela contagem · 3 esconde · 4 cancela o "Pular"
        android.util.Log.i("WatchMov", "voltar: " + acao);
        switch (acao) {
            case PlayerMarcas.VOLTAR_FECHA_PAINEL:
                if (episodiosAberto()) episodios.fechar(false); else fecharPainel();
                return;
            case PlayerMarcas.VOLTAR_CANCELA_CONTAGEM: cancelarProximo(); return;
            case PlayerMarcas.VOLTAR_CANCELA_PULO: cancelarPulo(); return;
            case PlayerMarcas.VOLTAR_ESCONDE_CONTROLES: view.hideController(); return;
            default: finishWithResult(false, false);
        }
    }

    // Enviar pra TV: chegou outro título do celular com o vídeo tocando → fecha como no Voltar (salva a posição).
    void fecharPorFora() { finishWithResult(false, false); }

    // Controle da TV (W4 do app do Fire TV): com os controles escondidos ←/→ voltam/avançam 10 s, OK pausa ou
    // continua e ↑/↓ mostram os controles com o foco no play. Com os controles na tela o foco anda entre os botões
    // (Android) e cada tecla segura os controles mais 8 s. ⏪/⏩/⏯ do controle valem sempre.
    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        if (e.getAction() == KeyEvent.ACTION_DOWN
            && (e.getKeyCode() == KeyEvent.KEYCODE_DPAD_UP || e.getKeyCode() == KeyEvent.KEYCODE_DPAD_LEFT))
            setaEm = android.os.SystemClock.elapsedRealtime();   // ↑/← antes do Android mover o foco (focoLargado)
        if (tvMode && view != null && player != null && teclaTv(e)) return true;
        return super.dispatchKeyEvent(e);
    }

    private boolean teclaTv(KeyEvent e) {
        final int code = e.getKeyCode();
        final boolean down = e.getAction() == KeyEvent.ACTION_DOWN;
        final boolean primeira = down && e.getRepeatCount() == 0;
        final boolean ok = code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER
            || code == KeyEvent.KEYCODE_NUMPAD_ENTER;
        switch (code) {
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD: case KeyEvent.KEYCODE_MEDIA_REWIND:
                if (down) pularTv(code == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD ? 10000 : -10000);
                return true;
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: case KeyEvent.KEYCODE_MEDIA_PLAY: case KeyEvent.KEYCODE_MEDIA_PAUSE:
                if (primeira) alternarTv(code);
                return true;
            default:
        }
        // Player novo (17/10/2026): painel ⚙ aberto = setas/OK andam pelos blocos (foco do Android); o voltar fecha
        // (onBackPressed). O painel "Episódios" (06/11/2026) idem: setas andam pelos episódios/temporadas.
        if (painelAberto() || episodiosAberto()) return false;
        if (!view.isControllerFullyVisible()) {
            // Contagem do próximo na tela: setas ←/→ e OK ficam com os 2 botões dela ("Assistir agora"/"Cancelar").
            if (proximoNaTela() && (ok || code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_DPAD_RIGHT)) {
                View f = getCurrentFocus();
                if (f != proximoAgoraBtn && f != proximoCancelarBtn) {
                    // Sem foco no cartão (ex.: o aparelho saiu do modo de toque): OK já é o "Assistir agora";
                    // setas só põem o foco nele.
                    if (primeira) { if (ok) proximoAgoraBtn.performClick(); else proximoAgoraBtn.requestFocus(); }
                    return true;
                }
                return false;
            }
            // "Pular abertura/resumo" na tela, agora com o "Cancelar" ao lado (06/11/2026): setas ←/→ e OK ficam com os 2
            // botões, igual à contagem do próximo. Sem foco neles: OK já pula; setas só põem o foco no "Pular".
            if (pularNaTela() && (ok || code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_DPAD_RIGHT)) {
                View f = getCurrentFocus();
                if (f != pularBtn && f != pularCancelarBtn) {
                    if (primeira) { if (ok) pularBtn.performClick(); else pularBtn.requestFocus(); }
                    return true;
                }
                return false;
            }
        }
        if (view.isControllerFullyVisible()) {
            if (down) view.showController();   // renova os 8 s
            // OK com o foco largado = pausa/continua e põe o foco no play. O ← só sai quando ele foi até lá com ↑/←:
            // o play do meio some na animação de esconder, o Android larga o foco no ← e um OK nessa hora fechava o
            // player (e o controle voltava com o foco no ←, pronto pra fechar no OK seguinte).
            if (ok && focoLargado()) {
                if (primeira) { alternarTv(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE); focarPlayTv(); }
                return true;
            }
            return false;                       // setas e OK seguem pro foco dos botões
        }
        switch (code) {
            case KeyEvent.KEYCODE_DPAD_LEFT: case KeyEvent.KEYCODE_DPAD_RIGHT:
                if (down) pularTv(code == KeyEvent.KEYCODE_DPAD_RIGHT ? 10000 : -10000);
                return true;
            case KeyEvent.KEYCODE_DPAD_CENTER: case KeyEvent.KEYCODE_ENTER: case KeyEvent.KEYCODE_NUMPAD_ENTER:
                if (primeira) { alternarTv(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE); mostrarControlesTv(); }
                return true;
            case KeyEvent.KEYCODE_DPAD_UP: case KeyEvent.KEYCODE_DPAD_DOWN:
                if (primeira) mostrarControlesTv();
                return true;
            default:
                return false;
        }
    }

    private void pularTv(long delta) {
        long pos = Math.max(0, player.getCurrentPosition() + delta);
        long dur = player.getDuration();
        if (dur != C.TIME_UNSET && dur > 0) pos = Math.min(pos, Math.max(0, dur - 1000));
        player.seekTo(pos);
        long s = pos / 1000;
        avisoTv((delta > 0 ? "⏩ +" : "⏪ −") + (Math.abs(delta) / 1000) + " s   "
            + (s >= 3600 ? (s / 3600) + ":" + String.format(java.util.Locale.ROOT, "%02d", (s / 60) % 60) : String.valueOf((s / 60) % 60))
            + ":" + String.format(java.util.Locale.ROOT, "%02d", s % 60));
    }

    private void alternarTv(int code) {
        boolean tocar = code == KeyEvent.KEYCODE_MEDIA_PLAY || (code == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE && !player.getPlayWhenReady());
        if (tocar) player.play(); else player.pause();
    }

    private void mostrarControlesTv() {
        view.showController();
        focarPlayTv();
    }

    private void focarPlayTv() {
        View pp = view.findViewById(androidx.media3.ui.R.id.exo_play_pause);
        if (pp != null) pp.requestFocus();
    }

    // Foco largado pelo Android com os controles na tela: em lugar nenhum, no vídeo ou no ← sem ele ter ido até lá.
    private boolean focoLargado() {
        View f = getCurrentFocus();
        return f == null || f == view || (f == voltarBtn && !voltarPorSeta);
    }

    // Aviso curto no alto da tela (±10 s com os controles escondidos): some sozinho em 1,5 s.
    private TextView avisoTv;
    private final Runnable esconderAvisoTv = () -> { if (avisoTv != null) avisoTv.setVisibility(View.GONE); };

    private void avisoTv(String texto) {
        if (avisoTv == null) {
            avisoTv = new TextView(this);
            avisoTv.setTextColor(Color.WHITE);
            avisoTv.setTextSize(22);
            avisoTv.setPadding(40, 18, 40, 18);
            avisoTv.setBackground(pillBg());
            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP | Gravity.CENTER_HORIZONTAL);
            lp.topMargin = 48;
            ((ViewGroup) view.getParent()).addView(avisoTv, lp);
        }
        avisoTv.setText(texto);
        avisoTv.setVisibility(View.VISIBLE);
        progressHandler.removeCallbacks(esconderAvisoTv);
        progressHandler.postDelayed(esconderAvisoTv, 1500);
    }

    // ═══ Controle remoto pelo celular (pedido dele 07/11/2026) ═══════════════════════════════════════════════════════
    // O celular manda a tecla pela internet, o web da TV recebe e, com o player aberto, repassa pra cá
    // (NativePlayerPlugin.remoteKey/remoteState). O mapa das teclas fica no ControleRemoto.

    /** Tecla do celular no player. Só na thread da tela. true = o player atendeu; false = não há o que fazer aqui. */
    boolean teclaRemota(String tecla) {
        if (isFinishing() || isDestroyed()) return false;
        boolean atendeu;
        switch (ControleRemoto.acao(tecla)) {
            case ControleRemoto.TECLA: atendeu = apertarTecla(ControleRemoto.codigo(tecla)); break;
            case ControleRemoto.VOLTAR_10S: atendeu = pularRemoto(-ControleRemoto.PULO_MS); break;
            case ControleRemoto.AVANCAR_10S: atendeu = pularRemoto(ControleRemoto.PULO_MS); break;
            case ControleRemoto.PLAY_PAUSE: atendeu = playPauseRemoto(); break;
            case ControleRemoto.EP_SEGUINTE: atendeu = proximoRemoto(); break;
            case ControleRemoto.EP_ANTERIOR: atendeu = anteriorRemoto(); break;
            case ControleRemoto.ASSISTIDO: atendeu = assistidoRemoto(); break;
            default: atendeu = false;
        }
        android.util.Log.i("WatchMov", "controle remoto: " + tecla + (atendeu ? "" : " (não atendeu)"));
        return atendeu;
    }

    /** O que está tocando, pro celular (NativePlayerPlugin.remoteState). Só na thread da tela. */
    com.getcapacitor.JSObject estadoRemoto() {
        boolean aberto = !isFinishing() && !isDestroyed();
        return ControleRemoto.estado(new com.getcapacitor.JSObject(), aberto, mTitle, resumeKey,
            aberto ? curPosMs() : 0, aberto ? curDurMs() : 0, aberto && tocando());
    }

    // Seta/OK/Voltar: apertar e soltar como a tecla do controle de verdade, na janela que está com o foco — o player
    // (o próprio dispatchKeyEvent → teclaTv, sem mudar nada) ou um diálogo/lista dele por cima (Servidor, Qualidade,
    // Áudio, Links, legenda…). Seta que ninguém usou: o foco anda como o Android faria com a tecla física — chamando o
    // dispatchKeyEvent direto essa parte (ViewRootImpl) não acontece e as setas não andariam pelos botões.
    private boolean apertarTecla(int codigo) {
        if (codigo == 0) return false;
        final View janela = janelaComFoco();
        final boolean noPlayer = janela == getWindow().getDecorView();
        final long t = android.os.SystemClock.uptimeMillis();
        KeyEvent desce = teclaDoControle(t, t, KeyEvent.ACTION_DOWN, codigo);
        if (!(noPlayer ? dispatchKeyEvent(desce) : janela.dispatchKeyEvent(desce))) moverFoco(janela, codigo);
        KeyEvent sobe = teclaDoControle(t, android.os.SystemClock.uptimeMillis(), KeyEvent.ACTION_UP, codigo);
        boolean soltou = noPlayer ? dispatchKeyEvent(sobe) : janela.dispatchKeyEvent(sobe);
        // Voltar preditivo (Android 16+ com alvo 36): o Activity não chama mais o onBackPressed pela tecla → chama aqui.
        if (codigo == KeyEvent.KEYCODE_BACK && noPlayer && !soltou && !isFinishing()) onBackPressed();
        return true;
    }

    // Tecla "de mentira" com a cara da do controle da TV: fonte D-pad e repetição 0 (um toque curto, nunca segurar).
    private static KeyEvent teclaDoControle(long desceu, long quando, int acao, int codigo) {
        return new KeyEvent(desceu, quando, acao, codigo, ControleRemoto.REPETICAO, 0,
            android.view.KeyCharacterMap.VIRTUAL_KEYBOARD, 0, 0,
            android.view.InputDevice.SOURCE_DPAD | android.view.InputDevice.SOURCE_KEYBOARD);
    }

    // Janela que receberia a tecla física agora: a do player ou um diálogo/lista dele por cima (o Android entrega a
    // tecla à janela com o foco). A lista das janelas do app é API escondida do Android (WindowManagerGlobal, liberada
    // pra apps): se ela falhar, a tecla vai pro player.
    private View janelaComFoco() {
        View decor = getWindow().getDecorView();
        if (decor.hasWindowFocus()) return decor;
        try {
            Class<?> wmg = Class.forName("android.view.WindowManagerGlobal");
            java.lang.reflect.Field views = wmg.getDeclaredField("mViews");
            views.setAccessible(true);
            Object lista = views.get(wmg.getMethod("getInstance").invoke(null));
            if (lista instanceof List) for (Object o : new ArrayList<>((List<?>) lista)) {
                if (o instanceof View && o != decor && ((View) o).hasWindowFocus() && destaTela((View) o)) return (View) o;
            }
        } catch (Throwable e) {
            android.util.Log.w("WatchMov", "controle remoto: sem a lista de janelas, vai pro player: " + e);
        }
        return decor;
    }

    // A janela é do player (diálogo ou lista aberta por ele) — não da página do app nem de outro app.
    private boolean destaTela(View raiz) {
        android.content.Context c = raiz.getContext();
        while (c instanceof android.content.ContextWrapper) {
            if (c == this) return true;
            c = ((android.content.ContextWrapper) c).getBaseContext();
        }
        return false;
    }

    // O que o Android faz com a seta que ninguém usou (ViewRootImpl.performFocusNavigation): o foco vai pro vizinho
    // naquela direção (valem as buscas próprias do ⚙ e do painel Episódios); sem foco nenhum, volta pro padrão.
    @SuppressWarnings("deprecation")
    private static void moverFoco(View janela, int codigo) {
        int dir = ControleRemoto.direcaoDoFoco(codigo);
        if (dir == 0 || !(janela instanceof ViewGroup)) return;
        ViewGroup raiz = (ViewGroup) janela;
        View focado = raiz.findFocus();
        if (focado == null) {
            if (Build.VERSION.SDK_INT >= 26) raiz.restoreDefaultFocus();
            else {
                View v = android.view.FocusFinder.getInstance().findNextFocus(raiz, null, dir);
                if (v != null) v.requestFocus(dir);
            }
            return;
        }
        View v = focado.focusSearch(dir);
        if (v != null && v != focado) {
            android.graphics.Rect r = new android.graphics.Rect();
            focado.getFocusedRect(r);
            try {
                raiz.offsetDescendantRectToMyCoords(focado, r);
                raiz.offsetRectIntoDescendantCoords(v, r);
            } catch (IllegalArgumentException ignored) {}   // fora da janela: o retângulo é só uma dica
            if (v.requestFocus(dir, r)) {
                raiz.playSoundEffect(android.view.SoundEffectConstants.getContantForFocusDirection(dir));
                return;
            }
        }
        raiz.dispatchUnhandledMove(focado, dir);
    }

    // ⏪/⏩ do celular: ±10 s direto, com ou sem os controles na tela, com o aviso do ←/→ da TV (pularTv). Espelhando,
    // o −10s/+10s do overlay (quem toca é a TV).
    private boolean pularRemoto(long delta) {
        if (castMode != CAST_NONE) {
            castMsg((delta > 0 ? "+" : "−") + (Math.abs(delta) / 1000) + "s…", 1500);
            remoteSeekBy(delta);
            return true;
        }
        if (player == null) return false;
        pularTv(delta);
        return true;
    }

    // ⏯ do celular: o ⏯ do controle da TV (alternarTv); espelhando, o do overlay.
    private boolean playPauseRemoto() {
        if (castMode != CAST_NONE) { castPlayBtn.callOnClick(); return true; }
        if (player == null) return false;
        alternarTv(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE);
        return true;
    }

    // ⏭ do celular: o mesmo ⏭ da barra (ou o "Próximo episódio" do overlay, espelhando). Filme/último episódio = não
    // atende. A lista do painel Episódios é do episódio que está saindo: fecha.
    private boolean proximoRemoto() {
        if (!hasNext) return false;
        if (episodiosAberto()) episodios.fechar(true);
        (castMode != CAST_NONE ? nextCastBtn : nextBtn).callOnClick();
        return true;
    }

    // ⏮ do celular: o episódio de antes pelo caminho do painel Episódios (o player fecha devolvendo "T:E" e o app abre
    // esse, como pela página da série). No E1, o último da temporada anterior. Filme, 1º episódio da série ou série sem
    // os dados do painel (o app não mandou) = não atende.
    private boolean anteriorRemoto() {
        int[] te = EpisodiosDados.temporadaEpisodio(resumeKey);
        if (te == null || serieEps == null || awaitingNext) return false;
        int[] ant = ControleRemoto.episodioAnterior(te[0], te[1], serieEps.numeros, this::ultimoEpisodioDa);
        if (ant == null) return false;
        escolherEpisodio(ant[0], ant[1], vistoNaSerie(ant[0], ant[1]));
        return true;
    }

    // Último episódio da temporada: o total que o app mandou na abertura; sem ele, a TMDB, se o painel já buscou essa
    // temporada. 0 = não sabe.
    private int ultimoEpisodioDa(int temporada) {
        EpisodiosDados.Temporada t = serieEps.temporadas.get(temporada);
        if (t != null && t.total > 0) return t.total;
        String tmdb = TMDB_TEMPORADAS.get(EpisodiosDados.urlDaTemporada(serieEps, temporada));
        return tmdb == null ? 0 : EpisodiosDados.montar(serieEps, temporada, tmdb, null).eps.size();
    }

    // Já assistido? O que mudou aqui dentro vale mais que o que o app mandou na abertura (igual ao painel).
    private boolean vistoNaSerie(int temporada, int episodio) {
        Boolean v = vistosNaSessao.get(serieEps.tmdb + ":tv:" + temporada + ":" + episodio);
        if (v != null) return v;
        EpisodiosDados.Temporada t = serieEps.temporadas.get(temporada);
        return t != null && t.vistos.contains(episodio);
    }

    // ✓ do celular: marca o que está tocando como assistido pelo caminho dos botões do player (setWatched → evento
    // playerWatched → o app grava como sempre). Só marca — já assistido fica como está — e não pula pro fim nem fecha o
    // player: o "✓ Marcar como concluído" do overlay, sem o desmarcar.
    private boolean assistidoRemoto() {
        userUnwatched = false;
        setWatched(true);
        if (castMode != CAST_NONE) castMsg("Marcado como concluído", 2500); else avisoTv("✓ Assistido");
        return true;
    }

    // Controle remoto (07/11/2026): com o player na frente, a página do app segue viva na TV (PaginaViva) pra ouvir o
    // celular. onStart/onStop: o player na tela ou não (fechou ou o app foi pro fundo).
    @Override
    protected void onStart() {
        super.onStart();
        PaginaViva.player(true);
    }

    @Override
    protected void onStop() {
        PaginaViva.player(false);
        super.onStop();
    }

    @Override
    protected void onPause() {
        saveResume();
        // Back moderno/gesto/home nem sempre chama onBackPressed → salva aqui também.
        if (!resultSaved && player != null) {
            NativePlayerPlugin.reportProgress(currentUrl, curPosMs(), curDurMs());
            Intent data = new Intent();
            data.putExtra(RESULT_POSITION, curPosMs());
            data.putExtra(RESULT_URL, currentUrl);
            data.putExtra(RESULT_WATCHED, watched);
            data.putExtra(RESULT_WATCHED_KEY, resumeKey);
            setResult(RESULT_OK, data);
        }
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        ResolverPlugin.devolverMotor(this);
        // Fechou o vídeo sem espelhar → o motor ABYS morre junto (pedido dele 26/09/2026). Antes dependia do JS pedir
        // o stop: com a MainActivity recriada por falta de memória o JS novo não conhece o motor e ele ficava vivo.
        if (isFinishing() && !isCasting()) ResolverPlugin.encerrarMotorSemTv();
        if (current == this) current = null;
        MediaNotificationService.clearController(this);
        // Fechou o player COM a TV tocando → o serviço assume sozinho (headless): a
        // notificação segue com ⏯/Parar, o proxy continua vivo e o app reassume ao
        // reabrir. Sem espelhamento → a notificação some como antes.
        if (isCasting()) MediaNotificationService.goHeadless(this, CastSessionStore.load(this));
        else MediaNotificationService.hide(this);
        awaitingNext = false;
        progressHandler.removeCallbacks(nextTimeout);
        progressHandler.removeCallbacks(progressTick);
        progressHandler.removeCallbacks(marcasTick);
        progressHandler.removeCallbacks(castPoll);
        if (player != null) { player.release(); player = null; }
        if (castSessionManager != null && castSessionListener != null) {
            castSessionManager.removeSessionManagerListener(castSessionListener, com.google.android.gms.cast.framework.CastSession.class);
        }
        super.onDestroy();
    }

    // ---- Notificação de mídia (MediaNotificationService.Controller) ----
    // Os botões da notificação/tela bloqueada caem aqui, na UI thread.

    @Override public void onNotifSetPlaying(boolean play) {
        if (castMode == CAST_CC) {
            com.google.android.gms.cast.framework.media.RemoteMediaClient r = rmc();
            if (r != null) { if (play) r.play(); else r.pause(); }
        } else if (castMode == CAST_DLNA) {
            if (play == dlnaPaused) remotePlayPause();   // remotePlayPause é toggle → só quando muda
        } else if (player != null) {
            if (play) { player.setVolume(1f); player.play(); } else player.pause();
        }
        refreshMediaNotification();
    }

    @Override public void onNotifNext() {
        if (!hasNext) return;
        requestNext(castMode != CAST_NONE);
    }

    @Override public void onNotifSeekTo(long positionMs) {
        if (castMode != CAST_NONE) { remoteSeekTo(positionMs); lastRemotePosMs = Math.max(0, positionMs); updateCastSeek(); }
        else if (player != null) player.seekTo(Math.max(0, positionMs));
        refreshMediaNotification();
    }

    // "Parar" da notificação (só aparece espelhando): mesmo efeito do "Parar espelhamento"
    // do overlay. Sem cast (STOP da MediaSession no local) só pausa.
    @Override public void onNotifStop() {
        if (castMode == CAST_NONE) { if (player != null) player.pause(); refreshMediaNotification(); return; }
        castMsg("Parando espelhamento…", 2500);
        if (castMode == CAST_CC && castSessionManager != null) castSessionManager.endCurrentSession(true);
        else stopCasting(true);
    }

    // Estado atual → notificação. Barato de chamar (só re-posta quando algo visível muda).
    private void refreshMediaNotification() {
        if (isFinishing() || isDestroyed()) return;
        boolean cast = castMode != CAST_NONE;
        if (!cast && player == null) return;
        boolean playing = tocando(); long pos, dur; String sub;
        if (cast) {
            pos = lastRemotePosMs; dur = castDurMs();
            String onde = castMode == CAST_CC ? "no Chromecast" : "na TV (DLNA)";
            sub = (playing ? "Reproduzindo " : "Pausado ") + onde;
        } else {
            pos = player.getCurrentPosition();
            dur = player.getDuration() > 0 ? player.getDuration() : 0;
            sub = playing ? "Reproduzindo" : "Pausado";
        }
        MediaNotificationService.update(this, mTitle, sub, playing, hasNext, cast, pos, dur);
    }

    // Tocando (não pausado) — espelhando, o estado da TV. O mesmo pra notificação e pro controle remoto do celular.
    private boolean tocando() {
        if (castMode == CAST_DLNA) return !dlnaPaused;
        if (castMode == CAST_CC) {
            com.google.android.gms.cast.framework.media.RemoteMediaClient r = rmc();
            return r != null && r.isPlaying();
        }
        if (player == null) return false;
        int st = player.getPlaybackState();
        return player.getPlayWhenReady() && st != androidx.media3.common.Player.STATE_ENDED && st != androidx.media3.common.Player.STATE_IDLE;
    }

    // Android 13+: sem POST_NOTIFICATIONS a notificação de mídia não aparece. O app já
    // pede no boot (push); aqui só garante — se já foi negada de vez, não abre nada.
    private void ensureNotifPermission() {
        if (Build.VERSION.SDK_INT < 33) return;
        try {
            if (checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED)
                requestPermissions(new String[]{ android.Manifest.permission.POST_NOTIFICATIONS }, 7331);
        } catch (Exception ignored) {}
    }

    // ═══ Player novo (17/10/2026): painel ⚙, "Pular abertura/resumo" e contagem do próximo episódio ═══════════════

    // "Aguarde…" com o círculo girando (pedido dele 17/10/2026: "abri o reprodutor com o link antigo, aparece uma barra
    // carregando em círculo com um aviso, aguarde"): enquanto tenta o próximo link da lista ou pega um link novo.
    private FrameLayout aguarde;
    private TextView aguardeTxt;

    private boolean aguardeNaTela() { return aguarde != null && aguarde.getVisibility() == View.VISIBLE; }

    private void mostrarAguarde(String texto) {
        if (aguarde == null) {
            aguarde = new FrameLayout(this);
            aguarde.setBackgroundColor(Color.parseColor("#D9000000"));
            aguarde.setClickable(true);
            LinearLayout col = new LinearLayout(this);
            col.setOrientation(LinearLayout.VERTICAL);
            col.setGravity(Gravity.CENTER_HORIZONTAL);
            android.widget.ProgressBar roda = new android.widget.ProgressBar(this, null, android.R.attr.progressBarStyleLarge);
            roda.setIndeterminate(true);
            if (roda.getIndeterminateDrawable() != null)
                roda.getIndeterminateDrawable().setColorFilter(Color.parseColor("#A78BFA"), android.graphics.PorterDuff.Mode.SRC_IN);
            col.addView(roda, new LinearLayout.LayoutParams(dp(56), dp(56)));
            aguardeTxt = new TextView(this);
            aguardeTxt.setTextColor(Color.WHITE); aguardeTxt.setTextSize(18); aguardeTxt.setGravity(Gravity.CENTER);
            aguardeTxt.setShadowLayer(6, 0, 0, Color.BLACK);
            LinearLayout.LayoutParams tl = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            tl.topMargin = dp(16);
            col.addView(aguardeTxt, tl);
            aguarde.addView(col, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
            aguarde.setVisibility(View.GONE);
            ((FrameLayout) view.getParent()).addView(aguarde, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }
        aguardeTxt.setText(texto);
        if (status != null) status.setVisibility(View.GONE);
        if (view != null) view.hideController();
        aguarde.animate().cancel();
        if (aguarde.getVisibility() != View.VISIBLE) { aguarde.setAlpha(0f); aguarde.setVisibility(View.VISIBLE); }
        aguarde.animate().alpha(1f).setDuration(200).start();
    }

    private void esconderAguarde() {
        if (!aguardeNaTela()) return;
        aguarde.animate().cancel();
        aguarde.animate().alpha(0f).setDuration(180).withEndAction(() -> aguarde.setVisibility(View.GONE)).start();
    }

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private boolean painelAberto() { return painel != null && painel.getVisibility() == View.VISIBLE; }
    private boolean episodiosAberto() { return episodios != null && episodios.aberto(); }

    // ── Painel "Episódios" (pedido dele 06/11/2026) ──

    // Botão "Episódios": a lista da temporada que está tocando, com o foco no episódio atual (estado AO VIVO dele:
    // assistido e onde parou).
    private void abrirEpisodios() {
        int[] te = EpisodiosDados.temporadaEpisodio(resumeKey);
        if (episodios == null || te == null) return;
        view.hideController();
        long pos = curPosMs(), dur = curDurMs();
        int pct = dur > 0 ? (int) Math.min(100, pos * 100 / dur) : 0;
        episodios.abrir(EpisodiosDados.serieDoTitulo(mTitle), te[0], te[1], watched, pct, pos);
    }

    // Episódios de uma temporada: a TMDB direto daqui (a página do app fica congelada com o player na frente — medido
    // no emulador em 06/11/2026) + os assistidos/progresso que o app mandou na abertura + o que mudou nesta sessão.
    // Sem rede = só os números (o painel continua mostrando assistidos e o atual).
    private void carregarTemporada(final int temporada) {
        if (serieEps == null) return;
        final String url = EpisodiosDados.urlDaTemporada(serieEps, temporada);
        String guardado = TMDB_TEMPORADAS.get(url);
        if (guardado != null) { entregarTemporada(temporada, guardado); return; }
        new Thread(() -> {
            String corpo = null;
            try {
                okhttp3.Request req = new okhttp3.Request.Builder().url(url).header("User-Agent", "WatchMov-Android").build();
                try (okhttp3.Response r = clienteMarcas().newCall(req).execute()) {
                    if (r.isSuccessful() && r.body() != null) corpo = r.body().string();
                    else android.util.Log.i("WatchMov", "episódios: TMDB T" + temporada + " respondeu " + r.code());
                }
            } catch (Exception e) {
                android.util.Log.i("WatchMov", "episódios: TMDB T" + temporada + ": " + e);
            }
            if (corpo != null) TMDB_TEMPORADAS.put(url, corpo);
            final String c = corpo;
            runOnUiThread(() -> entregarTemporada(temporada, c));
        }, "wm-episodios").start();
    }

    private void entregarTemporada(int temporada, String tmdbJson) {
        if (episodios == null || serieEps == null || isFinishing()) return;
        String hoje = new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.ROOT).format(new java.util.Date());
        EpisodiosDados d = EpisodiosDados.montar(serieEps, temporada, tmdbJson, hoje);
        // Assistido/desmarcado AQUI DENTRO (⏭, "Não assistido", fim do episódio): o app ainda não sabe, o painel sabe.
        String prefixo = serieEps.tmdb + ":tv:" + temporada + ":";
        for (EpisodiosDados.Ep e : d.eps) {
            Boolean v = vistosNaSessao.get(prefixo + e.numero);
            if (v != null) { e.visto = v; if (v) e.pct = 0; }
        }
        episodios.receber(d);
    }

    // Escolheu um episódio no painel: o player fecha devolvendo "T:E" e o app abre o escolhido como se fosse pela página
    // da série (onde parou, com o link salvo ou pelo resolvedor) — e ele volta pro reprodutor sozinho. Não dá pra trocar
    // aqui dentro como o ⏭ faz: com o player na frente a página do app não responde. Já assistido = começa do zero (a
    // posição salva dele é a do fim: abria nos créditos e a contagem pulava pro seguinte — visto no emulador).
    private void escolherEpisodio(int temporada, int episodio, boolean visto) {
        int[] te = EpisodiosDados.temporadaEpisodio(resumeKey);
        if (te != null && te[0] == temporada && te[1] == episodio) { episodios.fechar(false); return; }   // já está nele
        if (awaitingNext) return;
        android.util.Log.i("WatchMov", "episódios: escolheu T" + temporada + " E" + episodio + " (estava em " + resumeKey + ")");
        if (player != null && castMode == CAST_NONE) player.pause();
        castFollowNext = activeCastMode != CAST_NONE && !localOnly;   // espelhando: o player que reabrir segue na TV
        episodioEscolhido = temporada + ":" + episodio;
        episodioEscolhidoVisto = visto;
        if (visto && resumePrefs != null && serieEps != null)
            resumePrefs.edit().remove(serieEps.tmdb + ":tv:" + temporada + ":" + episodio).apply();
        finishWithResult(false, false);
    }
    private boolean proximoNaTela() { return proximoCard != null && proximoCard.getVisibility() == View.VISIBLE; }
    private boolean pularNaTela() { return pularLinha != null && pularLinha.getVisibility() == View.VISIBLE; }

    // Aparece e some com fade (modelo de navegação dele: nada aparece nem some "seco").
    private static void mostrarSuave(View v) {
        if (v.getVisibility() == View.VISIBLE && v.getAlpha() == 1f) return;
        v.animate().cancel();
        if (v.getVisibility() != View.VISIBLE) { v.setAlpha(0f); v.setTranslationY(16f); v.setVisibility(View.VISIBLE); }
        v.animate().alpha(1f).translationY(0f).setDuration(200).start();
    }

    private static void esconderSuave(View v) {
        if (v == null || v.getVisibility() != View.VISIBLE) return;
        v.animate().cancel();
        v.animate().alpha(0f).translationY(16f).setDuration(180).withEndAction(() -> v.setVisibility(View.GONE)).start();
    }

    // "Pular abertura" e o cartão "Próximo episódio em 10 s": canto de baixo, acima da barra de progresso. Ficam fora
    // do controller (aparecem com os controles escondidos, como na Netflix).
    private void montarPularEProximo(FrameLayout root) {
        pularBtn = pill("Pular abertura", v -> pularTrecho());
        pularBtn.setBackground(pillBg(true));
        ((LinearLayout.LayoutParams) pularBtn.getLayoutParams()).leftMargin = 0;
        // "Cancelar" ao lado (pedido dele 06/11/2026: "no botão pular resumo/abertura não tem a opção de cancelar igual no
        // pular eps"): esconde o "Pular" até o fim deste trecho, como o "Cancelar" da contagem do próximo.
        pularCancelarBtn = pill("Cancelar", v -> cancelarPulo());
        pularCancelarBtn.setBackground(pillBg(true));
        pularLinha = new LinearLayout(this);
        pularLinha.setOrientation(LinearLayout.HORIZONTAL);
        pularLinha.addView(pularBtn);
        pularLinha.addView(pularCancelarBtn);
        pularLinha.setVisibility(View.GONE);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.END);
        lp.rightMargin = dp(28); lp.bottomMargin = dp(124);
        root.addView(pularLinha, lp);

        proximoCard = new LinearLayout(this);
        proximoCard.setOrientation(LinearLayout.VERTICAL);
        proximoCard.setPadding(dp(18), dp(14), dp(18), dp(14));
        android.graphics.drawable.GradientDrawable fundo = new android.graphics.drawable.GradientDrawable();
        fundo.setColor(Color.parseColor("#EB15121D")); fundo.setCornerRadius(dp(14)); fundo.setStroke(dp(1), Color.parseColor("#33FFFFFF"));
        proximoCard.setBackground(fundo);
        proximoTxt = new TextView(this);
        proximoTxt.setTextColor(Color.WHITE); proximoTxt.setTextSize(17);
        proximoTxt.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        proximoCard.addView(proximoTxt);
        LinearLayout linha = new LinearLayout(this);
        linha.setOrientation(LinearLayout.HORIZONTAL);
        linha.setPadding(0, dp(10), 0, 0);
        proximoAgoraBtn = pill("▶  Assistir agora", v -> irProximo("botão"));
        proximoAgoraBtn.setBackground(pillBgPrimario());
        ((LinearLayout.LayoutParams) proximoAgoraBtn.getLayoutParams()).leftMargin = 0;
        proximoCancelarBtn = pill("Cancelar", v -> cancelarProximo());
        linha.addView(proximoAgoraBtn); linha.addView(proximoCancelarBtn);
        proximoCard.addView(linha);
        proximoCard.setVisibility(View.GONE);
        FrameLayout.LayoutParams lp2 = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.END);
        lp2.rightMargin = dp(28); lp2.bottomMargin = dp(124);
        root.addView(proximoCard, lp2);
    }

    private void pularTrecho() {
        if (player == null) return;
        long pos = player.getCurrentPosition(), fim = marcas.fimDoPulo(pos);
        android.util.Log.i("WatchMov", "pular: " + pos + " → " + fim);
        if (fim > 0) player.seekTo(fim);
        esconderPular();
    }

    // "Cancelar" do "Pular": some e não volta até o fim deste trecho (voltar pra antes dele mostra de novo).
    private void cancelarPulo() {
        if (player == null) return;
        long pos = player.getCurrentPosition();
        puloCanceladoDe = marcas.inicioDoPulo(pos);
        puloCanceladoAte = marcas.fimDoPulo(pos);
        android.util.Log.i("WatchMov", "pular: cancelado em " + pos + " ms (trecho " + puloCanceladoDe + " → " + puloCanceladoAte + ")");
        esconderPular();
    }

    private void mostrarPular(int tipo) {
        String txt = tipo == PlayerMarcas.RESUMO ? "Pular resumo" : "Pular abertura";
        if (!txt.contentEquals(pularBtn.getText())) pularBtn.setText(txt);
        boolean novo = !pularNaTela();
        if (novo) android.util.Log.i("WatchMov", "pular: apareceu (" + txt + ") em " + player.getCurrentPosition() + " ms");
        mostrarSuave(pularLinha);
        // TV com os controles escondidos: o OK aperta o "Pular" (teclaTv); o foco vai nele pra ficar destacado.
        if (novo && tvMode && !view.isControllerFullyVisible() && !painelAberto() && !episodiosAberto()) pularBtn.requestFocus();
    }

    private void esconderPular() { esconderSuave(pularLinha); }

    private void mostrarProximo() {
        android.util.Log.i("WatchMov", "contagem: apareceu em " + (player != null ? player.getCurrentPosition() : -1) + " ms");
        atualizarTextoProximo();
        esconderPular();
        mostrarSuave(proximoCard);
        if (tvMode && !view.isControllerFullyVisible() && !painelAberto() && !episodiosAberto()) proximoAgoraBtn.requestFocus();
    }

    private void atualizarTextoProximo() {
        if (proximoTxt != null) proximoTxt.setText("Próximo episódio em " + contagem.segundos() + " s");
    }

    private void esconderProximo() { esconderSuave(proximoCard); }

    private void cancelarProximo() { contagem.cancelar(); esconderProximo(); }

    // Zerou a contagem, "Assistir agora" ou ⏭ no fim do ep: pausa, marca assistido e vai pro próximo pelo MESMO caminho
    // do ⏭ (link capturado/baixado toca aqui mesmo; sem link volta pro servidor do próximo episódio). Pedidos dele
    // 17/10/2026: "faltando 30 ele pausa, marca como assistido e pula o eps" e, mesmo desmarcado antes, "se eu desmarcar
    // de assistido e assistir novamente e clicar em próximo EPS ou aguardar os 10s e ele passar o eps ele precisa marcar
    // novamente como assistido" (o tick do último minuto segue respeitando o desmarcar).
    private void irProximo(String origem) {
        android.util.Log.i("WatchMov", "próximo: em " + (player != null ? player.getCurrentPosition() : -1) + " ms (" + origem + ")");
        contagem.pularAgora();
        esconderProximo();
        if (player != null) player.pause();
        userUnwatched = false;
        setWatched(true);
        requestNext(false);
    }

    // 2×/s: mostra/esconde o "Pular" e anda a contagem do próximo. Espelhando, nada disso (a TV tem o overlay dela e
    // o avanço automático de 30 s do progressTick).
    private final Runnable marcasTick = new Runnable() {
        @Override public void run() {
            atualizarMarcas();
            progressHandler.postDelayed(this, 500);
        }
    };

    private void atualizarMarcas() {
        if (player == null || pularBtn == null) return;
        long pos = player.getCurrentPosition(), dur = player.getDuration();
        boolean durOk = dur != C.TIME_UNSET && dur > 0;
        boolean espelhando = castMode != CAST_NONE;
        int tipo = !espelhando && durOk && !proximoNaTela() ? marcas.tipoDoPulo(pos) : PlayerMarcas.NENHUM;
        if (tipo != PlayerMarcas.NENHUM && PlayerMarcas.puloCancelado(pos, puloCanceladoDe, puloCanceladoAte)) tipo = PlayerMarcas.NENHUM;
        if (tipo != PlayerMarcas.NENHUM) mostrarPular(tipo); else esconderPular();
        if (espelhando || !hasNext || awaitingNext || !durOk) { esconderProximo(); return; }
        boolean acabou = player.getPlaybackState() == androidx.media3.common.Player.STATE_ENDED;
        switch (contagem.tique(pos, marcas.inicioDaContagem(dur), player.isPlaying(), acabou,
                android.os.SystemClock.elapsedRealtime())) {
            case PlayerMarcas.CONTAGEM_MOSTRAR: mostrarProximo(); break;
            case PlayerMarcas.CONTAGEM_ATUALIZAR: atualizarTextoProximo(); break;
            case PlayerMarcas.CONTAGEM_ESCONDER: esconderProximo(); break;
            case PlayerMarcas.CONTAGEM_PULAR: irProximo("contagem"); break;
            default:
        }
    }

    private static synchronized okhttp3.OkHttpClient clienteMarcas() {
        if (marcasHttp == null) {
            marcasHttp = new okhttp3.OkHttpClient.Builder().dns(AppDns.get())
                .connectTimeout(6, java.util.concurrent.TimeUnit.SECONDS)
                .readTimeout(6, java.util.concurrent.TimeUnit.SECONDS)
                .callTimeout(10, java.util.concurrent.TimeUnit.SECONDS).build();
        }
        return marcasHttp;
    }

    // Marcas do episódio: TheIntroDB (pelo TMDB) + IntroDB (pelo IMDb da série), as 2 ao mesmo tempo; cada resposta
    // que chega já vale e a outra completa o que faltar (PlayerMarcas.juntar). Sem mapa nas 2 (404), erro ou sem
    // internet = VAZIO (regra dos 40 s).
    private void carregarMarcas(final String chave) {
        marcas = PlayerMarcas.VAZIO;
        marcasTheIntroDb = PlayerMarcas.VAZIO; marcasIntroDb = PlayerMarcas.VAZIO;
        marcasChave = chave;
        final long[] serie = PlayerMarcas.chaveDeSerie(chave);
        if (serie == null) return;
        buscarMarcas(chave, false, PlayerMarcas.urlDaApi(serie));
        String introDb = PlayerMarcas.urlDaIntroDb(imdbId, serie);
        if (introDb != null) buscarMarcas(chave, true, introDb);
    }

    private void buscarMarcas(final String chave, final boolean introDb, final String url) {
        final String base = introDb ? "IntroDB" : "TheIntroDB";
        new Thread(() -> {
            String corpo = null;
            try {
                okhttp3.Request req = new okhttp3.Request.Builder().url(url)
                    .header("User-Agent", "WatchMov-Android").build();
                try (okhttp3.Response r = clienteMarcas().newCall(req).execute()) {
                    if (r.isSuccessful() && r.body() != null) corpo = r.body().string();
                }
            } catch (Exception e) {
                android.util.Log.i("WatchMov", "marcas " + base + " " + chave + ": " + e);
            }
            final PlayerMarcas m = introDb ? PlayerMarcas.deIntroDb(corpo) : PlayerMarcas.deJson(corpo);
            android.util.Log.i("WatchMov", "marcas " + base + " " + chave + ": " + resumoDasMarcas(m));
            runOnUiThread(() -> {
                if (!chave.equals(marcasChave)) return;
                if (introDb) marcasIntroDb = m; else marcasTheIntroDb = m;
                marcas = PlayerMarcas.juntar(marcasTheIntroDb, marcasIntroDb);
                android.util.Log.i("WatchMov", "marcas " + chave + ": " + resumoDasMarcas(marcas));
            });
        }, "wm-marcas").start();
    }

    private static String resumoDasMarcas(PlayerMarcas m) {
        return m.vazio() ? "sem mapa"
            : "abertura " + m.abertura.length + " · resumo " + m.resumo.length + " · créditos " + m.creditos.length;
    }

    // ── Painel ⚙: o que saiu da barra. Blocos com nome + valor (como no BingeBang); entra e sai com fade + zoom. ──
    private void abrirPainel() {
        if (painel == null) montarPainel();
        preencherPainel();
        view.hideController();
        painel.animate().cancel(); painelCard.animate().cancel();
        painel.setAlpha(0f); painelCard.setScaleX(0.95f); painelCard.setScaleY(0.95f);
        painel.setVisibility(View.VISIBLE);
        painel.animate().alpha(1f).setDuration(200).start();
        painelCard.animate().scaleX(1f).scaleY(1f).setDuration(200).start();
        if (painelGrade.getChildCount() > 0) painelGrade.getChildAt(0).requestFocus();
    }

    private void fecharPainel() {
        if (!painelAberto()) return;
        painel.animate().cancel(); painelCard.animate().cancel();
        painel.animate().alpha(0f).setDuration(180).withEndAction(() -> {
            painel.setVisibility(View.GONE);
            // TV: volta pros controles com o foco no ⚙ (de onde veio). Sem isso o foco caía no ← e o OK saía do player.
            if (tvMode && view != null) {
                view.showController();
                View mais = view.findViewById(R.id.wm_more);
                if (mais != null) mais.requestFocus();
            }
        }).start();
        painelCard.animate().scaleX(0.95f).scaleY(0.95f).setDuration(180).start();
    }

    private void montarPainel() {
        FrameLayout root = (FrameLayout) view.getParent();
        // Foco preso no painel: pausado, os controles seguem na tela atrás dele e a busca do Android (janela inteira)
        // achava o play do meio mais perto que o bloco ao lado — "Tela" → "Áudio" caía no play e o OK dava play.
        painel = new FrameLayout(this) {
            @Override public View focusSearch(View focused, int direction) {
                View v = android.view.FocusFinder.getInstance().findNextFocus(this, focused, direction);
                return v != null ? v : focused;
            }
        };
        painel.setBackgroundColor(Color.parseColor("#99000000"));
        painel.setClickable(true);
        painel.setOnClickListener(v -> fecharPainel());   // toque fora do cartão fecha
        painel.setVisibility(View.GONE);

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(18), dp(14), dp(18), dp(16));
        card.setClickable(true);                            // toque dentro do cartão não fecha
        android.graphics.drawable.GradientDrawable f = new android.graphics.drawable.GradientDrawable();
        f.setColor(Color.parseColor("#F215121D")); f.setCornerRadius(dp(16)); f.setStroke(dp(1), Color.parseColor("#26FFFFFF"));
        card.setBackground(f);

        LinearLayout topo = new LinearLayout(this);
        topo.setOrientation(LinearLayout.HORIZONTAL);
        topo.setGravity(Gravity.CENTER_VERTICAL);
        TextView titulo = new TextView(this);
        titulo.setText("Ajustes"); titulo.setTextColor(Color.WHITE); titulo.setTextSize(20);
        titulo.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        topo.addView(titulo, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        topo.addView(pill("✕", v -> fecharPainel()));
        card.addView(topo);

        painelGrade = new android.widget.GridLayout(this);
        android.widget.ScrollView rolagem = new android.widget.ScrollView(this);
        rolagem.addView(painelGrade);
        LinearLayout.LayoutParams glp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        glp.topMargin = dp(10);
        card.addView(rolagem, glp);
        painelCard = card;

        painel.addView(card, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        root.addView(painel, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private void preencherPainel() {
        painelGrade.removeAllViews();
        float d = getResources().getDisplayMetrics().density;
        int larguraDp = (int) (getResources().getDisplayMetrics().widthPixels / d);
        painelGrade.setColumnCount(Math.max(2, Math.min(tvMode ? 4 : 5, (larguraDp - 96) / 150)));
        bloco("Velocidade", () -> fmtVel(speeds[speedIdx]), false, () -> {
            speedIdx = (speedIdx + 1) % speeds.length;
            if (player != null) player.setPlaybackParameters(new PlaybackParameters(speeds[speedIdx]));
        });
        bloco("Tela", () -> resizeNames[resizeIdx], false, () -> {
            resizeIdx = (resizeIdx + 1) % resizeModes.length;
            view.setResizeMode(resizeModes[resizeIdx]);
            if (resumeKey != null) resumePrefs.edit().putInt(resumeKey + "_resize", resizeIdx).apply();
        });
        bloco("Áudio", this::audioAtual, true, this::showAudio);
        if (urls != null && urls.length > 1) bloco("Links", () -> urls.length + " links", true, this::showLinks);
        bloco("Download", () -> downloaded ? "Baixado" : "Baixar", true, this::onDownloadButton);
        if (!tvMode) {
            bloco("Enviar", () -> "Outro app", true, this::onShareButton);
            bloco("Girar", () -> landscape ? "Deitado" : "Em pé", true, () -> {
                landscape = !landscape;
                setRequestedOrientation(landscape ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                    : ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
            });
        }
    }

    // `fecha` = a ação abre outra coisa (lista, download, salto) → o painel sai antes; senão troca o valor ali mesmo.
    private void bloco(String rotulo, java.util.function.Supplier<String> valor, boolean fecha, Runnable acao) {
        LinearLayout b = new LinearLayout(this);
        b.setOrientation(LinearLayout.VERTICAL);
        b.setPadding(dp(14), dp(12), dp(14), dp(12));
        b.setBackground(blocoBg());
        b.setFocusable(true); b.setClickable(true);
        TextView r = new TextView(this);
        r.setText(rotulo); r.setTextColor(Color.parseColor("#B3FFFFFF")); r.setTextSize(13);
        TextView v = new TextView(this);
        v.setText(valor.get()); v.setTextColor(Color.WHITE); v.setTextSize(16);
        v.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        v.setSingleLine(true); v.setEllipsize(android.text.TextUtils.TruncateAt.END);
        b.addView(r); b.addView(v);
        b.setOnClickListener(x -> {
            clickPulse(x);
            if (fecha) { fecharPainel(); acao.run(); }
            else { acao.run(); v.setText(valor.get()); }
        });
        android.widget.GridLayout.LayoutParams lp = new android.widget.GridLayout.LayoutParams();
        lp.width = dp(140);
        lp.setMargins(dp(5), dp(5), dp(5), dp(5));
        painelGrade.addView(b, lp);
    }

    private android.graphics.drawable.Drawable blocoBg() {
        android.graphics.drawable.GradientDrawable normal = new android.graphics.drawable.GradientDrawable();
        normal.setColor(Color.parseColor("#1FFFFFFF")); normal.setCornerRadius(dp(12));
        android.graphics.drawable.GradientDrawable foco = new android.graphics.drawable.GradientDrawable();
        foco.setColor(Color.parseColor("#CC7C3AED")); foco.setCornerRadius(dp(12)); foco.setStroke(3, Color.WHITE);
        android.graphics.drawable.StateListDrawable sl = new android.graphics.drawable.StateListDrawable();
        sl.addState(new int[]{ android.R.attr.state_pressed }, foco);
        sl.addState(new int[]{ android.R.attr.state_focused }, foco);
        sl.addState(new int[]{}, normal);
        return sl;
    }

    // "Assistir agora": roxo cheio (o principal do cartão), mais claro + borda branca no foco/toque.
    private android.graphics.drawable.Drawable pillBgPrimario() {
        android.graphics.drawable.GradientDrawable normal = new android.graphics.drawable.GradientDrawable();
        normal.setColor(Color.parseColor("#7C3AED")); normal.setCornerRadius(12);
        android.graphics.drawable.GradientDrawable foco = new android.graphics.drawable.GradientDrawable();
        foco.setColor(Color.parseColor("#9F67FF")); foco.setCornerRadius(12); foco.setStroke(3, Color.WHITE);
        android.graphics.drawable.StateListDrawable sl = new android.graphics.drawable.StateListDrawable();
        sl.addState(new int[]{ android.R.attr.state_pressed }, foco);
        sl.addState(new int[]{ android.R.attr.state_focused }, foco);
        sl.addState(new int[]{}, normal);
        return sl;
    }

    private static String fmtVel(float v) {
        return (v == (long) v ? String.valueOf((long) v) : String.valueOf(v).replace('.', ',')) + "x";
    }

    // Áudio (saiu do ⚙ do Media3, que também trazia a velocidade): faixas de áudio do vídeo atual.
    private void showAudio() {
        if (player == null) return;
        final java.util.List<String> nomes = new java.util.ArrayList<>();
        final java.util.List<androidx.media3.common.TrackSelectionOverride> escolhas = new java.util.ArrayList<>();
        final java.util.List<String> idiomas = new java.util.ArrayList<>();
        for (Tracks.Group g : player.getCurrentTracks().getGroups()) {
            if (g.getType() != C.TRACK_TYPE_AUDIO) continue;
            for (int i = 0; i < g.length; i++) {
                if (!g.isTrackSupported(i)) continue;
                nomes.add((g.isTrackSelected(i) ? "✓ " : "") + nomeAudio(g.getTrackFormat(i), nomes.size()));
                escolhas.add(new androidx.media3.common.TrackSelectionOverride(g.getMediaTrackGroup(), i));
                idiomas.add(idiomaParaLembrar(g.getTrackFormat(i).language));
            }
        }
        if (nomes.size() <= 1) {
            android.widget.Toast.makeText(this, "Este vídeo tem um áudio só", android.widget.Toast.LENGTH_SHORT).show();
            return;
        }
        new android.app.AlertDialog.Builder(this)
            .setTitle("Áudio")
            .setItems(nomes.toArray(new String[0]), (dlg, w) -> {
                if (player == null) return;
                // A faixa escolhida vale agora (override); o idioma dela fica lembrado pros próximos vídeos e episódios.
                String idioma = idiomas.get(w);
                androidx.media3.common.TrackSelectionParameters.Builder b = player.getTrackSelectionParameters()
                    .buildUpon().setOverrideForType(escolhas.get(w));
                if (idioma != null) {
                    b.setPreferredAudioLanguage(idioma);
                    getSharedPreferences(AUDIO_PREFS, MODE_PRIVATE).edit().putString("idioma", idioma).apply();
                }
                player.setTrackSelectionParameters(b.build());
            })
            .show();
    }

    /** Idioma da faixa de áudio que vale lembrar ("pt", "en", "pt-br"); sem idioma ou "und" = null (não lembra). */
    static String idiomaParaLembrar(String idioma) {
        if (idioma == null) return null;
        String l = idioma.trim().toLowerCase(java.util.Locale.ROOT);
        return l.isEmpty() || "und".equals(l) ? null : l;
    }

    // Legenda "padrão" só liga sozinha com áudio em outra língua (19/10/2026, Fonte 4/Pomfy): o episódio vem com áudio
    // Português e legenda Português marcados como padrão, e o player ligava os dois juntos. Áudio em português →
    // ignora o "padrão" das legendas (a forçada continua); trocou pro inglês → a legenda padrão liga, como no legendado.
    // A escolha feita no CC é override e vale por cima disso.
    private void ajustarLegendaPadrao(Tracks tracks) {
        if (player == null) return;
        String idioma = null;
        for (Tracks.Group g : tracks.getGroups()) {
            if (g.getType() != C.TRACK_TYPE_AUDIO) continue;
            for (int i = 0; i < g.length; i++) if (g.isTrackSelected(i)) idioma = g.getTrackFormat(i).language;
        }
        int flags = flagsIgnoradasDaLegenda(idioma);
        androidx.media3.common.TrackSelectionParameters p = player.getTrackSelectionParameters();
        if (p.ignoredTextSelectionFlags == flags) return;
        player.setTrackSelectionParameters(p.buildUpon().setIgnoredTextSelectionFlags(flags).build());
    }

    static int flagsIgnoradasDaLegenda(String idiomaDoAudio) {
        return idiomaDoAudio != null && idiomaDoAudio.toLowerCase(java.util.Locale.ROOT).startsWith("pt") ? C.SELECTION_FLAG_DEFAULT : 0;
    }

    private String audioAtual() {
        if (player == null) return "Padrão";
        for (Tracks.Group g : player.getCurrentTracks().getGroups()) {
            if (g.getType() != C.TRACK_TYPE_AUDIO) continue;
            for (int i = 0; i < g.length; i++) if (g.isTrackSelected(i)) return nomeAudio(g.getTrackFormat(i), 0);
        }
        return "Padrão";
    }

    private static String nomeAudio(androidx.media3.common.Format f, int n) {
        if (f.label != null && !f.label.isEmpty()) return f.label;
        if (f.language != null && !f.language.isEmpty() && !"und".equals(f.language)) {
            String nome = new java.util.Locale(f.language).getDisplayLanguage(new java.util.Locale("pt", "BR"));
            if (!nome.isEmpty()) return Character.toUpperCase(nome.charAt(0)) + nome.substring(1);
        }
        return "Áudio " + (n + 1);
    }

    private Button pill(String text, View.OnClickListener onClick) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextColor(Color.WHITE);
        b.setTextSize(18);
        b.setBackground(pillBg());
        b.setPadding(48, 26, 48, 26);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.leftMargin = 14;
        b.setLayoutParams(lp);
        // Toda pill dá feedback de clique: pressed muda o fundo (pillBg) e o clique dá um
        // "pulso" de escala — o pressed sozinho dura ~64ms num toque rápido e não se vê.
        if (onClick != null) b.setOnClickListener(v -> { clickPulse(v); onClick.onClick(v); });
        return b;
    }

    // Fundo dos botões com estado PRESSIONADO visível: normal = preto translúcido (como
    // antes); pressionado/focado = roxo + borda branca. Antes era setBackgroundColor
    // fixo → "não dá sensação de clique" (pedido dele 03/09).
    private android.graphics.drawable.Drawable pillBg() { return pillBg(false); }

    // `outlined` = contorno branco translúcido (overlay do cast, pedido 07/09/2026).
    private android.graphics.drawable.Drawable pillBg(boolean outlined) {
        android.graphics.drawable.GradientDrawable normal = new android.graphics.drawable.GradientDrawable();
        normal.setColor(Color.parseColor("#99000000")); normal.setCornerRadius(12);
        if (outlined) normal.setStroke(3, Color.parseColor("#80FFFFFF"));
        android.graphics.drawable.GradientDrawable pressed = new android.graphics.drawable.GradientDrawable();
        pressed.setColor(Color.parseColor("#CC7C3AED")); pressed.setCornerRadius(12); pressed.setStroke(3, Color.WHITE);
        android.graphics.drawable.StateListDrawable sl = new android.graphics.drawable.StateListDrawable();
        sl.addState(new int[]{ android.R.attr.state_pressed }, pressed);
        sl.addState(new int[]{ android.R.attr.state_focused }, pressed);
        sl.addState(new int[]{}, normal);
        return sl;
    }

    private static void clickPulse(View v) {
        v.animate().cancel();
        v.setScaleX(1f); v.setScaleY(1f);
        v.animate().scaleX(0.9f).scaleY(0.9f).setDuration(70)
            .withEndAction(() -> v.animate().scaleX(1f).scaleY(1f).setDuration(130).start()).start();
    }
}
