import { CapacitorHttp, Capacitor } from '@capacitor/core';
import { qualidadeDaImagem } from './qualidade';
import type { SniffResult } from './streamSniffer';

// Fonte 7 (MegaEmbed) por HTTP (20/10/2026, estudo do Nuvio; pedido dele "1 e 3" → "1": entram TODAS as opções que
// abrirem, da melhor pra pior qualidade, inclusive os links de painel de IPTV). A página do embed já traz a lista
// escrita (`sources = [{file, type, label}]`); o app confere cada opção (HLS: o master responde #EXTM3U; MP4: o servidor
// responde vídeo) e ordena pela resolução (HLS: RESOLUTION do master; MP4: caixa `tkhd` do começo do arquivo). As
// opções mudam a cada pedido e os links de IPTV/streamtape caem a qualquer hora: o que não abre fica de fora.

export const MEGA_BASE = 'https://megaembed.com';
export const MEGA_REFERER = MEGA_BASE + '/';
export const MEGA_TIMEOUT_MS = 10000;   // por pedido
export const MEGA_PRAZO_MS = 25000;     // a cadeia inteira (quem chama cai no WebView depois disso)
export const MEGA_BYTES_MP4 = 65535;    // começo do MP4 lido pra achar a resolução (só com Accept-Ranges: bytes)
export const MIME_HLS = 'application/vnd.apple.mpegurl';
export const MIME_MP4 = 'video/mp4';

export interface OpcaoMega { file: string; type: string; label: string; noReferrer?: boolean }
export interface Dimensoes { w: number; h: number }
export interface AlvoMega { tmdbId: number; type: 'movie' | 'tv'; season?: number; episode?: number; episodioAbsoluto?: number }
export interface IdentidadeMega { tmdbId: number | null; type: 'movie' | 'tv' | null }

export type MegaResultado =
  | { tipo: 'achou'; links: SniffResult[] }
  | { tipo: 'nao-tem'; motivo: string }
  | { tipo: 'webview'; motivo: string };

export function urlMegaEmbed(t: AlvoMega): string {
  return t.type === 'movie'
    ? `${MEGA_BASE}/embed/${t.tmdbId}`
    : `${MEGA_BASE}/embed/${t.tmdbId}/${t.season ?? 1}/${t.episode ?? 1}`;
}

// ── leitura (puras) ─────────────────────────────────────────────────────────────────────────────────────────────

// `sources = [...]` da página. Sem a lista = a página mudou de formato → null (quem chama cai no WebView);
// lista vazia = o MegaEmbed não tem o título.
export function opcoesDaPagina(html: string): OpcaoMega[] | null {
  const m = html.match(/\bsources\s*=\s*(\[[\s\S]*?\])\s*;/);
  if (!m) return null;
  let arr: unknown;
  try { arr = JSON.parse(m[1]); } catch { return null; }
  if (!Array.isArray(arr)) return null;
  const vistas = new Set<string>();
  const out: OpcaoMega[] = [];
  for (const o of arr as Array<Record<string, unknown>>) {
    const file = typeof o?.file === 'string' ? o.file.trim() : '';
    if (!/^https?:\/\//i.test(file) || vistas.has(file)) continue;   // a mesma opção às vezes vem 2× com outro número
    vistas.add(file);
    out.push({
      file, type: String(o.type ?? '').toLowerCase(), label: String(o.label ?? '').trim() || `Opção ${out.length + 1}`,
      ...(o.noReferrer === true ? { noReferrer: true } : {}),
    });
  }
  return out;
}

// "Acesso Restrito · Domínio Não Autorizado" (visto 20/10/2026 em ids que o MegaEmbed usa pra canal de TV; vem com HTTP 403):
// a página não toca fora do site deles, nem no WebView → conta como "não tem".
export function paginaRestrita(html: string): boolean {
  return /Dom[ií]nio N[ãa]o Autorizado|Acesso Restrito/i.test(html);
}

// Temporada/episódio que o MegaEmbed realmente serviu (22/11/2026): quando o catálogo deles não tem o episódio pedido
// (ex.: Re:ZERO T1E46 ou Breaking Bad T9E99), o servidor responde HTTP 200 com a página do T1E1! Conferimos o par
// `season = N` / `episode = N` da página (ou `T<S>E<E>` no `<title>`) para não reproduzir o episódio errado.
export function episodioDaPagina(html: string): { s: number; e: number } | null {
  const ms = /\bseason\s*=\s*(\d+)\b/i.exec(html);
  const me = /\bepisode\s*=\s*(\d+)\b/i.exec(html);
  if (ms && me) return { s: Number(ms[1]), e: Number(me[1]) };
  const mt = /<title[^>]*>[^<]*\bT(\d+)E(\d+)\b/i.exec(html);
  if (mt) return { s: Number(mt[1]), e: Number(mt[2]) };
  return null;
}

// Identidade do título que o MegaEmbed realmente serviu (21/12/2026): em alguns TMDB IDs (principalmente IDs baixos
// como 693 "Entrando numa Fria Maior Ainda" ou 1597 "Entrando numa Fria"), o servidor casa um ID interno do catálogo
// deles e devolve outro título (ex.: 693 → Maligno tmdbId=619778; 1597 → Dias Perfeitos tmdbId=294371); em outros
// (ex.: 157336 "Interestelar"), há colisão entre TMDB de filme e TMDB de série e vem uma série (`mediaType="tv"`).
export function identidadeDaPagina(html: string): IdentidadeMega {
  const mIds = /\bids\s*:\s*\{[^}]*["']tmdb["']\s*:\s*["']?(\d+)["']?/i.exec(html);
  const mVar = /\btmdbId\s*=\s*["']?(\d+)["']?/i.exec(html);
  const tmdbRaw = mIds?.[1] ?? mVar?.[1];
  const tmdbId = tmdbRaw ? Number(tmdbRaw) : null;

  const mType = /\bmediaType\s*=\s*["'](movie|tv|serie|series|filme)["']/i.exec(html);
  let type: 'movie' | 'tv' | null = null;
  if (mType) {
    const v = mType[1].toLowerCase();
    type = v === 'movie' || v === 'filme' ? 'movie' : 'tv';
  } else if (episodioDaPagina(html)) {
    type = 'tv';
  }
  return { tmdbId, type };
}

// Servidores de vídeo da página (`MEGAEMBED_PROXIES = [{url, weight}]`, visto 08/11/2026): o link de cada opção vem com UM
// deles sorteado (`<servidor>/includes/hls.php?url=v2.…&file=master.m3u8&referer=…`). Em 08/11/2026, 6 dos 8 (os
// `*.workers.dev/ps`) respondiam 403; em 14/12/2026, o espelho `cdn--xn.s13-st1001604.lat` (que tinha o maior peso)
// passou a devolver HTTP 200 com 0 bytes em pedaços individuais de áudio/vídeo, fazendo o player pular segundos, enquanto
// o servidor principal (`megaembed.com/includes/hls.php`) entregava 100% íntegro. Por isso o principal entra PRIMEIRO e os
// espelhos da página ficam em seguida (maior peso primeiro, empate = ordem da página) como reserva.
export const MEGA_HLS = '/includes/hls.php';

export function servidoresDaPagina(html: string): string[] {
  const m = html.match(/MEGAEMBED_PROXIES\s*=\s*(\[[\s\S]*?\])/);
  let lista: Array<{ base: string; peso: number; i: number }> = [];
  if (m) {
    try {
      const arr: unknown = JSON.parse(m[1]);
      if (Array.isArray(arr)) {
        lista = (arr as Array<Record<string, unknown> | null>)
          .map((s, i) => ({ base: String(s?.url ?? '').trim().replace(/\/+$/, ''), peso: Math.max(1, parseInt(String(s?.weight ?? ''), 10) || 1), i }))
          .filter(s => /^https:\/\/[^/]/i.test(s.base));
      }
    } catch { /* lista fora do formato: fica só o principal */ }
  }
  lista.sort((a, b) => b.peso - a.peso || a.i - b.i);
  return [...new Set([MEGA_BASE + MEGA_HLS, ...lista.map(s => s.base + MEGA_HLS)])];
}

// O mesmo link em outro servidor. Só vale pra link de servidor (`…/includes/hls.php?…`); o resto = null.
export function noServidor(link: string, servidor: string): string | null {
  const i = link.indexOf(MEGA_HLS + '?');
  return i < 0 ? null : servidor + link.slice(i + MEGA_HLS.length);
}

// Maior RESOLUTION do master (pela área, pra 1920×804 ganhar de 1280×720). Lista de pedaços sem variantes = null.
export function resolucaoDoMaster(texto: string): Dimensoes | null {
  let best: Dimensoes | null = null;
  for (const m of texto.matchAll(/RESOLUTION=(\d{2,5})x(\d{2,5})/g)) {
    const d = { w: Number(m[1]), h: Number(m[2]) };
    if (!best || d.w * d.h > best.w * best.h) best = d;
  }
  return best;
}

// Caixa `tkhd` (cabeçalho da faixa) do começo do MP4: largura e altura vêm em ponto fixo 16.16 nos 8 últimos bytes. A de
// áudio vem 0×0; vale a 1ª com imagem. MP4 sem o `moov` no começo (não "faststart") = null.
export function dimensoesDoMp4(b: Uint8Array): Dimensoes | null {
  const u32 = (i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
  for (let i = 4; i + 4 <= b.length; i++) {
    if (b[i] !== 0x74 || b[i + 1] !== 0x6b || b[i + 2] !== 0x68 || b[i + 3] !== 0x64) continue;   // "tkhd"
    const ini = i - 4, tam = u32(ini);
    if ((tam !== 92 && tam !== 104) || ini + tam > b.length) continue;   // versão 0 (92 B) ou 1 (104 B)
    const w = u32(ini + tam - 8) >>> 16, h = u32(ini + tam - 4) >>> 16;
    if (w > 0 && h > 0) return { w, h };
  }
  return null;
}

export function base64ParaBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Rótulo igual ao do resto do app: a classe da imagem (1920×804 = "1080p", src/lib/qualidade.ts).
export const rotuloDe = (d: Dimensoes | null) => (d ? qualidadeDaImagem(d.w, d.h) : '');

// Mais pixels primeiro; sem resolução conhecida vai pro fim; empate = ordem da página.
export function ordenarPorQualidade<T extends { dim: Dimensoes | null; i: number }>(xs: T[]): T[] {
  const area = (d: Dimensoes | null) => (d ? d.w * d.h : 0);
  return [...xs].sort((a, b) => area(b.dim) - area(a.dim) || a.i - b.i);
}

// ── rede ────────────────────────────────────────────────────────────────────────────────────────────────────────

interface Resposta { status: number; data: unknown; headers: Record<string, string> }

const CAB_MEGA = { Referer: MEGA_REFERER, Origin: MEGA_BASE };

async function pedir(url: string, opts: { method?: 'GET' | 'HEAD'; cab?: Record<string, string>; binario?: boolean } = {}): Promise<Resposta> {
  const res = await CapacitorHttp.request({
    url, method: opts.method ?? 'GET', headers: { 'User-Agent': navigator.userAgent, ...(opts.cab ?? {}) },
    responseType: opts.binario ? 'arraybuffer' : 'text', connectTimeout: MEGA_TIMEOUT_MS, readTimeout: MEGA_TIMEOUT_MS,
  });
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(res.headers ?? {})) headers[k.toLowerCase()] = String(v);
  return { status: res.status, data: res.data, headers };
}

const texto = (d: unknown) => (typeof d === 'string' ? d : '');

// Uma opção abre? HLS: o master responde #EXTM3U (e diz a resolução). MP4: o HEAD responde vídeo — streamtape devolve
// uma página de erro (text/html) e fica de fora; com Accept-Ranges lê só o começo pra achar a resolução (sem o Range o
// servidor mandaria o arquivo inteiro).
export async function conferirOpcao(o: OpcaoMega): Promise<{ abre: boolean; dim: Dimensoes | null; hls: boolean }> {
  const hls = o.type === 'hls' || /\.m3u8(\?|$)/i.test(o.file);
  // 22/11/2026: opções marcadas com `noReferrer: true` (ex.: uqload.vc) redirecionam pra um master falso (`/taunt/promo/`)
  // quando recebem Referer: megaembed.com → só abrem sem Referer/Origin.
  const cab = o.noReferrer ? {} : CAB_MEGA;
  try {
    if (hls) {
      const r = await pedir(o.file, { cab });
      const t = texto(r.data);
      return { abre: r.status >= 200 && r.status < 300 && t.includes('#EXTM3U'), dim: resolucaoDoMaster(t), hls };
    }
    const h = await pedir(o.file, { method: 'HEAD', cab });
    const ct = h.headers['content-type'] ?? '';
    if (h.status < 200 || h.status >= 300 || !/^video\/|octet-stream/i.test(ct)) return { abre: false, dim: null, hls };
    if (!/bytes/i.test(h.headers['accept-ranges'] ?? '')) return { abre: true, dim: null, hls };
    const r = await pedir(o.file, { cab: { ...cab, Range: `bytes=0-${MEGA_BYTES_MP4}` }, binario: true });
    const b64 = texto(r.data);
    return { abre: true, dim: r.status === 206 && b64 ? dimensoesDoMp4(base64ParaBytes(b64)) : null, hls };
  } catch {
    return { abre: false, dim: null, hls };
  }
}

// Confere a opção no servidor preferencial: quando é link de espelho (`/includes/hls.php?` fora de megaembed.com),
// tenta PRIMEIRO o servidor principal (`megaembed.com/includes/hls.php`) pra evitar espelhos que servem pedaços HTTP 200
// vazios (14/12/2026). Se não abrir, tenta o sorteado e os outros servidores da página em paralelo, valendo o 1º da ordem
// que abrir. `tentou` = quantos OUTROS servidores foram tentados além do 1º.
export async function conferirComServidores(o: OpcaoMega, servidores: string[]):
  Promise<{ abre: boolean; dim: Dimensoes | null; hls: boolean; file: string; tentou: number }> {
  const principal = noServidor(o.file, MEGA_BASE + MEGA_HLS);
  const primeiro = principal ?? o.file;
  const c = await conferirOpcao(primeiro === o.file ? o : { ...o, file: primeiro });
  if (c.abre) {
    if (primeiro !== o.file) console.info('[f7] servidor', new URL(o.file).host, '→', new URL(primeiro).host);
    return { ...c, file: primeiro, tentou: 0 };
  }
  const candidatos = [...new Set([o.file, ...servidores.map(s => noServidor(o.file, s)).filter((u): u is string => !!u)])]
    .filter(u => u !== primeiro);
  if (!candidatos.length) return { ...c, file: o.file, tentou: 0 };
  const tent = await Promise.all(candidatos.map(async file => ({ file, ...(await conferirOpcao({ ...o, file })) })));
  const boa = tent.find(t => t.abre);
  console.info('[f7] servidor', new URL(o.file).host, '→', boa ? new URL(boa.file).host : `nenhum dos ${candidatos.length}`);
  return boa
    ? { abre: true, dim: boa.dim, hls: boa.hls, file: boa.file, tentou: candidatos.length }
    : { ...c, file: o.file, tentou: candidatos.length };
}

// Uma tentativa do MegaEmbed pra um par específico (season, episode).
async function resolverMegaEmbedUma(alvo: AlvoMega, sinal: { cancelado: boolean }): Promise<MegaResultado> {
  const pagina = await pedir(urlMegaEmbed(alvo), { cab: { Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' } });
  const html = texto(pagina.data);
  if (pagina.status === 404) return { tipo: 'nao-tem', motivo: 'f7-404' };
  if (paginaRestrita(html)) return { tipo: 'nao-tem', motivo: 'f7-restrito' };   // vem com 403 (emulador, 20/10/2026)
  if (pagina.status !== 200) return { tipo: 'webview', motivo: `pagina-${pagina.status}` };
  const ident = identidadeDaPagina(html);
  if (ident.tmdbId !== null && ident.tmdbId !== alvo.tmdbId) {
    return { tipo: 'nao-tem', motivo: `f7-titulo-errado pediu=${alvo.tmdbId} veio=${ident.tmdbId}` };
  }
  if (ident.type !== null && ident.type !== alvo.type) {
    return { tipo: 'nao-tem', motivo: `f7-tipo-errado pediu=${alvo.type} veio=${ident.type}` };
  }
  if (alvo.type === 'tv') {
    const ep = episodioDaPagina(html);
    const sPed = alvo.season ?? 1, ePed = alvo.episode ?? 1;
    if (ep && (ep.s !== sPed || ep.e !== ePed)) {
      return { tipo: 'nao-tem', motivo: `f7-ep-errado pediu=T${sPed}E${ePed} veio=T${ep.s}E${ep.e}` };
    }
  }
  const opcoes = opcoesDaPagina(html);
  if (!opcoes) return { tipo: 'webview', motivo: 'sem-lista' };
  if (!opcoes.length) return { tipo: 'nao-tem', motivo: 'f7-sem-opcao' };
  if (sinal.cancelado) return { tipo: 'webview', motivo: 'cancelado' };

  const servidores = servidoresDaPagina(html);
  const conferidas = await Promise.all(opcoes.map(async (o, i) => ({ o, i, ...(await conferirComServidores(o, servidores)) })));
  if (sinal.cancelado) return { tipo: 'webview', motivo: 'cancelado' };
  const abertas = ordenarPorQualidade(conferidas.filter(c => c.abre));
  if (!abertas.length) {
    // Tentou todos os servidores e nenhum abriu: "não tem" (o WebView tentaria os mesmos e estouraria o prazo).
    const tentados = Math.max(0, ...conferidas.map(c => (c.tentou ? c.tentou + 1 : 0)));
    return { tipo: 'nao-tem', motivo: `f7-nenhuma-abriu n=${opcoes.length}${tentados ? ` servidores=${tentados}` : ''}` };
  }
  return {
    tipo: 'achou',
    links: abertas.map(c => ({
      url: c.file, mime: c.hls ? MIME_HLS : MIME_MP4,
      ...(c.o.noReferrer ? {} : { referer: MEGA_REFERER, headers: { ...CAB_MEGA } }),
      quality: rotuloDe(c.dim) || undefined, provider: 'megaembed', option: c.o.label,
    })),
  };
}

// Fonte 7 por HTTP. `sinal.cancelado` (fechou o título / trocou a fonte) para a cadeia no próximo passo.
export async function resolverMegaEmbed(alvo: AlvoMega, sinal: { cancelado: boolean } = { cancelado: false }): Promise<MegaResultado> {
  if (!Capacitor.isNativePlatform()) return { tipo: 'webview', motivo: 'sem-nativo' };   // no navegador o CORS barra
  const primeiro = await resolverMegaEmbedUma(alvo, sinal);
  if (primeiro.tipo === 'achou' || sinal.cancelado) return primeiro;
  // Animes com numeração contínua na TMDB (ex.: Naruto Shippuden T8 = eps 152..175): o MegaEmbed pode catalogar
  // todos os episódios na T1 (`/embed/31910/1/163`) em vez de `/embed/31910/8/163`. A guarda `episodioDaPagina`
  // continua exigindo T1E163 real, então catálogos que caem em T1E1 continuam rejeitados.
  const abs = alvo.episodioAbsoluto;
  if (
    alvo.type === 'tv' && primeiro.tipo === 'nao-tem'
    && !primeiro.motivo.startsWith('f7-titulo-errado') && !primeiro.motivo.startsWith('f7-tipo-errado')
    && abs && abs > 0 && (alvo.season ?? 1) > 1
  ) {
    const plano = await resolverMegaEmbedUma({ tmdbId: alvo.tmdbId, type: 'tv', season: 1, episode: abs }, sinal);
    if (plano.tipo === 'achou') return plano;
  }
  return primeiro;
}
