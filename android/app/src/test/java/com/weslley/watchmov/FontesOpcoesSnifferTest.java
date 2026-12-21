package com.weslley.watchmov;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** 14/12/2026: filtros do pré-roll VAST no VIP Player (Fonte 1) e ciclo multi-opções nas Fontes 5 e 6. */
public class FontesOpcoesSnifferTest {
    @Test
    public void bloqueiaVastAgl004EIgnoraPrerollAglMantendoMasterReal() {
        assertTrue(StreamSnifferPlugin.isBlockedHost("https://s2.agl004.fun/1234/xml"));
        assertTrue(StreamSnifferPlugin.shouldBlockResource("https://s2.agl004.fun/1234/xml"));
        assertTrue(StreamSnifferPlugin.isNotContent("https://cdn21.b5c1d2e8c9982e3b965a27ac72ru7284cc.com/content/stream/agl/mb_br_1920x1080_ne.mp4"));
        assertFalse(StreamSnifferPlugin.isNotContent("https://embedplayer2.xyz/cdn/hls/6d563b4db4708c08371a54259bd02a11/master.txt"));
        assertFalse(StreamSnifferPlugin.skipProbe("https://embedplayer2.xyz/cdn/hls/6d563b4db4708c08371a54259bd02a11/master.txt"));
    }

    @Test
    public void bloqueiaVastServetraffEBannersSrv224DaFonte2MantendoVideoReal() {
        assertTrue(StreamSnifferPlugin.isBlockedHost("https://servetraff.com/ziY2tueXqgiw"));
        assertTrue(StreamSnifferPlugin.isBlockedHost("https://cdn.servetraff.com/files2204/410/1866/28289/IMG_2024.mp4"));
        assertTrue(StreamSnifferPlugin.shouldBlockResource("https://cdn.servetraff.com/files2204/410/1866/28289/IMG_2024.mp4"));
        assertFalse(StreamSnifferPlugin.looksLikeVideo("https://cdn.servetraff.com/files2204/410/1866/28289/IMG_2024.mp4"));
        assertTrue(StreamSnifferPlugin.isBlockedHost("https://cdn77.srv224.com/ee314b03.js"));
        assertTrue(StreamSnifferPlugin.shouldBlockResource("https://cdn77.srv224.com/ee314b03.js"));
        assertFalse(StreamSnifferPlugin.isBlockedHost("https://edge1-frankfurt-sprintcdn.owphbf24.com/hls2/04/12662/master.m3u8"));
        assertTrue(StreamSnifferPlugin.looksLikeVideo("https://edge1-frankfurt-sprintcdn.owphbf24.com/hls2/04/12662/master.m3u8"));
    }

    @Test
    public void hookServerListFontes56CiclaTodasOpcoesComWmOptK() {
        String html = "<html><body><script>function renderServerList(){}</script><div id=\"serverList\"></div></body></html>";
        String preparado = StreamSnifferPlugin.preparaHtmlVerificacao(html);
        assertTrue(preparado.contains("window.__wmOptK"));
        assertTrue(preparado.contains("WMOPT|n="));
        assertTrue(preparado.contains("WMOPT|click|k="));
        assertTrue(preparado.contains("valid[idx].click()"));
    }
}
