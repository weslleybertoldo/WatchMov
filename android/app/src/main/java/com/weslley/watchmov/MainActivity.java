package com.weslley.watchmov;

import android.content.pm.ActivityInfo;
import android.os.Bundle;
import androidx.core.content.ContextCompat;
import android.os.Message;
import android.view.KeyEvent;
import android.view.View;
import android.view.Window;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.widget.FrameLayout;

import java.util.Map;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {

    private View customView;                              // view de fullscreen HTML5 do player
    private WebChromeClient.CustomViewCallback customViewCallback;
    private WebView sniffPopup;                           // popup oculta sniffada durante a captura
    private final Runnable fecharPopupAoParar = () -> fecharPopup("captura parou");

    // Hosts cuja navegação top-frame é permitida (app + login OAuth). Qualquer outra
    // navegação de documento inteiro = popunder/redirect de anúncio → bloqueada.
    private static boolean isAllowedTopNav(String host) {
        if (host == null) return false;
        host = host.toLowerCase();
        return host.equals("watchmovbr.vercel.app")
            || host.equals("localhost")
            || host.endsWith(".supabase.co")
            || host.endsWith("accounts.google.com")
            || host.endsWith(".google.com")
            || host.endsWith(".googleusercontent.com");
    }

    // Captador de crash: grava a stack em Movies/WatchMov/watchmov-crash.txt ANTES do
    // app morrer. Pega exceção Java não-tratada em QUALQUER thread (FGS, RemoteViews,
    // etc.). SIGSEGV nativo NÃO cai aqui — se o app fecha e o arquivo NÃO aparece, o
    // crash é nativo (ex. muxer do Transformer). Diagnóstico sem precisar de PC/logcat.
    private void installCrashCatcher() {
        final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, ex) -> {
            try {
                java.io.StringWriter sw = new java.io.StringWriter();
                ex.printStackTrace(new java.io.PrintWriter(sw));
                String txt = "thread=" + thread.getName() + "\n" + sw + "\n";
                // Pilha pra linha APP_FECHOU da aba Bugs no próximo boot (ver AppExitLog).
                AppExitLog.guardarPilha(this, txt);
                android.content.ContentValues v = new android.content.ContentValues();
                v.put(android.provider.MediaStore.MediaColumns.DISPLAY_NAME, "watchmov-crash.txt");
                v.put(android.provider.MediaStore.MediaColumns.MIME_TYPE, "text/plain");
                if (android.os.Build.VERSION.SDK_INT >= 29)
                    v.put(android.provider.MediaStore.MediaColumns.RELATIVE_PATH, android.os.Environment.DIRECTORY_MOVIES + "/WatchMov");
                android.net.Uri col = android.os.Build.VERSION.SDK_INT >= 29
                    ? android.provider.MediaStore.Downloads.getContentUri(android.provider.MediaStore.VOLUME_EXTERNAL_PRIMARY)
                    : android.provider.MediaStore.Files.getContentUri("external");
                android.net.Uri uri = getContentResolver().insert(col, v);
                if (uri != null) {
                    try (java.io.OutputStream os = getContentResolver().openOutputStream(uri)) {
                        if (os != null) { os.write(txt.getBytes()); os.flush(); }
                    }
                }
            } catch (Throwable ignored) {}
            if (prev != null) prev.uncaughtException(thread, ex);
        });
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        installCrashCatcher();
        registerPlugin(ApkInstallerPlugin.class);
        registerPlugin(ScreenCastPlugin.class);
        registerPlugin(ImmersivePlugin.class);
        registerPlugin(StreamSnifferPlugin.class);
        registerPlugin(NativePlayerPlugin.class);
        registerPlugin(DlnaCastPlugin.class);
        registerPlugin(ExternalCastPlugin.class);
        registerPlugin(DownloaderPlugin.class);
        registerPlugin(Mp4DownloadPlugin.class);
        registerPlugin(ResolverPlugin.class);
        registerPlugin(TvMode.class);
        registerPlugin(WidgetControlePlugin.class);   // widget "Controle da TV" da tela inicial
        super.onCreate(savedInstanceState);
        if (TvMode.isTv(this)) tirarBrowserNaTv();
        // Widget "Controle da TV": "forçar parada" (pela pessoa ou pela economia de bateria de alguns aparelhos) cancela
        // os PendingIntents do app e os botões param de responder. Abrir o app redesenha o widget com cliques novos.
        if (!TvMode.isTv(this)) ControleWidget.atualizarTodos(this);

        WebView webView = this.bridge.getWebView();
        StreamSnifferPlugin.desativarHeaderApp(webView);
        // Até a página pintar, o WebView fica da cor do app (era branco: "tela branca genérica", 26/09/2026).
        webView.setBackgroundColor(ContextCompat.getColor(this, R.color.wm_fundo));
        if (TvMode.isTv(this)) {
            margemSeguraTv(webView);
            // Evita o contorno nativo do Android/Fire OS em volta do WebView (API 26+).
            if (android.os.Build.VERSION.SDK_INT >= 26) webView.setDefaultFocusHighlightEnabled(false);
            // O "Avançar" do teclado da Amazon tira o foco do WebView: vinha uma borda amarela em volta do app e as
            // setas paravam até aparecer um diálogo (26/09/2026). O app inteiro vive no WebView → o foco volta pra
            // ele na hora. Tela cheia do vídeo da página (customView) fica de fora: lá o foco é dela.
            webView.setOnFocusChangeListener((v, temFoco) -> {
                if (temFoco || customView != null) return;
                v.post(() -> { if (customView == null && !v.hasFocus()) v.requestFocus(); });
            });
        }
        // Setinha do Servidor na TV: o toque vai pra tela cheia do player da página quando ela está aberta.
        TvCursor.alvo(() -> customView != null ? customView : webView);
        // UA REAL deste WebView → proxy/sniffer/player reenviam o mesmo (googlevideo/Blogger
        // prende a URL ao UA que a gerou; com UA fixo diferente o replay dava 403).
        ProxyServer.attach(getApplicationContext());
        String defaultUa = webView.getSettings().getUserAgentString();
        String cleanUa = StreamSnifferPlugin.uaLimpo(defaultUa);
        webView.getSettings().setUserAgentString(cleanUa);
        ProxyServer.setWebViewUserAgent(cleanUa);
        webView.getSettings().setJavaScriptCanOpenWindowsAutomatically(false);
        webView.getSettings().setSupportMultipleWindows(true);
        StreamSnifferPlugin.aoParar = fecharPopupAoParar;

        webView.setWebChromeClient(new BridgeWebChromeClient(this.bridge) {
            // Popup (window.open): fora da captura recusa (anti-anúncio). DURANTE a
            // captura, abre numa WebView oculta e observa o tráfego dela — vários
            // players (ex. SuperFlix) abrem o vídeo em popup (como o Web Video Cast).
            // COMO O WVC (xw0.onCreateWindow): popup SEM gesto do usuário = anúncio →
            // bloqueia (return false). Só abre o sniffer quando o popup veio de um
            // toque real (isUserGesture) — assim o stream real é pego no frame/SW
            // principal e a propaganda não polui a lista nem rouba o play.
            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                if (!StreamSnifferPlugin.isWatching()) return false;
                if (!isUserGesture) return false;   // anúncio auto-aberto → bloqueia
                try {
                    fecharPopup("outro popup");
                    sniffPopup = new WebView(MainActivity.this);
                    sniffPopup.setFocusable(false);
                    sniffPopup.setFocusableInTouchMode(false);
                    StreamSnifferPlugin.desativarHeaderApp(sniffPopup);
                    android.webkit.WebSettings ps = sniffPopup.getSettings();
                    ps.setJavaScriptEnabled(true);
                    ps.setDomStorageEnabled(true);
                    ps.setMediaPlaybackRequiresUserGesture(false);
                    ps.setSupportMultipleWindows(true);
                    ps.setJavaScriptCanOpenWindowsAutomatically(true);
                    sniffPopup.setWebViewClient(new android.webkit.WebViewClient() {
                        @Override
                        public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                            String u = req.getUrl() != null ? req.getUrl().toString() : null;
                            if (StreamSnifferPlugin.shouldBlockResource(u)) return StreamSnifferPlugin.blockedResponse();
                            if (StreamSnifferPlugin.isWatching() && u != null) {
                                StreamSnifferPlugin.inspect(u, req.getRequestHeaders());
                            }
                            if (StreamSnifferPlugin.precisaEsconderApp(u)) {
                                WebResourceResponse r = StreamSnifferPlugin.fetchSemNomeDoApp(req);
                                if (r != null) return r;
                            }
                            return null;
                        }

                        // 01/11/2026: processo de página morto → o popup oculto só fecha (sem derrubar o app).
                        @android.annotation.TargetApi(26)
                        @Override
                        public boolean onRenderProcessGone(WebView v, android.webkit.RenderProcessGoneDetail d) {
                            runOnUiThread(() -> { if (v == sniffPopup) fecharPopup("a página caiu"); });
                            return true;
                        }
                    });
                    // A página fechou o popup (window.close) → a WebView oculta morre junto.
                    sniffPopup.setWebChromeClient(new WebChromeClient() {
                        @Override
                        public void onCloseWindow(WebView window) {
                            if (window == sniffPopup) fecharPopup("a página fechou");
                        }
                    });
                    FrameLayout decor = (FrameLayout) getWindow().getDecorView();
                    sniffPopup.setLayoutParams(new FrameLayout.LayoutParams(1, 1));
                    decor.addView(sniffPopup);
                    WebView.WebViewTransport t = (WebView.WebViewTransport) resultMsg.obj;
                    t.setWebView(sniffPopup);
                    resultMsg.sendToTarget();
                    return true;
                } catch (Exception e) { return false; }
            }

            // Botão de tela cheia DO PRÓPRIO player (HTML5 Fullscreen API). Sem isso
            // o WebView não atende o pedido e o "expandir" do servidor fica travado.
            // O player centraliza/ajusta o vídeo certo (sem corte) e nós tratamos
            // orientação + barras + entalhe.
            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customView != null) { callback.onCustomViewHidden(); return; }
                customView = view;
                customViewCallback = callback;
                FrameLayout decor = (FrameLayout) getWindow().getDecorView();
                decor.addView(customView, new FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
                if (!TvMode.isTv(MainActivity.this)) setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                applyImmersive(true);
                TvCursor.paraFrente();
            }

            @Override
            public void onHideCustomView() {
                if (customView == null) return;
                FrameLayout decor = (FrameLayout) getWindow().getDecorView();
                decor.removeView(customView);
                customView = null;
                if (customViewCallback != null) { customViewCallback.onCustomViewHidden(); customViewCallback = null; }
                // TV não tem retrato: pedir PORTRAIT numa box pode deitar a imagem de lado.
                if (!TvMode.isTv(MainActivity.this)) setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                applyImmersive(false);
            }

            @Override
            public boolean onConsoleMessage(android.webkit.ConsoleMessage cm) {
                try {
                    String m = cm != null ? cm.message() : null;
                    if (m != null && m.startsWith("WMCFTAP|")) {
                        android.os.Handler h = new android.os.Handler(android.os.Looper.getMainLooper());
                        h.post(() -> StreamSnifferPlugin.tocarCheckboxTurnstile(webView, h, m));
                    }
                } catch (Throwable ignored) {}
                return super.onConsoleMessage(cm);
            }
        });

        // Popunder/redirect por navegação top-frame: bloqueia main-frame fora da
        // allowlist (retornar true sem startActivity = navegação abortada, player
        // intacto). Subframes (iframe do player + recursos/vídeo) passam normais.
        webView.setWebViewClient(new BridgeWebViewClient(this.bridge) {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                // Esquema não-web (shopee://, intent://, market://…) em QUALQUER frame:
                // anúncio tentando abrir app externo — o Bridge do Capacitor repassaria
                // pro startActivity. Aborta aqui (nenhum fluxo legítimo do app navega
                // o WebView pra esquema custom; o deep link do login entra por fora).
                String scheme = request.getUrl() != null ? request.getUrl().getScheme() : null;
                if (scheme != null && !scheme.equals("http") && !scheme.equals("https")
                        && !scheme.equals("data") && !scheme.equals("blob")
                        && !scheme.equals("about") && !scheme.equals("file")) {
                    return true;
                }
                if (request.isForMainFrame() && !isAllowedTopNav(request.getUrl().getHost())) {
                    return true;
                }
                return super.shouldOverrideUrlLoading(view, request);
            }

            // Sniffer passivo: observa o tráfego do iframe do servidor (que roda
            // neste mesmo WebView) e, ao ver a URL do stream, avisa o JS via plugin.
            // Só emite quando o JS "armou" a captura (StreamSnifferPlugin.watching).
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String u = request.getUrl() != null ? request.getUrl().toString() : null;
                if (StreamSnifferPlugin.shouldBlockResource(u)) return StreamSnifferPlugin.blockedResponse();
                if (StreamSnifferPlugin.isWatching() && u != null) {
                    StreamSnifferPlugin.inspect(u, request.getRequestHeaders());
                }
                if (StreamSnifferPlugin.precisaEsconderApp(u)) {
                    WebResourceResponse r = StreamSnifferPlugin.fetchSemNomeDoApp(request);
                    if (r != null) return r;
                }
                return super.shouldInterceptRequest(view, request);
            }

            // 01/11/2026: o processo de página morreu (falta de memória na TV) → o app NÃO cai; a tela é recriada.
            @android.annotation.TargetApi(26)
            @Override
            public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
                paginaCaiu(detail != null && detail.didCrash());
                return true;
            }
        });

        // Muitos players buscam o stream via SERVICE WORKER — que não passa pelo
        // WebViewClient acima. Intercepta o SW também (como o Web Video Cast).
        if (android.os.Build.VERSION.SDK_INT >= 24) {
            try {
                android.webkit.ServiceWorkerController.getInstance().setServiceWorkerClient(new android.webkit.ServiceWorkerClient() {
                    @Override
                    public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                        String u = request.getUrl() != null ? request.getUrl().toString() : null;
                        if (StreamSnifferPlugin.shouldBlockResource(u)) return StreamSnifferPlugin.blockedResponse();
                        if (StreamSnifferPlugin.isWatching() && u != null) {
                            StreamSnifferPlugin.inspect(u, request.getRequestHeaders());
                        }
                        if (StreamSnifferPlugin.precisaEsconderApp(u)) {
                            WebResourceResponse r = StreamSnifferPlugin.fetchSemNomeDoApp(request);
                            if (r != null) return r;
                        }
                        return null;
                    }
                });
            } catch (Exception ignored) {}
        }
    }

    @Override
    public void onResume() {   // BridgeActivity declara public
        super.onResume();
        naFrente = true;
        if (paginaMorreu) {   // a página caiu com o player na frente: a tela volta recriada
            paginaMorreu = false;
            recreate();
            return;
        }
        // App (re)aberto: se a TV ainda está tocando o que espelhamos antes de fechar o
        // app, religa o proxy e o serviço headless já aqui — antes da web perguntar no
        // castStatus (4 s). Idempotente; sem sessão gravada não faz nada.
        try { ProxyServer.ensure(getApplicationContext()); } catch (Exception ignored) {}
        try { MediaNotificationService.restoreIfAlive(this, null); } catch (Exception ignored) {}
        garantirFocoWebViewNaTv();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) garantirFocoWebViewNaTv();
    }

    private void garantirFocoWebViewNaTv() {
        if (!TvMode.isTv(this) || customView != null || this.bridge == null) return;
        WebView wv = this.bridge.getWebView();
        if (wv != null && !wv.hasFocus()) {
            wv.post(() -> { if (customView == null && !wv.hasFocus()) wv.requestFocus(); });
        }
    }

    @Override
    public void onPause() {
        // Player nativo por cima ou app pro fundo: a setinha sai e o foco volta pro Ligar.
        naFrente = false;
        TvCursor.desligar("pausa");
        super.onPause();
    }

    @Override
    public void onDestroy() {
        if (StreamSnifferPlugin.aoParar == fecharPopupAoParar) StreamSnifferPlugin.aoParar = null;
        fecharPopup("tela fechou");
        super.onDestroy();
    }

    // Popup oculta da captura (estudo do Nuvio, item 6, 20/10/2026): só morria quando OUTRO popup a substituía, e
    // mesmo assim ficava presa na tela — uma WebView inteira a mais até o app fechar, na TV de 1 GB. Agora fecha
    // quando a página pede (window.close), quando a captura para (fechou o título ou trocou de fonte) e com a tela.
    // 01/11/2026 (quedas na Fire TV): todas as WebViews do app dividem UM processo de página (renderer). Na TV de 1 GB
    // o Android mata esse processo quando falta memória; sem tratar o onRenderProcessGone o Android derrubava o app
    // inteiro junto — inclusive o player nativo com o filme. Agora a tela é recriada: na hora, se ela está na frente;
    // ao voltar do player, se o filme estava tocando (o player nativo não depende da página e segue).
    private boolean naFrente = false, paginaMorreu = false;

    private void paginaCaiu(boolean crash) {
        runOnUiThread(() -> {
            android.util.Log.w("WatchMov", "página do app caiu (crash=" + crash + ", na frente=" + naFrente + ") → recriar a tela");
            if (naFrente && !isFinishing()) recreate(); else paginaMorreu = true;
        });
    }

    private void fecharPopup(String motivo) {
        WebView p = sniffPopup;
        sniffPopup = null;
        if (p == null) return;
        try { p.stopLoading(); } catch (Exception ignored) {}
        try { if (p.getParent() instanceof android.view.ViewGroup) ((android.view.ViewGroup) p.getParent()).removeView(p); } catch (Exception ignored) {}
        try { p.destroy(); } catch (Exception ignored) {}
        android.util.Log.i("WatchMov", "popup oculta fechada: " + motivo);
    }

    // Setinha do Servidor ligada: setas e OK são dela (antes do WebView). O resto (Voltar…) segue normal.
    // TV com a setinha desligada: o OK seguro chega no web só como apertar e soltar (TvCursor.repeticaoDoOk).
    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (TvCursor.onKey(event)) return true;
        if (TvCursor.repeticaoDoOk(event.getKeyCode(), event.getAction(), event.getRepeatCount()) && TvMode.isTv(this)) return true;
        return super.dispatchKeyEvent(event);
    }

    // TV: a TV corta um pouco das bordas da imagem (overscan; 26/09/2026, "cortando bem pouco nas laterais").
    // O app fica dentro da margem segura, com fundo preto em volta. A tela cheia do player da página não muda.
    private void margemSeguraTv(WebView wv) {
        android.util.DisplayMetrics m = getResources().getDisplayMetrics();
        int mx = Math.round(m.widthPixels * TvCursor.MARGEM_SEGURA), my = Math.round(m.heightPixels * TvCursor.MARGEM_SEGURA);
        ((View) wv.getParent()).setBackgroundColor(android.graphics.Color.BLACK);
        android.view.ViewGroup.MarginLayoutParams lp = (android.view.ViewGroup.MarginLayoutParams) wv.getLayoutParams();
        lp.setMargins(mx, my, mx, my);
        wv.setLayoutParams(lp);
    }

    // Liga/desliga tela cheia imersiva. NÃO mexe no layoutInDisplayCutoutMode pra
    // não deixar faixa cinza residual ao sair (o sistema faz letterbox preto no
    // entalhe em paisagem, sem resíduo).
    private void applyImmersive(boolean on) {
        Window w = getWindow();
        WindowCompat.setDecorFitsSystemWindows(w, !on);
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(w, w.getDecorView());
        if (on) {
            c.hide(WindowInsetsCompat.Type.systemBars());
            c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        } else {
            c.show(WindowInsetsCompat.Type.systemBars());
        }
    }

    // TV (W4, 26/09/2026): o plugin Browser liga o Chrome por trás a cada volta pro app (bindCustomTabsService +
    // warmup, pro login do Google abrir rápido). Na TV o login é pelo QR e, na box de 1 GB, o sistema matava e
    // religava o Chrome em loop com ele assistindo (22 mortes em 8 min) → o plugin sai da ponte e não liga mais
    // nada. Não dá pra só soltar depois de ligar: o onPause do plugin soltaria de novo e o Android derruba o app
    // ("Service not registered"). Falhou (Capacitor mudou por dentro) = fica como antes.
    private void tirarBrowserNaTv() {
        try {
            java.lang.reflect.Field f = com.getcapacitor.Bridge.class.getDeclaredField("plugins");
            f.setAccessible(true);
            Object mapa = f.get(this.bridge);
            if (mapa instanceof java.util.Map && ((java.util.Map<?, ?>) mapa).remove("Browser") != null)
                android.util.Log.i("WatchMov", "TV: plugin Browser fora (Chrome não é ligado por trás)");
        } catch (Throwable t) {
            android.util.Log.w("WatchMov", "TV: não deu pra tirar o plugin Browser: " + t);
        }
    }
}
