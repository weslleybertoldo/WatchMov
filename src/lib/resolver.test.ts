// src/lib/resolver.test.ts
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { buildClickScript, buildInjectScript, buildAbyssScript, buildOptionCycleScript, buildBloggerScript, RESOLVER_OPT_MS, RESOLVER_BUDGET_ABYS_MS, CLICK_STEPS, CLICK_STEPS_ABYS, CLICK_STEPS_BYSE, CLICK_STEPS_F1, budgetFor, HOP_HOSTS, isHopHost, resolverEnabled, setResolverEnabled, resolverOnCooldown, resolverCooldownUntil, noteResolverResult, clearResolverCooldown, resolverSkipReason, COOLDOWN_MS, COOLDOWN_FAILS, ABYSS_PUMPS, usesAbys, ABYSS_LATE_MS, ABYSS_PIECE_TIMEOUT_MS, STEPS_REPEAT, DEAD_TEXTS, bloggerNaBusca, BLOGGER_PROVIDERS } from './resolver';

describe('resolver oculto (regras puras)', () => {
  // __wmNoPlay: o motor ABYS marca o frame no ready — não pode vazar de um teste pro outro.
  beforeEach(() => { localStorage.clear(); delete (window as unknown as Record<string, unknown>).__wmNoPlay; });

  it('ABYS: pump só no frame abysscdn, fala com o proxy local, lê sources e faz fallback pra Byse', () => {
    const s = buildAbyssScript('abc123');
    expect(() => new Function(s)).not.toThrow();
    for (const k of ['abysscdn', 'abyss/progress', 'abyss/ready', 'abyss/next', 'abyss/push', 'getPlaylistItem', 'content-range', '"abc123"', '127.0.0.1:8099', 'WMABYS']) expect(s).toContain(k);
    const inj = buildInjectScript(CLICK_STEPS_ABYS, s);
    expect(() => new Function(inj)).not.toThrow();
    expect(inj).toContain('text:Opção 1'); expect(inj).not.toContain('text:Opção 2'); expect(inj.endsWith(s)).toBe(true);
    expect(buildInjectScript(CLICK_STEPS_BYSE)).toContain('text:Opção 2');
    expect(buildInjectScript(CLICK_STEPS_BYSE)).not.toContain('WMABYS');
    expect(budgetFor('embedplayapi')).toBe(90000); expect(budgetFor('embedmovies')).toBe(90000); expect(budgetFor('megaembed')).toBe(45000);
  });

  it('Fonte 3 (FS/HD): escolhe "Dublado", clica o 1º servidor e roda no motor Abyss (abyssplayer.com)', () => {
    expect(usesAbys('fshd')).toBe(true); expect(usesAbys('embedplayapi')).toBe(true); expect(usesAbys('embedmovies')).toBe(true); expect(usesAbys('megaembed')).toBe(false);
    expect(budgetFor('fshd')).toBe(budgetFor('embedplayapi'));
    expect(buildAbyssScript('x')).toContain('abyssplayer');
    document.body.innerHTML = `<div class="player-options-audios">
      <div class="audio-selector active"><span class="audio-text">Legendado</span></div>
      <div class="audio-selector"><span class="audio-text">Dublado</span></div>
    </div>
    <div class="player-options-servers active">
      <div class="server-selector" data-server="126078">Abyss
        Boa velocidade e poucos anúncios.</div>
      <div class="server-selector" data-server="126090">Streamwish</div>
    </div>
    <div class="player-options-servers hidden"><div class="server-selector" data-server="1">Oculto</div></div>`;
    const aud = document.querySelectorAll('.audio-selector');
    aud[1].addEventListener('click', () => { aud[0].className = 'audio-selector'; aud[1].className = 'audio-selector active'; });
    const clicked: string[] = [];
    document.querySelectorAll('.server-selector').forEach(o => o.addEventListener('click', () => clicked.push(o.getAttribute('data-server') || '')));
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
    const w = window as unknown as Record<string, unknown>;
    const prevInj = w.__wmInj;
    w.__wmInj = undefined;
    vi.useFakeTimers();
    try {
      new Function(buildOptionCycleScript().replace(/__OPT_K__/g, '1'))();
      expect(aud[1].className).toContain('active');   // 1º tick: escolheu Dublado
      expect(clicked).toEqual([]);
      vi.advanceTimersByTime(700);                     // 2º tick: lista os servidores do Dublado e clica o 1º
    } finally {
      vi.useRealTimers();
      console.log = origLog;
      w.__wmInj = prevInj;
      document.body.innerHTML = '';
    }
    expect(clicked).toEqual(['126078']);
    expect(logs).toContain('WMOPT|n=2|names=Abyss»Streamwish');
    expect(logs).toContain('WMOPT|click|k=1|name=Abyss');
  });

  // 20/10/2026, emulador: o "Dublado" foi clicado 1× com a página ainda carregando (readyState=loading), antes de o
  // filme.js ligar o clique → nunca ficou ativo, nenhum servidor foi clicado e o filme estourava os 90 s (clicks=0).
  it('Fonte 3 (FS/HD): repete o clique no "Dublado" até a página ligar o botão', () => {
    document.body.innerHTML = `<div class="player-options-audios">
      <div class="audio-selector active" data-lang="2">Legendado</div>
      <div class="audio-selector" data-lang="1">Dublado</div>
    </div>
    <div class="player-options-servers active" data-lang="2"><div class="server-selector" data-id="226224">FsPlay</div></div>
    <div class="player-options-servers hidden" data-lang="1">
      <div class="server-selector" data-id="226227">FsPlay</div>
      <div class="server-selector" data-id="226221">Abyss</div>
    </div>`;
    const aud = document.querySelectorAll('.audio-selector');
    const grupos = document.querySelectorAll('.player-options-servers');
    const clicked: string[] = [];
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
    const w = window as unknown as Record<string, unknown>;
    const prevInj = w.__wmInj;
    w.__wmInj = undefined;
    vi.useFakeTimers();
    try {
      new Function(buildOptionCycleScript().replace(/__OPT_K__/g, '1'))();
      expect(aud[1].className).not.toContain('active');   // clicou cedo: a página ainda não tinha ligado o botão
      // agora o JS da página liga os cliques (como o filme.js depois do carregamento)
      aud[1].addEventListener('click', () => {
        aud[0].className = 'audio-selector'; aud[1].className = 'audio-selector active';
        grupos[0].className = 'player-options-servers hidden'; grupos[1].className = 'player-options-servers active';
      });
      document.querySelectorAll('.server-selector').forEach(o => o.addEventListener('click', () => clicked.push(o.getAttribute('data-id') || '')));
      vi.advanceTimersByTime(6000);
    } finally {
      vi.useRealTimers();
      console.log = origLog;
      w.__wmInj = prevInj;
      document.body.innerHTML = '';
    }
    expect(aud[1].className).toContain('active');
    expect(logs).toContain('WMOPT|n=2|names=FsPlay»Abyss');
    expect(clicked).toEqual(['226227']);
  });

  it('Fonte 3 (FS/HD): título só legendado avisa "não tem" na hora (não espera os 90 s)', () => {
    document.body.innerHTML = `<div class="audio-selector active" data-lang="2">Legendado</div>
      <div class="player-options-servers active" data-lang="2"><div class="server-selector" data-id="1">FsPlay</div></div>`;
    const tituloAntes = document.title;
    document.title = 'FSHD — Filme Só Legendado';
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
    const w = window as unknown as Record<string, unknown>;
    const prevInj = w.__wmInj;
    w.__wmInj = undefined;
    vi.useFakeTimers();
    try {
      new Function(buildOptionCycleScript().replace(/__OPT_K__/g, '1'))();
      vi.advanceTimersByTime(1500);
    } finally {
      vi.useRealTimers();
      console.log = origLog;
      w.__wmInj = prevInj;
      document.body.innerHTML = '';
      document.title = tituloAntes;
    }
    expect(logs.filter(l => l.startsWith('WMOPT|none'))).toEqual(['WMOPT|none|reason=f3-so-legendado|host=' + location.hostname]);
  });

  it('Fonte 3: "só legendado" vale só na página do FS/HD (outro site com .server-selector não pula)', () => {
    document.body.innerHTML = `<div class="server-selector" data-id="1">Servidor 1</div>`;
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
    const w = window as unknown as Record<string, unknown>;
    const prevInj = w.__wmInj;
    w.__wmInj = undefined;
    vi.useFakeTimers();
    try {
      new Function(buildOptionCycleScript().replace(/__OPT_K__/g, '1'))();
      vi.advanceTimersByTime(1500);
    } finally {
      vi.useRealTimers();
      console.log = origLog;
      w.__wmInj = prevInj;
      document.body.innerHTML = '';
    }
    expect(logs.filter(l => l.startsWith('WMOPT|none'))).toEqual([]);
  });

  // O FsPlay do filme manda pra <n>.xyz/bounce/<hash> e esse endereço responde 404 vazio (20/10/2026, até no WebView):
  // a opção morre na hora em vez de gastar os 30 s dela.
  it('Fonte 3 (FS/HD): FsPlay em /bounce/ vazio (404) = opção morta na hora', () => {
    const antes = location.pathname;
    window.history.pushState({}, '', '/bounce/548a4c19');
    document.body.innerHTML = '';
    Object.defineProperty(document, 'referrer', { value: 'https://fshd.link/', configurable: true });
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
    const w = window as unknown as Record<string, unknown>;
    const prevInj = w.__wmInj;
    w.__wmInj = undefined;
    vi.useFakeTimers();
    try {
      new Function(buildOptionCycleScript().replace(/__OPT_K__/g, '2'))();
      vi.advanceTimersByTime(1500);
    } finally {
      vi.useRealTimers();
      console.log = origLog;
      w.__wmInj = prevInj;
      window.history.pushState({}, '', antes);
      Object.defineProperty(document, 'referrer', { value: '', configurable: true });
    }
    expect(logs.filter(l => l.startsWith('WMOPT|dead'))).toEqual(['WMOPT|dead|k=2|reason=fsplay-404']);
  });

  it('ABYS: 1 fluxo aberto (bytes=N-); os laços paralelos de pedaço fechado ficam de reserva', () => {
    const s = buildAbyssScript('abc123');
    expect(ABYSS_PUMPS).toBeGreaterThanOrEqual(2);
    expect(s).toContain('PUMPS=' + ABYSS_PUMPS);
    expect(s).toContain("Range:'bytes='+off+'-'");
    expect(s).toContain('if(FLOW)flow();else for(var w=0;w<PUMPS;w++)pump()');
  });

  // 04/11/2026 (A Odisseia na Fonte 6): o FirePlayer da SuperFlixAPI monta com autostart false e a PRÓPRIA página chama
  // fireload() no ready. Chamar fireload() de novo criava um 2º FirePlayer e um 2º POST /layer/<assinatura>/ (uso
  // único) → 403. A busca só dá o play pela API do JW (mudo).
  it('FirePlayer (Fontes 5/6): dá o play mudo pela API do JW e não chama fireload() de novo', () => {
    const w = window as unknown as Record<string, unknown>;
    const chamadas: string[] = [];
    w.jwplayer = () => ({ getState: () => 'idle', setMute: (m: boolean) => chamadas.push('mute:' + m), play: () => chamadas.push('play') });
    w.fireload = () => chamadas.push('fireload');
    const prevInj = w.__wmInj;
    w.__wmInj = undefined;
    vi.useFakeTimers();
    try {
      new Function(buildOptionCycleScript().replace(/__OPT_K__/g, '1'))();
      vi.advanceTimersByTime(1400);
    } finally {
      vi.useRealTimers();
      delete w.jwplayer; delete w.fireload; delete w.__wmFireloadDone;
      w.__wmInj = prevInj;
    }
    expect(chamadas).toContain('play');
    expect(chamadas).toContain('mute:true');
    expect(chamadas).not.toContain('fireload');
  });

  it('clickScript é JS válido, leva os passos na ordem e muta os vídeos', () => {
    const s = buildClickScript();
    expect(() => new Function(s)).not.toThrow();
    for (const st of CLICK_STEPS) expect(s).toContain(st);
    expect(s.indexOf('Mostrar Op')).toBeLessThan(s.indexOf('Opção 2'));
    expect(s.indexOf('.option')).toBeLessThan(s.indexOf('.captcha-gate__play'));
    expect(s).toContain('v.muted=true');
  });

  it('injectScript é JS válido, roda em todo frame, clica o gate da Byse e muta vídeos', () => {
    const s = buildInjectScript();
    expect(() => new Function(s)).not.toThrow();
    expect(s).toContain('.captcha-gate__play');
    expect(s).toContain('text:Opção 2');
    expect(s).toContain('__wmInj');
    expect(s).toContain('setInterval');
    expect(s).toContain('v.muted=true');
  });

  it('hop só pros hosts conhecidos (e subdomínios)', () => {
    expect(isHopHost('playerflix.ink')).toBe(true);
    expect(isHopHost('www.embedplay.one')).toBe(true);
    expect(isHopHost('f7hyg4q.org')).toBe(true);
    expect(isHopHost('xn--tckasiu6cvova0eb5fua2449g98vg.best')).toBe(false);   // SuperFlix toca sozinho no iframe
    expect(isHopHost('blogger.com')).toBe(false);
    expect(isHopHost(null)).toBe(false);
    expect(isHopHost('embedplay.vip')).toBe(true);
    expect(isHopHost('embedplay.site')).toBe(true);
    expect(HOP_HOSTS).toHaveLength(5);
  });

  it('toggle: ligado por padrão; desligar/ligar persiste', () => {
    expect(resolverEnabled()).toBe(true);
    setResolverEnabled(false); expect(resolverEnabled()).toBe(false);
    setResolverEnabled(true); expect(resolverEnabled()).toBe(true);
  });

  it('pausa: 3 timeouts seguidos → 2 h sem tentar (por fonte); sucesso zera; janela expira', () => {
    const t0 = 1_000_000;
    expect(COOLDOWN_FAILS).toBe(3); expect(COOLDOWN_MS).toBe(2 * 60 * 60 * 1000);
    expect(resolverOnCooldown('superflix', t0)).toBe(false);
    noteResolverResult('superflix', false, t0);
    noteResolverResult('superflix', false, t0 + 1000);
    expect(resolverOnCooldown('superflix', t0 + 2000)).toBe(false);          // 2 ainda não pausa
    noteResolverResult('superflix', false, t0 + 2000);
    expect(resolverOnCooldown('superflix', t0 + 3000)).toBe(true);
    expect(resolverCooldownUntil('superflix', t0 + 3000)).toBe(t0 + 2000 + COOLDOWN_MS);
    expect(resolverOnCooldown('embedmovies', t0 + 3000)).toBe(false);
    expect(resolverCooldownUntil('embedmovies', t0 + 3000)).toBe(0);
    expect(resolverOnCooldown('superflix', t0 + 2000 + COOLDOWN_MS + 1)).toBe(false);
    noteResolverResult('superflix', true, t0 + 4000);
    expect(resolverOnCooldown('superflix', t0 + 5000)).toBe(false);
  });

  it('falha antiga (fora da janela) recomeça a contagem', () => {
    const t0 = 5_000_000;
    noteResolverResult('fembed', false, t0);
    noteResolverResult('fembed', false, t0 + COOLDOWN_MS + 10);
    noteResolverResult('fembed', false, t0 + COOLDOWN_MS + 20);
    expect(resolverOnCooldown('fembed', t0 + COOLDOWN_MS + 30)).toBe(false);
  });

  it('pausa de OUTRA versão (ou sem versão, v4.52–4.54) não vale; "Tentar agora" limpa', () => {
    const now = Date.now();
    localStorage.setItem('watchmov_resolver_fails', JSON.stringify({ embedplayapi: { n: 9, ts: now, v: '4.52' }, embedmovies: { n: 9, ts: now } }));
    expect(resolverOnCooldown('embedplayapi', now)).toBe(false);
    expect(resolverOnCooldown('embedmovies', now)).toBe(false);
    for (let i = 0; i < 3; i++) noteResolverResult('embedplayapi', false, now + i);
    expect(resolverOnCooldown('embedplayapi', now + 10)).toBe(true);
    clearResolverCooldown('embedplayapi');
    expect(resolverOnCooldown('embedplayapi', now + 10)).toBe(false);
  });

  it('motivo de não rodar: prioridade off > cache > servidor > pausa > já tentou', () => {
    const base = { enabled: true, cacheOpen: false, armed: true, cooldown: false, tried: false };
    expect(resolverSkipReason(base)).toBeNull();
    expect(resolverSkipReason({ ...base, enabled: false, cooldown: true })).toBe('off');
    expect(resolverSkipReason({ ...base, cacheOpen: true, armed: false })).toBe('cache');
    expect(resolverSkipReason({ ...base, armed: false, cooldown: true })).toBe('server-mode');
    expect(resolverSkipReason({ ...base, cooldown: true, tried: true })).toBe('cooldown');
    expect(resolverSkipReason({ ...base, tried: true })).toBe('tried');
  });

  it('servidor escolhido (▣ Servidor do reprodutor) = "server-mode" mesmo vindo do cache: o chip mostra o Ligar', () => {
    const base = { enabled: true, cacheOpen: false, armed: true, cooldown: false, tried: false };
    expect(resolverSkipReason({ ...base, serverChosen: true })).toBe('server-mode');
    expect(resolverSkipReason({ ...base, serverChosen: true, cacheOpen: true, cooldown: true, tried: true })).toBe('server-mode');
    expect(resolverSkipReason({ ...base, serverChosen: true, enabled: false })).toBe('off');
    expect(resolverSkipReason({ ...base, serverChosen: false })).toBeNull();
  });

  it('v4.57: buildOptionCycleScript cicla #optionList por indice K, loga WMOPT e cai no generico sem opcoes', () => {
    const s = buildOptionCycleScript();
    expect(s).toContain('__OPT_K__');
    expect(() => new Function(s)).not.toThrow();
    expect(() => new Function(s.replace(/__OPT_K__/g, '2'))).not.toThrow();
    expect(s).toContain('#optionList .option');
    expect(s).toContain('WMOPT|n=');
    expect(s).toContain('WMOPT|click');
    expect(s).toContain('__wmInj');
    expect(s).toContain('v.muted=true');
    for (const st of CLICK_STEPS) expect(s).toContain(st);
  });

  it('v4.57: RESOLVER_OPT_MS = 30 s por opcao', () => {
    expect(RESOLVER_OPT_MS).toBe(30000);
  });

  it('v4.58: buildBloggerScript le a config do player (itag 18) e loga WMBLOG, sem regex', () => {
    const s = buildBloggerScript();
    expect(() => new Function(s)).not.toThrow();
    expect(s).toContain('WMBLOG|');
    expect(s).toContain('VIDEO_CONFIG');
    expect(s).toContain('ytInitialPlayerResponse');
    expect(s).toContain('__wmBlog');
    expect(s).toContain('googlevideo');
  });

  // ── v4.62 (Fonte 6: Blogger e Premium precisam entregar o link sozinhos) ──────────────
  it('v4.62: o ciclo enumera TODAS as opcoes (o playerflix esconde as de outro idioma) e pula superflixapi/Turnstile', () => {
    const s = buildOptionCycleScript();
    expect(() => new Function(s.replace(/__OPT_K__/g, '1'))).not.toThrow();
    expect(s).toContain('WMOPT|skip');
    expect(s).toContain('superflixapi.');
    expect(s).toContain('data-embed');
    expect(s).toContain('data-audio');
    // nao ha mais filtro de visibilidade na lista de opcoes (era ele que escondia 2 das 3)
    expect(s).toContain('os.push(ol[oi])');
    expect(s).not.toContain('if(vis(ol[oi]))');
  });

  it('v4.63: o ciclo ignora as opcoes NAO dubladas (data-audio en-us): so a dublada entra na lista e recebe o clique', () => {
    document.body.innerHTML = `<div id="optionList">
      <div class="option" data-audio="en-us" data-embed="https://www.blogger.com/video.g?token=EN" onclick="">
        <div>Blogger</div>
        <div><span>Sem anúncios</span></div>
      </div>
      <div class="option" data-audio="pt-br" data-embed="https://www.blogger.com/video.g?token=PT" style="display: none;">
        <div>Blogger</div>
        <div><span>Sem anúncios</span></div>
      </div>
      <div class="option" data-audio="en-us" data-embed="https://superflixapi.baby/serie/1/1/1">
        <div>Premium</div>
        <div><span>Com anúncios</span></div>
      </div>
    </div>`;
    const clicked: string[] = [];
    document.querySelectorAll('#optionList .option').forEach(o => o.addEventListener('click', () => clicked.push(o.getAttribute('data-audio') || '')));
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
    const w = window as unknown as Record<string, unknown>;
    const prevInj = w.__wmInj;
    w.__wmInj = undefined;
    vi.useFakeTimers();
    try {
      new Function(buildOptionCycleScript().replace(/__OPT_K__/g, '1'))();
    } finally {
      vi.useRealTimers();
      console.log = origLog;
      w.__wmInj = prevInj;
      document.body.innerHTML = '';
    }
    // a lista reportada (e mostrada na tela) tem SO a dublada; as 2 en-us viram RESOLVER_OPTION_FILTER
    expect(logs).toContain('WMOPT|n=1|names=Blogger');
    expect(logs).toContain('WMOPT|filtered|nao-dublado=2|restou=1');
    expect(logs).toContain('WMOPT|click|k=1|name=Blogger');
    // o clique foi na opcao pt-br (mesmo escondida), nunca na legendada
    expect(clicked).toEqual(['pt-br']);
  });

  it('v4.63: titulo SO legendado = nenhuma opcao no ciclo (cai no clicador generico → "troque de fonte"), com o motivo logado', () => {
    document.body.innerHTML = `<div id="optionList">
      <div class="option" data-audio="en-us" data-embed="https://www.blogger.com/video.g?token=EN"><div>Blogger</div></div>
    </div>`;
    const clicked: string[] = [];
    document.querySelectorAll('#optionList .option').forEach(o => o.addEventListener('click', () => clicked.push('x')));
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
    const w = window as unknown as Record<string, unknown>;
    const prevInj = w.__wmInj;
    w.__wmInj = undefined;
    vi.useFakeTimers();
    try {
      new Function(buildOptionCycleScript().replace(/__OPT_K__/g, '1'))();
    } finally {
      vi.useRealTimers();
      console.log = origLog;
      w.__wmInj = prevInj;
      document.body.innerHTML = '';
    }
    expect(logs).toContain('WMOPT|filtered|nao-dublado=1|restou=0');
    expect(logs.some(l => l.startsWith('WMOPT|n='))).toBe(false);
    expect(clicked).toEqual([]);
  });

  it('v4.64: Fonte 1 — le a lista REAL da embedplay.one (grupo Dublado), nomes curtos ABYS»BYSE»UPNS, legendado fora, clique no item K', () => {
    // DOM real da embedplay.one capturado por CDP no WebView (16/09/2026, Black Torch T1E1)
    document.body.innerHTML = `<div class="player_screen">
      <div class="select_language active" data-target="1">Dublado</div><div class="select_language" data-target="2">Legendado</div>
      <div class="players_select">
        <div class="players_select_items visible" data-target="1">
          <div class="player_select_item" data-id="274867"><div class="player_select_name">Opção 1 (ABYS)</div></div>
          <div class="player_select_item" data-id="274868"><div class="player_select_name">Opção 2 (BYSE)</div></div>
          <div class="player_select_item" data-id="274869"><div class="player_select_name">Opção 3 (UPNS)</div></div>
        </div>
        <div class="players_select_items" data-target="2">
          <div class="player_select_item" data-vidsrc="1" data-url="https://vidsrcme.su/embed/tv?tmdb=285993"><div class="player_select_name">Legendado (EUA)</div></div>
        </div>
      </div>
      <div class="changeOptions hidden">Mostrar Opções</div>
    </div>`;
    const clicked: string[] = [];
    document.querySelectorAll('.player_select_item').forEach(o => o.addEventListener('click', () => clicked.push(o.getAttribute('data-id') || o.getAttribute('data-url') || '')));
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
    const w = window as unknown as Record<string, unknown>;
    const prevInj = w.__wmInj;
    w.__wmInj = undefined;
    vi.useFakeTimers();
    try {
      new Function(buildOptionCycleScript(CLICK_STEPS_F1).replace(/__OPT_K__/g, '2'))();
    } finally {
      vi.useRealTimers();
      console.log = origLog;
      w.__wmInj = prevInj;
      document.body.innerHTML = '';
    }
    // 17/10/2026: a BYSE vai pro topo (pedido dele) — a ordem vira BYSE»ABYS»UPNS e o K=2 é a ABYS
    expect(logs).toContain('WMOPT|n=3|names=BYSE»ABYS»UPNS');
    expect(logs).toContain('WMOPT|filtered|nao-dublado=1|restou=3');
    expect(logs).toContain('WMOPT|click|k=2|name=ABYS');
    expect(clicked).toEqual(['274867']);   // K=2 = ABYS; o vidsrc legendado nunca e clicado
  });

  it('17/10/2026: Fonte EmbedPlay — BYSE sempre pré-selecionada (K=1 = BYSE); sem BYSE fica como antes', () => {
    const rodar = (html: string) => {
      document.body.innerHTML = html;
      const clicked: string[] = [];
      document.querySelectorAll('.player_select_item').forEach(o => o.addEventListener('click', () => clicked.push(o.getAttribute('data-id') || '')));
      const logs: string[] = [];
      const origLog = console.log;
      console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
      const w = window as unknown as Record<string, unknown>;
      const prevInj = w.__wmInj;
      w.__wmInj = undefined;
      vi.useFakeTimers();
      try {
        new Function(buildOptionCycleScript(CLICK_STEPS_F1).replace(/__OPT_K__/g, '1'))();
      } finally {
        vi.useRealTimers();
        console.log = origLog;
        w.__wmInj = prevInj;
        document.body.innerHTML = '';
      }
      return { logs, clicked };
    };
    const item = (id: string, nome: string) => `<div class="player_select_item" data-id="${id}"><div class="player_select_name">${nome}</div></div>`;
    const lista = (itens: string) => `<div class="select_language active" data-target="1">Dublado</div><div class="players_select_items visible" data-target="1">${itens}</div>`;
    const comByse = rodar(lista(item('1', 'Opção 1 (ABYS)') + item('2', 'Opção 2 (BYSE)') + item('3', 'Opção 3 (UPNS)')));
    expect(comByse.logs).toContain('WMOPT|n=3|names=BYSE»ABYS»UPNS');
    expect(comByse.logs).toContain('WMOPT|click|k=1|name=BYSE');
    expect(comByse.clicked).toEqual(['2']);
    const semByse = rodar(lista(item('1', 'Opção 1 (ABYS)') + item('3', 'Opção 2 (UPNS)')));
    expect(semByse.logs).toContain('WMOPT|n=2|names=ABYS»UPNS');
    expect(semByse.logs).toContain('WMOPT|click|k=1|name=ABYS');
    expect(semByse.clicked).toEqual(['1']);
  });

  it('v4.64: Fonte 1 com UMA opcao dublada (Dois Homens e Meio T3E20) mostra n=1 — nao inventa Byse', () => {
    document.body.innerHTML = `<div class="select_language active" data-target="1">Dublado</div><div class="select_language" data-target="2">Legendado</div>
      <div class="players_select_items visible" data-target="1"><div class="player_select_item" data-id="145658"><div class="player_select_name">Opção 1 (ABYS)</div></div></div>
      <div class="players_select_items" data-target="2"><div class="player_select_item" data-vidsrc="1" data-url="https://vidsrcme.su/x"><div class="player_select_name">Legendado (EUA)</div></div></div>`;
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
    const w = window as unknown as Record<string, unknown>;
    const prevInj = w.__wmInj;
    w.__wmInj = undefined;
    vi.useFakeTimers();
    try {
      new Function(buildOptionCycleScript(CLICK_STEPS_F1).replace(/__OPT_K__/g, '1'))();
    } finally {
      vi.useRealTimers();
      console.log = origLog;
      w.__wmInj = prevInj;
      document.body.innerHTML = '';
    }
    expect(logs).toContain('WMOPT|n=1|names=ABYS');
    expect(logs).toContain('WMOPT|click|k=1|name=ABYS');
  });

  it('v4.64: CLICK_STEPS_F1 revela a lista mas NAO tem "text:Opção N" (a opcao vem da lista real)', () => {
    expect(CLICK_STEPS_F1[0]).toBe('text:Mostrar Opções');
    expect(CLICK_STEPS_F1.some(s => /Opção \d/.test(s))).toBe(false);
    expect(CLICK_STEPS_F1).toContain('.captcha-gate__play');   // Byse (f7hyg4q.org) continua pelo clicador generico
  });

  it('v4.62: buildBloggerScript faz hook de XHR/fetch e clica o player do Blogger', () => {
    const s = buildBloggerScript();
    expect(() => new Function(s)).not.toThrow();
    expect(s).toContain('XMLHttpRequest.prototype.send');
    expect(s).toContain('window.fetch=');
    expect(s).toContain('jsname=kpuEBe');
    expect(s).toContain('WMBLOG|');
  });

  it('v4.62: rodando o script, a resposta do batchexecute vira WMBLOG com itag 22 (720p) antes do 18 (360p)', () => {
    // Amostra REAL capturada por CDP no emulador (15/09/2026, Black Torch T1E1 pelo Blogger),
    // com os escapes & / = exatamente como chegam no responseText.
    const gv = (itag: string) =>
      'https://rr1---sn-oxunxg8pjvn-hj1z.googlevideo.com/videoplayback?expire\\u003d1789551462\\u0026ei\\u003dABC' +
      '\\u0026ip\\u003d187.65.18.77\\u0026id\\u003de57ac346a517d399\\u0026itag\\u003d' + itag +
      '\\u0026source\\u003dblogger\\u0026requiressl\\u003dyes\\u0026mime\\u003dvideo/mp4\\u0026sig\\u003dAE0s2JY';
    const body = ')]}\'\n\n10151\n[["wrb.fr","WcwnYd","[1,null,[[\\"' + gv('18') + '\\",[18]],[\\"' + gv('22') + '\\",[22]]]]"]]';

    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
    type FakeXhr = { addEventListener: (e: string, cb: () => void) => void; responseText: string; readyState: number };
    const listeners: Array<() => void> = [];
    const fake = function (this: FakeXhr) { /* ctor */ } as unknown as { prototype: Record<string, unknown> };
    fake.prototype = {
      open() { /* noop */ },
      send() { /* noop */ },
      addEventListener(_e: string, cb: () => void) { listeners.push(cb); },
      responseText: body,
      readyState: 4,
    };
    const w = window as unknown as Record<string, unknown>;
    const prevXhr = w.XMLHttpRequest;
    const prevBlog = w.__wmBlog;
    w.XMLHttpRequest = fake;
    w.__wmBlog = undefined;
    try {
      new Function(buildBloggerScript())();
      const xhr = new (w.XMLHttpRequest as new () => FakeXhr)();
      xhr.open('POST', 'https://www.blogger.com/_/BloggerVideoPlayerUi/data/batchexecute?rpcids=WcwnYd');
      xhr.send();
      listeners.forEach(cb => cb());
    } finally {
      console.log = origLog;
      w.XMLHttpRequest = prevXhr;
      w.__wmBlog = prevBlog;
    }
    const blog = logs.filter(l => l.startsWith('WMBLOG|'));
    expect(blog.length).toBe(2);   // load + readystatechange disparam o mesmo leitor; o script deduplica por URL
    // maior qualidade primeiro: o auto-abrir do app pega o 1o link emitido
    expect(blog[0]).toContain('WMBLOG|q=720p|url=https://rr1---sn-oxunxg8pjvn-hj1z.googlevideo.com/videoplayback?');
    expect(blog[0]).toContain('itag=22');
    expect(blog[1]).toContain('WMBLOG|q=360p|url=');
    expect(blog[1]).toContain('itag=18');
    // os escapes do JSON tem de sumir (senao a URL nao toca)
    expect(blog[0]).not.toContain('\\u0026');
    expect(blog[0]).toContain('&source=blogger');
  });

  it('07/11/2026: resposta nova do batchexecute (escape DUPLO) continua virando 720p antes do 360p', () => {
    // Formato REAL de 07/11/2026 (Re: Zero T1E6 DUB: Fonte 1 → playerflix → Blogger), montado do jeito que o Google
    // serializa: o miolo da RPC escapa & e = (\u0026, \u003d) e vai como texto dentro do JSON de fora, que escapa a
    // barra de novo → o link chega com `\\u0026`. O leitor antigo cortava o link no `\` antes do `itag` (0 de 5 links
    // aproveitados) e sobrava o 360p que o player escondido toca. IP, id e assinatura são de mentira, mas com o
    // MESMO tamanho dos reais: o `itag` fica depois do 150º caractere, e a deduplicação antiga (150 primeiros
    // caracteres) achava que o 360p era o mesmo link do 720p e jogava fora a 2ª qualidade.
    const url = (itag: number) =>
      'https://rr1---sn-oxunxg8pjvn-hj1z.googlevideo.com/videoplayback?expire=1794109117&ei=AbCdEfGhIjKlMnOpQrStUvW' +
      `&ip=203.0.113.250&id=0123456789abcdef&itag=${itag}&source=blogger&requiressl=yes&mime=video/mp4&sig=AE0s2JY==`;
    expect(url(22).indexOf('itag=')).toBeGreaterThan(145);
    const googleJson = (v: unknown) => JSON.stringify(v).replace(/&/g, '\\u0026').replace(/=/g, '\\u003d');
    const streamingData = JSON.stringify({ streamingData: { formats: [{ itag: 18, url: url(18) }, { itag: 22, url: url(22) }] } });
    const miolo = googleJson([1, null, [[url(18), [18]], [url(22), [22]]], 'https://i9.ytimg.com/vi_blogger/x/1.jpg?sqp=AB&rs=CD',
      'BLOGGER-video-0123456789abcdef-1891', '0123456789abcdef', false, streamingData]);
    const fora = JSON.stringify([['wrb.fr', 'WcwnYd', miolo, null, null, null, 'generic']]);
    const body = ")]}'\n\n" + fora.length + '\n' + fora;
    expect(body).toContain('expire\\\\u003d1794109117\\\\u0026ei');   // o escape duplo que chega de verdade

    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
    type FakeXhr = { open: (m: string, u: string) => void; send: () => void; addEventListener: (e: string, cb: () => void) => void; responseText: string; readyState: number };
    const listeners: Array<() => void> = [];
    const fake = function (this: FakeXhr) { /* ctor */ } as unknown as { prototype: Record<string, unknown> };
    fake.prototype = {
      open() { /* noop */ },
      send() { /* noop */ },
      addEventListener(_e: string, cb: () => void) { listeners.push(cb); },
      responseText: body,
      readyState: 4,
    };
    const w = window as unknown as Record<string, unknown>;
    const prevXhr = w.XMLHttpRequest;
    const prevBlog = w.__wmBlog;
    w.XMLHttpRequest = fake;
    w.__wmBlog = undefined;
    try {
      new Function(buildBloggerScript())();
      const xhr = new (w.XMLHttpRequest as new () => FakeXhr)();
      xhr.open('POST', 'https://www.blogger.com/_/BloggerVideoPlayerUi/data/batchexecute?rpcids=WcwnYd');
      xhr.send();
      listeners.forEach(cb => cb());
    } finally {
      console.log = origLog;
      w.XMLHttpRequest = prevXhr;
      w.__wmBlog = prevBlog;
    }
    const blog = logs.filter(l => l.startsWith('WMBLOG|'));
    // cada link aparece 2× na resposta (lista + streamingData): o script deduplica → 1 por qualidade
    expect(blog).toEqual([`WMBLOG|q=720p|url=${url(22)}`, `WMBLOG|q=360p|url=${url(18)}`]);
  });

  it('07/11/2026: links que vêm DENTRO da página do Blogger (data-p do c-wiz) saem 720p antes do 360p, sem clique', () => {
    // Página REAL de 07/11/2026 (video.g do Re: Zero T1E6 DUB): não há mais XHR de batchexecute — os links já vêm no
    // atributo data-p do <c-wiz>, com & e = escapados (\u0026, \u003d). Sem ler isso, o leitor clicava o player e
    // pegava o vídeo que ele tocava: 360p. IP, id e assinatura são de mentira.
    const url = (itag: number) =>
      'https://rr1---sn-oxunxg8pjvn-hj1z.googlevideo.com/videoplayback?expire=1794129174&ei=AbCdEfGhIjKlMnOpQrStUvW' +
      `&ip=203.0.113.250&id=0123456789abcdef&itag=${itag}&source=blogger&requiressl=yes&mime=video/mp4&sig=AE0s2JY==`;
    const esc = (u: string) => u.replace(/&/g, '\\u0026').replace(/=/g, '\\u003d');
    const dataP = '%.@.null,null,null,null,"https://www.blogger.com/video.g?token\\u003dAD6v5dw",' +
      '[null,null,null,"https://youtube.googleapis.com/iframe_api"],null,[1,null,[["' + esc(url(18)) + '",[18]],["' +
      esc(url(22)) + '",[22]]],"https://i9.ytimg.com/vi_blogger/x/1.jpg?sqp\\u003dAB","BLOGGER-video-0123456789abcdef-1891"]]';
    const cwiz = document.createElement('c-wiz');
    cwiz.setAttribute('jsrenderer', 'W8PsLe');
    cwiz.setAttribute('data-p', dataP);
    document.body.innerHTML = '';
    document.body.appendChild(cwiz);

    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
    const w = window as unknown as Record<string, unknown>;
    const prevBlog = w.__wmBlog;
    w.__wmBlog = undefined;
    vi.useFakeTimers();
    try {
      new Function(buildBloggerScript())();   // a 1ª leitura é na hora (sem esperar o intervalo)
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
      console.log = origLog;
      w.__wmBlog = prevBlog;
      document.body.innerHTML = '';
    }
    expect(logs.filter(l => l.startsWith('WMBLOG|'))).toEqual([`WMBLOG|q=720p|url=${url(22)}`, `WMBLOG|q=360p|url=${url(18)}`]);
  });
  it('08/11/2026: link REAL tem vírgula dentro (met=…, rms=au,au, sparams=…) → sai INTEIRO, com a assinatura', () => {
    // No emulador o link do data-p chegou cortado na 1ª vírgula (`…&met=1794107488`): sem `sig`/`lsig` o Google responde
    // 403 e nada toca. O link inteiro (até a aspa) dá 206 nas duas qualidades. Ordem e formato dos parâmetros iguais aos
    // da página real de 08/11/2026; IP, id e assinaturas são de mentira.
    const url = (itag: number) =>
      'https://rr1---sn-oxunxg8pjvn-hj1z.googlevideo.com/videoplayback?expire=1794136288&ei=YOjvavT8A4fCxtYPuu7BwQw' +
      `&ip=203.0.113.250&id=0123456789abcdef&itag=${itag}&source=blogger&requiressl=yes&xpc=Egho7Zf3LnoBAQ==` +
      '&met=1794107488,&mh=kS&mm=31&mn=sn-oxunxg8pjvn-hj1z&ms=au&mv=m&mvi=1&pl=24&rms=au,au&susc=bl&svpuc=1' +
      '&mime=video/mp4&dur=1475.744&sparams=expire,ei,ip,id,itag,source,requiressl,xpc,susc,svpuc,mime,dur' +
      '&sig=AE0s2JYwRgIhAL2Nfl==&lsparams=met,mh,mm,mn,ms,mv,mvi,pl,rms&lsig=APaTxxMwRQIgFakeLsig==';
    const esc = (u: string) => u.replace(/&/g, '\\u0026').replace(/=/g, '\\u003d');
    const dataP = '%.@.null,null,null,null,"https://www.blogger.com/video.g?token\\u003dAD6v5dw",' +
      '[null,null,null,"https://youtube.googleapis.com/iframe_api"],null,[1,null,[["' + esc(url(18)) + '",[18]],["' +
      esc(url(22)) + '",[22]]],"https://i9.ytimg.com/vi_blogger/x/1.jpg?sqp\\u003dAB","BLOGGER-video-0123456789abcdef-1891"]]';
    const cwiz = document.createElement('c-wiz');
    cwiz.setAttribute('data-p', dataP);
    document.body.innerHTML = '';
    document.body.appendChild(cwiz);

    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
    const w = window as unknown as Record<string, unknown>;
    const prevBlog = w.__wmBlog;
    w.__wmBlog = undefined;
    vi.useFakeTimers();
    try {
      new Function(buildBloggerScript())();
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
      console.log = origLog;
      w.__wmBlog = prevBlog;
      document.body.innerHTML = '';
    }
    const blog = logs.filter(l => l.startsWith('WMBLOG|'));
    expect(blog).toEqual([`WMBLOG|q=720p|url=${url(22)}`, `WMBLOG|q=360p|url=${url(18)}`]);
    expect(blog[0]).toContain('&lsig=APaTxxMwRQIgFakeLsig==');
  });
  // ── 25/09/2026: Fonte 1 — BYSE (mais tempo), UPNS (play + vídeo apagado), ABYS (qualidade atrasada) ──
  // Roda o script do ciclo num DOM de frame de player; jsdom não mede layout → getBoundingClientRect falso (visível).
  const runCycle = (html: string, k: number, steps: () => void, before?: () => void) => {
    document.body.innerHTML = html;
    before?.();
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
    const w = window as unknown as Record<string, unknown>;
    const prevInj = w.__wmInj;
    w.__wmInj = undefined;
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ width: 100, height: 50, top: 0, left: 0, right: 100, bottom: 50, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    vi.useFakeTimers();
    try {
      new Function(buildOptionCycleScript(CLICK_STEPS_F1).replace(/__OPT_K__/g, String(k)))();
      steps();
    } finally {
      vi.useRealTimers();
      rect.mockRestore();
      console.log = origLog;
      w.__wmInj = prevInj;
      document.body.innerHTML = '';
    }
    return logs;
  };

  it('25/09: BYSE — o frame do player avisa progresso (com o K) e o gate é tocado 1×', () => {
    let gate = 0;
    const logs = runCycle(`<div class="video-page__player"><div class="captcha-gate"><button class="captcha-gate__play">play</button></div></div>`, 2, () => {
      vi.advanceTimersByTime(650 * 6);
    }, () => document.querySelector('.captcha-gate__play')!.addEventListener('click', () => gate++));
    expect(logs).toContain('WMOPT|progress|k=2|stage=player|host=localhost');
    expect(logs).toContain('WMOPT|progress|k=2|stage=play|host=localhost');
    expect(gate).toBe(1);   // o gate não tem repetição: 1 toque
    expect(logs.filter(l => l.startsWith('WMOPT|progress')).length).toBe(2);   // 1× por etapa
  });

  it('25/09: UPNS — toca o #player-button até 3×, com 3 s entre toques, só enquanto visível', () => {
    expect(STEPS_REPEAT['#player-button']).toBe(3);
    let toques = 0;
    runCycle(`<div id="player-button-container"><div id="player-button"></div></div>`, 2, () => {
      expect(toques).toBe(1);             // 1º toque já na 1ª volta (document pronto)
      vi.advanceTimersByTime(2000);       // < 3 s: não repete
      expect(toques).toBe(1);
      vi.advanceTimersByTime(20000);      // passa do intervalo várias vezes: para no 3º
    }, () => document.getElementById('player-button')!.addEventListener('click', () => toques++));
    expect(toques).toBe(3);
  });

  it('25/09: UPNS — "Video not found or deleted" depois do player = opção morta (1 recado, com o K)', () => {
    expect(DEAD_TEXTS).toContain('Video not found or deleted');
    const logs = runCycle(`<div id="player-button-container"><div id="player-button"></div></div>`, 3, () => {
      vi.advanceTimersByTime(650);
      document.body.innerHTML = '<div>Video not found or deleted</div>';   // a UPNS troca o player pelo aviso (404)
      vi.advanceTimersByTime(650 * 4);
    });
    expect(logs).toContain('WMOPT|progress|k=3|stage=player|host=localhost');
    expect(logs.filter(l => l === 'WMOPT|dead|k=3|reason=not-found').length).toBe(1);
  });

  it('25/09: página sem player (lista da embedplay.one) não avisa progresso nem opção morta', () => {
    const logs = runCycle(`<div>Video not found or deleted</div>`, 1, () => { vi.advanceTimersByTime(650 * 4); });
    expect(logs.some(l => l.startsWith('WMOPT|progress') || l.startsWith('WMOPT|dead'))).toBe(false);
  });

  // Motor ABYS com jwplayer/fetch/location falsos: mede as 3 qualidades com atrasos diferentes.
  const runAbyss = async (delays: Record<number, number>) => {
    const calls: string[] = [];
    const w = window as unknown as Record<string, unknown>;
    const prev = w.__wmAbys; w.__wmAbys = undefined;
    const origLog = console.log; console.log = () => {};
    const jw = () => ({ pause: () => {}, getPlaylistItem: () => ({ sources: [360, 720, 1080].map(q => ({ file: `https://cdn.teste/${q}p/v.mp4`, label: `${q}p` })) }) });
    const resp = (total: number) => ({ status: 206, type: 'basic', body: null, headers: { get: (h: string) => (h === 'content-range' ? `bytes 0-1023/${total}` : null) }, arrayBuffer: () => Promise.resolve(new ArrayBuffer(1024)) });
    const fakeFetch = (u: string) => {
      if (u.startsWith('http://127.0.0.1:8099/abyss/next')) return new Promise(() => {});   // pump parado: não interessa aqui
      if (u.startsWith('http://127.0.0.1:8099/')) { calls.push(decodeURIComponent(u)); return Promise.resolve({ status: 200, ok: true }); }
      const q = Number(/\/(\d+)p\//.exec(u)![1]);
      return new Promise(res => setTimeout(() => res(resp(q * 1000)), delays[q]));
    };
    vi.useFakeTimers();
    try {
      new Function('location', 'jwplayer', 'fetch', buildAbyssScript('sid1'))({ hostname: 'abysscdn.com' }, jw, fakeFetch);
      await vi.advanceTimersByTimeAsync(60000);
    } finally {
      vi.useRealTimers(); console.log = origLog; w.__wmAbys = prev;
    }
    return { ready: calls.filter(c => c.includes('/abyss/ready')), add: calls.filter(c => c.includes('/abyss/add')) };
  };

  it('25/09: ABYS — a qualidade atrasada não segura o filme: abre com as prontas e a atrasada vai por /abyss/add', async () => {
    expect(ABYSS_LATE_MS).toBe(10000);
    const { ready, add } = await runAbyss({ 360: 1000, 720: 5000, 1080: 30000 });
    expect(ready.length).toBe(1);
    expect(ready[0]).toContain('"q":360'); expect(ready[0]).toContain('"q":720'); expect(ready[0]).not.toContain('"q":1080');
    expect(add.length).toBe(1);
    expect(add[0]).toContain('"q":1080');
  });

  it('25/09: ABYS — as 3 prontas dentro da folga saem juntas no ready (sem add)', async () => {
    const { ready, add } = await runAbyss({ 360: 500, 720: 1500, 1080: 3000 });
    expect(ready.length).toBe(1);
    for (const q of [360, 720, 1080]) expect(ready[0]).toContain(`"q":${q}`);
    expect(add.length).toBe(0);
  });
  // Motor ABYS: 1 qualidade, o proxy pede o pedaço 0 no 1º /abyss/next; `piece` decide o que o SW faz com ele.
  const runPump = async (piece: (signal?: AbortSignal) => Promise<unknown>, ms: number) => {
    const nexts: string[] = [];
    const w = window as unknown as Record<string, unknown>;
    const prev = w.__wmAbys; w.__wmAbys = undefined;
    const origLog = console.log; console.log = () => {};
    const jw = () => ({ pause: () => {}, getPlaylistItem: () => ({ sources: [{ file: 'https://cdn.teste/1080p/v.mp4', label: '1080p' }] }) });
    const meta = { status: 206, type: 'basic', body: null, headers: { get: (h: string) => (h === 'content-range' ? 'bytes 0-1023/9999999' : null) }, arrayBuffer: () => Promise.resolve(new ArrayBuffer(1024)) };
    let deu = false;
    const fakeFetch = (u: string, o?: { headers?: Record<string, string>; signal?: AbortSignal }) => {
      if (u.startsWith('http://127.0.0.1:8099/abyss/next')) {
        nexts.push(u);
        if (deu) return new Promise(() => {});
        deu = true;
        return Promise.resolve({ json: () => Promise.resolve({ q: 1080, off: 0, len: 2097152 }) });
      }
      if (u.startsWith('http://127.0.0.1:8099/')) return Promise.resolve({ status: 200, ok: true });
      if (o?.headers?.Range === 'bytes=0-1023') return Promise.resolve(meta);
      return piece(o?.signal);
    };
    vi.useFakeTimers();
    try {
      new Function('location', 'jwplayer', 'fetch', buildAbyssScript('sid1'))({ hostname: 'abysscdn.com' }, jw, fakeFetch);
      await vi.advanceTimersByTimeAsync(ms);
    } finally {
      vi.useRealTimers(); console.log = origLog; w.__wmAbys = prev;
    }
    return nexts;
  };

  it('25/09: ABYS — pedaço com erro no SW volta pro proxy na hora (rel=q:off), não fica 45 s "em voo"', async () => {
    const nexts = await runPump(() => Promise.reject(new TypeError('Failed to fetch')), 3000);
    expect(nexts.some(u => u.includes('&rel=1080:0'))).toBe(true);
  });

  it('25/09: ABYS — pedaço pendurado é abortado no tempo e solto (o laço não fica preso pra sempre)', async () => {
    expect(ABYSS_PIECE_TIMEOUT_MS).toBeLessThan(30000);   // o leitor (TV/ExoPlayer) desiste aos 30 s no proxy
    const pendura = (signal?: AbortSignal) => new Promise((_, rej) => { signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))); });
    const antes = await runPump(pendura, ABYSS_PIECE_TIMEOUT_MS - 2000);
    expect(antes.some(u => u.includes('&rel='))).toBe(false);
    const depois = await runPump(pendura, ABYSS_PIECE_TIMEOUT_MS + 3000);
    expect(depois.some(u => u.includes('&rel=1080:0'))).toBe(true);
  });

  // Fluxo único (26/09/2026): o proxy responde os /abyss/next da lista `nexts` (depois fica parado) e `sw` decide o que
  // o Service Worker devolve pra cada pedido de dado (Range). Guarda os Ranges pedidos e o que foi pro /abyss/push.
  const MiB = 1048576, TOTAL = 200 * MiB;
  const leitor = (ini: number, pedaco = MiB, ate = TOTAL) => {
    let pos = ini;
    const r = { cancelado: false,
      read: () => {
        if (r.cancelado || pos >= ate) return Promise.resolve({ done: true, value: undefined });
        const v = new Uint8Array(Math.min(pedaco, ate - pos)).fill(Math.floor(pos / MiB) % 256); pos += v.length;
        return Promise.resolve({ done: false, value: v });
      },
      cancel: () => { r.cancelado = true; return Promise.resolve(); } };
    return r;
  };
  const aberto = (off: number, r: ReturnType<typeof leitor>, status = 206) => ({ status, type: 'basic',
    headers: { get: (h: string) => (h === 'content-range' ? `bytes ${off}-${TOTAL - 1}/${TOTAL}` : null) },
    body: { getReader: () => r, cancel: () => {} } });
  const runFlow = async (nexts: object[], sw: (range: string) => unknown, ms = 5000) => {
    const ranges: string[] = [], rels: string[] = [], pushes: { off: number; len: number; b: number }[] = [];
    const w = window as unknown as Record<string, unknown>;
    const prev = w.__wmAbys; w.__wmAbys = undefined;
    const origLog = console.log; console.log = () => {};
    const jw = () => ({ pause: () => {}, getPlaylistItem: () => ({ sources: [{ file: 'https://cdn.teste/1080p/v.mp4', label: '1080p' }] }) });
    const meta = { status: 206, type: 'basic', body: null, headers: { get: (h: string) => (h === 'content-range' ? `bytes 0-1023/${TOTAL}` : null) }, arrayBuffer: () => Promise.resolve(new ArrayBuffer(1024)) };
    let i = 0;
    const fakeFetch = (u: string, o?: { headers?: Record<string, string>; body?: Uint8Array }) => {
      if (u.startsWith('http://127.0.0.1:8099/abyss/next')) {
        const m = /&rel=([^&]+)/.exec(u); if (m) rels.push(decodeURIComponent(m[1]));
        const n = nexts[i++];
        return n ? Promise.resolve({ json: () => Promise.resolve(n) }) : new Promise(() => {});
      }
      if (u.startsWith('http://127.0.0.1:8099/abyss/push')) {
        pushes.push({ off: Number(/&off=(\d+)/.exec(u)![1]), len: o!.body!.byteLength, b: o!.body![0] });
        return Promise.resolve({ status: 200, ok: true });
      }
      if (u.startsWith('http://127.0.0.1:8099/')) return Promise.resolve({ status: 200, ok: true });
      const range = o?.headers?.Range ?? '';
      if (range === 'bytes=0-1023') return Promise.resolve(meta);
      ranges.push(range);
      return Promise.resolve(sw(range));
    };
    vi.useFakeTimers();
    try {
      new Function('location', 'jwplayer', 'fetch', 'ReadableStream', buildAbyssScript('sid1'))({ hostname: 'abysscdn.com' }, jw, fakeFetch, function () {});
      await vi.advanceTimersByTimeAsync(ms);
    } finally {
      vi.useRealTimers(); console.log = origLog; w.__wmAbys = prev;
    }
    return { ranges, rels, pushes };
  };
  const P = (off: number) => ({ q: 1080, off, len: 2 * MiB });

  it('26/09: ABYS — fluxo único: 1 pedido aberto entrega os pedaços seguidos de 2 MiB (o SW não recomeça o download)', async () => {
    const r = leitor(0);
    const { ranges, pushes } = await runFlow([P(0), P(2 * MiB), P(4 * MiB)], range => aberto(0, r));
    expect(ranges).toEqual(['bytes=0-']);
    expect(pushes.map(p => [p.off, p.len])).toEqual([[0, 2 * MiB], [2 * MiB, 2 * MiB], [4 * MiB, 2 * MiB]]);
    expect(pushes.map(p => p.b)).toEqual([0, 2, 4]);   // cada pedaço tem os bytes do próprio offset
    expect(r.cancelado).toBe(false);
  });

  it('26/09: ABYS — seek do leitor (o proxy pede outro offset): cancela o fluxo e abre outro no offset novo', async () => {
    const r0 = leitor(0), r1 = leitor(100 * MiB);
    const { ranges, pushes } = await runFlow([P(0), P(100 * MiB)], range => (range === 'bytes=0-' ? aberto(0, r0) : aberto(100 * MiB, r1)));
    expect(ranges).toEqual(['bytes=0-', `bytes=${100 * MiB}-`]);
    expect(r0.cancelado).toBe(true);
    expect(pushes.map(p => [p.off, p.b])).toEqual([[0, 0], [100 * MiB, 100]]);
  });

  it('26/09: ABYS — o SW fechou o fluxo parado: entrega o que leu e reabre de onde parou', async () => {
    const r0 = leitor(0, MiB, 3 * MiB), r1 = leitor(3 * MiB);
    const { ranges, pushes } = await runFlow([P(0), P(2 * MiB), P(3 * MiB)], range => (range === 'bytes=0-' ? aberto(0, r0) : aberto(3 * MiB, r1)));
    expect(ranges).toEqual(['bytes=0-', `bytes=${3 * MiB}-`]);
    expect(pushes.map(p => [p.off, p.len])).toEqual([[0, 2 * MiB], [2 * MiB, MiB], [3 * MiB, 2 * MiB]]);
  });

  it('26/09: ABYS — SW que não devolve 206 no pedido aberto: solta o pedaço e volta pros pedaços fechados', async () => {
    const { ranges, rels } = await runFlow([P(0), P(0)], range => (range === 'bytes=0-' ? aberto(0, leitor(0), 200) : { arrayBuffer: () => Promise.resolve(new ArrayBuffer(2 * MiB)) }));
    expect(ranges).toEqual(['bytes=0-', `bytes=0-${2 * MiB - 1}`]);
    expect(rels).toEqual(['1080:0']);
  });

  it('14/12: ABYS v5 — lê it.fast.mp4 de abyssplayer() sem jwplayer, pausa player e faz ready com 480/720/1080', async () => {
    const calls: string[] = [];
    let paused = 0;
    const w = window as unknown as Record<string, unknown>;
    const prev = w.__wmAbys; w.__wmAbys = undefined;
    const origLog = console.log; console.log = () => {};
    const ap = () => ({
      pause: () => { paused++; },
      getPlaylistItem: () => ({
        fast: {
          mp4: [
            { src: 'https://storage.googleapis.com/mediastorage/1/a/992307920.mp4#mp4/chunk/1/992307920/2097152/480p/h264', height: 480, label: '480p' },
            { src: 'https://storage.googleapis.com/mediastorage/1/b/1957707092.mp4#mp4/chunk/1/1957707092/2097152/720p/h264', height: 720, label: '720p' },
            { src: 'https://storage.googleapis.com/mediastorage/1/c/4454374723.mp4#mp4/chunk/1/4454374723/2097152/1080p/h264', height: 1080, label: '1080p' },
          ],
        },
      }),
    });
    const fakeFetch = (u: string) => {
      if (u.startsWith('http://127.0.0.1:8099/abyss/next')) return new Promise(() => {});
      if (u.startsWith('http://127.0.0.1:8099/')) { calls.push(decodeURIComponent(u)); return Promise.resolve({ status: 200, ok: true }); }
      const total = Number(/\/(\d+)\.mp4/.exec(u)![1]);
      return Promise.resolve({ status: 206, type: 'basic', body: null, headers: { get: (h: string) => (h === 'content-range' ? `bytes 0-1023/${total}` : null) }, arrayBuffer: () => Promise.resolve(new ArrayBuffer(1024)) });
    };
    vi.useFakeTimers();
    try {
      new Function('location', 'abyssplayer', 'fetch', buildAbyssScript('sidv5'))({ hostname: 'player.abyssplayer.com' }, ap, fakeFetch);
      await vi.advanceTimersByTimeAsync(2000);
    } finally {
      vi.useRealTimers(); console.log = origLog; w.__wmAbys = prev;
    }
    const ready = calls.filter(c => c.includes('/abyss/ready'));
    expect(ready.length).toBe(1);
    expect(ready[0]).toContain('"q":480');
    expect(ready[0]).toContain('"q":720');
    expect(ready[0]).toContain('"q":1080');
    expect(paused).toBe(1);
  });

  it('25/09 + 14/12: UPNS — pergunta a /api/public/resolve; 404 JSON = opção morta; 200 = segue; 404 HTML cai no /api/v1/video', async () => {
    const runUpns = async (responder: (u: string) => Promise<{ status: number; headers?: { get: (h: string) => string | null } }>) => {
      const logs: string[] = [];
      const pedidos: string[] = [];
      const origLog = console.log; console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
      const w = window as unknown as Record<string, unknown>;
      const prevInj = w.__wmInj, prevUp = w.__wmUpns; w.__wmInj = undefined;
      const loc = { hostname: 'embedplayapiupn.upns.xyz', hash: '#epzlri', href: 'https://embedplayapiupn.upns.xyz/#epzlri' };
      vi.useFakeTimers();
      try {
        new Function('location', 'fetch', buildOptionCycleScript(CLICK_STEPS_F1).replace(/__OPT_K__/g, '2'))(loc, (u: string) => { pedidos.push(u); return responder(u); });
        await vi.advanceTimersByTimeAsync(100);
      } finally {
        vi.useRealTimers(); console.log = origLog; w.__wmInj = prevInj; w.__wmUpns = prevUp; document.body.innerHTML = '';
      }
      return { logs, pedidos };
    };
    const jsonH = { get: (h: string) => (h.toLowerCase() === 'content-type' ? 'application/json; charset=utf-8' : null) };
    const htmlH = { get: (h: string) => (h.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null) };

    const morto = await runUpns(() => Promise.resolve({ status: 404, headers: jsonH }));
    expect(morto.pedidos).toEqual(['/api/public/resolve?file1=epzlri&host=embedplayapiupn.upns.xyz']);
    expect(morto.logs).toContain('WMOPT|probe|k=2|status=404');
    expect(morto.logs).toContain('WMOPT|dead|k=2|reason=upns-404');

    const vivo = await runUpns(() => Promise.resolve({ status: 200, headers: jsonH }));
    expect(vivo.pedidos).toHaveLength(1);
    expect(vivo.logs).toContain('WMOPT|probe|k=2|status=200');
    expect(vivo.logs.some(l => l.startsWith('WMOPT|dead'))).toBe(false);

    const legado = await runUpns(u => Promise.resolve(u.startsWith('/api/public/resolve') ? { status: 404, headers: htmlH } : { status: 404 }));
    expect(legado.pedidos).toHaveLength(2);
    expect(legado.pedidos[1]).toContain('/api/v1/video?id=epzlri&w=');
    expect(legado.logs).toContain('WMOPT|dead|k=2|reason=upns-404');
  });

  it('25/09: fora da UPNS não pergunta nada à API', async () => {
    const w = window as unknown as Record<string, unknown>;
    const prevInj = w.__wmInj, prevUp = w.__wmUpns; w.__wmInj = undefined;
    const pedidos: string[] = [];
    const origLog = console.log; console.log = () => {};
    vi.useFakeTimers();
    try {
      new Function('location', 'fetch', buildOptionCycleScript(CLICK_STEPS_F1).replace(/__OPT_K__/g, '1'))({ hostname: 'www.embedplay.one', hash: '', href: 'https://www.embedplay.one/filme/tt1' }, (u: string) => { pedidos.push(u); return Promise.resolve({ status: 200 }); });
      await vi.advanceTimersByTimeAsync(100);
    } finally {
      vi.useRealTimers(); console.log = origLog; w.__wmInj = prevInj; w.__wmUpns = prevUp; document.body.innerHTML = '';
    }
    expect(pedidos.length).toBe(0);
  });

  // <video> falso (no jsdom o play/pause não existem de verdade): conta os play()/pause(). `teimoso` = segue tocando.
  const fakeVideo = (tocando: boolean, teimoso = false) => {
    document.body.innerHTML = '<video></video>';
    const v = document.querySelector('video') as HTMLVideoElement;
    const st = { paused: !tocando, plays: 0, pauses: 0 };
    Object.defineProperty(v, 'paused', { configurable: true, get: () => (teimoso ? false : st.paused) });
    v.play = () => { st.plays++; st.paused = false; return Promise.resolve(); };
    v.pause = () => { st.pauses++; st.paused = true; };
    return st;
  };

  it('26/09: a busca dá play mudo nos vídeos; com o motor pronto (window.__wmNoPlay) nenhum tick dá mais play', () => {
    const w = window as unknown as Record<string, unknown>;
    const prevInj = w.__wmInj;
    const origLog = console.log; console.log = () => {};
    const tickInject = () => {
      w.__wmInj = undefined;
      vi.useFakeTimers();
      try { new Function(buildInjectScript(CLICK_STEPS_ABYS))(); vi.advanceTimersByTime(650 * 5); } finally { vi.useRealTimers(); }
    };
    try {
      const semMarca = fakeVideo(false);
      new Function(buildClickScript())();
      expect(semMarca.plays).toBe(1);
      const semMarcaInj = fakeVideo(false);
      tickInject();
      expect(semMarcaInj.plays).toBeGreaterThanOrEqual(1);

      w.__wmNoPlay = 1;
      const click = fakeVideo(false);
      new Function(buildClickScript())();
      expect(click.plays).toBe(0);
      const inj = fakeVideo(false);
      tickInject();
      expect(inj.plays).toBe(0);
      const ciclo = fakeVideo(false);
      w.__wmInj = undefined;
      vi.useFakeTimers();
      try { new Function(buildOptionCycleScript().replace(/__OPT_K__/g, '1'))(); vi.advanceTimersByTime(650 * 5); } finally { vi.useRealTimers(); }
      expect(ciclo.plays).toBe(0);
    } finally {
      delete w.__wmNoPlay; w.__wmInj = prevInj; console.log = origLog; document.body.innerHTML = '';
    }
  });

  it('26/09: ABYS — no ready o motor marca window.__wmNoPlay e pausa o vídeo escondido de novo a cada volta do pump', async () => {
    const w = window as unknown as Record<string, unknown>;
    const v = fakeVideo(true, true);   // player teimoso: segue "tocando" mesmo depois do pause
    try {
      await runPump(() => Promise.resolve({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(2097152)) }), 5000);
      expect(w.__wmNoPlay).toBe(1);
      expect(v.pauses).toBeGreaterThanOrEqual(3);   // no ready + a cada volta do pump (os laços e a volta depois do pedaço)
    } finally {
      delete w.__wmNoPlay; document.body.innerHTML = '';
    }
  });
});

// 01/11/2026 (W3 das quedas na Fire TV): o leitor do Blogger (gancho em fetch/XHR em todo frame) só vai na busca da
// Fonte 1 quando é TV — em 45 dias só ela entregou link do Blogger. No celular nada muda.
describe('busca leve na TV: leitor do Blogger só na Fonte 1', () => {
  it('na TV: só a Fonte 1 (embedmovies) leva o leitor do Blogger', () => {
    expect(BLOGGER_PROVIDERS).toEqual(['embedmovies']);
    expect(bloggerNaBusca('embedmovies', true)).toBe(true);
    for (const id of ['megaembed', 'pomfy', 'superflix', 'warezcdn', 'embedplayapi', 'fshd']) expect(bloggerNaBusca(id, true)).toBe(false);
    expect(bloggerNaBusca(undefined, true)).toBe(false);
  });

  it('no celular: todas as fontes seguem com o leitor (como antes)', () => {
    for (const id of ['embedmovies', 'megaembed', 'pomfy', 'superflix', 'warezcdn']) expect(bloggerNaBusca(id, false)).toBe(true);
    expect(bloggerNaBusca(undefined, false)).toBe(true);
  });

  it('sem dizer o aparelho, segue o isTv() do app (fora da TV = celular)', () => {
    expect(bloggerNaBusca('megaembed')).toBe(true);
  });

  it('04/11: Fontes 5 (superflix) e 6 (warezcdn) têm orçamento de 90 s (passam pelo Turnstile) e os scripts não tocam em cloudflare.com', () => {
    expect(budgetFor('superflix')).toBe(RESOLVER_BUDGET_ABYS_MS);
    expect(budgetFor('warezcdn')).toBe(RESOLVER_BUDGET_ABYS_MS);
    expect(buildInjectScript()).toContain('cloudflare');
    expect(buildOptionCycleScript()).toContain('cloudflare');
    expect(buildBloggerScript()).toContain('cloudflare');
  });
});

// 22/11/2026: layout novo do playerflix.ink (sem #optionList .option; lê /inc/Ajax.php e controla #playerFrame)
// + embedplayer2.xyz morto ("Video not found.") pulando na hora.
describe('Fonte 1 — novo layout playerflix.ink e embedplayer morto (22/11/2026)', () => {
  const OPCOES_BAD_BOYS = {
    status: true,
    data: {
      options: [
        { embed: 'https://v1.watchplay.shop/movie/573435', lang: 'pt-br', label: 'WatchPlay', id: 'watchplay' },
        { embed: 'https://embedplayer2.xyz/video/morto', lang: 'pt-br', label: 'VIP Player', id: 'embedplayer' },
        { embed: 'https://embedplayabyss.top/player.html?v=abc', lang: 'pt-br', label: 'Embed Play', id: 'embedplay' },
        { embed: 'https://superflixapi.boats/filme/573435', lang: 'pt-br', label: 'Premium', id: 'superflixapi' },
        { embed: 'https://www.blogger.com/video.g?token=EN', lang: 'en-us', label: 'Blogger', id: 'blogger' },
      ],
    },
  };

  async function rodarPF(k: number, corpo: unknown, preSrc = '') {
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
    const w = window as unknown as Record<string, unknown> & { fetch: typeof fetch };
    const prevInj = w.__wmInj;
    const prevFetch = w.fetch;
    w.__wmInj = undefined;
    w.fetch = (() => Promise.resolve({ clone: () => ({ text: () => Promise.resolve(JSON.stringify(corpo)) }) })) as unknown as typeof fetch;
    document.body.innerHTML = `<iframe id="playerFrame" src="${preSrc}"></iframe>`;
    vi.useFakeTimers();
    try {
      new Function('location', buildOptionCycleScript().replace(/__OPT_K__/g, String(k)))({ hostname: 'playerflix.ink', pathname: '/filme/573435', hash: '', href: 'https://playerflix.ink/filme/573435' });
      await w.fetch('https://playerflix.ink/inc/Ajax.php?type=movie&id=573435');
      await vi.advanceTimersByTimeAsync(200);
      const pf = document.getElementById('playerFrame') as HTMLIFrameElement;
      return { logs, src: pf.src, sandbox: pf.getAttribute('sandbox') };
    } finally {
      vi.useRealTimers();
      console.log = origLog;
      w.__wmInj = prevInj;
      w.fetch = prevFetch;
      document.body.innerHTML = '';
    }
  }

  it('ordena pela prioridade da página, filtra legendado e troca #playerFrame pra opção K (K=2 → WatchPlay)', async () => {
    // K=2: simula a página já tendo aberto K=1 (VIP Player); o script troca pro WatchPlay (K=2)
    const r = await rodarPF(2, OPCOES_BAD_BOYS, 'https://embedplayer2.xyz/video/morto');
    expect(r.logs).toContain('WMOPT|n=4|names=VIP Player»WatchPlay»Embed Play»Premium');
    expect(r.logs).toContain('WMOPT|filtered|nao-dublado=1|restou=4');
    expect(r.logs).toContain('WMOPT|click|k=2|name=WatchPlay');
    expect(r.src).toBe('https://v1.watchplay.shop/movie/573435');
    expect(r.sandbox).toBe('allow-scripts allow-same-origin');
  });

  it('opção embedplayabyss tira o sandbox; opção Premium (superflixapi.) dá WMOPT|skip na hora e limpa playerFrame', async () => {
    const r3 = await rodarPF(3, OPCOES_BAD_BOYS);
    expect(r3.logs).toContain('WMOPT|click|k=3|name=Embed Play');
    expect(r3.src).toBe('https://embedplayabyss.top/player.html?v=abc');
    expect(r3.sandbox).toBeNull();

    const r4 = await rodarPF(4, OPCOES_BAD_BOYS, 'https://superflixapi.boats/filme/573435');
    expect(r4.logs).toContain('WMOPT|skip|k=4|name=Premium|reason=turnstile');
    expect(r4.src).toBe('about:blank');
  });

  it('embedplayer2.xyz respondendo "Video not found." avisa WMOPT|dead na hora', () => {
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
    const w = window as unknown as Record<string, unknown>;
    const prevInj = w.__wmInj;
    w.__wmInj = undefined;
    document.body.innerHTML = '<div id="sun"><h1>Error</h1><p>Video not found.</p></div>';
    vi.useFakeTimers();
    try {
      new Function('location', buildOptionCycleScript().replace(/__OPT_K__/g, '1'))({ hostname: 'embedplayer2.xyz', pathname: '/video/x', hash: '', href: 'https://embedplayer2.xyz/video/x' });
      vi.advanceTimersByTime(700);
    } finally {
      vi.useRealTimers();
      console.log = origLog;
      w.__wmInj = prevInj;
      document.body.innerHTML = '';
    }
    expect(logs).toContain('WMOPT|dead|k=1|reason=not-found');
  });

  it('Fonte 2 (embedplay.vip): filtra Legendado (EUA) [data-vidsrc="1"] do ciclo dublado em séries', () => {
    const logs: string[] = [];
    const clicados: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
    const w = window as unknown as Record<string, unknown>;
    const prevInj = w.__wmInj;
    w.__wmInj = undefined;
    document.body.innerHTML = `<div class="players_select_items visible">
      <div class="player_select_item" data-id="1"><div class="player_select_name">Opção 1 (ABYS)</div></div>
      <div class="player_select_item" data-id="2"><div class="player_select_name">Opção 2 (BYSE)</div></div>
      <div class="player_select_item" data-vidsrc="1" data-url="https://vidsrc.sh/embed/tv"><div class="player_select_name">Legendado (EUA)</div></div>
    </div>`;
    document.querySelectorAll('.player_select_item').forEach(el => {
      el.addEventListener('click', () => clicados.push((el.textContent || '').trim()));
    });
    vi.useFakeTimers();
    try {
      new Function(buildOptionCycleScript(CLICK_STEPS_F1).replace(/__OPT_K__/g, '1'))();
      vi.advanceTimersByTime(700);
    } finally {
      vi.useRealTimers();
      console.log = origLog;
      w.__wmInj = prevInj;
      document.body.innerHTML = '';
    }
    expect(logs).toContain('WMOPT|n=2|names=BYSE»ABYS');
    expect(logs).toContain('WMOPT|filtered|nao-dublado=1|restou=2');
    expect(clicados).toEqual(['Opção 2 (BYSE)']);
  });

  it('buildOptionCycleScript grava window.__wmOptK para o hook de múltiplas opções das Fontes 5 e 6', () => {
    const w = window as unknown as Record<string, unknown>;
    const prevInj = w.__wmInj;
    const prevK = w.__wmOptK;
    w.__wmInj = undefined;
    w.__wmOptK = undefined;
    vi.useFakeTimers();
    try {
      new Function(buildOptionCycleScript().replace(/__OPT_K__/g, '2'))();
      expect(w.__wmOptK).toBe(2);
    } finally {
      vi.useRealTimers();
      w.__wmInj = prevInj;
      w.__wmOptK = prevK;
    }
  });

  it('Fonte 2 (embedplay.site): neutraliza window.AdOverlay (document-start e fallback), ignora ad_vast_video e inclui embedplay.site em HOP_HOSTS', () => {
    expect(HOP_HOSTS).toContain('embedplay.site');
    const w = window as unknown as Record<string, unknown>;
    const prevInj = w.__wmInj;
    w.__wmInj = undefined;
    delete w.AdOverlay;
    let vastOpened = false;
    let mounted = false;
    let adVideoPlayed = false;
    document.body.innerHTML = '<video id="ad_vast_video"></video>';
    const adVid = document.getElementById('ad_vast_video') as HTMLVideoElement;
    adVid.play = () => { adVideoPlayed = true; return Promise.resolve(); };
    vi.useFakeTimers();
    try {
      // 1) document-start: o script do WatchMov roda ANTES da página atribuir window.AdOverlay
      new Function(buildOptionCycleScript(CLICK_STEPS_F1).replace(/__OPT_K__/g, '1'))();
      expect(w.AdOverlay).toBeUndefined();
      // Página define o AdOverlay real de VAST
      w.AdOverlay = {
        start: () => { vastOpened = true; return { showAd: true, session: 99 }; },
        isCurrent: () => true,
        setReady: () => { /* seguraria até o anúncio terminar */ },
        cancel: () => {},
        abortCurrent: () => {},
      };
      const ov = w.AdOverlay as { start: () => { showAd: boolean; session: number }; isCurrent: (s: number) => boolean; setReady: (fn: () => void) => void };
      const st = ov.start();
      expect(st.showAd).toBe(false);
      expect(ov.isCurrent(st.session)).toBe(true);
      expect(vastOpened).toBe(false);
      ov.setReady(() => { mounted = true; });
      expect(mounted).toBe(true);
      vi.advanceTimersByTime(700);
      expect(adVideoPlayed).toBe(false);

      // 2) fallback: AdOverlay já existia antes do script rodar
      delete w.AdOverlay;
      let cancelled = false;
      w.AdOverlay = {
        start: () => ({ showAd: true, session: 1 }),
        isCurrent: () => true,
        setReady: () => {},
        cancel: () => { cancelled = true; },
        abortCurrent: () => {},
      };
      w.__wmInj = undefined;
      new Function(buildOptionCycleScript(CLICK_STEPS_F1).replace(/__OPT_K__/g, '1'))();
      expect(cancelled).toBe(true);
      const ov2 = w.AdOverlay as { start: () => { showAd: boolean; session: number } };
      expect(ov2.start().showAd).toBe(false);
    } finally {
      vi.useRealTimers();
      delete w.AdOverlay;
      w.__wmInj = prevInj;
      document.body.innerHTML = '';
    }
  });
});
