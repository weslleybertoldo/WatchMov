/**
 * Opções internas descobertas por servidor num episódio/filme (ex.: EmbedMovies → Blogger, VIP Player).
 * Guardadas por episódio em localStorage para que, mesmo reabrindo do cache ou trocando de servidor,
 * o menu "Servidor" do player consiga abrir a sublista ("pasta") com ← Voltar e troca direta de opção.
 */

export interface OpcoesDoServidor {
  names: string[];
  /** Índice 1-based da opção atualmente tocando/vencedora (0 = desconhecida). */
  atual: number;
}

export type MapaOpcoesServidor = Record<string, OpcoesDoServidor>;

const PREFIXO = 'watchmov_srvopts_';
const MAX_CHAVES = 80;
const INDICE_KEY = 'watchmov_srvopts__idx';

function limparNomes(names: readonly string[]): string[] {
  return names.map((n, i) => (typeof n === 'string' ? n.replace(/[\t|\r\n]+/g, ' ').trim() : '') || `Opção ${i + 1}`);
}

export function chaveOpcoesEpisodio(tmdbId: number | undefined, imdbId: string | undefined, type: 'movie' | 'tv', season?: number, episode?: number): string {
  return `${PREFIXO}${tmdbId ?? imdbId ?? 0}_${type}_${season ?? 0}_${episode ?? 0}`;
}

export function lerOpcoesServidores(chaveEp: string): MapaOpcoesServidor {
  try {
    const raw = localStorage.getItem(chaveEp);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const out: MapaOpcoesServidor = {};
    for (const [id, val] of Object.entries(parsed)) {
      if (!val || typeof val !== 'object') continue;
      const v = val as { names?: unknown; atual?: unknown };
      if (!Array.isArray(v.names) || v.names.length === 0) continue;
      const names = limparNomes(v.names.map(x => String(x ?? '')));
      const atual = typeof v.atual === 'number' && v.atual >= 1 && v.atual <= names.length ? Math.floor(v.atual) : 0;
      out[id] = { names, atual };
    }
    return out;
  } catch {
    return {};
  }
}

export function salvarOpcoesServidor(chaveEp: string, providerId: string, names: readonly string[], atual?: number): MapaOpcoesServidor {
  if (!providerId || !names.length) return lerOpcoesServidores(chaveEp);
  const limpos = limparNomes(names);
  const mapa = lerOpcoesServidores(chaveEp);
  const anterior = mapa[providerId];
  const atualValido = typeof atual === 'number' && atual >= 1 && atual <= limpos.length
    ? Math.floor(atual)
    : (anterior && anterior.atual >= 1 && anterior.atual <= limpos.length ? anterior.atual : 0);
  mapa[providerId] = { names: limpos, atual: atualValido };
  try {
    localStorage.setItem(chaveEp, JSON.stringify(mapa));
    const idxRaw = localStorage.getItem(INDICE_KEY);
    const idx: string[] = idxRaw ? JSON.parse(idxRaw) : [];
    const novoIdx = [...idx.filter(k => k !== chaveEp), chaveEp];
    while (novoIdx.length > MAX_CHAVES) {
      const velha = novoIdx.shift();
      if (velha) localStorage.removeItem(velha);
    }
    localStorage.setItem(INDICE_KEY, JSON.stringify(novoIdx));
  } catch { /* sem armazenamento */ }
  return mapa;
}

export function atualizarOpcaoAtualServidor(chaveEp: string, providerId: string, atual: number): MapaOpcoesServidor {
  const mapa = lerOpcoesServidores(chaveEp);
  const cur = mapa[providerId];
  if (!cur || atual < 1 || atual > cur.names.length) return mapa;
  return salvarOpcoesServidor(chaveEp, providerId, cur.names, atual);
}

/**
 * Serializa pro formato aceito pelo PlayerActivity (Android) e PlayerDesktop (Windows):
 * `"providerId|atual|opt1\topt2\t..."` — só inclui servidores com 2+ opções (1 opção não precisa de pasta).
 */
export function serializarOpcoesServidores(mapa: MapaOpcoesServidor): string[] {
  const out: string[] = [];
  for (const [id, info] of Object.entries(mapa)) {
    if (!id || !info?.names || info.names.length < 2) continue;
    const limpos = limparNomes(info.names);
    const atual = info.atual >= 1 && info.atual <= limpos.length ? info.atual : 0;
    out.push(`${id}|${atual}|${limpos.join('\t')}`);
  }
  return out;
}

/**
 * Parseia `servidorOpcoes` (= PlayerServidores.java no Android): devolve mapa só com servidores de 2+ opções.
 */
export function parsearOpcoesServidores(lista: readonly string[] | undefined): MapaOpcoesServidor {
  const out: MapaOpcoesServidor = {};
  for (const item of lista ?? []) {
    if (typeof item !== 'string') continue;
    const p1 = item.indexOf('|');
    if (p1 <= 0) continue;
    const p2 = item.indexOf('|', p1 + 1);
    if (p2 <= p1 + 1 || p2 >= item.length - 1) continue;
    const id = item.slice(0, p1);
    const atual = parseInt(item.slice(p1 + 1, p2), 10) || 0;
    const names = item.slice(p2 + 1).split('\t').map(s => s.trim()).filter(Boolean);
    if (names.length < 2) continue;
    out[id] = { names, atual: atual >= 1 && atual <= names.length ? atual : 0 };
  }
  return out;
}
