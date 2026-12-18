import { describe, it, expect, beforeEach } from 'vitest';
import {
  chaveOpcoesEpisodio,
  lerOpcoesServidores,
  salvarOpcoesServidor,
  atualizarOpcaoAtualServidor,
  serializarOpcoesServidores,
  parsearOpcoesServidores,
} from './opcoesServidor';

describe('opcoesServidor', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('salva, lê e serializa apenas servidores com 2+ opções', () => {
    const ch = chaveOpcoesEpisodio(65942, undefined, 'tv', 1, 65);
    salvarOpcoesServidor(ch, 'embedmovies', ['Blogger', 'VIP Player'], 1);
    salvarOpcoesServidor(ch, 'fshd', ['Única'], 1);

    const mapa = lerOpcoesServidores(ch);
    expect(mapa.embedmovies).toEqual({ names: ['Blogger', 'VIP Player'], atual: 1 });
    expect(mapa.fshd).toEqual({ names: ['Única'], atual: 1 });

    const serial = serializarOpcoesServidores(mapa);
    expect(serial).toEqual(['embedmovies|1|Blogger\tVIP Player']);

    const parsed = parsearOpcoesServidores(serial);
    expect(parsed).toEqual({
      embedmovies: { names: ['Blogger', 'VIP Player'], atual: 1 },
    });
  });

  it('atualiza a opção atual sem perder a lista de nomes', () => {
    const ch = chaveOpcoesEpisodio(65942, undefined, 'tv', 1, 65);
    salvarOpcoesServidor(ch, 'embedmovies', ['Blogger', 'VIP Player'], 1);
    atualizarOpcaoAtualServidor(ch, 'embedmovies', 2);
    expect(lerOpcoesServidores(ch).embedmovies).toEqual({ names: ['Blogger', 'VIP Player'], atual: 2 });
  });

  it('ignora entradas malformadas ou com menos de 2 opções no parsearOpcoesServidores', () => {
    const parsed = parsearOpcoesServidores([
      '',
      'sempipe',
      'embedmovies|1|SoUma',
      'embedplayapi|2|BYSE\tABYS',
      'pomfy|99|Servidor 1\tServidor 2',
    ]);
    expect(parsed).toEqual({
      embedplayapi: { names: ['BYSE', 'ABYS'], atual: 2 },
      pomfy: { names: ['Servidor 1', 'Servidor 2'], atual: 0 },
    });
  });
});
