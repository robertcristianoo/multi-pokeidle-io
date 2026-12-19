// Melhor posição do seu time no motor (02/12/2026): só as casas dos 5 que estão no tabuleiro mudam; o adversário (ou os
// times do top 100) fica como está. Busca local a partir da posição atual: em cada rodada, todos os vizinhos (um
// Pokémon numa casa livre, ou dois trocando de lugar) jogam poucas lutas, os melhores jogam mais e os finalistas jogam
// com sorteios novos contra a posição atual. Todos com o mesmo sorteio luta a luta, para a comparação ser justa. Só
// troca de posição quando o ganho passa da margem de 95%; no fim, a posição achada joga de novo contra a do começo, com
// sorteios novos, e só fica se ganhar.
// Busca longe (07/12/2026): andando de vizinha em vizinha, a busca para quando todas as vizinhas dão o mesmo resultado
// (num confronto real, tudo em 0%, e uma posição de 76% a quatro peças de distância). Se a posição achada vence menos de
// LONGE.limite, posições bem diferentes (a de partida e a achada espelhadas e sorteadas, sempre as mesmas para a mesma
// partida) jogam poucas lutas, e a busca local roda de novo a partir das
// LONGE.buscas melhores; fica a melhor de todas. Se ainda vencer quase nada (menos de LONGE.quaseNada), um segundo lote
// de sorteadas. Medido em 47 confrontos: esse foi de 0% a 81%, nenhum piorou, +8% de lutas no total (o custo extra
// só aparece nos confrontos em que a posição achada vence pouco). Com longe:false, só a busca local.
// aoProgresso({fase:'busca',rodada,rodadas,feitas,total}) durante as rodadas, ({fase:'longe',feitos,de}) na busca
// longe e ({fase:'confere'}) antes da confirmação.
// avaliar(cands, n, inicio, placar) → Promise<[{s, pl}]>: para cada lista de casas, a soma dos pontos (vitória 1,
// empate 0,5) nas lutas inicio … inicio+n−1 e, com placar, os pontos luta a luta (no Simulador, js/luta-worker.js).
(function(root){
 'use strict';
 const CASAS=30;
 const chave=c=>c.join(',');
 function vizinhos(casas){
  const out=[],usadas=new Set(casas);
  casas.forEach((c,i)=>{for(let k=0;k<CASAS;k++)if(!usadas.has(k)){const n=casas.slice();n[i]=k;out.push(n);}});
  for(let i=0;i<casas.length;i++)for(let j=i+1;j<casas.length;j++){const n=casas.slice();n[i]=casas[j];n[j]=casas[i];out.push(n);}
  return out;
 }
 // Diferença pareada (b − a) luta a luta: média e margem de 95%.
 function diferenca(a,b){
  const n=a.length;let s=0,s2=0;for(let i=0;i<n;i++){const d=b[i]-a[i];s+=d;s2+=d*d;}
  const m=s/n,dp=Math.sqrt(Math.max(0,s2/n-m*m));return {media:m,margem:1.96*dp/Math.sqrt(n)};
 }
 const media=pl=>pl.reduce((s,v)=>s+v,0)/pl.length;
 const ETAPAS={adv:{peneira:[[60,15],[240,4]],final:1000,confirma:2000},top:{peneira:[[100,15],[400,4]],final:2000,confirma:3000}};
 const LONGE={limite:.8,quaseNada:.1,lotes:2,sorteadas:24,lutas:100,buscas:2};
 // A mesma posição espelhada (cada um na mesma fileira, do outro lado); sem o tabuleiro carregado, nenhuma.
 function espelho(casas){
  const T=root.PokeIdleTabuleiro;if(!T)return null;
  return casas.map(k=>{const q=T.CASAS[k],f=T.FILEIRAS[q.fileira];return T.CASAS.findIndex(x=>x.fileira===q.fileira&&x.cx===f.de+f.ate-q.cx);});
 }
 const valida=(k,n)=>Array.isArray(k)&&k.length===n&&k.every(c=>Number.isInteger(c)&&c>=0&&c<CASAS)&&new Set(k).size===n;
 async function buscar({inicial,avaliar,modo='adv',maxRodadas=5,longe=true,aoProgresso=()=>{},parar=()=>false}){
  const E=ETAPAS[modo]||ETAPAS.adv;
  // As finalistas de cada rodada, com os pontos luta a luta (04/12/2026): a luta i jogou contra o adversário
  // (inicio+i) % total de adversários. O Simulador usa para escolher posições por outros critérios além da média.
  const finais=new Map();
  const custoRodada=k=>{let t=0,c=k;for(const [n,fica] of E.peneira){t+=c*n;c=Math.min(c,fica);}return t+(c+1)*E.final;};
  let rodadas=0,noLonge=null;
  // Busca local a partir de `de`; devolve a posição achada e a média dela nas lutas da última rodada, ou null se parou.
  async function local(de){
   const vistos=new Set([chave(de)]);let atual=de.slice(),rodada=0,nota=null;
   while(rodada<maxRodadas){
    rodada++;rodadas++;const sem=rodadas*1e6;let cands=vizinhos(atual).filter(c=>!vistos.has(chave(c)));if(!cands.length)break;
    const total=custoRodada(cands.length);let feitas=0;
    const passo=async(lista,n,inicio,placar)=>{const r=await avaliar(lista,n,inicio,placar);feitas+=lista.length*n;
     if(noLonge)noLonge();else aoProgresso({fase:'busca',rodada,rodadas:maxRodadas,feitas,total});return r;};
    for(const [n,fica] of E.peneira){
     if(parar())return null;
     const r=await passo(cands,n,sem,false);
     cands=cands.map((c,i)=>({c,s:r[i].s})).sort((a,b)=>b.s-a.s).slice(0,fica).map(x=>x.c);
    }
    for(const c of cands)vistos.add(chave(c));
    if(parar())return null;
    const r=await passo([atual,...cands],E.final,sem+5e5,true);
    [atual,...cands].forEach((cc,i)=>finais.set(chave(cc),{casas:cc.slice(),pl:r[i].pl,inicio:sem+5e5}));
    let melhor=1;for(let i=2;i<r.length;i++)if(r[i].s>r[melhor].s)melhor=i;
    const d=diferenca(r[0].pl,r[melhor].pl);
    if(d.media-d.margem<=0){nota=media(r[0].pl);break;}
    atual=cands[melhor-1];nota=media(r[melhor].pl);
   }
   return {casas:atual,nota:nota??1};
  }
  const r0=await local(inicial);if(!r0)return null;
  let atual=r0.casas,nota=r0.nota;
  // Busca longe: só quando a achada vence pouco.
  if(longe&&nota<LONGE.limite){
   const ja=new Set([chave(inicial),chave(atual)]),fora=[];
   const poe=k=>{if(valida(k,inicial.length)&&!ja.has(chave(k))){ja.add(chave(k));fora.push(k.slice());}};
   let sd=0;for(const c of inicial)sd=(Math.imul(sd,31)+c+1)>>>0;const rnd=()=>{sd=(Math.imul(sd,1103515245)+12345)>>>0;return sd/2**32;};
   const passos=LONGE.lotes*(1+LONGE.buscas*maxRodadas);let feitos=0;noLonge=()=>{};
   const avanca=()=>{feitos=Math.min(passos,feitos+1);aoProgresso({fase:'longe',feitos,de:passos});};
   for(let lote=0;lote<LONGE.lotes;lote++){
    if(lote>0&&nota>=LONGE.quaseNada)break;
    fora.length=0;
    if(lote===0){poe(espelho(inicial));poe(espelho(atual));}
    for(let i=0;i<LONGE.sorteadas;i++){const s=new Set();while(s.size<inicial.length)s.add(Math.floor(rnd()*CASAS));poe([...s]);}
    if(!fora.length)break;
    if(parar())return null;
    const r=await avaliar(fora,LONGE.lutas,1e8+lote*1e6,false);avanca();
    const melhores=fora.map((c,i)=>({c,s:r[i].s})).sort((a,b)=>b.s-a.s).slice(0,LONGE.buscas).map(x=>x.c);
    const achadas=[atual];
    for(const c of melhores){const r1=await local(c);if(!r1)return null;feitos+=maxRodadas-1;avanca();if(!achadas.some(x=>chave(x)===chave(r1.casas)))achadas.push(r1.casas);}
    if(achadas.length<2)continue;
    if(parar())return null;
    // As achadas contra a melhor até aqui, com sorteios novos: só troca se o ganho passar da margem de 95%.
    const rc=await avaliar(achadas,E.confirma,8e8+lote*1e7,true);
    let m=0;for(let i=1;i<achadas.length;i++)if(rc[i].s>rc[m].s)m=i;
    if(m>0){const d=diferenca(rc[0].pl,rc[m].pl);if(d.media-d.margem>0){atual=achadas[m];nota=media(rc[m].pl);}}
   }
   noLonge=null;
  }
  const finalistas=[...finais.values()];
  if(chave(atual)===chave(inicial))return {casas:inicial,melhorou:false,rodadas,finalistas};
  // Confirmação: a do começo contra a achada, com sorteios que a busca nunca usou.
  if(parar())return null;
  aoProgresso({fase:'confere'});
  const r=await avaliar([inicial,atual],E.confirma,9e8,true),d=diferenca(r[0].pl,r[1].pl),n=E.confirma;
  const antes=r[0].s/n,depois=r[1].s/n;
  return {casas:d.media-d.margem>0?atual:inicial,melhorou:d.media-d.margem>0,antes,depois,ganho:d.media,margem:d.margem,lutas:n,rodadas,finalistas};
 }
 root.PokeIdleMelhorPosicao={buscar,vizinhos,ETAPAS,LONGE};
})(typeof window==='object'?window:globalThis);
