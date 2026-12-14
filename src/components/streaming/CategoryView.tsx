import { useEffect, useState, useCallback, useRef } from 'react';
import { MediaSummary } from '@/lib/tmdb';
import MediaCard from './MediaCard';
import Grade from './Grade';
import { EsqueletoGrade } from './Esqueleto';
import { Button } from '@/components/ui/button';
import { isTv } from '@/lib/device';
import { ArrowLeft, Loader2 } from 'lucide-react';

interface CategoryViewProps {
  title: string;
  loadPage: (page: number) => Promise<MediaSummary[]>;
  onOpen: (media: MediaSummary) => void;
  onBack: () => void;
  cacheKey?: string; // preserva itens/página ao abrir um título e voltar
}

// Cache module-level por cacheKey: ao remontar (voltar de um título), restaura
// os itens já carregados para a altura da página ser a mesma → o scroll-restore
// global (Index) reposiciona corretamente, sem voltar ao topo.
interface CatState { items: MediaSummary[]; page: number; done: boolean; }
const catCache = new Map<string, CatState>();

export default function CategoryView({ title, loadPage, onOpen, onBack, cacheKey }: CategoryViewProps) {
  const cached = cacheKey ? catCache.get(cacheKey) : undefined;
  const [items, setItems] = useState<MediaSummary[]>(cached?.items ?? []);
  const [page, setPage] = useState(cached?.page ?? 1);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(cached?.done ?? false);
  const didInit = useRef(false);
  const raizRef = useRef<HTMLDivElement>(null);
  const focarAposCarga = useRef<number | null>(null);

  const persist = useCallback((next: Partial<CatState>) => {
    if (!cacheKey) return;
    const cur = catCache.get(cacheKey) ?? { items: [], page: 1, done: false };
    catCache.set(cacheKey, { ...cur, ...next });
  }, [cacheKey]);

  // Espelho síncrono dos itens: o load lê daqui (não do state) pra saber quantos
  // entraram de novo — os loads são sequenciais (o botão some enquanto carrega).
  const itemsRef = useRef<MediaSummary[]>(cached?.items ?? []);
  const load = useCallback(async (p: number) => {
    setLoading(true);
    try {
      const res = await loadPage(p);
      const prev = itemsRef.current;
      const seen = new Set(prev.map(i => `${i.type}-${i.tmdbId}`));
      const merged = [...prev, ...res.filter(i => !seen.has(`${i.type}-${i.tmdbId}`))];
      // Página vazia OU só repetidos (fonte sem paginação real) → acabou: some o
      // "Carregar mais" em vez de ficar um botão que não faz nada.
      const finished = res.length === 0 || (p > 1 && merged.length === prev.length);
      itemsRef.current = merged;
      setItems(merged);
      if (finished) setDone(true);
      persist({ items: merged, page: p, done: finished });
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [persist]);

  useEffect(() => {
    if (didInit.current) return;
    didInit.current = true;
    if (cached) return;     // restaurado do cache → não refaz fetch
    load(1);
  }, [load, cached]);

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
    load(next);
  };

  return (
    <div ref={raizRef} className="space-y-4">
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="icon" onClick={onBack} className="h-9 w-9"><ArrowLeft className="w-5 h-5" /></Button>
        <h1 className="text-xl font-bold">{title}</h1>
      </div>
      {/* W5 do raio-x (02/11/2026): na TV só as linhas perto do foco ficam montadas (Grade). */}
      <Grade itens={items} chave={m => `${m.type}-${m.tmdbId}`}>
        {m => <MediaCard media={m} onOpen={onOpen} />}
      </Grade>
      {/* W4 do raio-x (02/11/2026): a 1ª página carregando = esqueleto do tamanho da grade; "carregar mais" = o botão
          fica montado mostrando "Carregando…" pra o foco na TV não cair no body e subir pro topo da página. */}
      {loading && items.length === 0 && <EsqueletoGrade />}
      {!done && items.length > 0 && (
        <Button variant="outline" className="w-full" aria-busy={loading} onClick={loadMore}>
          {loading ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Carregando…</> : 'Carregar mais'}
        </Button>
      )}
    </div>
  );
}
