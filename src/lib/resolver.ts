// src/lib/resolver.ts
import { useEffect, useState } from 'react';
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { isTv } from './device';
import { isDesktop, temCaptura } from './desktop';

// Resolvedor OCULTO (pedido dele 14/09/2026: "quando clicar em assistir abra direto no
// reprodutor"). O nativo (ResolverPlugin.java) carrega a página da fonte num WebView invisível
// com o mesmo UA/cookies do app, faz frame-hop pros players em iframe de host conhecido e roda
// o clickScript abaixo a cada 1,5 s. O link capturado chega pelo MESMO streamFound do sniffer;
// quem abre o reprodutor é o auto-abrir do VideoPlayer. Aqui: wrapper do plugin, receita de
// cliques, toggle (padrão ligado) e pausa por fonte (3 timeouts seguidos na MESMA versão → 2 h).

// 'none' = a página da fonte disse que não tem o título (reason = qual sinal; 20/10/2026).
export interface ResolverEvent { type: 'loaded' | 'hop' | 'click' | 'timeout' | 'abyss' | 'option' | 'none'; url: string; hops?: number; k?: number; n?: number; name?: string; names?: string[]; reason?: string }
interface ResolverPlugin {
  start(o: { url: string; referer?: string; hopHosts: string[]; clickScript: string; injectScript: string; injectScriptAlt?: string; abyssSid?: string; key?: string; fallbackMs?: number; optMs?: number; startOpt?: number; budgetMs: number; wrapIframe?: boolean }): Promise<void>;
  stop(o?: { keep?: boolean }): Promise<void>;
  pickOption(o: { k: number }): Promise<void>;
  addListener(event: 'resolverEvent', cb: (e: ResolverEvent) => void): Promise<PluginListenerHandle>;
}
// No app do Windows (Capacitor = "web") o resolvedor é a janela escondida da ponte (desktopPlugins.ts, desktop/captura.ts).
const Resolver = registerPlugin<ResolverPlugin>('Resolver', {
  web: () => import('./desktopPlugins').then((m) => new m.ResolverDesktop()),
});

// Orçamento por fonte (15/09/2026): Fonte 1 = ABYS (~10–30 s até o proxy dizer "ready") + fallback Byse
// aos 30 s sem sinal do frame abysscdn (ou aos 60 s se o pump já leu as `sources` — /abyss/progress) →
// 90 s; demais fontes seguem 45 s (Fonte 6 playerflix→Blogger leva ~24–27 s).
export const RESOLVER_BUDGET_MS = 45000;
export const RESOLVER_BUDGET_ABYS_MS = 90000;
export const ABYS_FALLBACK_MS = 30000;
export const RESOLVER_OPT_MS = 30000;   // v4.57: tempo por opcao (Fonte 6 playerflix: Blogger->VIP Player->...) antes de tentar a proxima
export const PROXY_PORT = 8099;   // ProxyServer.PORT
export const ABYS_PROVIDER = 'embedplayapi';   // Fonte 1: "Mostrar Opções" → Opção 1 (ABYS) / Opção 2 (BYSE)
// Fontes cujo servidor principal ou uma das opções abre o player Abyss (motor /abyss/ + pump):
// - Fonte 2 (embedplayapi): Opção ABYS;
// - Fonte 3 (fshd): servidor Abyss (25/09/2026);
// - Fonte 1 (embedmovies): opção "Embed Play" (embedplayabyss.top → player.abyssplayer.com, 14/12/2026).
export const ABYS_PROVIDERS = [ABYS_PROVIDER, 'fshd', 'embedmovies'];
export const usesAbys = (providerId?: string) => !!providerId && ABYS_PROVIDERS.includes(providerId);
// 19/10/2026: a Fonte 4 (Pomfy) passa por 3 páginas (título → servidor → Byse) sem lista de opções, então o cronômetro
// por opção não estica o prazo — no emulador o vídeo saiu aos ~44 s → mesmo orçamento do ABYS.
// 04/11/2026: Fontes 5 (superflix) e 6 (warezcdn) passam pela validação da Cloudflare antes do player → 90 s.
export function budgetFor(providerId: string): number { return usesAbys(providerId) || providerId === 'pomfy' || providerId === 'superflix' || providerId === 'warezcdn' ? RESOLVER_BUDGET_ABYS_MS : RESOLVER_BUDGET_MS; }
// Iframes de player em que é preciso CLICAR (opção/gate) → frame-hop (só no fallback sem injeção).
export const HOP_HOSTS = ['playerflix.ink', 'embedplay.one', 'embedplay.vip', 'embedplay.site', 'f7hyg4q.org'];
// Ordem importa: 1 clique por tick e no máximo 1 por seletor por página. "text:" = por texto.
const STEPS_TAIL = [
  '#optionList .option', '.option',      // playerflix (1ª = Blogger)
  '.captcha-gate__play',                 // Byse (f7hyg4q.org; 25/09/2026 n1mwq.org — o host troca)
  '#player-button',                      // UPNS (upns.xyz, Vidstack): o play próprio — os 1ºs toques abrem anúncio (STEPS_REPEAT)
  '.art-state',                          // ArtPlayer / watchplay.shop (Fonte 1, 22/11/2026)
  '.play-button-outer', '.play-button',  // FirePlayer / SuperFlixAPI (04/11/2026)
  '.jw-icon-display', '.jw-display-icon-display', '.vjs-big-play-button', '.plyr__control--overlaid',
  "button[aria-label*='Play' i]", '.play-btn', '.btn-play', '#play', '.play',
];
export const CLICK_STEPS_ABYS = ['text:Mostrar Opções', 'text:Opção 1', ...STEPS_TAIL];   // embedplay.one → ABYS (3 qualidades)
export const CLICK_STEPS_BYSE = ['text:Mostrar Opções', 'text:Opção 2', ...STEPS_TAIL];   // embedplay.one → Byse (caminho da v4.54)
export const CLICK_STEPS = CLICK_STEPS_BYSE;   // padrão das demais fontes/fallback (compatível com os testes antigos)
// v4.64: Fonte 1 no ciclo de opções — só revela a lista ('Mostrar Opções'); a opção K vem da lista REAL (.player_select_item)
export const CLICK_STEPS_F1 = ['text:Mostrar Opções', ...STEPS_TAIL];
// 19/10/2026: Fonte 4 (Pomfy) = página do título → "Assistir" → "Escolha o servidor" (o 2 está "Em breve") → player da
// Byse (n1mwq.org) com o gate `.captcha-gate__play` do STEPS_TAIL.
export const CLICK_STEPS_POMFY = ['text:Assistir', 'text:Servidor 1', ...STEPS_TAIL];
// Fontes que só abrem DENTRO de iframe (o servidor confere o Sec-Fetch-Dest):
// - pomfy (19/10/2026): aberta direto = 403;
// - embedmovies (22/11/2026): aberta direto = página falsa "Investidor.blog".
// O nativo carrega uma página mínima com o iframe, no endereço do app — o mesmo Referer do modo Servidor.
export const IFRAME_PROVIDERS = ['pomfy', 'embedmovies'];
export const wrapsIframe = (providerId?: string) => !!providerId && IFRAME_PROVIDERS.includes(providerId);
export function clickStepsFor(providerId?: string): string[] {
  return providerId === 'pomfy' ? CLICK_STEPS_POMFY : CLICK_STEPS;
}
// 25/09/2026: seletor que pode precisar de mais de 1 toque (no PC o play da UPNS abriu 2 anúncios antes de tocar).
// Toca de novo só se continuar visível, com 3 s entre toques.
export const STEPS_REPEAT: Record<string, number> = { '#player-button': 3 };
// 20/10/2026: "Dublado" da Fonte 3 repete o toque até a página ligar o botão (o 1º saía com a página carregando).
export const FSDUB_TENTATIVAS = 8;
export const FSDUB_INTERVALO_MS = 1500;
// Clique que põe o player pra carregar (gate da Byse / play da UPNS) = progresso da opção (WMOPT|progress|stage=play).
const STEPS_PLAY = ['.captcha-gate__play', '#player-button'];
// Player dentro do frame (Byse / UPNS): aparecer = progresso da opção (WMOPT|progress|stage=player).
const PLAYER_MARKERS = '.video-page__player,.captcha-gate,#player-button';
// Texto da UPNS quando o vídeo foi apagado (/api/v1/video → 404): opção morta, o nativo pula na hora.
export const DEAD_TEXTS = ['Video not found or deleted'];
// Busca: play MUDO em todo <video> a cada tick (muitos players só pedem o vídeo depois do play). Com o motor ABYS
// pronto (window.__wmNoPlay, 26/09/2026) não dá mais: o pump pausava o JW no ready, o tick dava play de novo e o
// 360p escondido tocava o filme inteiro (~1,2 Mbps de internet + decodificação no motor da box).
// 04/11/2026: o FirePlayer da SuperFlixAPI (Fontes 5/6) monta o JW com autostart false → play mudo pela API do JW.
// NÃO chamar fireload(): a própria página já chama no ready, e a 2ª chamada fazia um 2º POST /layer/ com a mesma
// assinatura de uso único (403, A Odisseia na Fonte 6).
const PLAY_MUTED = "if(!window.__wmNoPlay){"
  + "document.querySelectorAll('video').forEach(function(v){try{if(v.id==='ad_vast_video')return;v.muted=true;v.volume=0;if(v.paused){var p=v.play();if(p&&p.catch)p.catch(function(){});}}catch(_){}});"
  + "try{if(window.jwplayer&&typeof window.jwplayer==='function'){var jw=window.jwplayer();if(jw&&typeof jw.play==='function'){var st=typeof jw.getState==='function'?jw.getState():'';if(st!=='playing'&&st!=='buffering'){if(typeof jw.setMute==='function')jw.setMute(true);jw.play();}}}}catch(_){}"
  + "};";

// Script injetado no document-start em TODOS os frames (androidx.webkit, origins '*'): cada frame
// roda seu próprio loop clicando opção/gate/play e dando play mudo nos vídeos. Resolve o gate da
// Byse (`.captcha-gate__play` em f7hyg4q.org), que só existe DENTRO do iframe — o evaluateJavascript
// (frame principal) não alcançava e o frame-hop deixava a página em branco.
export function buildInjectScript(steps: string[] = CLICK_STEPS, extra = ''): string {
  const list = JSON.stringify(steps);
  return '(function(){try{if(/cloudflare\\.com$/i.test(location.hostname)||window.__wmInj)return;window.__wmInj=1;try{console.log("WMINJ frame "+location.href.slice(0,70))}catch(_){}var STEPS=' + list + ';var done={};'
    + 'var vis=function(e){try{var r=e.getBoundingClientRect();return r.width>2&&r.height>2}catch(_){return false}};'
    + "var byText=function(t){t=t.toLowerCase();var all=document.querySelectorAll('button,a,div,span,li,label');for(var i=0;i<all.length;i++){var e=all[i];if(e.children.length>3)continue;var s=(e.textContent||'').trim().toLowerCase();if(s&&s.indexOf(t)>=0&&s.length<t.length+40&&vis(e))return e;}return null;};"
    + "var fire=function(e){try{['pointerdown','mousedown','pointerup','mouseup'].forEach(function(t){e.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,view:window}));});}catch(_){}try{e.click();}catch(_){}};"
    + 'var tick=function(){try{'
    + PLAY_MUTED
    + 'for(var i=0;i<STEPS.length;i++){var st=STEPS[i];if(done[st])continue;var el=null;'
    + "if(st.indexOf('text:')===0){el=byText(st.slice(5));}else{var l=document.querySelectorAll(st);for(var j=0;j<l.length;j++){if(vis(l[j])){el=l[j];break;}}}"
    + 'if(el){done[st]=1;fire(el);try{console.log("WMINJ click "+st+" @ "+location.href.slice(0,55))}catch(_){}return;}}}catch(_){}};'
    + 'var n=0,iv=setInterval(function(){n++;tick();if(n>75)clearInterval(iv);},650);'
    + "if(document.readyState!=='loading')tick();else document.addEventListener('DOMContentLoaded',tick);"
    + '}catch(_){}})();' + extra;
}

// v4.57: injeção com CICLO de opções pro playerflix (Fonte 6). Em todo frame: se houver
// `#optionList .option` (a lista Blogger / VIP Player / Premium / …), reporta os nomes por console
// (`WMOPT|n=…|names=a»b`) e clica a K-ésima opção (K = __OPT_K__, o nativo troca a cada tentativa).
// Sem lista de opções, cai no clicador genérico (gate/play). O ResolverPlugin lê o console,
// cronometra cada opção e recarrega com o próximo K se falhar; só cai no picker manual quando TODAS falham.
// v4.62 (provado por CDP no emulador 15/09): o playerflix ESCONDE (`display:none`) as opções de outros
// idiomas — filtrar por visibilidade fazia o ciclo enxergar 1 de 3 opções (Black Torch: só "Blogger pt-br",
// nunca chegava no "Blogger en-us" nem no "Premium"). Agora enumera TODAS as `.option` (o `onclick=player(this)`
// funciona mesmo escondida) e desempata nomes repetidos com o `data-audio`. Opção cujo `data-embed` é
// `superflixapi.` = Cloudflare Turnstile (server-only, não extraível no WebView oculto) → avisa
// `WMOPT|skip` e o nativo pula na hora em vez de queimar 30 s nela.
// v4.63 (pedido dele 15/09 23:40, "não é pra extrair a legendada, só a dublada"): a 1ª opção do DOM é a
// LEGENDADA (`data-audio="en-us"`) e passou a abrir primeiro. Só entram no ciclo as opções DUBLADAS
// (`data-audio` começando com `pt`) ou sem `data-audio`; as demais são contadas em `WMOPT|filtered`
// (→ `RESOLVER_OPTION_FILTER` na aba Bugs). Título só legendado = sem opção = cai em "troque de fonte".
// v4.64 (pedido dele 16/09 00:0x, "por que apareceram 2 opções se só tinha 1"): a Fonte 1 (embedplay.one) entra no MESMO
// ciclo — a lista vem dos `.player_select_item` do grupo do áudio "Dublado" (`.players_select_items[data-target]`),
// nome curto = o que está entre parênteses ("Opção 1 (ABYS)" → ABYS). Acaba a lista fixa ABYS/Byse do nativo:
// título com só "Opção 1 (ABYS)" mostra 1 opção; UPNS/BYSE só aparecem quando existem. O pump do ABYS continua
// concatenado (roda só no frame abysscdn) e o Byse continua pelo clicador genérico (`.captcha-gate__play`).
// 25/09/2026 (Fonte 1 — BYSE e UPNS): o frame do player avisa o nativo pelo console com o K da opção:
// `WMOPT|progress|k=K|stage=player|play|host=H` (player apareceu / gate ou play tocado, em qual frame → o nativo dá mais tempo à opção;
// a Byse leva ~20 s no PC pra soltar o vídeo e o app desistia aos 30 s, antes do gate carregar no emulador) e
// `WMOPT|dead|k=K|reason=not-found` (a UPNS disse que o vídeo foi apagado → o nativo pula na hora).
export function buildOptionCycleScript(steps: string[] = CLICK_STEPS): string {
  const list = JSON.stringify(steps);
  return '(function(){try{if(/cloudflare\\.com$/i.test(location.hostname)||window.__wmInj)return;window.__wmInj=1;var K=__OPT_K__;window.__wmOptK=K;var STEPS=' + list + ';var done={};var reported=false;'
    // 21/12/2026 (Fonte 2 — embedplay.site): o site adicionou um pré-roll VAST (window.AdOverlay + #ad_vast_video)
    // que dispara vídeo de anúncio (servetraff.com) e segura a montagem do iframe real (setReady) até o anúncio acabar.
    // Neutraliza window.AdOverlay (tanto no document-start quanto se já existir) para montar o player real na hora,
    // mesmo se o domínio do VAST mudar no futuro.
    + "var _adSid=0,_adNoop={start:function(){return{showAd:false,session:++_adSid}},isCurrent:function(s){return s===_adSid},setReady:function(fn){if(typeof fn==='function')fn()},cancel:function(){_adSid++},abortCurrent:function(){}};"
    + "var _isAdOv=function(v){return !!(v&&typeof v.start==='function'&&typeof v.setReady==='function');};"
    + "try{var _adCur=window.AdOverlay;if(_isAdOv(_adCur)){try{_adCur.cancel&&_adCur.cancel()}catch(_){}_adCur=_adNoop;}"
    + "Object.defineProperty(window,'AdOverlay',{configurable:true,get:function(){return _adCur;},set:function(v){_adCur=_isAdOv(v)?_adNoop:v;}});}catch(_){if(_isAdOv(window.AdOverlay))window.AdOverlay=_adNoop;}"
    // 20/10/2026 (emulador): na página do FS/HD o console.log da página principal não chega ao app (some antes do
    // onConsoleMessage — testado com log manual), só o de iframes. Os recados WMOPT vão por um iframe em branco
    // criado na hora (mesma origem); se não der (ou na verificação Turnstile, onde iframe extra quebra postMessage), pelo console da própria página.
    + "var sayF=null;var say=function(m){try{if(!document.querySelector('input[name=\"cf_embed_challenge\"]')){if(!sayF||!sayF.contentWindow){sayF=document.createElement('iframe');sayF.style.display='none';sayF.setAttribute('aria-hidden','true');(document.body||document.documentElement).appendChild(sayF);}sayF.contentWindow.console.log(m);return}}catch(_){}try{console.log(m)}catch(_){}};"
    + 'var REP=' + JSON.stringify(STEPS_REPEAT) + ',PLAY=' + JSON.stringify(STEPS_PLAY) + ',DEAD=' + JSON.stringify(DEAD_TEXTS) + ',lastAt={};'
    + "var prog=function(s){try{say('WMOPT|progress|k='+K+'|stage='+s+'|host='+location.hostname)}catch(_){}};"
    // UPNS: pergunta direto à API se o vídeo existe (o play dela não sai com clique automático no celular — 25/09/2026,
    // prova no aparelho: tocou o botão e nada). 404 = apagado → a opção morre na hora em vez de gastar 30 s. Roda no
    // tick (não no document-start): no aparelho o #id do vídeo ainda não estava na URL quando o script começou.
    // 14/12/2026: UPNS migrou de /api/v1/video para /api/public/resolve?file1=<id>&host=<host> (a rota antiga passou a
    // dar 404 HTML "Cannot GET" pra tudo). Consulta a rota nova primeiro; só cai na antiga se a nova não existir (404 não-JSON).
    + "var upns=function(){if(done['__upns__']||!/upns/.test(location.hostname)||location.hash.length<2)return;done['__upns__']=1;var id=location.hash.slice(1).trim(),h=location.hostname,rh='';try{rh=new URL(document.referrer).hostname.replace(/^www\\./,'')}catch(_){}"
    + "var fin=function(st){try{say('WMOPT|probe|k='+K+'|status='+st)}catch(_){}if(st===404){try{say('WMOPT|dead|k='+K+'|reason=upns-404')}catch(_){}}};"
    + "var v1=function(){fetch('/api/v1/video?id='+encodeURIComponent(id)+'&w='+innerWidth+'&h='+innerHeight+'&r='+encodeURIComponent(rh)).then(function(r){fin(r.status)}).catch(function(e){try{say('WMOPT|probe|k='+K+'|erro='+String(e).slice(0,60))}catch(_){}});};"
    + "fetch('/api/public/resolve?file1='+encodeURIComponent(id)+'&host='+encodeURIComponent(h),{headers:{'X-Forwarded-Host':h}}).then(function(r){var ct=(r.headers&&r.headers.get&&r.headers.get('content-type'))||'';if(r.status===404&&ct.indexOf('json')<0)return v1();fin(r.status);}).catch(function(){v1()});};"
    // FsPlay do FS/HD (20/10/2026): o servidor manda pra <n>.xyz/bounce/<hash>, que responde 404 vazio (até no WebView) →
    // a opção morre na hora (o nativo pula pra próxima, ex. Abyss) em vez de gastar os 30 s dela. Só no frame que veio
    // do fshd.link; o status vem do PerformanceNavigationTiming (sem ele, página vazia = 404).
    + "var fsBounce=function(){if(done['__bounce__']||location.pathname.indexOf('/bounce/')!==0||!/fshd/.test(document.referrer||'')||document.readyState!=='complete')return;"
    + "var st=0;try{var nv=performance.getEntriesByType('navigation')[0];st=(nv&&nv.responseStatus)||0}catch(_){}var b=document.body;var vazio=!b||(!b.children.length&&!(b.textContent||'').trim());"
    + "if(st>=400||(!st&&vazio)){done['__bounce__']=1;try{say('WMOPT|dead|k='+K+'|reason=fsplay-404')}catch(_){}}};"
    + 'var vis=function(e){try{var r=e.getBoundingClientRect();return r.width>2&&r.height>2}catch(_){return false}};'
    + "var norm=function(t){var ls=(t||'').split(String.fromCharCode(10));for(var i=0;i<ls.length;i++){var L=ls[i].split('|').join(' ').split('»').join(' ').trim();if(L)return L.slice(0,40);}return '';};"
    + "var byText=function(t){t=t.toLowerCase();var all=document.querySelectorAll('button,a,div,span,li,label');for(var i=0;i<all.length;i++){var e=all[i];if(e.children.length>3)continue;var s=(e.textContent||'').trim().toLowerCase();if(s&&s.indexOf(t)>=0&&s.length<t.length+40&&vis(e))return e;}return null;};"
    + "var fire=function(e){try{['pointerdown','mousedown','pointerup','mouseup'].forEach(function(t){e.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,view:window}));});}catch(_){}try{e.click();}catch(_){}};"
    + "var names=function(os){var nm=[];for(var i=0;i<os.length;i++)nm.push(norm(os[i].textContent));"
    + "for(var i=0;i<os.length;i++){var c=0;for(var j=0;j<nm.length;j++){if(nm[j]===nm[i])c++;}"
    + "if(c>1){var a=os[i].getAttribute('data-audio');if(a)nm[i]=(nm[i]+' '+a).slice(0,40);}}return nm;};"
    // (A) playerflix (Fonte 1): formato antigo `#optionList .option` (fallback) + layout novo de 20/11/2026
    // (sem #optionList: a página lê /inc/Ajax.php e carrega a opção no #playerFrame). Só entram opções DUBLADAS (pt*).
    + "var pfOpts=null,pfOut=0,pfSet=0,pfPrio=['blogger','mp4','m3u8','embedplayer','watchplay','embedplay'];"
    + "var pfApply=function(){if(!pfOpts||!pfOpts.length)return;var ki=K-1;if(ki<0)ki=0;if(ki>=pfOpts.length)ki=pfOpts.length-1;"
    + "var op=pfOpts[ki],pf=document.getElementById('playerFrame');if(!pf)return;"
    + "if(op.embed.indexOf('superflixapi.')>=0){if(pf.src&&pf.src!=='about:blank')pf.src='about:blank';return;}"
    + "if(pfSet<4&&pf.src!==op.embed){pfSet++;if(op.embed.indexOf('vsembed.su')>=0||op.embed.indexOf('embedplayabyss')>=0)pf.removeAttribute('sandbox');else pf.setAttribute('sandbox','allow-scripts allow-same-origin');pf.src=op.embed;}};"
    + "if(String(location.hostname||'').toLowerCase().indexOf('playerflix')>=0){try{var _pfF=window.fetch;if(_pfF)window.fetch=function(){var r=_pfF.apply(this,arguments);try{var u=String(arguments[0]&&arguments[0].url||arguments[0]||'');"
    + "if(u.indexOf('Ajax.php')>=0)r.then(function(res){try{res.clone().text().then(function(txt){if(pfOpts!==null)return;try{var d=JSON.parse(txt);var raw=d&&d.data&&d.data.options;if(!Array.isArray(raw))return;"
    + "var seen={},all=[];for(var i=0;i<raw.length;i++){var o=raw[i]||{};var em=String(o.embed||'');if(!em||seen[em])continue;seen[em]=1;var id=String(o.id||'').toLowerCase();var pr=pfPrio.indexOf(id);"
    + "all.push({embed:em,lang:String(o.lang||'').toLowerCase(),label:norm(o.label)||'Opção',p:pr<0?999:pr,i:i});}"
    + "all.sort(function(a,b){return a.p-b.p||a.i-b.i;});var os=[],out=0;for(var j=0;j<all.length;j++){if(!all[j].lang||all[j].lang.indexOf('pt')===0)os.push(all[j]);else out++;}"
    + "pfOpts=os;pfOut=out;setTimeout(function(){tick();pfApply();},60);}catch(_){}}).catch(function(){})}catch(_){}}).catch(function(){})}catch(_){}return r}}catch(_){}}"
    + "var findPF=function(){var ol=document.querySelectorAll('#optionList .option');if(!ol.length)return null;var os=[],out=0;for(var oi=0;oi<ol.length;oi++){var au=(ol[oi].getAttribute('data-audio')||'').toLowerCase();if(!au||au.indexOf('pt')===0)os.push(ol[oi]);else out++;}return {os:os,out:out,kind:'pf'};};"
    // (B) embedplay.one / embedplay.vip (Fonte 2, v4.64): grupo .players_select_items[data-target] do audio "Dublado"
    // (.select_language); itens .player_select_item. Itens `data-vidsrc="1"` / "Legendado (EUA)" nunca entram no ciclo dublado (14/12/2026).
    + "var findEP=function(){var langs=document.querySelectorAll('.select_language'),all=document.querySelectorAll('.player_select_item');if(!langs.length&&!all.length)return null;"
    + "var dub=null;for(var li=0;li<langs.length;li++){if((langs[li].textContent||'').toLowerCase().indexOf('dublado')>=0)dub=langs[li];}var tg=dub?dub.getAttribute('data-target'):null;"
    + "var os=[],out=0;for(var ai=0;ai<all.length;ai++){var g=all[ai].closest?all[ai].closest('.players_select_items'):null;var gt=g?g.getAttribute('data-target'):null;var vidsrc=all[ai].getAttribute('data-vidsrc')==='1'||/\\blegendad/i.test(all[ai].textContent||'');if(!vidsrc&&(tg===null||gt===null||gt===tg))os.push(all[ai]);else out++;}"
    + "if(dub&&String(dub.className).indexOf('active')<0&&!done['__dub__']){done['__dub__']=1;fire(dub);}return {os:os,out:out,kind:'ep'};};"
    // (C) FS/HD (Fonte 5, 25/09/2026): áudio em .audio-selector (Legendado/Dublado) e servidores em .server-selector
    // (Abyss/Streamwish). Escolhe "Dublado" e cicla os servidores visíveis; sem Dublado = só legendado → filtrado.
    // 20/10/2026 (emulador): o clique único no "Dublado" saía com a página ainda carregando, antes de o filme.js ligar o
    // botão → nunca ficava ativo e o filme estourava os 90 s sem clicar servidor. Agora repete até ficar ativo
    // (FSDUB_TENTATIVAS, FSDUB_INTERVALO_MS entre toques). Página do FS/HD só com Legendado = "não tem" na hora.
    + "var isFS=function(){return /fshd/.test(location.hostname)||/^FSHD\\b/.test(document.title||'')};"
    + "var findFS=function(){var aud=document.querySelectorAll('.audio-selector'),srv=document.querySelectorAll('.server-selector');if(!aud.length&&!srv.length)return null;"
    + "var dub=null;for(var i=0;i<aud.length;i++){if((aud[i].textContent||'').toLowerCase().indexOf('dublado')>=0)dub=aud[i];}"
    + "if(!dub){if(!done['__fsleg__']&&aud.length&&isFS()&&document.readyState==='complete'){done['__fsleg__']=1;try{say('WMOPT|none|reason=f3-so-legendado|host='+location.hostname)}catch(_){}}return {os:[],out:srv.length||1,kind:'fs'};}"
    + "if(String(dub.className).indexOf('active')<0){var nd=done['__fsdub__']||0;if(nd<" + FSDUB_TENTATIVAS + "&&Date.now()-(lastAt['__fsdub__']||0)>=" + FSDUB_INTERVALO_MS + "){done['__fsdub__']=nd+1;lastAt['__fsdub__']=Date.now();fire(dub);}return {os:[],out:0,kind:'fs'};}"
    + "var os=[];for(var j=0;j<srv.length;j++){var g=srv[j].closest?srv[j].closest('.player-options-servers'):null;if(!g||String(g.className).indexOf('hidden')<0)os.push(srv[j]);}return {os:os,out:0,kind:'fs'};};"
    // (D) Pomfy (Fonte 4, 14/12/2026): modal "Escolha o servidor" com Servidor 1 (Byse) e Servidor 2 (Flyfile).
    // Só entram botões visíveis e disponíveis (sem disabled / "Em breve" / "Em processamento").
    + "var findPomfy=function(){var btns=document.querySelectorAll('button');var os=[],allS=0;for(var i=0;i<btns.length;i++){var b=btns[i];if(!vis(b))continue;var t=(b.textContent||'').trim();if(!/servidor\\s+\\d+/i.test(t)||!/dispon[ií]vel|em\\s+breve|em\\s+processamento/i.test(t))continue;allS++;if(!b.disabled&&!/em\\s+breve|em\\s+processamento/i.test(t))os.push(b);}return allS?{os:os,out:0,kind:'pomfy'}:null;};"
    + "var pomfyName=function(b){var m=/servidor\\s+\\d+/i.exec(b.textContent||'');return m?m[0]:norm(b.textContent);};"
    // nome curto da opcao da embedplay.one: "Opção 1 (ABYS)" → "ABYS"
    + "var epName=function(o){var n=o.querySelector('.player_select_name');var t=norm((n||o).textContent);var a=t.indexOf('('),b=t.indexOf(')');return (a>=0&&b>a)?t.slice(a+1,b).slice(0,40):t;};"
    + 'var tick=function(){try{upns();fsBounce();'
    + PLAY_MUTED
    + "if(!done['__pp__']&&document.querySelector(" + JSON.stringify(PLAYER_MARKERS) + ")){done['__pp__']=1;prog('player');}"
    // só em frame que já mostrou o player (o texto da UPNS entra no lugar dele); 1× por frame
    + "if(done['__pp__']&&!done['__dead__']&&document.body){var bt=document.body.innerText||document.body.textContent||'';for(var di=0;di<DEAD.length;di++){if(bt.indexOf(DEAD[di])>=0){done['__dead__']=1;try{say('WMOPT|dead|k='+K+'|reason=not-found')}catch(_){}break;}}}"
    // 22/11/2026: embedplayer2.xyz (VIP Player da Fonte 1) responde "Error / Video not found." sem player — pula na hora
    + "if(!done['__dead__']&&document.readyState==='complete'&&/embedplayer/i.test(location.hostname||'')&&document.body&&/video not found/i.test(document.body.innerText||document.body.textContent||'')){done['__dead__']=1;try{say('WMOPT|dead|k='+K+'|reason=not-found')}catch(_){}}"
    + "var f=findPF()||findEP()||findFS()||findPomfy();"
    + "if(!f&&pfOpts!==null){if(!pfOpts.length){if(pfOut&&!reported){reported=true;try{say('WMOPT|filtered|nao-dublado='+pfOut+'|restou=0')}catch(_){}}return;}"
    + "var pnm=[];for(var pi=0;pi<pfOpts.length;pi++)pnm.push(pfOpts[pi].label);"
    + "if(!reported){reported=true;try{say('WMOPT|n='+pfOpts.length+'|names='+pnm.join('»'));if(pfOut)say('WMOPT|filtered|nao-dublado='+pfOut+'|restou='+pfOpts.length)}catch(_){}}"
    + "var pki=K-1;if(pki<0)pki=0;if(pki>=pfOpts.length)pki=pfOpts.length-1;"
    + "if(!done['__opt__']){done['__opt__']=1;if(pfOpts[pki].embed.indexOf('superflixapi.')>=0){try{say('WMOPT|skip|k='+K+'|name='+pnm[pki]+'|reason=turnstile')}catch(_){}pfApply();return;}try{say('WMOPT|click|k='+K+'|name='+pnm[pki])}catch(_){}}"
    + "pfApply();return;}"
    + "var os=f?f.os:[],out=f?f.out:0;"
    // 17/10/2026 (pedido dele: "Deixa sempre pré selecionado a opção BYSE, se não tiver nas opções aí pode manter como
    // hoje"): na embedplay.one a BYSE vai pro topo da lista — K=1 passa a ser ela; as outras seguem na ordem de antes.
    + "if(f&&f.kind==='ep'&&os.length>1){for(var bi=1;bi<os.length;bi++){if(/byse/i.test(epName(os[bi]))){os=[os[bi]].concat(os.slice(0,bi),os.slice(bi+1));break;}}}"
    // embedplay.one esconde a lista atras de "Mostrar Opções" (.changeOptions) — revela uma vez
    + "if(f&&f.kind==='ep'){var co=document.querySelector('.changeOptions');if(co&&!done['__show__']&&vis(co)&&String(co.className).indexOf('hidden')<0){done['__show__']=1;fire(co);}}"
    + "if(f&&!os.length&&out&&!reported){reported=true;try{say('WMOPT|filtered|nao-dublado='+out+'|restou=0')}catch(_){}}"
    + "if(os.length){var nm=f.kind==='ep'?os.map(epName):(f.kind==='pomfy'?os.map(pomfyName):names(os));if(!reported){reported=true;try{say('WMOPT|n='+os.length+'|names='+nm.join('»'));if(out)say('WMOPT|filtered|nao-dublado='+out+'|restou='+os.length)}catch(_){}}"
    + "var ki=K-1;if(ki<0)ki=0;if(ki>=os.length)ki=os.length-1;"
    + "if(!done['__opt__']){done['__opt__']=1;var emb=os[ki].getAttribute('data-embed')||'';"
    + "if(emb.indexOf('superflixapi.')>=0){try{say('WMOPT|skip|k='+K+'|name='+nm[ki]+'|reason=turnstile')}catch(_){}return;}"
    + "try{say('WMOPT|click|k='+K+'|name='+nm[ki])}catch(_){}fire(os[ki]);}return;}"
    // 1 clique por tick; seletor do STEPS_REPEAT pode repetir (até N, 3 s entre toques, só se seguir visível)
    + 'for(var i=0;i<STEPS.length;i++){var st=STEPS[i];var dn=done[st]||0;if(dn>=(REP[st]||1)||(dn&&Date.now()-(lastAt[st]||0)<3000))continue;var el=null;'
    + "if(st.indexOf('text:')===0){el=byText(st.slice(5));}else{var l=document.querySelectorAll(st);for(var j=0;j<l.length;j++){if(vis(l[j])){el=l[j];break;}}}"
    + 'if(el){done[st]=dn+1;lastAt[st]=Date.now();fire(el);if(!dn&&PLAY.indexOf(st)>=0)prog(\'play\');return;}}}catch(_){}};'
    + 'var n=0,iv=setInterval(function(){n++;tick();if(n>140)clearInterval(iv);},650);'
    + "if(document.readyState!=='loading')tick();else document.addEventListener('DOMContentLoaded',tick);"
    + '}catch(_){}})();';
}

// Pump do ABYS (15/09/2026), roda SÓ no frame abysscdn.com (mesmo document-start dos cliques): lê as
// qualidades do JW (`getPlaylistItem().sources`), mede o tamanho de cada MP4 virtual (Range 0-0 → o
// Service Worker responde content-range …/total), avisa o ProxyServer (/abyss/ready) e fica no loop
// /abyss/next → fetch(Range) no SW → POST /abyss/push. O leitor (ExoPlayer) manda: o JS só busca o que
// o proxy pede. Logs `WMABYS …` no console (logcat I/chromium) são o diagnóstico do emulador.
// Laços do pump em paralelo (24/09/2026): o proxy marca cada pedaço como "em voo" e não repete. Com 1 laço só,
// o 1080p engasgava — cada busca de 2 MiB no SW do Abyss tinha que sair em < 5 s pra acompanhar ~3,3 Mbps.
// 26/09/2026: o motor lê 1 fluxo ABERTO (flow, abaixo); os laços ficam só de reserva (WebView sem stream, SW que
// não devolve 206 no pedido aberto ou 3 falhas seguidas do fluxo).
export const ABYSS_PUMPS = 3;
// TV (W4, 26/09/2026): box de 1 GB / Fire TV Stick — 2 laços (cada pedaço de 2 MiB em voo pesa no WebView do motor).
export function abyssPumps(): number { return isTv() ? 2 : ABYSS_PUMPS; }
// Qualidade atrasada (25/09/2026, pedido dele): a 1ª qualidade medida abre o filme depois desta folga — as que
// terminarem até lá entram juntas; as que chegarem depois vão por /abyss/add (menu do player + troca sozinha pra
// maior, decisão dele "1"). Antes esperava as 3: no Pecadores a 360p ficou pronta, a 720p/1080p (sem erro, só
// lentas) seguraram o `ready` e o app desistiu da ABYS.
export const ABYSS_LATE_MS = 10000;
// Pedaço que o SW não entregou em 20 s é abortado e SOLTO no proxy (`&rel=q:off` no próximo /abyss/next) pra outro
// laço buscar na hora (25/09/2026). Antes: busca pendurada prendia o laço pra sempre (3 presos = motor morto) e
// pedaço com erro ficava "em voo" 45 s enquanto o leitor (a TV) desistia aos 30 s.
export const ABYSS_PIECE_TIMEOUT_MS = 20000;
export function buildAbyssScript(sid: string, port = PROXY_PORT): string {
  return `(function(){try{
if(!/(^|\\.)(abysscdn|abyssplayer)\\.com$/.test(location.hostname)||window.__wmAbys)return;window.__wmAbys=1;
var SID=${JSON.stringify(sid)},BASE='http://127.0.0.1:${port}/',lastKA=0,PUMPS=${abyssPumps()},LATE=${ABYSS_LATE_MS},PT=${ABYSS_PIECE_TIMEOUT_MS},TV=${isTv() ? 1 : 0},av1s=0;
var log=function(m){try{console.log('WMABYS '+m)}catch(_){}};
fetch(BASE+'abyss/progress?sid='+SID+'&stage=frame').then(function(r){log('frame '+location.hostname+' progress '+r.status)}).catch(function(e){log('progress-err '+e)});
var srcs=null,tries=0;
function getPlayer(){try{if(typeof abyssplayer==='function'){var a=abyssplayer();if(a)return a}}catch(_){}try{if(typeof jwplayer==='function'){var j=jwplayer();if(j)return j}}catch(_){}return null}
function readSources(){try{var p=getPlayer();if(!p)return null;var it=p.getPlaylistItem&&p.getPlaylistItem();if(!it)return null;
var list=(it.fast&&Array.isArray(it.fast.mp4)&&it.fast.mp4.length)?it.fast.mp4:(Array.isArray(it.sources)?it.sources:[]);var out=[];
for(var i=0;i<list.length;i++){var s=list[i]||{},f=String(s.file||s.src||'');if(!/^https?:/.test(f))continue;var q=+s.height||0;if(!q){var m=/(\\d{3,4})p/.exec(String(s.label||''))||/\\/(\\d{3,4})p\\//.exec(f);if(m)q=+m[1]}if(q)out.push({q:q,u:f});}
return out.length?out:null}catch(e){return null}}
/* Mede o MP4 virtual: Range de 1 KiB (NUNCA 'bytes=0-0' — o SW do Abyss trata fim 0 como aberto e devolve o
   arquivo inteiro, 1,4 GB; provado no emulador 15/09), lê SÓ o 1º pedaço do corpo e cancela o stream. */
function cancelBody(r){try{r.body&&r.body.cancel()}catch(_){}}
/* Motor pronto (26/09/2026): os pedaços saem pelo SW com o vídeo do JW PARADO. Pausa o <video> que estiver tocando a
   cada volta do pump — o player do Abyss (ou o play da busca) não deixa o 360p escondido tocar o filme inteiro. */
function hush(){document.querySelectorAll('video').forEach(function(v){try{if(!v.paused)v.pause()}catch(_){}})}
function firstChunk(r){var rd=r.body&&r.body.getReader?r.body.getReader():null;if(!rd)return r.arrayBuffer().then(function(b){return new Uint8Array(b)});return rd.read().then(function(c){try{rd.cancel()}catch(_){}return c.value||new Uint8Array(0)})}
/* 01/11/2026: AV1 no começo do MP4 (caixa ftyp/stsd com 'av01' e sem 'avc1'/'hvc1'/'hev1'). A Fire TV não decodifica
   AV1: tocava só o som e caía pra 360p depois (VIDEO_SEM_IMAGEM). Na TV essa qualidade nem entra na lista. */
function isAv1(b){var t='';for(var i=0;i<b.length&&i<4096;i++)t+=String.fromCharCode(b[i]);return t.indexOf('av01')>=0&&!/avc1|hvc1|hev1/.test(t)}
function meta(s){return fetch(s.u,{headers:{Range:'bytes=0-1023'}}).then(function(r){var cr=r.headers.get('content-range')||'';var m=/\\/(\\d+)\\s*$/.exec(cr);s.total=m?+m[1]:(r.status==200?+(r.headers.get('content-length')||0):0);s.type=r.type;s.status=r.status;return firstChunk(r)}).then(function(b){var n=b.byteLength;s.av1=isAv1(b);s.ok=s.total>0&&n>0&&!(TV&&s.av1);log('meta q='+s.q+' status='+s.status+' total='+s.total+' type='+s.type+' first='+n+(s.av1?' av1':'')+' ok='+s.ok);return s.ok}).catch(function(e){log('meta-err q='+s.q+' '+e);return false})}
function pump(rel){hush();fetch(BASE+'abyss/next?sid='+SID+(rel?'&rel='+rel:'')).then(function(r){return r.json()}).then(function(n){
if(n&&n.gone){log('gone');return}
if(!n||n.off==null){var now=Date.now();if(now-lastKA>20000){lastKA=now;fetch(srcs[0].u,{headers:{Range:'bytes=0-1023'}}).then(cancelBody).catch(function(){})}return pump()}
var s=null;for(var i=0;i<srcs.length;i++)if(srcs[i].q==n.q)s=srcs[i];
var solta=function(why,ms){log('pump solta q='+n.q+' off='+n.off+' '+why);setTimeout(function(){pump(n.q+':'+n.off)},ms)};
if(!s)return solta('sem fonte',500);
var t0=performance.now(),ac=typeof AbortController=='function'?new AbortController():null,to=ac?setTimeout(function(){ac.abort()},PT):0;
return fetch(s.u,{headers:{Range:'bytes='+n.off+'-'+(n.off+n.len-1)},signal:ac?ac.signal:void 0}).then(function(r){return r.arrayBuffer()}).then(function(buf){clearTimeout(to);
if(buf.byteLength>n.len)buf=buf.slice(0,n.len);   /* o SW pode devolver mais do que o pedido: corta no tamanho pedido */
if(!buf.byteLength)return solta('vazio',1000);
var t1=performance.now();return fetch(BASE+'abyss/push?sid='+SID+'&q='+n.q+'&off='+n.off,{method:'POST',body:buf}).then(function(r){if(!r.ok)log('push '+r.status);var t2=performance.now();if(n.off%(16*1048576)<n.len)log('pump q='+n.q+' off='+n.off+' '+buf.byteLength+'B sw='+Math.round(t1-t0)+'ms push='+Math.round(t2-t1)+'ms');return pump()},function(e){solta('push '+e,1000)})},
function(e){clearTimeout(to);solta(ac&&ac.signal.aborted?'demorou '+PT+'ms':'erro '+e,300)})
}).catch(function(e){log('pump-err '+e);setTimeout(pump,1000)})}
/* Fluxo único (26/09/2026): o SW do Abyss baixa a CDN em pedaços de 5 MiB e foi feito pro <video> (1 pedido ABERTO
   lido aos poucos). Cada pedido FECHADO de 2 MiB recomeça o download do pedaço de 5 MiB que ele toca: os laços acima
   gastavam 2,45× a internet do vídeo; 1 pedido aberto (bytes=N-) lido em stream = 1,00× (medido no emulador). O fluxo
   lê 2 MiB por vez e manda pro proxy como antes; o /abyss/next diz se segue (mesmo offset), espera (janela cheia: para
   de ler e o SW para de baixar) ou reabre (seek, troca de qualidade, fluxo que o SW fechou depois de ~30 s parado). */
var FLOW=typeof ReadableStream=='function'&&typeof AbortController=='function',fl=null,flErr=0;
function flowStop(){var f=fl;fl=null;if(!f)return;try{f.ac.abort()}catch(_){}try{f.rd.cancel()}catch(_){}}
function flowOpen(s,off){var ac=new AbortController(),to=setTimeout(function(){ac.abort()},PT);
return fetch(s.u,{headers:{Range:'bytes='+off+'-'},signal:ac.signal}).then(function(r){clearTimeout(to);var cr=r.headers.get('content-range')||'';
if(r.status!=206||!r.body||!r.body.getReader||cr.indexOf('bytes '+off+'-')!==0){try{ac.abort()}catch(_){}var e=new Error('sem fluxo status='+r.status+' cr='+cr);e.fatal=1;throw e}
return fl={q:s.q,pos:off,rd:r.body.getReader(),ac:ac,left:null,done:false}},function(e){clearTimeout(to);throw ac.signal.aborted?new Error('demorou '+PT+'ms'):e})}
/* Lê len bytes do fluxo (ou até o SW fechar); PT sem dado nenhum = travou. Sobra do último pedaço lido fica pro próximo. */
function flowRead(f,len){var buf=new Uint8Array(len),n=0,to=0,fim=false;return new Promise(function(ok,no){
var sai=function(fn,v){if(fim)return;fim=true;clearTimeout(to);fn(v)};
var puxa=function(){if(fim)return;if(f.left){var k=Math.min(f.left.length,len-n);buf.set(f.left.subarray(0,k),n);n+=k;f.left=k<f.left.length?f.left.subarray(k):null}
if(n>=len)return sai(ok,buf);clearTimeout(to);to=setTimeout(function(){sai(no,new Error('demorou '+PT+'ms'))},PT);
f.rd.read().then(function(c){if(c.done){f.done=true;return sai(ok,buf.slice(0,n))}f.left=c.value;puxa()},function(e){sai(no,e)})};puxa()})}
function flow(rel){hush();fetch(BASE+'abyss/next?sid='+SID+(rel?'&rel='+rel:'')).then(function(r){return r.json()}).then(function(n){
if(n&&n.gone){flowStop();log('gone');return}
if(!n||n.off==null){var now=Date.now();if(now-lastKA>20000){lastKA=now;fetch(srcs[0].u,{headers:{Range:'bytes=0-1023'}}).then(cancelBody).catch(function(){})}return flow()}
var s=null;for(var i=0;i<srcs.length;i++)if(srcs[i].q==n.q)s=srcs[i];
if(!s){log('flow sem fonte q='+n.q);return setTimeout(function(){flow(n.q+':'+n.off)},500)}
var t0=performance.now(),segue=!!fl&&fl.q==n.q&&fl.pos==n.off&&!fl.done;
if(!segue)flowStop();
return (segue?Promise.resolve(fl):flowOpen(s,n.off)).then(function(f){if(!segue)log('flow abre q='+n.q+' off='+n.off);
return flowRead(f,n.len).then(function(buf){
if(!buf.byteLength){flowStop();return flow(n.q+':'+n.off)}   /* o SW fechou sem dado: solta o pedaço e reabre */
f.pos=n.off+buf.byteLength;if(f.done&&fl===f)flowStop();
var t1=performance.now();return fetch(BASE+'abyss/push?sid='+SID+'&q='+n.q+'&off='+n.off,{method:'POST',body:buf}).then(function(r){if(!r.ok)log('push '+r.status);flErr=0;
if(n.off%(16*1048576)<n.len)log('flow q='+n.q+' off='+n.off+' '+buf.byteLength+'B leu='+Math.round(t1-t0)+'ms push='+Math.round(performance.now()-t1)+'ms');return flow()},
function(e){flowStop();log('flow push '+e);setTimeout(function(){flow(n.q+':'+n.off)},1000)})})
}).catch(function(e){flowStop();flErr++;log('flow solta q='+n.q+' off='+n.off+' '+e+' falhas='+flErr);
if(e&&e.fatal||flErr>=3){FLOW=false;log('flow → pedaços');pump(n.q+':'+n.off);for(var w=1;w<PUMPS;w++)pump();return}
setTimeout(function(){flow(n.q+':'+n.off)},300)})
}).catch(function(e){log('flow-err '+e);setTimeout(flow,1000)})}
var iv=setInterval(function(){tries++;var s=readSources();if(!s){if(tries>90){clearInterval(iv);log('sem sources')}return}
clearInterval(iv);log('sources '+s.map(function(x){return x.q}).join(','));
fetch(BASE+'abyss/progress?sid='+SID+'&stage=sources').catch(function(){});
var okq=[],sent=false,pend=s.length,lt=null;srcs=[];
var lst=function(l){return encodeURIComponent(JSON.stringify(l.map(function(x){return{q:x.q,total:x.total}})))};
var send=function(){if(sent)return;sent=true;if(lt)clearTimeout(lt);if(!okq.length){log('sem meta'+(av1s?' (só AV1 na TV)':''));
/* Só AV1 na TV: a opção morre na hora (o nativo pula pra próxima) em vez de esperar o prazo do ABYS. */
if(TV&&av1s){try{console.log('WMOPT|dead|k=__OPT_K__|reason=av1-tv')}catch(_){}}return}
for(var i=0;i<okq.length;i++)srcs.push(okq[i]);window.__wmNoPlay=1;try{var p=getPlayer();p&&p.pause&&p.pause()}catch(_){}hush();
fetch(BASE+'abyss/ready?sid='+SID+'&list='+lst(okq)).then(function(r){log('ready '+r.status+' q='+okq.map(function(x){return x.q}).join(',')+(FLOW?' fluxo':' pedaços'));if(FLOW)flow();else for(var w=0;w<PUMPS;w++)pump()}).catch(function(e){log('ready-err '+e)})};
s.forEach(function(x){meta(x).then(function(ok){pend--;if(TV&&x.av1)av1s++;
if(ok){if(!sent){okq.push(x);if(okq.length===1)lt=setTimeout(send,LATE)}
else{srcs.push(x);fetch(BASE+'abyss/add?sid='+SID+'&list='+lst([x])).then(function(r){log('add q='+x.q+' '+r.status)}).catch(function(e){log('add-err '+e)})}}
if(!pend&&!sent)send()})})},700);
}catch(e){try{console.log('WMABYS err '+e)}catch(_){}}})();`;
}

// v4.58: leitor do Blogger/YouTube — captura o link direto da CONFIG do player, sem depender do
// vídeo "tocar" no WebView oculto. Roda em todo frame (guardado por __wmBlog).
// v4.62 (causa raiz achada por CDP no emulador 15/09): no frame `blogger.com` NÃO existem
// `VIDEO_CONFIG`/`ytInitialPlayerResponse` (a página nova, boq-blogger.BloggerVideoPlayerUi, é um
// `c-wiz` que só mostra a thumbnail); quem tem as URLs é o **XHR `/_/BloggerVideoPlayerUi/data/batchexecute`**
// (resposta com googlevideo itag 18 E 22) e o player do YouTube só é montado DEPOIS de um clique no
// `<main jsaction="click:…">`. Por isso o resolvedor oculto dava `v=0` sem nenhum `WMBLOG`. Agora:
//  1. hook em XHR/fetch → varre a resposta atrás de `googlevideo.com/videoplayback` (não espera tocar);
//  2. clica o player do Blogger → o iframe do YouTube carrega e o leitor de config também funciona;
//  3. mantém o leitor `VIDEO_CONFIG`/`ytInitialPlayerResponse`/`currentSrc` (frame do YouTube).
// Emite `WMBLOG|q=<qualidade>|url=<u>` (maior qualidade primeiro); `WMBLOG|url=` continua aceito = 360p.
export function buildBloggerScript(): string {
  return '(function(){try{if(/cloudflare\\.com$/i.test(location.hostname)||window.__wmBlog)return;window.__wmBlog=1;'
    + "var log=function(m){try{console.log('WMBLOG|'+m)}catch(_){}};var done=false;var sent={};"
    // fim do link = aspa, barra, espaço, ', <, >, ], } ou quebra de linha. A VÍRGULA não: o link real do Google tem vírgula
    // dentro (`met=…,`, `rms=au,au`, `sparams=expire,ei,…`) e cortar nela tirava o `sig`/`lsig` → 403 (08/11/2026).
    + "var B=String.fromCharCode(92);var STOP=String.fromCharCode(34,92,32,39,60,62,93,125,10,13,9);"
    + "var QMAP={18:'360p',22:'720p',37:'1080p',59:'480p',43:'360p'};"
    // a chave leva a qualidade: no link real o `itag` fica depois do 150º caractere e o 360p virava "repetido" do 720p
    + "var emit=function(u,q){if(!u||u.indexOf('http')!==0)return false;var k=(q||'')+'|'+u.slice(0,150);if(sent[k])return false;sent[k]=1;log('q='+(q||'360p')+'|url='+u);return true;};"
    // lista {u,q} -> emite da MAIOR qualidade pra menor (o auto-abrir do app pega o 1o link)
    + "var flush=function(list){if(!list.length)return false;list.sort(function(a,b){return parseInt(b.q,10)-parseInt(a.q,10)});var any=false;"
    + "for(var i=0;i<list.length;i++){if(emit(list[i].u,list[i].q))any=true;}if(any)done=true;return any;};"
    // 07/11/2026: o batchexecute passou a mandar o miolo escapado DUAS vezes (`\\u0026`): junta as barras repetidas
    // antes de desfazer o escape, senão o link é cortado no `\` antes do `itag` e só sobra o 360p do player escondido.
    + "var unesc=function(t){var p;do{p=t;t=t.split(B+B).join(B);}while(t!==p);"
    + "return t.split(B+'u0026').join('&').split(B+'u003d').join('=').split(B+'/').join('/');};"
    + "var itagOf=function(u){var i=u.indexOf('itag=');if(i<0)return 0;var n=parseInt(u.slice(i+5),10);return isNaN(n)?0:n;};"
    // (1) hook de XHR/fetch: a pagina nova do Blogger busca as URLs num POST /BloggerVideoPlayerUi/data/batchexecute
    + "var scan=function(txt){try{if(!txt||typeof txt!=='string'||txt.indexOf('googlevideo')<0)return;var t=unesc(txt);var list=[],i=0;"
    + "while((i=t.indexOf('https://',i))>=0){var j=i;while(j<t.length&&STOP.indexOf(t.charAt(j))<0)j++;var u=t.slice(i,j);i=j+1;"
    + "if(u.indexOf('googlevideo.com/videoplayback')<0)continue;if(u.indexOf('source=youtube')>=0)continue;var it=itagOf(u);if(!QMAP[it])continue;"
    + "list.push({u:u,q:QMAP[it]});}flush(list);}catch(_){}};"
    + "var body=function(x){var t=null;try{t=x.responseText}catch(_){}if(!t){try{var r=x.response;if(typeof r==='string')t=r;}catch(_){}}return t;};"
    + "try{var XO=XMLHttpRequest.prototype.open,XS=XMLHttpRequest.prototype.send;"
    + "XMLHttpRequest.prototype.open=function(){try{this.__wmU=arguments[1]}catch(_){}return XO.apply(this,arguments)};"
    + "XMLHttpRequest.prototype.send=function(){var x=this;try{var grab=function(){try{if(x.readyState===4)scan(body(x))}catch(_){}};"
    + "x.addEventListener('load',grab);x.addEventListener('readystatechange',grab);}catch(_){}return XS.apply(this,arguments)};}catch(_){}"
    + "try{var OF=window.fetch;if(OF)window.fetch=function(){var r=OF.apply(this,arguments);try{r.then(function(res){try{res.clone().text().then(scan).catch(function(){})}catch(_){}}).catch(function(){})}catch(_){}return r};}catch(_){}"
    // (2) o player do Blogger so monta o iframe do YouTube DEPOIS de um clique no <main jsaction=...>
    + "var fire=function(e){try{['pointerdown','mousedown','pointerup','mouseup'].forEach(function(t){e.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,view:window}));});}catch(_){}try{e.click();}catch(_){}};"
    // (0) 07/11/2026: a página do Blogger passou a trazer os links DENTRO dela (atributo data-p do <c-wiz>), sem XHR de
    // batchexecute → lê ANTES de clicar; achou, não clica (o clique monta o player, que toca e devolve só o 360p).
    + "var inline=function(){if(done)return;try{var els=document.querySelectorAll('[data-p]');for(var i=0;i<els.length;i++){scan(els[i].getAttribute('data-p')||'');}"
    + "if(!done&&location.hostname.indexOf('blogger.com')>=0&&document.documentElement){scan((document.documentElement.innerHTML||'').split('&quot;').join(String.fromCharCode(34)).split('&amp;').join('&'));}}catch(_){}};"
    + "var clicks=0;var wake=function(){try{if(done||location.hostname.indexOf('blogger.com')<0)return;"
    + "if(document.querySelector('iframe[src*=\"youtube\"]'))return;if(clicks>=6)return;clicks++;"
    + "var m=document.querySelector('main[jsaction],[jsname=kpuEBe],.iLXc1d')||document.body;if(m)fire(m);}catch(_){}};"
    // (3) leitor da config do player (frame do YouTube / Blogger antigo): TODAS as qualidades com URL direta
    + 'var pick=function(){if(done)return;try{var list=[];'
    + 'var vc=window.VIDEO_CONFIG;'
    + "if(vc&&vc.streams){for(var i=0;i<vc.streams.length;i++){var st=vc.streams[i];if(st&&st.play_url)list.push({u:st.play_url,q:QMAP[st.format_id]||'360p'});}}"
    + 'var pr=window.ytInitialPlayerResponse;var f=pr&&pr.streamingData&&pr.streamingData.formats;'
    + "if(f){for(var j=0;j<f.length;j++){if(f[j]&&f[j].url)list.push({u:f[j].url,q:QMAP[f[j].itag]||(f[j].qualityLabel||'360p')});}}"
    + "if(!list.length){var v=document.querySelector('video');var sc=v&&(v.currentSrc||v.src);if(sc&&sc.indexOf('googlevideo')>=0)list.push({u:sc,q:QMAP[itagOf(sc)]||'360p'});}"
    + 'flush(list);'
    + '}catch(_){}};'
    + 'var n=0,iv=setInterval(function(){n++;inline();wake();pick();if(n>60)clearInterval(iv);},700);inline();wake();pick();'
    + '}catch(_){}})();';
}

// 01/11/2026 (W3 das quedas na Fire TV): o leitor do Blogger põe um gancho em fetch/XHR que lê TODA resposta como texto,
// em todo frame (anúncio inclusive), durante a busca inteira. Em 45 dias de `RESOLVER_BLOGGER` só a Fonte 1
// (myembed.biz → playerflix) entregou link do Blogger → na TV ele vai só nela; no celular, como antes.
export const BLOGGER_PROVIDERS = ['embedmovies'];
export function bloggerNaBusca(providerId?: string, tv: boolean = isTv()): boolean {
  return !tv || (!!providerId && BLOGGER_PROVIDERS.includes(providerId));
}

// "Esta fonte não tem o título" em 1–2 s (estudo do Nuvio, item 1, 20/10/2026). Antes o resolvedor esperava o prazo
// inteiro (45 s, ou 90 s na Pomfy e no ABYS) numa página que já tinha dito que não tem. Roda em todo frame junto dos
// cliques e avisa o nativo pelo console (`WMOPT|none|reason=…`), que encerra a busca na hora. Sinais testados em
// 19/10/2026 com Ultimato, Link Click T1E1, Breaking Bad T1E1 e o episódio inexistente T9E99:
//  - Fonte 1 (myembed.biz → iframe playerflix.ink): a página pede a lista ao /inc/Ajax.php; sem nenhuma opção dublada
//    que o ciclo abra (lang pt, fora a Premium do superflixapi, atrás do Turnstile) = não tem;
//  - Fonte 2 (embedplayapi.top): bloco `.movie-not-found` ("Filme ou episódio não encontrado", título "movie not found");
//  - Fonte 3 (fshd.link): título "FSHD — 404"; episódio inexistente cai na página da série sem episódio marcado;
//  - Fonte 4 (api.pomfy.stream): `const available=false` (o botão vira "Em breve").
// As Fontes 5 e 6 ficam atrás da verificação da Cloudflare antes de qualquer coisa: não entram aqui.
export function buildSemTituloScript(): string {
  return '(function(){try{if(/cloudflare\\.com$/i.test(location.hostname)||window.__wmSem)return;window.__wmSem=1;var H=String(location.hostname||\'\').toLowerCase(),said=false;'
    + "var none=function(r){if(said)return;said=true;try{console.log('WMOPT|none|reason='+r+'|host='+H)}catch(_){}};"
    // Só a 1ª resposta da lista vale; formato que não for o conhecido não decide nada (fica pro prazo, como antes).
    + "var lido=false,lista=function(txt){if(lido)return;lido=true;try{var d=JSON.parse(txt);if(d&&d.status===false){none('f1-vazio');return}var os=d&&d.data&&d.data.options;if(!Array.isArray(os))return;"
    + "for(var i=0;i<os.length;i++){var o=os[i]||{};if(String(o.lang||'').toLowerCase().indexOf('pt')===0&&String(o.embed||'').indexOf('superflixapi.')<0)return}none(os.length?'f1-sem-dublado':'f1-sem-opcao')}catch(_){}};"
    + "if(H.indexOf('playerflix')>=0){try{var OF=window.fetch;if(OF)window.fetch=function(){var r=OF.apply(this,arguments);try{var u=String(arguments[0]&&arguments[0].url||arguments[0]||'');"
    + "if(u.indexOf('Ajax.php')>=0)r.then(function(res){try{res.clone().text().then(lista).catch(function(){})}catch(_){}}).catch(function(){})}catch(_){}return r}}catch(_){}}"
    + "var pagina=function(){if(said||!document.body)return;var t=String(document.title||'').trim();"
    + "if(H.indexOf('embedplayapi')>=0){if(document.querySelector('.movie-not-found')||/^assistir movie not found online$/i.test(t))none('f2-nao-encontrado');return}"
    + "if(H.indexOf('fshd')>=0){if(/^fshd\\s*\\S\\s*404$/i.test(t))none('f3-404');else if(document.querySelector('.episodeOption')&&!document.querySelector('.episodeOption.active'))none('f3-sem-episodio');return}"
    + "if(H.indexOf('pomfy')>=0){var ss=document.scripts||[];for(var i=0;i<ss.length;i++){if(/\\bconst\\s+available\\s*=\\s*false\\b/.test(ss[i].text||'')){none('f4-indisponivel');return}}}"
    + "if(H.indexOf('megaembed')>=0){var mp=/\\/embed\\/(\\d+)(?:\\/(\\d+)\\/(\\d+))?/.exec(location.pathname||'');if(mp){var pedId=Number(mp[1]),pedTv=!!mp[2],ss=document.scripts||[],pgId=0,pgTp='',pgS=0,pgE=0;"
    + "var pararF7=function(r){window.__wmNoPlay=1;try{['CustomMegatubePlayer','CustomMegaplayPlayer','CustomClapprPlayer','CustomVidstackPlayer','Hls'].forEach(function(k){window[k]=null;});}catch(_){}try{window.stop&&window.stop();}catch(_){}none(r);};"
    + "for(var i=0;i<ss.length;i++){var tx=ss[i].text||'';"
    + "if(!pgId){var mi=/\\bids\\s*:\\s*\\{[^}]*[\"']tmdb[\"']\\s*:\\s*[\"']?(\\d+)[\"']?/i.exec(tx)||/\\btmdbId\\s*=\\s*[\"']?(\\d+)[\"']?/i.exec(tx);if(mi)pgId=Number(mi[1]);}"
    + "if(!pgTp){var mm=/\\bmediaType\\s*=\\s*[\"'](movie|tv|serie|series|filme)[\"']/i.exec(tx);if(mm){var mv=mm[1].toLowerCase();pgTp=(mv==='movie'||mv==='filme')?'movie':'tv';}}"
    + "if(!pgS){var ms=/\\bseason\\s*=\\s*(\\d+)\\b/i.exec(tx);if(ms)pgS=Number(ms[1]);}"
    + "if(!pgE){var me=/\\bepisode\\s*=\\s*(\\d+)\\b/i.exec(tx);if(me)pgE=Number(me[1]);}}"
    + "if(pgId&&pgId!==pedId){pararF7('f7-titulo-errado');return}"
    + "var mt=/\\bT(\\d+)E(\\d+)\\b/i.exec(t);if(!pgTp&&(mt||(pgS&&pgE)))pgTp='tv';"
    + "if(pgTp&&pgTp!==(pedTv?'tv':'movie')){pararF7('f7-tipo-errado');return}"
    + "var epS=pgS||(mt?Number(mt[1]):0),epE=pgE||(mt?Number(mt[2]):0);"
    + "if(pedTv&&epS&&epE&&(Number(mp[2])!==epS||Number(mp[3])!==epE)){pararF7('f7-ep-errado');return}}return}"
    + "if(H.indexOf('warezcdn')>=0||H.indexOf('superflix')>=0||H.indexOf('overflix')>=0){"
    + "var sBox=typeof sfDomEl==='function'?sfDomEl('serverList'):document.getElementById('serverList');"
    // 04/11/2026: a lista chega pelo POST /player/bootstrap DEPOIS da página completa → vazia e sem texto = carregando
    // (A Odisseia na Fonte 6 pulava pra Fonte 7). Só decide quando a PÁGINA escreve na lista: "Nenhum servidor nesta
    // opção." (não tem) ou "Não foi possível carregar os servidores…" (o bootstrap falhou).
    + "var msg=sBox&&!sBox.querySelector('a')?String(sBox.innerText||sBox.textContent||'').trim():'';"
    + "if(msg){none(/foi poss/i.test(msg)?'f56-erro-servidores':'f56-sem-servidor');return}"
    + "var bt=document.body.innerText||document.body.textContent||'';"
    + "if(/não encontrado|conteúdo indisponível/i.test(bt)){none('f56-nao-encontrado');return}"
    + "if(/ainda não foi lançado/i.test(bt)){none('f56-nao-lancado');return}}"
    + "};"
    + 'var n=0,iv=setInterval(function(){n++;pagina();if(said||n>15)clearInterval(iv)},650);'
    + "if(document.readyState!=='loading')pagina();else document.addEventListener('DOMContentLoaded',pagina);"
    + '}catch(_){}})();';
}

// Fontes que entram no pulo automático quando dizem "não tem" (Fontes 1 a 7 na ordem da tela).
export const AUTO_PULO = ['embedmovies', 'embedplayapi', 'fshd', 'pomfy', 'superflix', 'warezcdn', 'megaembed'];
/** Próxima fonte do pulo automático depois de `atual` (segue a ordem da tela e dá a volta: 4 → 7 → 1 → 2), pulando as
 *  que já disseram "não tem" nesta abertura e as que estão em pausa. Nenhuma sobrando = null. */
export function proximaFonte(ordem: string[], atual: string, descartadas: Set<string>, emPausa: (id: string) => boolean = () => false): string | null {
  const lista = ordem.filter(id => AUTO_PULO.includes(id));
  const i = lista.indexOf(atual);
  for (let d = 1; d <= lista.length; d++) {
    const id = lista[((i < 0 ? -1 : i) + d) % lista.length];
    if (id !== atual && !descartadas.has(id) && !emPausa(id)) return id;
  }
  return null;
}

export function isHopHost(host: string | null | undefined, hops: string[] = HOP_HOSTS): boolean {
  const h = (host || '').toLowerCase();
  return !!h && hops.some(x => h === x || h.endsWith('.' + x));
}

// Script rodado no frame PRINCIPAL do WebView oculto a cada tick: muta/dá play nos <video> e
// clica o 1º passo ainda não clicado nesta página (1 clique por tick; cada seletor 1×).
export function buildClickScript(steps: string[] = CLICK_STEPS): string {
  const list = JSON.stringify(steps);
  return '(function(){try{var W=window;W.__wmDone=W.__wmDone||{};'
    + 'var vis=function(e){var r=e.getBoundingClientRect();return r.width>0&&r.height>0;};'
    + "var byText=function(t){t=t.toLowerCase();var all=document.querySelectorAll('button,a,div,span,li,label');"
    + "for(var i=0;i<all.length;i++){var e=all[i];if(e.children.length>3)continue;var s=(e.textContent||'').trim().toLowerCase();"
    + 'if(s&&s.indexOf(t)>=0&&s.length<t.length+40&&vis(e))return e;}return null;};'
    + "var fire=function(e){try{['pointerdown','mousedown','pointerup','mouseup'].forEach(function(t){e.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,view:W}));});}catch(_){}try{e.click();}catch(_){}};"
    + PLAY_MUTED
    + 'var steps=' + list + ';for(var i=0;i<steps.length;i++){var st=steps[i];if(W.__wmDone[st])continue;var el=null;'
    + "if(st.indexOf('text:')===0){el=byText(st.slice(5));}else{var l=document.querySelectorAll(st);for(var j=0;j<l.length;j++){if(vis(l[j])){el=l[j];break;}}}"
    + "if(el){W.__wmDone[st]=true;fire(el);return 'clicked:'+st;}}return 'none';}catch(e){return 'err:'+e;}})();";
}

// ── toggle (aba Servidores) ────────────────────────────────────────────────────
const KEY_ON = 'watchmov_resolver';            // '0' = desligado; ausente/'1' = ligado (padrão)
const KEY_FAILS = 'watchmov_resolver_fails';   // { [providerId]: { n, ts, v } }
const EVT = 'watchmov:resolver';
// 15/09/2026: 3 timeouts seguidos → 2 h de pausa NA FONTE (era 2 → 24 h). A v4.52 estourou 2× em
// cada fonte na noite de 14/09 e a pausa de 24 h sobreviveu às atualizações 4.53/4.54 que corrigiram
// a causa → o resolvedor sumiu sem aviso ("parece desativado"). Falha só conta na MESMA versão.
export const COOLDOWN_FAILS = 3;
export const COOLDOWN_MS = 2 * 60 * 60 * 1000;
const APP_V = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';

export function resolverEnabled(): boolean {
  try { return localStorage.getItem(KEY_ON) !== '0'; } catch { return true; }
}
export function setResolverEnabled(on: boolean): void {
  try { localStorage.setItem(KEY_ON, on ? '1' : '0'); } catch { /* ignore */ }
  try { window.dispatchEvent(new CustomEvent(EVT)); } catch { /* ignore */ }
}
export function useResolverEnabled(): boolean {
  const [on, setOn] = useState(resolverEnabled);
  useEffect(() => {
    const fn = () => setOn(resolverEnabled());
    window.addEventListener(EVT, fn);
    return () => window.removeEventListener(EVT, fn);
  }, []);
  return on;
}

// ── pausa (cooldown) por fonte ─────────────────────────────────────────────────
type Fail = { n: number; ts: number; v?: string };
type Fails = Record<string, Fail>;
function readFails(): Fails { try { return JSON.parse(localStorage.getItem(KEY_FAILS) || '{}'); } catch { return {}; } }
function writeFails(f: Fails) { try { localStorage.setItem(KEY_FAILS, JSON.stringify(f)); } catch { /* ignore */ } }
// Falha de outra versão (ou sem versão = v4.52–4.54) NÃO vale: a atualização pode ter corrigido a causa.
const sameVersion = (f: Fail | undefined): f is Fail => !!f && (f.v ?? '') === APP_V;

export function resolverOnCooldown(providerId: string, now = Date.now()): boolean {
  const f = readFails()[providerId];
  return sameVersion(f) && f.n >= COOLDOWN_FAILS && now - f.ts < COOLDOWN_MS;
}
/** Quando a pausa da fonte termina (ms epoch); 0 = não está em pausa. */
export function resolverCooldownUntil(providerId: string, now = Date.now()): number {
  const f = readFails()[providerId];
  return resolverOnCooldown(providerId, now) && f ? f.ts + COOLDOWN_MS : 0;
}
export function noteResolverResult(providerId: string, ok: boolean, now = Date.now()): void {
  const all = readFails();
  if (ok) { delete all[providerId]; writeFails(all); return; }
  const cur = all[providerId];
  const n = sameVersion(cur) && now - cur.ts < COOLDOWN_MS ? cur.n + 1 : 1;   // falha velha ou de outra versão recomeça
  all[providerId] = { n, ts: now, v: APP_V };
  writeFails(all);
}
/** "Tentar agora": esquece as falhas da fonte (a pausa cai na hora). */
export function clearResolverCooldown(providerId: string): void {
  const all = readFails(); delete all[providerId]; writeFails(all);
}

// Por que o resolvedor NÃO vai rodar nesta abertura — pra mostrar na tela e gravar na aba Bugs.
// Antes ele calava e o servidor abria como se o recurso não existisse.
// 'sem-titulo' (20/10/2026) = as fontes do pulo automático disseram que não têm o título nesta abertura.
export type ResolverSkip = 'off' | 'cache' | 'server-mode' | 'cooldown' | 'tried' | 'unavailable' | 'sem-titulo' | null;
// serverChosen = ele escolheu o SERVIDOR agora (▣ Servidor do reprodutor, picker): não roda, mas é 'server-mode'
// mesmo se o reprodutor tinha aberto do cache — o chip mostra o "Ligar" (26/09/2026: sumia até reabrir o título).
export function resolverSkipReason(o: { enabled: boolean; cacheOpen: boolean; armed: boolean; cooldown: boolean; tried: boolean; serverChosen?: boolean }): ResolverSkip {
  if (!o.enabled) return 'off';
  if (o.serverChosen) return 'server-mode';
  if (o.cacheOpen) return 'cache';
  if (!o.armed) return 'server-mode';
  if (o.cooldown) return 'cooldown';
  if (o.tried) return 'tried';
  return null;
}

// ── plugin ─────────────────────────────────────────────────────────────────────
// key = título/ep (`tmdbId:type:season:ep`): com a TV já tocando ele pelo motor, o nativo devolve o link dela sem buscar.
export async function startResolver(o: { url: string; referer?: string; providerId?: string; startOpt?: number; budgetMs?: number; key?: string }): Promise<void> {
  if (!temCaptura()) return;
  // No PC não há o ProxyServer do APK: sem o motor do ABYS (a opção ABYS vira uma opção comum do ciclo; a BYSE vem antes).
  const abys = usesAbys(o.providerId) && !isDesktop();
  const sid = abys ? Math.random().toString(36).slice(2, 10) + Date.now().toString(36) : '';
  await Resolver.start({
    url: o.url, referer: o.referer, hopHosts: HOP_HOSTS, clickScript: buildClickScript(),
    // v4.64: Fonte 1 também roda o ciclo de opções (lista REAL da embedplay.one) + o pump do ABYS; o antigo par
    // "script principal Opção 1 / alternativo Opção 2" (fallbackMs) saiu — quem avança agora é o cronômetro por opção.
    injectScript: buildOptionCycleScript(o.providerId === ABYS_PROVIDER ? CLICK_STEPS_F1 : clickStepsFor(o.providerId))
      + (abys ? buildAbyssScript(sid) : '')
      + (bloggerNaBusca(o.providerId) ? buildBloggerScript() : '')
      + buildSemTituloScript(),
    injectScriptAlt: '',
    abyssSid: sid, key: o.key ?? '', fallbackMs: 0,
    optMs: RESOLVER_OPT_MS,
    startOpt: o.startOpt ?? 1,
    budgetMs: o.budgetMs ?? budgetFor(o.providerId ?? ''),
    wrapIframe: wrapsIframe(o.providerId),
  });
}
// keep = o vídeo está tocando pelo /abyss/ (página oculta = motor) → só para o relógio; o WebView fica.
export function stopResolver(keep = false): void {
  if (!temCaptura()) return;
  Resolver.stop({ keep }).catch(() => {});
}
export function onResolverEvent(cb: (e: ResolverEvent) => void): Promise<PluginListenerHandle> | null {
  if (!temCaptura()) return null;
  return Resolver.addListener('resolverEvent', cb);
}
// v4.61: força uma opção (tap na lista da tela "Procurando") — o nativo reinjeta/recarrega naquele k.
export function pickResolverOption(k: number): void {
  if (!temCaptura()) return;
  Resolver.pickOption({ k }).catch(() => {});
}
