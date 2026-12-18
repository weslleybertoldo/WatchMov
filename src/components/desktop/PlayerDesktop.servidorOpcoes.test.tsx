import { beforeAll, describe, expect, it, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { PlayerDesktop } from './PlayerDesktop';
import type { ControlePlayer, OpcoesPlayer, ResultadoPlayer } from '@/lib/playerDesktop';

beforeAll(() => {
  if (typeof AbortSignal.timeout !== 'function') {
    Object.defineProperty(AbortSignal, 'timeout', {
      configurable: true,
      value: () => new AbortController().signal,
    });
  }
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: false, json: () => Promise.resolve(null) })));
});

function montarPlayer(opts: Partial<OpcoesPlayer> = {}) {
  const terminar = vi.fn<(r: ResultadoPlayer) => void>();
  const emitir = vi.fn();
  const controle: ControlePlayer = {};
  const base: OpcoesPlayer = {
    url: 'https://cdn.example.com/rezero-e65.mp4',
    mime: 'video/mp4',
    title: 'Re:ZERO — T1 E65',
    key: '65942:tv:1:65',
    servidores: ['embedmovies|1 · EmbedMovies', 'embedplayapi|2 · EmbedPlay'],
    servidorAtual: 'embedmovies',
    servidorOpcoes: ['embedmovies|1|Blogger\tVIP Player'],
    ...opts,
  };
  const utils = render(
    <PlayerDesktop
      opts={base}
      emitir={emitir}
      temOuvinte={() => false}
      controle={controle}
      aoFechar={terminar}
    />,
  );
  return { ...utils, terminar, emitir };
}

describe('PlayerDesktop — pasta de opções no menu Servidor', () => {
  it('abre a pasta do servidor com 2+ opções, volta pro menu de servidores e troca pra 2ª opção', () => {
    const { container, terminar } = montarPlayer();

    // Abre menu Servidor
    const btnServidor = container.querySelector<HTMLButtonElement>('[data-acao="servidor"]')!;
    expect(btnServidor).toBeTruthy();
    fireEvent.click(btnServidor);

    // Mostra os servidores; clicar em 1 · EmbedMovies (com 2 opções) abre a pasta sem fechar o player
    const itemEmbedMovies = container.querySelector<HTMLButtonElement>('[data-acao="servidor-embedmovies"]')!;
    expect(itemEmbedMovies).toBeTruthy();
    fireEvent.click(itemEmbedMovies);
    expect(terminar).not.toHaveBeenCalled();

    // Na pasta: ← Voltar, Blogger (marcado) e VIP Player
    const btnVoltar = container.querySelector<HTMLButtonElement>('[data-acao="voltar-servidores"]')!;
    const opt1 = container.querySelector<HTMLButtonElement>('[data-acao="servidor-opcao-1"]')!;
    const opt2 = container.querySelector<HTMLButtonElement>('[data-acao="servidor-opcao-2"]')!;
    expect(btnVoltar.textContent).toContain('Voltar');
    expect(opt1.textContent).toContain('Blogger');
    expect(opt2.textContent).toContain('VIP Player');

    // Clicar em ← Voltar retorna pra lista de servidores
    fireEvent.click(btnVoltar);
    expect(container.querySelector('[data-acao="abrir-servidores"]')).toBeTruthy();
    expect(container.querySelector('[data-acao="servidor-embedplayapi"]')).toBeTruthy();

    // Reabre pasta e clica na 2ª opção (VIP Player) → fecha com serverId + serverOpt=2
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-acao="servidor-embedmovies"]')!);
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-acao="servidor-opcao-2"]')!);
    expect(terminar).toHaveBeenCalledWith(expect.objectContaining({
      serverId: 'embedmovies',
      serverOpt: 2,
    }));
  });

  it('clicar na opção atual devolve serverId + serverOpt=1 pra buscar o link novamente', () => {
    const { container, terminar } = montarPlayer();
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-acao="servidor"]')!);
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-acao="servidor-embedmovies"]')!);
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-acao="servidor-opcao-1"]')!);
    expect(terminar).toHaveBeenCalledWith(expect.objectContaining({
      serverId: 'embedmovies',
      serverOpt: 1,
    }));
  });

  it('clicar em servidor sem pasta fecha direto só com serverId', () => {
    const { container, terminar } = montarPlayer();
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-acao="servidor"]')!);
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-acao="servidor-embedplayapi"]')!);
    expect(terminar).toHaveBeenCalledWith(expect.objectContaining({
      serverId: 'embedplayapi',
    }));
    expect(terminar.mock.calls[0][0].serverOpt).toBeUndefined();
  });
});
