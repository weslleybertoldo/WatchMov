package com.weslley.watchmov;

import android.app.Activity;
import android.content.Intent;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.List;

/**
 * Abre o player nativo (ExoPlayer) pra tocar o stream capturado com Referer/UA.
 * Ao fechar, devolve a posição (ms) pra salvar o progresso.
 */
@CapacitorPlugin(name = "NativePlayer")
public class NativePlayerPlugin extends Plugin {

    private static NativePlayerPlugin instance;

    @Override
    public void load() { instance = this; }

    // Chamado pela PlayerActivity a cada ~5s → JS salva a posição (robusto).
    // `key` = tmdbId:type:season:ep do episódio tocando, pra o JS nunca gravar o tempo
    // de um episódio na chave do próximo durante a transição.
    public static void reportProgress(String url, long positionMs, long durationMs) {
        reportProgress(url, positionMs, durationMs, null);
    }

    public static void reportProgress(String url, long positionMs, long durationMs, String key) {
        if (instance == null || url == null) return;
        JSObject d = new JSObject();
        d.put("url", url);
        d.put("positionMs", positionMs);
        d.put("durationMs", durationMs > 0 ? durationMs : 0);
        if (key != null) d.put("key", key);
        instance.notifyListeners("playerProgress", d);
    }

    // Episódio/filme marcado como assistido (faltando 1 min pro fim, ou pelo botão).
    // `key` = tmdbId:type:season:ep do ep ATUAL: o player troca de episódio sem
    // recriar a Activity (loadNextInPlace), então "assistido" sem chave chegava no JS
    // e era aplicado no ep que abriu o player — marcando/desmarcando o errado.
    public static void reportWatched(boolean watched, String key) {
        if (instance == null) return;
        JSObject d = new JSObject();
        d.put("watched", watched);
        d.put("key", key);
        instance.notifyListeners("playerWatched", d);
    }

    // Erro de reprodução → JS registra na tabela wm_playback_errors (aba "Bugs").
    // Motivo REAL do erro (código + causa) pra diagnosticar por que o link não toca.
    public static void reportError(String url, int code, int httpCode, String name, String cause,
                                   String mime, String referer, String title) {
        if (instance == null) return;
        JSObject d = new JSObject();
        d.put("url", url);
        d.put("code", code);
        d.put("httpCode", httpCode);   // status HTTP real (403/410/451…) ou 0
        d.put("name", name);
        d.put("cause", cause);
        d.put("mime", mime);
        d.put("referer", referer);
        d.put("title", title);
        instance.notifyListeners("playerError", d);
    }

    // "Próximo episódio" tocado COM o player aberto: pede o link do próximo ep ao JS
    // sem fechar a Activity (a sessão de espelhamento continua viva). Devolve false
    // se não há JS escutando — aí o player usa o fluxo antigo (fecha devolvendo next).
    public static boolean requestNext() { return requestNext(false); }

    // `auto` = veio do minuto final (auto-avanço): o JS só responde com link se o próximo
    // ep já tem captura/baixado; sem link ele devolve vazio e o player fica no episódio.
    public static boolean requestNext(boolean auto) {
        // `instance != null` só diz que o plugin carregou, NÃO que alguém escuta — e o
        // player usava esse true pra esperar 9s por uma resposta que podia não vir
        // nunca. Agora só promete resposta se houver ouvinte de fato; sem ouvinte, o
        // player cai NA HORA no fluxo antigo em vez de congelar.
        if (instance == null || !instance.hasListeners("playerNext")) return false;
        instance.notifyListeners("playerNext", new JSObject().put("auto", auto));
        return true;
    }

    // Resposta do JS ao playerNext: troca o episódio na Activity VIVA. Sem url = o JS
    // não achou link capturado pro próximo ep → o player cai no fluxo antigo.
    @PluginMethod
    public void loadNext(final PluginCall call) {
        PlayerActivity act = PlayerActivity.current();
        if (act == null) { call.resolve(new JSObject().put("ok", false)); return; }
        registerHeaders(call.getString("url"), call);   // idem no avanço de episódio
        act.loadNextInPlace(
            call.getString("url"), call.getString("referer"), call.getString("mime"),
            call.getString("title"), toArray(call.getArray("urls", null)),
            toArray(call.getArray("mimes", null)), toArray(call.getArray("qualities", null)),
            Boolean.TRUE.equals(call.getBoolean("hasNext", false)), call.getString("key"),
            MsDoJs.de(call.getData().opt("startMs")),   // getLong virava 0 com número que cabe em int (MsDoJs)
            Boolean.TRUE.equals(call.getBoolean("offline", false)),
            Boolean.TRUE.equals(call.getBoolean("watched", false)),
            Boolean.TRUE.equals(call.getBoolean("downloaded", false)), call.getString("fonte"),
            toArray(call.getArray("servidorOpcoes", null)), call.getString("servidorAtual"));
        call.resolve(new JSObject().put("ok", true));
    }

    // Apaga a posição salva de um episódio (chave tmdbId:type:season:ep). Usado ao
    // AVANÇAR: o ep seguinte tem que começar do zero, e versões antigas deixaram o
    // tempo do ep anterior gravado na chave do seguinte (a TV abria em 0:50:19).
    @PluginMethod
    public void clearResume(final PluginCall call) {
        String key = call.getString("key");
        if (key == null || key.isEmpty()) { call.resolve(); return; }
        getContext().getSharedPreferences(PlayerActivity.RESUME_PREFS, android.content.Context.MODE_PRIVATE)
            .edit().remove(key).apply();
        call.resolve();
    }

    // Fechamentos do app (erro, travamento, sistema) que ainda não foram pra aba Bugs.
    // O JS grava e só depois confirma com ackExits — ver AppExitLog.
    @PluginMethod
    public void pendingExits(PluginCall call) {
        call.resolve(new JSObject().put("exits", AppExitLog.pendentes(getContext())));
    }

    @PluginMethod
    public void ackExits(PluginCall call) {
        Long ts = call.getLong("ts");
        if (ts != null) AppExitLog.confirmar(getContext(), ts);
        call.resolve();
    }

    // O que está espelhando AGORA (sobrevive ao fechar o player). O app mostra isso
    // no topo e usa a key (tmdbId:type:season:ep) pra reabrir o mesmo episódio.
    @PluginMethod
    public void castStatus(final PluginCall call) {
        if (!PlayerActivity.isCasting()) {
            // Processo NOVO (o app foi fechado com a TV tocando): há sessão gravada? Se a
            // TV ainda está na nossa mídia, restaura os estáticos e religa o serviço
            // headless — o atalho "espelhando na TV" volta neste mesmo tick.
            final android.content.Context ctx = getContext();
            if (CastSessionStore.load(ctx) != null) {
                MediaNotificationService.restoreIfAlive(ctx, ok -> resolveCastStatus(call, ctx));
                return;
            }
        }
        resolveCastStatus(call, getContext());
    }

    private static void resolveCastStatus(PluginCall call, android.content.Context ctx) {
        JSObject r = new JSObject();
        r.put("active", PlayerActivity.isCasting());
        r.put("key", PlayerActivity.castKey());
        r.put("title", PlayerActivity.castTitle());
        // Tempo da TV pro "continuar" da tela do título: o da sessão ativa e o último gravado com o player fechado
        // (a TV parou ou caiu com o app no fundo) — esse o JS confirma com ackTvProgress.
        r.put("positionMs", MediaNotificationService.castPosMs());
        r.put("durationMs", MediaNotificationService.castDurMs());
        android.content.SharedPreferences p = ctx.getSharedPreferences(MediaNotificationService.TV_LAST_PREFS, android.content.Context.MODE_PRIVATE);
        String k = p.getString("key", null);
        if (k != null) r.put("lastTv", new JSObject().put("key", k).put("positionMs", p.getLong("pos", 0))
            .put("durationMs", p.getLong("dur", 0)).put("ts", p.getLong("ts", 0)));
        call.resolve(r);
    }

    // O JS gravou o último tempo da TV no "continuar" → não manda de novo (a TV pode ter gravado outro depois: fica).
    @PluginMethod
    public void ackTvProgress(PluginCall call) {
        Long ts = call.getLong("ts");
        if (ts != null) {
            android.content.SharedPreferences p = getContext().getSharedPreferences(MediaNotificationService.TV_LAST_PREFS, android.content.Context.MODE_PRIVATE);
            if (p.getLong("ts", 0) <= ts) p.edit().clear().apply();
        }
        call.resolve();
    }

    // Resolução real que o ExoPlayer decodificou → rotula o link na lista (já pela classe: 1920×804 = "1080p").
    public static void reportQuality(String url, String quality) {
        if (instance == null || url == null || quality == null || quality.isEmpty()) return;
        JSObject d = new JSObject();
        d.put("url", url);
        d.put("quality", quality);
        instance.notifyListeners("playerQuality", d);
    }

    // Enviar pra TV: fecha o player aberto (se houver) do mesmo jeito que o Voltar, pra TV mostrar a página do
    // título que chegou do celular. Devolve se havia player.
    @PluginMethod
    public void closePlayer(final PluginCall call) {
        final PlayerActivity cur = PlayerActivity.current();
        if (cur == null || cur.isFinishing()) { call.resolve(new JSObject().put("closed", false)); return; }
        cur.runOnUiThread(() -> { cur.fecharPorFora(); call.resolve(new JSObject().put("closed", true)); });
    }

    // Controle remoto pelo celular (07/11/2026): a tecla chega no web da TV, que repassa pro player aberto — setas, OK e
    // Voltar viram as teclas do controle lá dentro (PlayerActivity.teclaRemota). Sem player = handled:false: o web anda
    // pela página. Resolve assim que a ação foi feita (o próximo episódio, por ex., segue carregando depois).
    @PluginMethod
    public void remoteKey(final PluginCall call) {
        final String key = call.getString("key");
        final PlayerActivity act = PlayerActivity.current();
        if (act == null || act.isFinishing() || act.isDestroyed()) { call.resolve(new JSObject().put("handled", false)); return; }
        act.runOnUiThread(() -> {
            boolean handled;
            try {
                handled = act.teclaRemota(key);
            } catch (RuntimeException e) {
                // Não derruba o app no meio do filme; com o player aberto o web não pode andar pela página por trás.
                android.util.Log.w("WatchMov", "controle remoto: " + key + " deu erro: " + e);
                handled = !act.isFinishing() && !act.isDestroyed();
            }
            call.resolve(new JSObject().put("handled", handled));
        });
    }

    // O que o player aberto está tocando (a faixa "Tocando na TV" do celular): título, temporada/episódio (série),
    // posição, duração e se está tocando. Sem player = { open: false }.
    @PluginMethod
    public void remoteState(final PluginCall call) {
        final PlayerActivity act = PlayerActivity.current();
        if (act == null || act.isFinishing() || act.isDestroyed()) { call.resolve(new JSObject().put("open", false)); return; }
        act.runOnUiThread(() -> call.resolve(act.estadoRemoto()));
    }

    @PluginMethod
    public void play(final PluginCall call) {
        final String url = call.getString("url");
        if (url == null || url.isEmpty()) { call.reject("no_url"); return; }
        registerHeaders(url, call);   // headers reais da captura → proxy reenvia verbatim
        Intent intent = new Intent(getContext(), PlayerActivity.class);
        intent.putExtra(PlayerActivity.EXTRA_URL, url);
        intent.putExtra(PlayerActivity.EXTRA_REFERER, call.getString("referer"));
        intent.putExtra(PlayerActivity.EXTRA_UA, call.getString("ua"));
        intent.putExtra(PlayerActivity.EXTRA_MIME, call.getString("mime"));
        intent.putExtra(PlayerActivity.EXTRA_TITLE, call.getString("title"));
        // getLong do Capacitor virava 0 com número que cabe em int: o player nunca recebia o ponto do app (MsDoJs, 09/11/2026).
        intent.putExtra(PlayerActivity.EXTRA_START_MS, MsDoJs.de(call.getData().opt("startMs")));
        intent.putExtra(PlayerActivity.EXTRA_KEY, call.getString("key"));
        intent.putExtra(PlayerActivity.EXTRA_IMDB, call.getString("imdbId"));
        intent.putExtra(PlayerActivity.EXTRA_HAS_NEXT, Boolean.TRUE.equals(call.getBoolean("hasNext", false)));
        // Painel "Episódios" (série, 06/11/2026): o que só o app sabe (assistidos, progresso, chave da TMDB) vai já
        // na abertura — com o player na frente a página do app não responde.
        intent.putExtra(PlayerActivity.EXTRA_EPISODIOS, call.getString("episodios"));
        intent.putExtra(PlayerActivity.EXTRA_WATCHED, Boolean.TRUE.equals(call.getBoolean("watched", false)));
        intent.putExtra(PlayerActivity.EXTRA_OFFLINE, Boolean.TRUE.equals(call.getBoolean("offline", false)));
        intent.putExtra(PlayerActivity.EXTRA_DOWNLOADED, Boolean.TRUE.equals(call.getBoolean("downloaded", false)));
        intent.putExtra(PlayerActivity.EXTRA_FONTE, call.getString("fonte"));
        intent.putExtra(PlayerActivity.EXTRA_SERVIDORES, toArray(call.getArray("servidores", null)));
        intent.putExtra(PlayerActivity.EXTRA_SERVIDOR_ATUAL, call.getString("servidorAtual"));
        intent.putExtra(PlayerActivity.EXTRA_SERVIDOR_OPCOES, toArray(call.getArray("servidorOpcoes", null)));
        intent.putExtra(PlayerActivity.EXTRA_URLS, toArray(call.getArray("urls", null)));
        intent.putExtra(PlayerActivity.EXTRA_MIMES, toArray(call.getArray("mimes", null)));
        intent.putExtra(PlayerActivity.EXTRA_QUALITIES, toArray(call.getArray("qualities", null)));
        startActivityForResult(call, intent, "playerResult");
    }

    // Lê o objeto "headers" do call e registra no ProxyServer por host, pra o proxy
    // reenviar os headers REAIS da captura (ver ProxyServer.putHeaders).
    private static void registerHeaders(String url, PluginCall call) {
        if (url == null) return;
        try {
            JSObject h = call.getObject("headers");
            if (h == null) return;
            java.util.Map<String, String> map = new java.util.HashMap<>();
            java.util.Iterator<String> it = h.keys();
            while (it.hasNext()) { String k = it.next(); String v = h.getString(k); if (v != null) map.put(k, v); }
            if (!map.isEmpty()) ProxyServer.putHeaders(url, map);
        } catch (Exception ignored) {}
    }

    private static String[] toArray(JSArray arr) {
        if (arr == null) return null;
        try {
            List<Object> list = arr.toList();
            String[] out = new String[list.size()];
            for (int i = 0; i < list.size(); i++) out[i] = list.get(i) == null ? null : String.valueOf(list.get(i));
            return out;
        } catch (Exception e) { return null; }
    }

    @ActivityCallback
    private void playerResult(PluginCall call, androidx.activity.result.ActivityResult result) {
        if (call == null) return;
        JSObject res = new JSObject();
        long pos = 0;
        if (result != null && result.getData() != null) {
            pos = result.getData().getLongExtra(PlayerActivity.RESULT_POSITION, 0);
            res.put("url", result.getData().getStringExtra(PlayerActivity.RESULT_URL));
            res.put("next", result.getData().getBooleanExtra(PlayerActivity.RESULT_NEXT, false));
            res.put("server", result.getData().getBooleanExtra(PlayerActivity.RESULT_SERVER, false));
            res.put("recapture", result.getData().getBooleanExtra(PlayerActivity.RESULT_RECAPTURE, false));
            String serverId = result.getData().getStringExtra(PlayerActivity.RESULT_SERVER_ID);
            if (serverId != null) res.put("serverId", serverId);
            int serverOpt = result.getData().getIntExtra(PlayerActivity.RESULT_SERVER_OPT, 0);
            if (serverOpt > 0) res.put("serverOpt", serverOpt);
            String episodio = result.getData().getStringExtra(PlayerActivity.RESULT_EPISODIO);
            if (episodio != null) {   // "T:E" escolhido no painel Episódios (+ se já foi assistido: começa do zero)
                res.put("episodio", episodio);
                res.put("episodioVisto", result.getData().getBooleanExtra(PlayerActivity.RESULT_EPISODIO_VISTO, false));
            }
            if (result.getData().hasExtra(PlayerActivity.RESULT_WATCHED)) {
                res.put("watched", result.getData().getBooleanExtra(PlayerActivity.RESULT_WATCHED, false));
                // A qual episódio o "watched" acima pertence — pode NÃO ser o que abriu
                // o player (troca in-place). O JS grava nessa chave, não no ep de origem.
                res.put("watchedKey", result.getData().getStringExtra(PlayerActivity.RESULT_WATCHED_KEY));
            }
        }
        res.put("positionMs", pos);
        call.resolve(res);
    }
}
