import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { startTvNav, devolverFoco, lembrarCartaz } from './tvNav';

// Travamento de foco na TV (13/12/2026): se o foco cai num container não-navegável (<html>, <main>,
// container rolável do Chromium 138 ou diálogo com tabindex=-1), `semFoco()` precisa tratar como
// "sem foco" — senão `vizinho()` pula todos os filhos (atual.contains(el)) e trava as 4 setas.

const ZERO = { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
function caixa(el: Element): DOMRect | null {
  if (el.closest('[hidden]')) return null;
  const b = (el as HTMLElement).dataset?.box;
  if (!b) return null;
  const [left, top, width, height] = b.split(',').map(Number);
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}

const seta = (key: string) => {
  const alvo = document.activeElement ?? document.body;
  alvo.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
};

describe('tvNav — recuperação quando o foco cai em container/scroller', () => {
  let parar: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    Element.prototype.scrollIntoView = vi.fn();
    document.elementFromPoint = () => null;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this === document.documentElement || this === document.body) {
        return { left: 0, top: 0, width: 960, height: 1500, right: 960, bottom: 1500, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      }
      return caixa(this) ?? ZERO;
    });
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) => ({
      visibility: 'visible', opacity: '1', position: 'static', display: el.closest('[hidden]') ? 'none' : 'block',
    }) as unknown as CSSStyleDeclaration);

    document.body.innerHTML = `
      <header data-box="0,0,960,56"><button id="nav-inicio" data-box="10,10,60,30">Início</button></header>
      <main id="conteudo" tabindex="-1" data-box="0,56,960,1200">
        <div id="hero" data-row-key="hero" tabindex="0" role="button" data-box="0,60,960,200">Hero</div>
        <div id="scroller" tabindex="-1" data-row-key="recentes" data-box="0,280,960,220">
          <button id="c1" data-tv-card data-tv-key="movie-1" data-box="10,290,100,150">Filme 1</button>
          <button id="c2" data-tv-card data-tv-key="movie-2" data-box="122,290,100,150">Filme 2</button>
        </div>
      </main>`;
    parar = startTvNav();
  });

  afterEach(() => {
    parar();
    vi.restoreAllMocks();
    vi.useRealTimers();
    lembrarCartaz('');
    document.body.innerHTML = '';
  });

  it('foco preso em container com tabindex=-1 (main/scroller): seta recupera pro cartaz em vez de travar', () => {
    const main = document.getElementById('conteudo')!;
    main.focus();
    expect(document.activeElement).toBe(main);

    seta('ArrowDown');
    expect(document.activeElement?.id).toBe('hero');

    // Testa também container rolável da fileira
    const scroller = document.getElementById('scroller')!;
    scroller.focus();
    expect(document.activeElement).toBe(scroller);
    seta('ArrowRight');
    expect(document.activeElement?.id).toBe('hero');
  });

  it('foco preso em <html> (documentElement): devolverFoco e setas recuperam normalmente', () => {
    Object.defineProperty(document, 'activeElement', { configurable: true, get: () => document.documentElement });
    try {
      expect(devolverFoco()).toBe(true);
    } finally {
      delete (document as unknown as Record<string, unknown>).activeElement;
    }
    expect(document.activeElement?.id).toBe('hero');
  });

  it('item com tabindex=0 (HeroCarousel) continua sendo foco válido e navega normalmente', () => {
    const hero = document.getElementById('hero')!;
    hero.focus();
    expect(devolverFoco()).toBe(false);
    seta('ArrowDown');
    expect(document.activeElement?.id).toBe('c1');
  });

  it('ao voltar foco da janela (ex.: TV acordou do repouso), recupera foco perdido', () => {
    const scroller = document.getElementById('scroller')!;
    scroller.focus();
    expect(document.activeElement).toBe(scroller);

    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => { cb(0); return 1; });
    window.dispatchEvent(new Event('focus'));
    rafSpy.mockRestore();

    expect(document.activeElement?.id).toBe('hero');
  });

  it('seletor/popup aberto (role=listbox/menu / data-tv-popup) prende o foco só dentro dele (↓ na última opção não escapa pro fundo)', () => {
    const popup = document.createElement('div');
    popup.setAttribute('role', 'listbox');
    popup.setAttribute('data-tv-popup', '');
    popup.setAttribute('data-state', 'open');
    popup.setAttribute('data-box', '100,120,180,100');
    popup.innerHTML = `
      <button id="opt1" data-box="104,124,170,32">Ação</button>
      <button id="opt2" data-box="104,160,170,32">Fantasia</button>
    `;
    document.body.appendChild(popup);

    const opt1 = document.getElementById('opt1')!;
    const opt2 = document.getElementById('opt2')!;
    opt1.focus();

    // ↑ na primeira opção não escapa pro cabeçalho nem pro hero
    seta('ArrowUp');
    expect(document.activeElement).toBe(opt1);

    // ↓ vai pra segunda opção dentro do seletor
    seta('ArrowDown');
    expect(document.activeElement).toBe(opt2);

    // ↓ na última opção NÃO escapa pros cartazes atrás (c1/c2)
    seta('ArrowDown');
    expect(document.activeElement).toBe(opt2);

    // ← e → também não escapam do seletor
    seta('ArrowLeft');
    expect(document.activeElement).toBe(opt2);
    seta('ArrowRight');
    expect(document.activeElement).toBe(opt2);
  });
});
