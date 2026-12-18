package com.weslley.watchmov;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class PlayerServidoresTest {

    @Test public void abrirServidoresPrimeiroEDepoisOsDoTituloComOAtualMarcado() {
        PlayerServidores p = PlayerServidores.de(new String[]{
            "embedplayapi|1 · EmbedPlay", "superflix|2 · SuperFlix", "embedmovies|6 · EmbedMovies" }, "embedmovies");
        assertArrayEquals(new String[]{ null, "embedplayapi", "superflix", "embedmovies" }, p.ids);
        assertArrayEquals(new String[]{ "Abrir servidores", "1 · EmbedPlay", "2 · SuperFlix", "✓ 6 · EmbedMovies" }, p.nomes);
        assertFalse(p.soAbrirServidores());
        assertFalse(p.temPasta("embedmovies"));
        assertNull(p.pastaDe("embedmovies"));
    }

    @Test public void semListaOBotaoAbreAAbaComoAntes() {
        assertTrue(PlayerServidores.de(null, "embedmovies").soAbrirServidores());
        assertTrue(PlayerServidores.de(new String[0], null).soAbrirServidores());
    }

    @Test public void entradaTortaERepetidaFicamDeFora() {
        PlayerServidores p = PlayerServidores.de(new String[]{
            "semrotulo", "|sem id", "vazio|", null, "fshd|5 · FS/HD", "fshd|5 · FS/HD" }, "x");
        assertArrayEquals(new String[]{ null, "fshd" }, p.ids);
        assertArrayEquals(new String[]{ "Abrir servidores", "5 · FS/HD" }, p.nomes);
    }

    @Test public void servidorComDuasOpcoesAbrePastaComVoltarEAtualMarcada() {
        PlayerServidores p = PlayerServidores.de(
            new String[]{ "embedmovies|1 · EmbedMovies", "embedplayapi|2 · EmbedPlay", "fshd|3 · FS/HD" },
            "embedmovies",
            new String[]{
                "embedmovies|1|Blogger\tVIP Player",
                "embedplayapi|2|BYSE\tABYS",
                "fshd|1|SoUma"
            });

        assertArrayEquals(
            new String[]{ "Abrir servidores", "✓ 1 · EmbedMovies  ›", "2 · EmbedPlay  ›", "3 · FS/HD" },
            p.nomes);

        assertTrue(p.temPasta("embedmovies"));
        assertTrue(p.temPasta("embedplayapi"));
        assertFalse(p.temPasta("fshd"));

        // Servidor atual: opção 1 marcada com ✓
        PlayerServidores.Sublista subAtual = p.pastaDe("embedmovies");
        assertNotNull(subAtual);
        assertEquals("1 · EmbedMovies", subAtual.titulo);
        assertArrayEquals(new String[]{ "← Voltar", "✓ Blogger", "VIP Player" }, subAtual.itens);
        assertArrayEquals(new int[]{ 0, 1, 2 }, subAtual.indices);

        // Outro servidor que não é o atual: sem ✓ nas opções
        PlayerServidores.Sublista subOutro = p.pastaDe("embedplayapi");
        assertNotNull(subOutro);
        assertEquals("2 · EmbedPlay", subOutro.titulo);
        assertArrayEquals(new String[]{ "← Voltar", "BYSE", "ABYS" }, subOutro.itens);
        assertArrayEquals(new int[]{ 0, 1, 2 }, subOutro.indices);
    }
}
