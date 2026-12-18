import { describe, it, expect } from 'vitest';
import { deveAceitarProgresso } from './progressoPlayer';

describe('deveAceitarProgresso', () => {
  const URL_E64 = 'https://cdn.example.com/ep64/master.m3u8?token=aaa';
  const URL_E65 = 'https://cdn.example.com/ep65/master.m3u8?token=bbb';

  it('aceita progresso quando url e chave batem com o episódio atual', () => {
    expect(deveAceitarProgresso({
      awaitingNext: false,
      currentUrl: URL_E65,
      expectedKey: '65942:tv:1:65',
      eventUrl: URL_E65,
      eventKey: '65942:tv:1:65',
      positionMs: 120_000,
    })).toBe(true);
  });

  it('rejeita quando o episódio novo ainda está procurando link (currentUrl null/undefined — bug Re:Zero E64→E65)', () => {
    expect(deveAceitarProgresso({
      awaitingNext: false,
      currentUrl: null,
      expectedKey: '65942:tv:1:65',
      eventUrl: URL_E64,
      eventKey: undefined,
      positionMs: 1_121_212,
    })).toBe(false);
  });

  it('rejeita enquanto awaitingNext está ativo', () => {
    expect(deveAceitarProgresso({
      awaitingNext: true,
      currentUrl: URL_E64,
      expectedKey: '65942:tv:1:64',
      eventUrl: URL_E64,
      eventKey: '65942:tv:1:64',
      positionMs: 1_237_039,
    })).toBe(false);
  });

  it('rejeita quando a chave do evento é de outro episódio (mesmo sem url diferente)', () => {
    expect(deveAceitarProgresso({
      awaitingNext: false,
      currentUrl: URL_E65,
      expectedKey: '65942:tv:1:65',
      eventUrl: URL_E65,
      eventKey: '65942:tv:1:64',
      positionMs: 1_121_212,
    })).toBe(false);
  });

  it('rejeita quando a url do evento é de outro stream (APK antigo sem eventKey)', () => {
    expect(deveAceitarProgresso({
      awaitingNext: false,
      currentUrl: URL_E65,
      expectedKey: '65942:tv:1:65',
      eventUrl: URL_E64,
      eventKey: undefined,
      positionMs: 1_121_212,
    })).toBe(false);
  });

  it('aceita evento de APK antigo (sem eventKey) quando currentUrl bate', () => {
    expect(deveAceitarProgresso({
      awaitingNext: false,
      currentUrl: URL_E65,
      expectedKey: '65942:tv:1:65',
      eventUrl: 'https://cdn.example.com/ep65/master.m3u8?token=outro',
      eventKey: undefined,
      positionMs: 45_000,
    })).toBe(true);
  });

  it('rejeita posição <= 0 ou inválida', () => {
    expect(deveAceitarProgresso({
      awaitingNext: false,
      currentUrl: URL_E65,
      expectedKey: '65942:tv:1:65',
      eventUrl: URL_E65,
      eventKey: '65942:tv:1:65',
      positionMs: 0,
    })).toBe(false);
  });
});
