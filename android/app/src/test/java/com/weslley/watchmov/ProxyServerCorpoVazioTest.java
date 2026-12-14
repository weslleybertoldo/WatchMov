package com.weslley.watchmov;

import org.junit.Test;
import static org.junit.Assert.*;

/** Blindagem contra segmentos HTTP 200 com 0 bytes (14/12/2026: espelho cdn--xn da Fonte 7). */
public class ProxyServerCorpoVazioTest {

    @Test
    public void fallbackMegaEmbedPrincipal_reescreveEspelhosEIgnoraPrincipalEOutrasFontes() {
        String q = "?url=v2.abc&file=seg.ts&referer=https%3A%2F%2Fembedplayer2.xyz%2F";
        assertEquals(
            "https://megaembed.com/includes/hls.php" + q,
            ProxyServer.fallbackMegaEmbedPrincipal("https://cdn--xn.s13-st1001604.lat/includes/hls.php" + q)
        );
        assertEquals(
            "https://megaembed.com/includes/hls.php" + q,
            ProxyServer.fallbackMegaEmbedPrincipal("https://solitary-field.workers.dev/prs/includes/hls.php" + q)
        );
        assertNull(ProxyServer.fallbackMegaEmbedPrincipal("https://megaembed.com/includes/hls.php" + q));
        assertNull(ProxyServer.fallbackMegaEmbedPrincipal("https://MEGAEMBED.COM/includes/hls.php" + q));
        assertNull(ProxyServer.fallbackMegaEmbedPrincipal("https://cdn.exemplo.com/hls/seg1.ts"));
        assertNull(ProxyServer.fallbackMegaEmbedPrincipal(null));
    }

    @Test
    public void ehCorpoVazioInvalido_pega200VazioMasPermiteHead204ECorpoComBytes() {
        assertTrue(ProxyServer.ehCorpoVazioInvalido(200, false, -1, 0));   // chunked com 0 bytes (caso cdn--xn)
        assertTrue(ProxyServer.ehCorpoVazioInvalido(200, false, 0, 0));    // Content-Length: 0
        assertTrue(ProxyServer.ehCorpoVazioInvalido(206, false, -1, 0));   // Partial Content vazio
        assertFalse(ProxyServer.ehCorpoVazioInvalido(200, false, -1, 512));
        assertFalse(ProxyServer.ehCorpoVazioInvalido(200, false, 1858568, 512));
        assertFalse(ProxyServer.ehCorpoVazioInvalido(200, true, 0, 0));    // HEAD nunca tem corpo
        assertFalse(ProxyServer.ehCorpoVazioInvalido(204, false, 0, 0));
        assertFalse(ProxyServer.ehCorpoVazioInvalido(304, false, 0, 0));
        assertFalse(ProxyServer.ehCorpoVazioInvalido(502, false, 0, 0));
    }
}
