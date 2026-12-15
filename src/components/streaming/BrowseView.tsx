import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  MediaSummary, discoverFilter, type BrowseKind, type BrowseHighlight,
  MOVIE_GENRES, TV_GENRES, ANIME_GENRES, BROWSE_YEARS, BROWSE_RATINGS, BROWSE_HIGHLIGHTS,
} from '@/lib/tmdb';
import MediaCard from './MediaCard';
import Grade from './Grade';
import { EsqueletoGrade } from './Esqueleto';
import { useSaidaAnimada } from '@/hooks/use-saida-animada';
import { useAndroidBackButton } from '@/hooks/use-android-back';
import { Button } from '@/components/ui/button';
import { isTv } from '@/lib/device';
import { Film, Tv, Sparkles, Loader2, ChevronDown, Check } from 'lucide-react';

interface BrowseViewProps {
  onOpen: (media: MediaSummary) => void;
}

const KINDS: { key: BrowseKind; label: string; icon: typeof Film }[] = [
  { key: 'movie', label: 'Filmes', icon: Film },
  { key: 'tv', label: 'Séries', icon: Tv },
  { key: 'anime', label: 'Animes', icon: Sparkles },
];

function genresFor(kind: BrowseKind) {
  return kind === 'movie' ? MOVIE_GENRES : kind === 'tv' ? TV_GENRES : ANIME_GENRES;
}

// Cache module-level: sobrevive ao desmontar/remontar (abrir título e voltar).
interface BrowseState {
  kind: BrowseKind;
  genreIds: number[];
  years: number[];
  minRating: number | null;
  highlight: BrowseHighlight | null;
  items: MediaSummary[];
  page: number;
  done: boolean;
}
let browseCache: BrowseState | null = null;

// Dropdown com checkboxes (multi-seleção).
function MultiSelect({ label, options, selected, onToggle }: {
  label: string;
  options: { value: number; label: string }[];
  selected: number[];
  onToggle: (v: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // W4 do raio-x (02/11/2026): a lista abre E fecha animada (150 ms; na TV some na hora).
  const saida = useSaidaAnimada(open);
  const fechar = useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }));
  }, []);

  // Na TV, ao abrir o seletor leva o foco direto pra 1ª opção dentro dele (ambiente próprio).
  useEffect(() => {
    if (!open || !isTv()) return;
    requestAnimationFrame(() => {
      menuRef.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    });
  }, [open]);

  // Voltar na TV/Android (pedido dele 15/12/2026): 1º Voltar só minimiza o seletor
  // (e devolve o foco pro botão dele); o 2º Voltar (já fechado) volta a página.
  useAndroidBackButton(() => {
    if (!open || triggerRef.current?.closest('[hidden]')) return false;
    fechar();
    return true;
  });

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack') {
        e.preventDefault();
        e.stopPropagation();
        fechar();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, fechar]);

  const text = selected.length === 0 ? label : `${label} (${selected.length})`;
  return (
    <div className="relative">
      <button ref={triggerRef} type="button" aria-expanded={open} onClick={() => setOpen(o => !o)}
        className={`toque h-9 inline-flex items-center gap-1 rounded-lg border px-2.5 text-sm transition ${
          selected.length ? 'bg-primary/15 text-primary border-primary/40' : 'bg-muted/60 text-foreground border-border'
        }`}>
        {text} <ChevronDown className="w-3.5 h-3.5" />
      </button>
      {/* Só pega o toque fora pra fechar. aria-hidden: na TV o tvNav trata camada fixa de tela cheia como
          diálogo e prende o foco nela — vazia, as setas não entravam na lista (Categorias, 20/10/2026). */}
      {open && <div aria-hidden="true" className="fixed inset-0 z-30" onClick={fechar} />}
      {saida.montado && (
        <>
          <div ref={menuRef} role="listbox" aria-label={label} data-state={saida.estado} data-menu-filtro data-tv-popup
            className="menu-saida absolute z-40 mt-1 max-h-64 w-44 overflow-y-auto rounded-lg border border-border bg-background shadow-lg p-1 origin-top duration-150 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=closed]:pointer-events-none">
            {options.map(o => {
              const on = selected.includes(o.value);
              return (
                <button key={o.value} type="button" onClick={() => onToggle(o.value)}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-left hover:bg-muted">
                  <span className={`flex h-4 w-4 items-center justify-center rounded border ${on ? 'bg-primary border-primary text-primary-foreground' : 'border-border'}`}>
                    {on && <Check className="w-3 h-3" />}
                  </span>
                  {o.label}
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

export default function BrowseView({ onOpen }: BrowseViewProps) {
  const c = browseCache;
  const [kind, setKind] = useState<BrowseKind>(c?.kind ?? 'movie');
  const [genreIds, setGenreIds] = useState<number[]>(c?.genreIds ?? []);
  const [years, setYears] = useState<number[]>(c?.years ?? []);
  const [minRating, setMinRating] = useState<number | null>(c?.minRating ?? null);
  const [highlight, setHighlight] = useState<BrowseHighlight | null>(c?.highlight ?? null);

  const [items, setItems] = useState<MediaSummary[]>(c?.items ?? []);
  const [page, setPage] = useState(c?.page ?? 1);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(c?.done ?? false);

  const genres = useMemo(() => genresFor(kind), [kind]);
  const didInit = useRef(false);
  const raizRef = useRef<HTMLDivElement>(null);
  const focarAposCarga = useRef<number | null>(null);

  const load = useCallback(async (p: number, reset: boolean) => {
    setLoading(true);
    try {
      const res = await discoverFilter({ kind, genreIds, years, minRating, highlight, page: p });
      setItems(prev => {
        const base = reset ? [] : prev;
        const seen = new Set(base.map(i => `${i.type}-${i.tmdbId}`));
        return [...base, ...res.filter(i => !seen.has(`${i.type}-${i.tmdbId}`))];
      });
      setDone(res.length === 0);
    } catch {
      if (reset) setItems([]);
      setDone(true);
    } finally {
      setLoading(false);
    }
  }, [kind, genreIds, years, minRating, highlight]);

  // Recarrega do zero quando tipo/filtros mudam. No 1º mount com cache, mantém.
  useEffect(() => {
    if (!didInit.current) {
      didInit.current = true;
      if (browseCache) return; // restaurado do cache → não refaz fetch
    }
    focarAposCarga.current = null;
    setPage(1);
    setDone(false);
    load(1, true);
  }, [load]);

  // Persiste o estado para sobreviver à remontagem.
  useEffect(() => {
    browseCache = { kind, genreIds, years, minRating, highlight, items, page, done };
  }, [kind, genreIds, years, minRating, highlight, items, page, done]);

  // TV: após "Carregar mais", leva o foco direto pro 1º cartaz novo (sem voltar pro topo).
  useEffect(() => {
    if (loading || focarAposCarga.current === null) return;
    const indice = focarAposCarga.current;
    focarAposCarga.current = null;
    if (!isTv()) return;
    const raiz = raizRef.current;
    if (!raiz) return;
    const alvoIdx = items.length > indice ? indice : items.length - 1;
    if (alvoIdx < 0) return;
    const cartaz = raiz.querySelector<HTMLElement>(`[data-grade-i="${alvoIdx}"] [data-tv-card], [data-grade-i="${alvoIdx}"] button`)
      ?? Array.from(raiz.querySelectorAll<HTMLElement>('[data-grade-i] [data-tv-card], [data-grade-i] button')).pop()
      ?? null;
    if (cartaz) {
      cartaz.focus({ preventScroll: true });
      cartaz.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [loading, items.length, done]);

  const loadMore = () => {
    if (loading) return;
    focarAposCarga.current = items.length;
    const next = page + 1;
    setPage(next);
    load(next, false);
  };

  const changeKind = (k: BrowseKind) => {
    if (k === kind) return;
    setKind(k);
    setGenreIds([]); // gêneros diferem por tipo
  };
  const toggle = (arr: number[], set: (v: number[]) => void, v: number) =>
    set(arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v]);

  return (
    <div ref={raizRef} className="space-y-4">
      {/* Tipos: 3 lado a lado no topo */}
      <div className="grid grid-cols-3 gap-2">
        {KINDS.map(k => {
          const Icon = k.icon;
          const active = k.key === kind;
          return (
            <button key={k.key} onClick={() => changeKind(k.key)}
              className={`flex items-center justify-center gap-2 rounded-lg px-2 py-2.5 text-sm font-medium transition border ${
                active ? 'bg-primary/15 text-primary border-primary/40' : 'text-muted-foreground border-border hover:text-foreground hover:bg-muted/50'
              }`}>
              <Icon className="w-4 h-4" />
              {k.label}
            </button>
          );
        })}
      </div>

      {/* Filtros */}
      <div className="flex flex-wrap gap-2">
        <select
          className={`h-9 rounded-lg border px-2 text-sm focus:outline-none focus:ring-1 focus:ring-primary ${
            highlight ? 'bg-primary/15 text-primary border-primary/40' : 'bg-muted/60 text-foreground border-border'
          }`}
          value={highlight ?? ''} onChange={e => setHighlight((e.target.value || null) as BrowseHighlight | null)}>
          <option value="">Destaques</option>
          {BROWSE_HIGHLIGHTS.map(h => <option key={h.value} value={h.value}>{h.label}</option>)}
        </select>
        <MultiSelect label="Categorias" selected={genreIds}
          options={genres.map(g => ({ value: g.id, label: g.name }))}
          onToggle={v => toggle(genreIds, setGenreIds, v)} />
        <MultiSelect label="Ano" selected={years}
          options={BROWSE_YEARS.map(y => ({ value: y, label: String(y) }))}
          onToggle={v => toggle(years, setYears, v)} />
        <select
          className={`h-9 rounded-lg border px-2 text-sm focus:outline-none focus:ring-1 focus:ring-primary ${
            minRating ? 'bg-primary/15 text-primary border-primary/40' : 'bg-muted/60 text-foreground border-border'
          }`}
          value={minRating ?? ''} onChange={e => setMinRating(e.target.value ? Number(e.target.value) : null)}>
          <option value="">Nota</option>
          {BROWSE_RATINGS.map(r => <option key={r.value} value={r.value}>Nota {r.label}</option>)}
        </select>
      </div>

      {/* Grid (largura total) */}
      {/* W5 do raio-x (02/11/2026): na TV só as linhas perto do foco ficam montadas (Grade). */}
      {items.length > 0 && (
        <Grade itens={items} chave={m => `${m.type}-${m.tmdbId}`}>
          {m => <MediaCard media={m} onOpen={onOpen} />}
        </Grade>
      )}

      {/* W4 do raio-x (02/11/2026): 1ª carga = esqueleto da grade; mais páginas = o botão fica montado
          mostrando "Carregando…" pra o foco na TV não cair no body e subir pro topo da página. */}
      {loading && items.length === 0 && <EsqueletoGrade />}

      {!loading && items.length === 0 && (
        <p className="text-center text-sm text-muted-foreground py-10">Nada encontrado com esses filtros.</p>
      )}

      {!done && items.length > 0 && (
        <Button variant="outline" className="w-full" aria-busy={loading} onClick={loadMore}>
          {loading ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Carregando…</> : 'Carregar mais'}
        </Button>
      )}
    </div>
  );
}
