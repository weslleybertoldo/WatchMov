import { streamKey } from '@/lib/streamCache';

export interface EventoProgressoPlayer {
  awaitingNext: boolean;
  currentUrl?: string | null;
  expectedKey: string;
  eventUrl?: string | null;
  eventKey?: string | null;
  positionMs: number;
}

/**
 * Decide se um evento `playerProgress` do player nativo (Android/Windows) pertence
 * de fato ao episódio/filme atual no React.
 *
 * Causa raiz do bug de Re:Zero T1 E61/E64/E65 (17/12/2026):
 * Ao pedir o próximo episódio, o React muda `episode` para o novo e limpa `ownStream`
 * (`currentUrl = null`) enquanto resolve o link novo. O player anterior ainda fica aberto
 * por alguns instantes mandando `playerProgress` com a posição final do episódio anterior.
 * Sem exigir `currentUrl` preenchido e validar `eventKey`, o tempo do ep anterior vazava
 * para a chave do ep seguinte (que abria pela 1ª vez perto do final).
 */
export function deveAceitarProgresso(p: EventoProgressoPlayer): boolean {
  if (!Number.isFinite(p.positionMs) || p.positionMs <= 0) return false;
  if (p.awaitingNext) return false;
  if (!p.currentUrl) return false;
  if (p.eventKey && p.expectedKey && p.eventKey !== p.expectedKey) return false;
  if (p.eventUrl && streamKey(p.eventUrl) !== streamKey(p.currentUrl)) return false;
  return true;
}
