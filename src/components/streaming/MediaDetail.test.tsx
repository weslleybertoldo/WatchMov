import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import type { WatchItem } from '@/types/watch';
import type { MediaSummary, TmdbDetails, TmdbEpisodeInfo } from '@/lib/tmdb';

const mockDetails: TmdbDetails = {
  tmdbId: 31910,
  imdbId: 'tt0988824',
  title: 'Naruto Shippuden',
  synopsis: 'Sinopse teste',
  genre: 'Animação',
  rating: 8.6,
  votes: 1000,
  releaseDate: '2007-02-15',
  seasons: [
    { number: 1, totalEpisodes: 32, episodeDuration: 23 },
    { number: 2, totalEpisodes: 21, episodeDuration: 23 },
    { number: 3, totalEpisodes: 18, episodeDuration: 23 },
    { number: 4, totalEpisodes: 17, episodeDuration: 23 },
    { number: 5, totalEpisodes: 24, episodeDuration: 23 },
    { number: 6, totalEpisodes: 31, episodeDuration: 23 },
    { number: 7, totalEpisodes: 8, episodeDuration: 23 },
    { number: 8, totalEpisodes: 24, episodeDuration: 23 },
  ],
};

// TMDB devolve episode_number absoluto (152..175) na T8 de Naruto Shippuden
const mockSeason8Eps: TmdbEpisodeInfo[] = Array.from({ length: 24 }, (_, i) => ({
  number: 152 + i,
  name: `Ep ${152 + i}`,
  airDate: '2010-03-25',
  stillUrl: `https://image.tmdb.org/t/p/w300/naruto-${152 + i}.jpg`,
  runtime: 23,
}));

vi.mock('@/lib/tmdb', async () => {
  const actual = await vi.importActual<typeof import('@/lib/tmdb')>('@/lib/tmdb');
  return {
    ...actual,
    getDetails: vi.fn(async () => mockDetails),
    getSeasonEpisodes: vi.fn(async (_id: number, season: number) => (season === 8 ? mockSeason8Eps : [])),
    getRecommendations: vi.fn(async () => []),
    chaveTmdb: vi.fn(() => 'k'),
  };
});

vi.mock('@/components/streaming/CastRow', () => ({ default: () => null }));
vi.mock('@/components/streaming/SendToTvDialog', () => ({ default: () => null }));
vi.mock('@/components/VideoPlayer', () => ({
  default: ({ title, providerEpisode }: { title: string; providerEpisode?: number }) => (
    <div data-testid="video-player" data-provider-ep={providerEpisode ?? ''}>{title}</div>
  ),
}));
vi.mock('@/hooks/use-android-back', () => ({ useAndroidBackButton: () => {} }));
vi.mock('@/lib/downloads', () => ({
  useDownloads: () => new Set<string>(),
  useDownloadList: () => ({ items: new Map() }),
  movieKey: (id: number) => `${id}:movie`,
  epKey: (id: number, s: number, e: number) => `${id}:tv:${s}:${e}`,
  watchProgressOf: () => null,
  playDownloaded: async () => false,
}));
vi.mock('@/lib/mp4Download', () => ({ useMp4All: () => [] }));
vi.mock('@/lib/notifications', () => ({ useNotify: () => false, setNotify: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }));

import MediaDetail from './MediaDetail';

const media: MediaSummary = {
  tmdbId: 31910,
  type: 'tv',
  title: 'Naruto Shippuden',
  year: '2007',
  posterUrl: '',
  backdropUrl: '',
  rating: 8.6,
  votes: 1000,
};

function makeItem(watchedT8: number[] = []): WatchItem {
  return {
    id: 'item-naruto',
    title: 'Naruto Shippuden',
    type: 'series',
    tmdbId: 31910,
    completed: false,
    createdAt: '2026-01-01',
    seasons: mockDetails.seasons!.map((s) => ({
      id: `s-${s.number}`,
      number: s.number,
      totalEpisodes: s.totalEpisodes,
      watchedEpisodes: s.number === 8 ? watchedT8.length : 0,
      episodeDuration: s.episodeDuration,
      watchedList: s.number === 8 ? watchedT8 : [],
    })),
  };
}

describe('MediaDetail — numeração ep/total, capas T8, segurar 3s e marcar temporada/série', () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { vi.useRealTimers(); });

  it('na T8 mostra rótulos 1/152, 2/153, aba 1-12 (152-163) e capas (stills) da TMDB', async () => {
    const item = makeItem();
    const store = {
      data: { items: [item] },
      upsertLibraryItem: vi.fn(async () => item),
      updateItem: vi.fn(),
      incrementEpisode: vi.fn(),
      setEpisodeWatched: vi.fn(),
      setSeasonWatched: vi.fn(),
      setSeriesWatched: vi.fn(),
      salvarProgresso: vi.fn(),
    };

    render(<MediaDetail media={media} store={store} onBack={() => {}} />);

    // Vai para T8
    const btnT8 = await screen.findByRole('button', { name: 'T8' });
    fireEvent.click(btnT8);

    await waitFor(() => {
      expect(screen.getByText('1-12 (152-163)')).toBeTruthy();
      expect(screen.getByText('13-24 (164-175)')).toBeTruthy();
    });

    const ep2 = document.querySelector<HTMLButtonElement>('button[data-ep="2"]');
    expect(ep2?.getAttribute('data-ep-label')).toBe('2/153');
    expect(ep2?.getAttribute('data-tv-hold')).toBe('3000');

    // Still casado mesmo vindo com episode_number=153 da TMDB
    await waitFor(() => {
      const img = ep2?.querySelector('img');
      expect(img?.getAttribute('src')).toContain('naruto-153.jpg');
    });
  });

  it('segurar 3s no episódio marca/desmarca sem abrir o player; clique curto abre', async () => {
    const item = makeItem([2]);
    const store = {
      data: { items: [item] },
      upsertLibraryItem: vi.fn(async () => item),
      updateItem: vi.fn(),
      incrementEpisode: vi.fn(),
      setEpisodeWatched: vi.fn(),
      setSeasonWatched: vi.fn(),
      setSeriesWatched: vi.fn(),
      salvarProgresso: vi.fn(),
    };

    render(<MediaDetail media={media} store={store} onBack={() => {}} />);
    const btnT8 = await screen.findByRole('button', { name: 'T8' });
    fireEvent.click(btnT8);
    await waitFor(() => expect(document.querySelector('button[data-ep="1"]')).toBeTruthy());

    vi.useFakeTimers();

    // Ep 1 (não assistido): clique rápido (<1s) NÃO mostra visual; 1s mostra visual; 3s marca sem abrir player
    const ep1 = document.querySelector<HTMLButtonElement>('button[data-ep="1"]')!;
    expect(ep1.getAttribute('data-tv-hold-delay')).toBe('1000');
    fireEvent.pointerDown(ep1, { button: 0, clientX: 10, clientY: 10 });
    act(() => { vi.advanceTimersByTime(500); });
    expect(ep1.getAttribute('data-holding')).toBeNull();
    act(() => { vi.advanceTimersByTime(500); });
    expect(ep1.getAttribute('data-holding')).toBe('1');
    await act(async () => { vi.advanceTimersByTime(2000); });
    fireEvent.pointerUp(ep1);
    fireEvent.click(ep1); // clique residual após segurar deve ser engolido
    expect(store.setEpisodeWatched).toHaveBeenCalledWith('item-naruto', 8, 1, true);
    expect(screen.queryByTestId('video-player')).toBeNull();

    // Ep 2 (já assistido) → segurar 3s remove de assistido
    const ep2 = document.querySelector<HTMLButtonElement>('button[data-ep="2"]')!;
    fireEvent.pointerDown(ep2, { button: 0, clientX: 10, clientY: 10 });
    await act(async () => { vi.advanceTimersByTime(3000); });
    fireEvent.pointerUp(ep2);
    expect(store.setEpisodeWatched).toHaveBeenCalledWith('item-naruto', 8, 2, false);

    // Clique curto no ep 3 não ativa visual e abre o player com título T8 E3/154 e providerEpisode=154
    const ep3 = document.querySelector<HTMLButtonElement>('button[data-ep="3"]')!;
    fireEvent.pointerDown(ep3, { button: 0, clientX: 10, clientY: 10 });
    act(() => { vi.advanceTimersByTime(200); });
    expect(ep3.getAttribute('data-holding')).toBeNull();
    fireEvent.pointerUp(ep3);
    await act(async () => { fireEvent.click(ep3); });
    expect(screen.getByTestId('video-player').textContent).toBe('Naruto Shippuden — T8 E3/154');
    expect(screen.getByTestId('video-player').getAttribute('data-provider-ep')).toBe('154');
  });

  it('botões de marcar temporada inteira e marcar série inteira (com confirmação)', async () => {
    const item = makeItem();
    const store = {
      data: { items: [item] },
      upsertLibraryItem: vi.fn(async () => item),
      updateItem: vi.fn(),
      incrementEpisode: vi.fn(),
      setEpisodeWatched: vi.fn(),
      setSeasonWatched: vi.fn(),
      setSeriesWatched: vi.fn(),
      salvarProgresso: vi.fn(),
    };

    render(<MediaDetail media={media} store={store} onBack={() => {}} />);
    const btnT8 = await screen.findByRole('button', { name: 'T8' });
    fireEvent.click(btnT8);

    // Marcar T8 completa
    const btnSeason = await screen.findByRole('button', { name: /Marcar T8 completa/i });
    fireEvent.click(btnSeason);
    await waitFor(() => {
      expect(store.setSeasonWatched).toHaveBeenCalledWith('item-naruto', 8, true);
    });

    // Marcar série toda → abre confirmação antes de gravar
    const btnSerie = screen.getByRole('button', { name: /Marcar série completa/i });
    fireEvent.click(btnSerie);
    expect(store.setSeriesWatched).not.toHaveBeenCalled();

    const confirmar = await screen.findByRole('button', { name: /Marcar tudo/i });
    fireEvent.click(confirmar);
    await waitFor(() => {
      expect(store.setSeriesWatched).toHaveBeenCalledWith('item-naruto', true);
    });
  });

  it('cabeçalho usa a mediana das durações reais dos episódios da temporada carregada', async () => {
    const tmdbMod = await import('@/lib/tmdb');
    vi.mocked(tmdbMod.getDetails).mockResolvedValueOnce({
      ...mockDetails,
      tmdbId: 103540,
      title: 'Percy Jackson e os Olimpianos',
      seasons: [{ number: 1, totalEpisodes: 6, episodeDuration: 48 }],
    });
    vi.mocked(tmdbMod.getSeasonEpisodes).mockResolvedValueOnce([
      { number: 1, runtime: 39 },
      { number: 2, runtime: 44 },
      { number: 3, runtime: 45 },
      { number: 4, runtime: 34 },
      { number: 5, runtime: 40 },
      { number: 6, runtime: 33 },
    ]);
    const item = makeItem();
    const store = {
      data: { items: [item] },
      upsertLibraryItem: vi.fn(async () => item),
      updateItem: vi.fn(),
      incrementEpisode: vi.fn(),
      setEpisodeWatched: vi.fn(),
      setSeasonWatched: vi.fn(),
      setSeriesWatched: vi.fn(),
      salvarProgresso: vi.fn(),
    };
    render(<MediaDetail media={{ ...media, tmdbId: 103540, title: 'Percy Jackson e os Olimpianos' }} store={store} onBack={() => {}} />);
    expect(await screen.findByText('40min/ep')).toBeTruthy();
    expect(screen.queryByText('24min/ep')).toBeNull();
  });
});
