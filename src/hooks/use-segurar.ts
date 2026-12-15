import { useEffect, useRef } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';

// Segurar o dedo (ou o botão do mouse) numa capa por SEGURAR_TOQUE_MS sem arrastar = `aoSegurar` (menu dos
// favoritos; pedido dele 01/11/2026). O toque que virou "segurar" não abre o título ao soltar, e arrastar (rolar a
// fileira) cancela. Na TV quem cuida é o tvNav (segurar o OK do controle).
export const SEGURAR_TOQUE_MS = 500;
const TOLERANCIA_PX = 10;

export interface OpcoesSegurar {
  /** Tempo em ms para considerar "segurar" (padrão 500 ms nos cartazes; 3000 ms nos episódios). */
  duracaoMs?: number;
  /** Espera em ms antes de chamar `aoIniciar` (ex.: 1000 ms nos episódios, pra clique rápido não mostrar barra). */
  atrasoVisualMs?: number;
  aoIniciar?: () => void;
  aoEncerrar?: () => void;
}

interface Segurar {
  handlers: {
    onPointerDown: (e: ReactPointerEvent) => void;
    onPointerMove: (e: ReactPointerEvent) => void;
    onPointerUp: () => void;
    onPointerCancel: () => void;
    onPointerLeave: () => void;
    onContextMenu: (e: ReactMouseEvent) => void;
  };
  engolirClique: () => boolean;
}

// W2 do raio-x (02/11/2026): o controle de cada capa nasce uma vez só (um objeto com as funções), em vez de 4 refs + 5
// callbacks + 1 efeito por capa — o Início monta ~120 capas e cada gancho custa na TV. Mesmo comportamento de antes.
function criarSegurar(
  aoSegurar: { current: () => void },
  opcoes: { current: OpcoesSegurar | undefined },
): Segurar & { cancelar: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let timerVisual: ReturnType<typeof setTimeout> | null = null;
  let inicio: { x: number; y: number } | null = null;
  let segurou = false;
  let ativo = false;

  const cancelar = () => {
    if (timer) clearTimeout(timer);
    if (timerVisual) clearTimeout(timerVisual);
    timer = null;
    timerVisual = null;
    inicio = null;
    if (ativo) {
      ativo = false;
      opcoes.current?.aoEncerrar?.();
    }
  };
  const disparar = () => {
    cancelar();
    segurou = true;
    aoSegurar.current();
  };

  return {
    cancelar,
    handlers: {
      onPointerDown: (e) => {
        segurou = false;
        if (e.button != null && e.button !== 0) return;   // botão direito: quem abre é o contextmenu
        inicio = { x: e.clientX ?? 0, y: e.clientY ?? 0 };
        if (timer) clearTimeout(timer);
        if (timerVisual) clearTimeout(timerVisual);
        const ms = opcoes.current?.duracaoMs ?? SEGURAR_TOQUE_MS;
        const atraso = opcoes.current?.atrasoVisualMs ?? 0;
        if (atraso > 0 && atraso < ms) {
          timerVisual = setTimeout(() => {
            timerVisual = null;
            ativo = true;
            opcoes.current?.aoIniciar?.();
          }, atraso);
        } else {
          ativo = true;
          opcoes.current?.aoIniciar?.();
        }
        timer = setTimeout(disparar, ms);
      },
      onPointerMove: (e) => {
        if (inicio && Math.hypot(e.clientX - inicio.x, e.clientY - inicio.y) > TOLERANCIA_PX) cancelar();
      },
      onPointerUp: cancelar,
      onPointerCancel: cancelar,
      onPointerLeave: cancelar,
      // Android: o toque longo dispara contextmenu (~500 ms). Para cartazes (500 ms), já vira o "segurar"; para
      // episódios com duração longa (ex. 3000 ms), apenas bloqueia o menu nativo sem disparar antes do tempo.
      onContextMenu: (e) => {
        e.preventDefault();
        const ms = opcoes.current?.duracaoMs ?? SEGURAR_TOQUE_MS;
        if (ms > SEGURAR_TOQUE_MS) return;
        if (!segurou) disparar();
      },
    },
    // O clique que chega depois de segurar não abre o título.
    engolirClique: () => {
      if (!segurou) return false;
      segurou = false;
      return true;
    },
  };
}

export function useSegurar(aoSegurar: () => void, opcoes?: OpcoesSegurar): Segurar {
  const cb = useRef(aoSegurar);
  cb.current = aoSegurar;
  const opt = useRef(opcoes);
  opt.current = opcoes;
  const controle = useRef<ReturnType<typeof criarSegurar> | null>(null);
  if (!controle.current) controle.current = criarSegurar(cb, opt);
  const c = controle.current;
  useEffect(() => c.cancelar, [c]);
  return c;
}
