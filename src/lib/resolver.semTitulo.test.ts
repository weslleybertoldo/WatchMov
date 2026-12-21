// src/lib/resolver.semTitulo.test.ts — "esta fonte não tem o título" em 1–2 s e o pulo pra próxima (20/10/2026).
// Os sinais vêm das páginas reais salvas no estudo de 19/10/2026 (Ultimato, Link Click T1E1, Breaking Bad T1E1 e T9E99).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { buildSemTituloScript, proximaFonte, AUTO_PULO } from './resolver';

type Win = Window & { __wmSem?: unknown; fetch: typeof fetch };

// Roda o script como o WebView roda em cada frame: `location` do frame, DOM do frame e os ticks de 650 ms.
async function rodar(host: string, montar: () => void, depois?: () => Promise<void> | void): Promise<string[]> {
  const logs: string[] = [];
  const origLog = console.log;
  console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
  vi.useFakeTimers();
  try {
    montar();
    new Function('location', buildSemTituloScript())({ hostname: host, href: `https://${host}/x` });
    await vi.advanceTimersByTimeAsync(700);
    if (depois) await depois();
    await vi.advanceTimersByTimeAsync(700);
  } finally {
    vi.useRealTimers();
    console.log = origLog;
  }
  return logs.filter(l => l.startsWith('WMOPT|none'));
}

describe('não tem o título (sinais por fonte)', () => {
  let fetchOrig: typeof fetch;
  beforeEach(() => { delete (window as Win).__wmSem; fetchOrig = (window as Win).fetch; document.title = ''; document.body.innerHTML = ''; });
  afterEach(() => { (window as Win).fetch = fetchOrig; document.title = ''; document.body.innerHTML = ''; });

  it('o script é JS válido e avisa uma vez só, com o motivo e o host', async () => {
    expect(() => new Function(buildSemTituloScript())).not.toThrow();
    const logs = await rodar('embedplayapi.top', () => {
      document.body.innerHTML = '<div class="movie-not-found"><h3>Filme ou episódio não encontrado</h3></div>';
    });
    expect(logs).toEqual(['WMOPT|none|reason=f2-nao-encontrado|host=embedplayapi.top']);
  });

  it('Fonte 2: página do título (existe) não avisa nada', async () => {
    const logs = await rodar('embedplayapi.top', () => {
      document.title = 'Assistir Vingadores: Ultimato - 2019 Online';
      document.body.innerHTML = '<div class="frame"><iframe id="ve-iframe"></iframe></div><div class="error">Ocorreu um erro.</div>';
    });
    expect(logs).toEqual([]);
  });

  it('Fonte 2: só o título "movie not found" já basta', async () => {
    const logs = await rodar('embedplayapi.top', () => { document.title = 'Assistir movie not found Online'; document.body.innerHTML = '<div></div>'; });
    expect(logs).toEqual(['WMOPT|none|reason=f2-nao-encontrado|host=embedplayapi.top']);
  });

  it('Fonte 3: "FSHD — 404" = não tem; filme que existe não avisa', async () => {
    expect(await rodar('fshd.link', () => { document.title = 'FSHD — 404'; document.body.innerHTML = '<div></div>'; }))
      .toEqual(['WMOPT|none|reason=f3-404|host=fshd.link']);
    delete (window as Win).__wmSem;
    expect(await rodar('fshd.link', () => { document.title = 'FSHD — Filme Vingadores: Ultimato'; document.body.innerHTML = '<div class="audio-selector">Dublado</div>'; }))
      .toEqual([]);
    delete (window as Win).__wmSem;
    // Filme com "404" no nome não é a página de erro.
    expect(await rodar('fshd.link', () => { document.title = 'FSHD — Filme Erro 404'; document.body.innerHTML = '<div></div>'; }))
      .toEqual([]);
  });

  it('Fonte 3: episódio inexistente cai na página da série sem episódio marcado = não tem; episódio que existe vem marcado', async () => {
    const serie = (ativo: boolean) => `<div class="seasonOption ${ativo ? 'active' : ''}" data-season="1">1</div>
      <div class="episodeSelector ${ativo ? 'visible' : ''}" data-season="1">
        <div class="episodeOption ${ativo ? 'active' : ''}" data-contentid="22628">Ep 1</div>
        <div class="episodeOption" data-contentid="22629">Ep 2</div>
      </div>`;
    expect(await rodar('fshd.link', () => { document.title = 'FSHD — Série Breaking Bad'; document.body.innerHTML = serie(false); }))
      .toEqual(['WMOPT|none|reason=f3-sem-episodio|host=fshd.link']);
    delete (window as Win).__wmSem;
    expect(await rodar('fshd.link', () => { document.title = 'FSHD — Série Breaking Bad'; document.body.innerHTML = serie(true); }))
      .toEqual([]);
  });

  it('Fonte 4: `const available=false` (botão "Em breve") = não tem; available=true não avisa', async () => {
    const pagina = (v: boolean) => `<button id="btn">Assistir</button><script>let checked=false; const available=${v}; const encodingStatus=null;
      if(!available){btnText.textContent="Em breve";btn.disabled=true;}</script>`;
    expect(await rodar('api.pomfy.stream', () => { document.body.innerHTML = pagina(false); }))
      .toEqual(['WMOPT|none|reason=f4-indisponivel|host=api.pomfy.stream']);
    delete (window as Win).__wmSem;
    expect(await rodar('api.pomfy.stream', () => { document.body.innerHTML = pagina(true); })).toEqual([]);
  });

  // A playerflix (dentro da Fonte 1) pede a lista ao /inc/Ajax.php por fetch: o script lê a resposta.
  const ajax = (corpo: unknown) => async () => {
    await (window as Win).fetch('https://playerflix.ink/inc/Ajax.php?type=serie&id=1396&season=9&episode=99', { headers: { 'X-Requested-With': 'XMLHttpRequest' } });
  };
  const fakeFetch = (corpo: unknown) => {
    (window as Win).fetch = (() => Promise.resolve({ clone: () => ({ text: () => Promise.resolve(JSON.stringify(corpo)) }) })) as unknown as typeof fetch;
  };

  it('Fonte 1: lista só com opção legendada / Premium (superflixapi) = não tem', async () => {
    const soEn = { status: true, data: { options: [{ embed: 'https://superflixapi.quest/serie/1396/9/99', lang: 'en-us', label: 'Premium', budget: 'danger' }] } };
    expect(await rodar('playerflix.ink', () => fakeFetch(soEn), ajax(soEn)))
      .toEqual(['WMOPT|none|reason=f1-sem-dublado|host=playerflix.ink']);
    delete (window as Win).__wmSem;
    const soPremiumPt = { status: true, data: { options: [{ embed: 'https://superflixapi.quest/filme/1', lang: 'pt-br', label: 'Premium', budget: 'danger' }] } };
    expect(await rodar('playerflix.ink', () => fakeFetch(soPremiumPt), ajax(soPremiumPt)))
      .toEqual(['WMOPT|none|reason=f1-sem-dublado|host=playerflix.ink']);
  });

  it('Fonte 1: lista com opção dublada (WatchPlay / Blogger pt-br) não avisa', async () => {
    const ultimato = { status: true, data: { options: [
      { embed: 'https://v1.watchplay.shop/movie/299534', lang: 'pt-br', label: 'WatchPlay', budget: 'success' },
      { embed: 'https://superflixapi.quest/filme/299534', lang: 'pt-br', label: 'Premium', budget: 'danger' },
    ] } };
    expect(await rodar('playerflix.ink', () => fakeFetch(ultimato), ajax(ultimato))).toEqual([]);
    delete (window as Win).__wmSem;
    const linkClick = { status: true, data: { options: [
      { embed: 'https://www.blogger.com/video.g?token=EN', lang: 'en-us', label: 'Blogger', budget: 'success' },
      { embed: 'https://www.blogger.com/video.g?token=PT', lang: 'pt-br', label: 'Blogger', budget: 'success' },
    ] } };
    expect(await rodar('playerflix.ink', () => fakeFetch(linkClick), ajax(linkClick))).toEqual([]);
  });

  it('Fonte 1: status false = não tem; resposta de formato desconhecido não decide nada', async () => {
    expect(await rodar('playerflix.ink', () => fakeFetch({ status: false }), ajax({ status: false })))
      .toEqual(['WMOPT|none|reason=f1-vazio|host=playerflix.ink']);
    delete (window as Win).__wmSem;
    expect(await rodar('playerflix.ink', () => fakeFetch({ ok: 1 }), ajax({ ok: 1 }))).toEqual([]);
  });

  it('Fonte 5 e 6: "não encontrado" ou serverList sem link avisa sem-servidor', async () => {
    expect(await rodar('warezcdn.sbs', () => {
      document.body.innerHTML = '<div>Filme não encontrado</div>';
    })).toEqual(['WMOPT|none|reason=f56-nao-encontrado|host=warezcdn.sbs']);
    delete (window as Win).__wmSem;
    expect(await rodar('superflixapi.fun', () => {
      document.body.innerHTML = '<div>Conteúdo indisponível</div>';
    })).toEqual(['WMOPT|none|reason=f56-nao-encontrado|host=superflixapi.fun']);
  });

  // 04/11/2026: a lista de servidores das Fontes 5/6 chega pelo POST /player/bootstrap DEPOIS da página completa.
  // Lista vazia e sem texto = ainda carregando (A Odisseia na Fonte 6 pulava pra Fonte 7 com o vídeo lá).
  it('Fonte 5 e 6: lista de servidores vazia e sem texto (bootstrap carregando) NÃO avisa, com a página completa', async () => {
    expect(document.readyState).toBe('complete');
    expect(await rodar('warezcdn.sbs', () => {
      document.title = 'Player | A Odisseia';
      document.body.innerHTML = '<div id="serverList">  </div>';
    })).toEqual([]);
  });

  it('Fonte 5 e 6: avisa quando a PÁGINA escreve na lista que não há servidor (depois do bootstrap)', async () => {
    expect(await rodar('warezcdn.sbs', () => {
      document.body.innerHTML = '<div id="serverList"></div>';
    }, () => {
      document.getElementById('serverList')!.innerHTML = '<div class="text-center p-3 text-muted small">Nenhum servidor nesta opção.</div>';
    })).toEqual(['WMOPT|none|reason=f56-sem-servidor|host=warezcdn.sbs']);
  });

  it('Fonte 5 e 6: o bootstrap falhou ("Não foi possível carregar os servidores") = f56-erro-servidores', async () => {
    expect(await rodar('superflixapi.fun', () => {
      document.body.innerHTML = '<div id="serverList"><div class="text-center">Não foi possível carregar os servidores agora. Tente atualizar a página em alguns segundos.</div></div>';
    })).toEqual(['WMOPT|none|reason=f56-erro-servidores|host=superflixapi.fun']);
  });

  it('Fonte 5 e 6: episódio que ainda não saiu = f56-nao-lancado', async () => {
    expect(await rodar('warezcdn.sbs', () => {
      document.body.innerHTML = '<div id="serverList"></div><div class="waiting">Este episódio <b>ainda não foi lançado</b>.<br>Lançamento previsto para <b>amanhã</b>.</div>';
    })).toEqual(['WMOPT|none|reason=f56-nao-lancado|host=warezcdn.sbs']);
  });

  it('Fonte 5 e 6: lista com servidor não avisa', async () => {
    expect(await rodar('warezcdn.sbs', () => {
      document.body.innerHTML = '<div id="serverList"><a href="javascript:void(0)"><span>Servidor Principal</span></a></div>';
    })).toEqual([]);
  });

  it('outros frames (myembed.biz, Byse, anúncio) não avisam nada', async () => {
    for (const h of ['myembed.biz', 'n1mwq.org']) {
      delete (window as Win).__wmSem;
      expect(await rodar(h, () => { document.title = 'FSHD — 404'; document.body.innerHTML = '<div class="movie-not-found"></div><script>const available=false;</script>'; })).toEqual([]);
    }
  });

  it('Fonte 7 (WebView/Windows): pediu /embed/65942/1/46 mas título veio T1E1 = f7-ep-errado', async () => {
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
    vi.useFakeTimers();
    try {
      document.title = 'Re:Zero - T1E1 - O Fim do Começo';
      document.body.innerHTML = '<div id="player"></div>';
      new Function('location', buildSemTituloScript())({ hostname: 'megaembed.com', pathname: '/embed/65942/1/46', href: 'https://megaembed.com/embed/65942/1/46' });
      await vi.advanceTimersByTimeAsync(700);
    } finally {
      vi.useRealTimers();
      console.log = origLog;
    }
    expect(logs).toContain('WMOPT|none|reason=f7-ep-errado|host=megaembed.com');
  });

  it('Fonte 7 (WebView/Windows): pediu /embed/693 (filme) mas veio Maligno (tmdb 619778) = f7-titulo-errado', async () => {
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
    vi.useFakeTimers();
    try {
      delete (window as Win & { __wmNoPlay?: unknown }).__wmNoPlay;
      document.title = 'Maligno';
      document.body.innerHTML = '<div id="player"></div><script type="module">const cfg={ids:{"tmdb":"619778"}};</script><script type="module">var tmdbId = 619778; var mediaType = "movie";</script>';
      new Function('location', buildSemTituloScript())({ hostname: 'megaembed.com', pathname: '/embed/693', href: 'https://megaembed.com/embed/693' });
      await vi.advanceTimersByTimeAsync(700);
      expect((window as Win & { __wmNoPlay?: unknown }).__wmNoPlay).toBe(1);
    } finally {
      delete (window as Win & { __wmNoPlay?: unknown }).__wmNoPlay;
      vi.useRealTimers();
      console.log = origLog;
    }
    expect(logs).toContain('WMOPT|none|reason=f7-titulo-errado|host=megaembed.com');
  });

  it('Fonte 7 (WebView/Windows): pediu /embed/157336 (filme) mas veio série com mesmo TMDB = f7-tipo-errado', async () => {
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
    vi.useFakeTimers();
    try {
      delete (window as Win & { __wmNoPlay?: unknown }).__wmNoPlay;
      document.title = 'Hometown Homicide - T1E1';
      document.body.innerHTML = '<div id="player"></div><script type="module">const cfg={ids:{"tmdb":"157336"}}; var mediaType = "tv";</script>';
      new Function('location', buildSemTituloScript())({ hostname: 'megaembed.com', pathname: '/embed/157336', href: 'https://megaembed.com/embed/157336' });
      await vi.advanceTimersByTimeAsync(700);
      expect((window as Win & { __wmNoPlay?: unknown }).__wmNoPlay).toBe(1);
    } finally {
      delete (window as Win & { __wmNoPlay?: unknown }).__wmNoPlay;
      vi.useRealTimers();
      console.log = origLog;
    }
    expect(logs).toContain('WMOPT|none|reason=f7-tipo-errado|host=megaembed.com');
  });

  it('Fonte 7 (WebView/Windows): filme ou série com tmdbId e mediaType corretos NÃO avisa', async () => {
    const testar = async (pathname: string, title: string, html: string) => {
      delete (window as Win).__wmSem;
      const logs: string[] = [];
      const origLog = console.log;
      console.log = (...a: unknown[]) => { logs.push(String(a[0])); };
      vi.useFakeTimers();
      try {
        document.title = title;
        document.body.innerHTML = html;
        new Function('location', buildSemTituloScript())({ hostname: 'megaembed.com', pathname, href: 'https://megaembed.com' + pathname });
        await vi.advanceTimersByTimeAsync(700);
      } finally {
        vi.useRealTimers();
        console.log = origLog;
      }
      return logs.filter(l => l.startsWith('WMOPT|none'));
    };

    expect(await testar(
      '/embed/550',
      'Clube da Luta',
      '<div id="player"></div><script type="module">const cfg={ids:{"tmdb":"550"}}; var tmdbId = "550"; var mediaType = "movie";</script>',
    )).toEqual([]);

    expect(await testar(
      '/embed/1399/1/1',
      'Game of Thrones - T1E1 - O Inverno Está Chegando',
      '<div id="player"></div><script type="module">const cfg={ids:{"tmdb":"1399"}}; var tmdbId = "1399"; var mediaType = "tv"; var season = 1; var episode = 1;</script>',
    )).toEqual([]);
  });
});

describe('pulo automático pra próxima fonte', () => {
  const ordem = ['embedmovies', 'embedplayapi', 'fshd', 'pomfy', 'superflix', 'warezcdn', 'megaembed'];

  it('todas as Fontes 1 a 7 entram no pulo', () => {
    expect(AUTO_PULO).toEqual(['embedmovies', 'embedplayapi', 'fshd', 'pomfy', 'superflix', 'warezcdn', 'megaembed']);
  });

  it('segue a ordem da tela e dá a volta: 4 → 5 → 6 → 7 → 1 → 2 → 3', () => {
    const fora = new Set<string>();
    expect(proximaFonte(ordem, 'pomfy', fora)).toBe('superflix');
    fora.add('pomfy');
    expect(proximaFonte(ordem, 'superflix', fora)).toBe('warezcdn');
    fora.add('superflix');
    expect(proximaFonte(ordem, 'warezcdn', fora)).toBe('megaembed');
    fora.add('warezcdn');
    expect(proximaFonte(ordem, 'megaembed', fora)).toBe('embedmovies');
    fora.add('megaembed');
    expect(proximaFonte(ordem, 'embedmovies', fora)).toBe('embedplayapi');
    fora.add('embedmovies');
    expect(proximaFonte(ordem, 'embedplayapi', fora)).toBe('fshd');
    fora.add('embedplayapi');
    expect(proximaFonte(ordem, 'fshd', fora)).toBeNull();   // as 7 disseram que não têm
  });

  it('pula a que já disse "não tem", a que está em pausa e a que não existe pro título (Fonte 3 sem IMDb)', () => {
    expect(proximaFonte(ordem, 'embedmovies', new Set(['embedplayapi']))).toBe('fshd');
    expect(proximaFonte(ordem, 'embedmovies', new Set(), id => id === 'embedplayapi')).toBe('fshd');
    const semImdb = ordem.filter(id => id !== 'fshd');
    expect(proximaFonte(semImdb, 'embedplayapi', new Set())).toBe('pomfy');
  });
});
