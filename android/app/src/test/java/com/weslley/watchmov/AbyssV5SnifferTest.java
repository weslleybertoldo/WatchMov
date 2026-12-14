package com.weslley.watchmov;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** 14/12/2026: MP4 virtual do AbyssPlayer v5 só existe no Service Worker (fora dele dá 403) — não pode ser capturado pelo sniffer. */
public class AbyssV5SnifferTest {
    @Test
    public void ignoraMp4VirtualMediastorageDoAbyssV5() {
        assertTrue(StreamSnifferPlugin.isNotContent("https://storage.googleapis.com/mediastorage/1797271828957/y5vwzfftxn/4454374723.mp4"));
        assertTrue(StreamSnifferPlugin.isNotContent("https://storage.googleapis.com/mediastorage/1/a/992307920.mp4#mp4/chunk/1/992307920/2097152/480p/h264"));
        assertFalse(StreamSnifferPlugin.isNotContent("https://cdn.exemplo.com/filme/video.mp4"));
    }
}
