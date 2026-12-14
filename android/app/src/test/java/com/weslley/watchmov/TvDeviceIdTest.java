package com.weslley.watchmov;

import org.junit.Test;
import static org.junit.Assert.*;

public class TvDeviceIdTest {

    @Test
    public void mesmoAndroidIdGeraMesmoHash32Hex() {
        String a = TvMode.idDoAparelho("a1b2c3d4e5f60708");
        String b = TvMode.idDoAparelho("  a1b2c3d4e5f60708  ");
        assertEquals(32, a.length());
        assertTrue(a.matches("[0-9a-f]{32}"));
        assertEquals(a, b);
    }

    @Test
    public void idsDiferentesGeramHashesDiferentes() {
        String a = TvMode.idDoAparelho("fire-tv-1");
        String b = TvMode.idDoAparelho("projetor-2");
        assertNotEquals(a, b);
    }

    @Test
    public void vazioOuNuloDevolveVazio() {
        assertEquals("", TvMode.idDoAparelho(null));
        assertEquals("", TvMode.idDoAparelho(""));
        assertEquals("", TvMode.idDoAparelho("   "));
    }
}
