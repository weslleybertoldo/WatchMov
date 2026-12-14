import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor, act } from '@testing-library/react';
import type { MediaSummary } from '@/lib/tmdb';

vi.mock('@/lib/device', () => ({ isTv: vi.fn(() => true) }));
vi.mock('@/lib/favorites', () => ({
  useEhFavorito: () => false,
  pedirMenuFavorito: vi.fn(),
}));
vi.mock('@/lib/tmdb', async () => {
  const atual = await vi.importActual<typeof import('@/lib/tmdb')>('@/lib/tmdb');
  return {
    ...atual,
    discoverFilter: vi.fn(),
  };
});

import BrowseView from './BrowseView';
import CategoryView from './CategoryView';
import { discoverFilter } from '@/lib/tmdb';
import { isTv } from '@/lib/device';

const pagina = (inicio: number, qtd: number): MediaSummary[] =>
  Array.from({ length: qtd }, (_, k) => ({
    tmdbId: inicio + k,
    title: `Filme ${inicio + k}`,
    type: 'movie',
    posterUrl: '',
  }));

describe('Carregar mais na TV — foco não sobe pro topo', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(isTv).mockReturnValue(true);
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('BrowseView (Procurar): mantém botão focado carregando e foca o 1º cartaz novo ao carregar', async () => {
    let resolverPagina2!: (itens: MediaSummary[]) => void;
    let resolverPagina3!: (itens: MediaSummary[]) => void;
    vi.mocked(discoverFilter)
      .mockResolvedValueOnce(pagina(1, 20))
      .mockImplementationOnce(() => new Promise<MediaSummary[]>(r => { resolverPagina2 = r; }))
      .mockImplementationOnce(() => new Promise<MediaSummary[]>(r => { resolverPagina3 = r; }));

    const { container } = render(<BrowseView onOpen={vi.fn()} />);

    const botao = await waitFor(() => {
      const b = container.querySelector<HTMLButtonElement>('button[aria-busy]');
      expect(b).not.toBeNull();
      return b!;
    });
    // Usuário desceu até a última linha e depois foi pro botão "Carregar mais"
    fireEvent.focus(container.querySelector('[data-grade-i="18"] [data-tv-card]')!);
    botao.focus();
    expect(document.activeElement).toBe(botao);

    // Clica em "Carregar mais": o botão NÃO desmonta e NÃO perde o foco enquanto busca
    fireEvent.click(botao);
    expect(botao.isConnected).toBe(true);
    expect((botao as HTMLButtonElement).disabled).toBe(false);
    expect(botao.getAttribute('aria-busy')).toBe('true');
    expect(document.activeElement).toBe(botao);
    expect(botao.textContent).toContain('Carregando');

    // Segundo clique enquanto carrega é ignorado (não dispara página duplicada)
    fireEvent.click(botao);
    expect(discoverFilter).toHaveBeenCalledTimes(2);

    // Página 2 chega → foco vai direto pro 1º cartaz novo (índice 20 = Filme 21)
    await act(async () => { resolverPagina2(pagina(21, 20)); });
    await waitFor(() => {
      const novoCard = container.querySelector<HTMLElement>('[data-grade-i="20"] [data-tv-card]');
      expect(novoCard).not.toBeNull();
      expect(document.activeElement).toBe(novoCard);
    });

    // Página 3 vem vazia (fim da lista, botão some) → foco fica no último cartaz (índice 39), não cai no body
    fireEvent.focus(container.querySelector('[data-grade-i="39"] [data-tv-card]')!);
    const botao2 = container.querySelector<HTMLButtonElement>('button[aria-busy]')!;
    botao2.focus();
    fireEvent.click(botao2);
    await act(async () => { resolverPagina3([]); });
    await waitFor(() => {
      const ultimoCard = container.querySelector<HTMLElement>('[data-grade-i="39"] [data-tv-card]');
      expect(ultimoCard).not.toBeNull();
      expect(document.activeElement).toBe(ultimoCard);
    });
  });

  it('CategoryView (Ver tudo): mantém botão focado carregando e foca o 1º cartaz novo', async () => {
    let resolverPagina2!: (itens: MediaSummary[]) => void;
    const loadPage = vi.fn()
      .mockResolvedValueOnce(pagina(101, 20))
      .mockImplementationOnce(() => new Promise<MediaSummary[]>(r => { resolverPagina2 = r; }));

    const { container } = render(
      <CategoryView title="Ação" loadPage={loadPage} onOpen={vi.fn()} onBack={vi.fn()} />,
    );

    const botao = await waitFor(() => {
      const b = container.querySelector<HTMLButtonElement>('button[aria-busy]');
      expect(b).not.toBeNull();
      return b!;
    });
    fireEvent.focus(container.querySelector('[data-grade-i="18"] [data-tv-card]')!);
    botao.focus();
    fireEvent.click(botao);

    expect(botao.isConnected).toBe(true);
    expect((botao as HTMLButtonElement).disabled).toBe(false);
    expect(document.activeElement).toBe(botao);

    await act(async () => { resolverPagina2(pagina(121, 20)); });
    await waitFor(() => {
      const novoCard = container.querySelector<HTMLElement>('[data-grade-i="20"] [data-tv-card]');
      expect(novoCard).not.toBeNull();
      expect(document.activeElement).toBe(novoCard);
    });
  });
});
