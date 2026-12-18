package com.weslley.watchmov;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Popup do botão do servidor (pedido dele 17/10/2026) + sublista ("pasta") de opções internas
 * por servidor (pedido dele 17/12/2026):
 * - Lista principal: "Abrir servidores" e os servidores do título ("1 · EmbedMovies" …);
 *   os que têm 2+ opções conhecidas ganham o indicador " ›" e abrem a pasta ao clicar.
 * - Sublista ("pasta") do servidor: "← Voltar" (volta pra lista de servidores) e abaixo as
 *   opções dele, com "✓ " na opção atualmente tocando (se for o servidor atual).
 *
 * O app manda `servidores` como "id|rótulo" e `servidorOpcoes` como "id|atual|opt1\topt2…".
 * Lógica pura (sem View), pra caber em teste JVM.
 */
final class PlayerServidores {

    static final String ABRIR_SERVIDORES = "Abrir servidores";
    static final String VOLTAR = "← Voltar";

    /** Sublista ("pasta") das opções internas de um servidor com 2+ opções. */
    static final class Sublista {
        final String titulo;
        /** Texto de cada item: ["← Voltar", "✓ Blogger", "VIP Player"]. */
        final String[] itens;
        /** Índice 1-based da opção (0 = "← Voltar"). */
        final int[] indices;

        Sublista(String titulo, String[] itens, int[] indices) {
            this.titulo = titulo;
            this.itens = itens;
            this.indices = indices;
        }
    }

    private static final class Opcoes {
        final int atual;
        final String[] nomes;

        Opcoes(int atual, String[] nomes) {
            this.atual = atual;
            this.nomes = nomes;
        }
    }

    /** ids[i] = servidor da linha i do popup (null = "Abrir servidores"); nomes[i] = texto da linha (✓ no atual). */
    final String[] ids, nomes;
    private final String servidorAtual;
    private final Map<String, String> rotulos;
    private final Map<String, Opcoes> opcoesPorId;

    private PlayerServidores(List<String> ids, List<String> nomes, String servidorAtual,
                             Map<String, String> rotulos, Map<String, Opcoes> opcoesPorId) {
        this.ids = ids.toArray(new String[0]);
        this.nomes = nomes.toArray(new String[0]);
        this.servidorAtual = servidorAtual;
        this.rotulos = rotulos;
        this.opcoesPorId = opcoesPorId;
    }

    /** Sem servidor nenhum (APK novo com app antigo, ou episódio baixado): o botão abre a aba direto, como antes. */
    boolean soAbrirServidores() { return ids.length <= 1; }

    /** true quando o servidor tem 2+ opções conhecidas → clicar nele abre a sublista ("pasta"). */
    boolean temPasta(String id) {
        if (id == null) return false;
        Opcoes op = opcoesPorId.get(id);
        return op != null && op.nomes.length >= 2;
    }

    /** Monta a sublista ("pasta") de opções do servidor, ou null se ele não tem 2+ opções. */
    Sublista pastaDe(String id) {
        if (!temPasta(id)) return null;
        Opcoes op = opcoesPorId.get(id);
        String titulo = rotulos.containsKey(id) ? rotulos.get(id) : id;
        int n = op.nomes.length;
        String[] itens = new String[n + 1];
        int[] indices = new int[n + 1];
        itens[0] = VOLTAR;
        indices[0] = 0;
        boolean ehAtual = id.equals(servidorAtual);
        for (int i = 0; i < n; i++) {
            int k = i + 1;
            itens[i + 1] = (ehAtual && op.atual == k ? "✓ " : "") + op.nomes[i];
            indices[i + 1] = k;
        }
        return new Sublista(titulo, itens, indices);
    }

    static PlayerServidores de(String[] extra, String atual) {
        return de(extra, atual, null);
    }

    static PlayerServidores de(String[] extra, String atual, String[] opcoesExtra) {
        Map<String, Opcoes> opcoesPorId = parsearOpcoes(opcoesExtra);
        List<String> ids = new ArrayList<>(), nomes = new ArrayList<>();
        Map<String, String> rotulos = new HashMap<>();
        ids.add(null);
        nomes.add(ABRIR_SERVIDORES);
        if (extra != null) {
            for (String s : extra) {
                int i = s == null ? -1 : s.indexOf('|');
                if (i <= 0 || i == s.length() - 1) continue;
                String id = s.substring(0, i);
                if (ids.contains(id)) continue;
                String rotulo = s.substring(i + 1);
                ids.add(id);
                rotulos.put(id, rotulo);
                Opcoes op = opcoesPorId.get(id);
                boolean pasta = op != null && op.nomes.length >= 2;
                nomes.add((id.equals(atual) ? "✓ " : "") + rotulo + (pasta ? "  ›" : ""));
            }
        }
        return new PlayerServidores(ids, nomes, atual, rotulos, opcoesPorId);
    }

    private static Map<String, Opcoes> parsearOpcoes(String[] extra) {
        Map<String, Opcoes> out = new HashMap<>();
        if (extra == null) return out;
        for (String item : extra) {
            if (item == null) continue;
            int p1 = item.indexOf('|');
            if (p1 <= 0) continue;
            int p2 = item.indexOf('|', p1 + 1);
            if (p2 <= p1 + 1 || p2 >= item.length() - 1) continue;
            String id = item.substring(0, p1);
            int atual = 0;
            try { atual = Integer.parseInt(item.substring(p1 + 1, p2)); } catch (NumberFormatException ignored) {}
            String[] brutos = item.substring(p2 + 1).split("\t");
            List<String> limpos = new ArrayList<>();
            for (String b : brutos) {
                String t = b == null ? "" : b.trim();
                if (!t.isEmpty()) limpos.add(t);
            }
            if (limpos.size() < 2) continue;
            if (atual < 1 || atual > limpos.size()) atual = 0;
            out.put(id, new Opcoes(atual, limpos.toArray(new String[0])));
        }
        return out;
    }
}
