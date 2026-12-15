import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useSegurar, SEGURAR_TOQUE_MS } from './use-segurar';

const ptr = (overrides: Record<string, unknown> = {}) => ({
  button: 0,
  clientX: 100,
  clientY: 100,
  ...overrides,
}) as unknown as React.PointerEvent;

describe('useSegurar', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('padrão (500ms): dispara ao segurar e engole o clique seguinte', () => {
    const aoSegurar = vi.fn();
    const { result } = renderHook(() => useSegurar(aoSegurar));
    act(() => { result.current.handlers.onPointerDown(ptr()); });
    act(() => { vi.advanceTimersByTime(SEGURAR_TOQUE_MS - 1); });
    expect(aoSegurar).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(aoSegurar).toHaveBeenCalledTimes(1);
    expect(result.current.engolirClique()).toBe(true);
    expect(result.current.engolirClique()).toBe(false);
  });

  it('duracaoMs=3000 (episódios): espera 3s, avisa início/fim e ignora contextmenu precoce', () => {
    const aoSegurar = vi.fn();
    const aoIniciar = vi.fn();
    const aoEncerrar = vi.fn();
    const { result } = renderHook(() => useSegurar(aoSegurar, { duracaoMs: 3000, aoIniciar, aoEncerrar }));

    act(() => { result.current.handlers.onPointerDown(ptr()); });
    expect(aoIniciar).toHaveBeenCalledTimes(1);

    // contextmenu do Android aos ~500ms: só chama preventDefault, NÃO dispara antes dos 3s
    const preventDefault = vi.fn();
    act(() => { vi.advanceTimersByTime(500); });
    act(() => { result.current.handlers.onContextMenu({ preventDefault } as unknown as React.MouseEvent); });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(aoSegurar).not.toHaveBeenCalled();

    // Soltar com 2.5s cancela sem disparar
    act(() => { vi.advanceTimersByTime(2000); });
    act(() => { result.current.handlers.onPointerUp(); });
    expect(aoEncerrar).toHaveBeenCalledTimes(1);
    expect(aoSegurar).not.toHaveBeenCalled();

    // Segurar 3s completos dispara e encerra
    act(() => { result.current.handlers.onPointerDown(ptr()); });
    expect(aoIniciar).toHaveBeenCalledTimes(2);
    act(() => { vi.advanceTimersByTime(2999); });
    expect(aoSegurar).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(aoSegurar).toHaveBeenCalledTimes(1);
    expect(aoEncerrar).toHaveBeenCalledTimes(2);
    expect(result.current.engolirClique()).toBe(true);
  });

  it('atrasoVisualMs=1000: clique rápido não chama aoIniciar/aoEncerrar; só aparece após 1s e marca aos 3s', () => {
    const aoSegurar = vi.fn();
    const aoIniciar = vi.fn();
    const aoEncerrar = vi.fn();
    const { result } = renderHook(() =>
      useSegurar(aoSegurar, { duracaoMs: 3000, atrasoVisualMs: 1000, aoIniciar, aoEncerrar }),
    );

    // Clique rápido (300ms): nunca chama aoIniciar nem aoEncerrar
    act(() => { result.current.handlers.onPointerDown(ptr()); });
    act(() => { vi.advanceTimersByTime(300); });
    act(() => { result.current.handlers.onPointerUp(); });
    expect(aoIniciar).not.toHaveBeenCalled();
    expect(aoEncerrar).not.toHaveBeenCalled();
    expect(aoSegurar).not.toHaveBeenCalled();

    // Segurar 3s: 999ms ainda sem visual; 1000ms dispara aoIniciar; 3000ms dispara aoSegurar e aoEncerrar
    act(() => { result.current.handlers.onPointerDown(ptr()); });
    act(() => { vi.advanceTimersByTime(999); });
    expect(aoIniciar).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(aoIniciar).toHaveBeenCalledTimes(1);
    expect(aoSegurar).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(2000); });
    expect(aoSegurar).toHaveBeenCalledTimes(1);
    expect(aoEncerrar).toHaveBeenCalledTimes(1);
  });
});
