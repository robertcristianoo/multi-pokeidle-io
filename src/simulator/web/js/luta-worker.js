// Lutas do Comparador num processo à parte (Web Worker), para a página não travar. Usa o motor de luta (js/motor.js,
// versão em conferência com as fitas do Treinamento).
// Entrada: {t:'simular', id, n, confrontos:[{rotulo, a:[Pokémon], b:[Pokémon]}]}, com cada Pokémon como o motor pede
//   ({nome, tipos, nivel, nivelReal, stats, golpes, zmove, fisico, casa, alcance, ivSpeed, baseSpeed}).
// Saída: {t:'progresso', id, feitas, total}; no fim {t:'fim', id, resultados:[{rotulo, lutas, vitoriasA, duracaoMedia,
//   hpSobraA, placar (só com placar:true no confronto: 0, 1 ou 2 por luta = derrota, empate, vitória),
//   porPokemon:{a:[P], b:[P]}}]}, com P = médias por luta {dano, recebido, abates, caiu (0–1),
//   tipos:{tipo: dano de golpe recebido}, efeitos:{id: dano recebido que o tipo não muda — queimadura, veneno, Leech
//   Seed, Rocky Helmet, Whirlwind, Assurance, Charm, golpe do aliado confuso}, queda:{tipo ou id: dano recebido só nas
//   lutas em que ele caiu}, tipoRecebido:{tipo, pct do dano recebido}}. {t:'cancelar', id} para.
// Melhor posição (js/melhor-posicao.js): {t:'preparar', base:[Pokémon sem casa], bs:[times adversários]} uma vez e
//   {t:'avaliar', id, cands:[[casas]], n, inicio, placar} → {t:'avaliado', id, r:[{s, pl}]}: a luta k joga contra
//   bs[k % bs.length], com o sorteio k (o mesmo para todos os candidatos).
// Lado da luta (10/12/2026): no Ranqueado o jogo sorteia quem fica no lado A (12.687 Fitas do Coletor: 50/50, sem
//   relação com pontos, conta ou a luta anterior), e o lado A tem vantagens pequenas (age primeiro nos instantes pares,
//   leva o empate no limite) que decidem confrontos muito equilibrados: neles, quem fica no A vence sempre. Por isso
//   metade das lutas joga com você no lado B (o motor recebe os dois times trocados e o ponto é invertido). O lado sai
//   do número da luta, então é o mesmo para todos os candidatos e para qualquer divisão do lote entre workers; em
//   'avaliar' vai por rodada de adversários (k / bs.length), para cada adversário jogar dos dois lados.
'use strict';
// O motor com a versão que a página passou (?motor=), para não usar um motor antigo guardado no navegador.
{const v=new URLSearchParams(self.location.search).get('motor');importScripts('motor.js'+(v&&/^[0-9a-f]{8}$/.test(v)?'?v='+v:''));}
let cancelado=null,prep=null;
// Uma luta com "a" (você) no lado A ou, com trocado, no lado B. → {luta, ponto (de "a": 1, 0,5 ou 0), meuLado}.
function lutaDe(a,b,semente,trocado){
 const luta=trocado?self.PokeIdleMotor.lutar(b,a,semente):self.PokeIdleMotor.lutar(a,b,semente);
 return {luta,ponto:luta.empate?.5:luta.venceuA!==trocado?1:0,meuLado:trocado?1:0};
}
function avaliar({cands,n,inicio,placar}){
 return cands.map(casas=>{
  const a=prep.base.map((u,i)=>({...u,casa:casas[i]}));let s=0;const pl=placar?new Array(n):null;
  for(let i=0;i<n;i++){const k=inicio+i,m=prep.bs.length,p=lutaDe(a,prep.bs[k%m],(Math.imul(k,7919)+12345)>>>0,Math.floor(k/m)%2===1).ponto;s+=p;if(pl)pl[i]=p;}
  return {s,pl};
 });
}
self.onmessage=e=>{const m=e.data||{};if(m.t==='cancelar'){cancelado=m.id;return;}if(m.t==='preparar'){prep={base:m.base,bs:m.bs};return;}if(m.t==='avaliar'){try{postMessage({t:'avaliado',id:m.id,r:avaliar(m)});}catch(err){postMessage({t:'erro',id:m.id,msg:String(err?.message||err).slice(0,200)});}return;}if(m.t==='simular')simular(m).catch(err=>postMessage({t:'erro',id:m.id,msg:String(err?.message||err).slice(0,200)}));};
// inicio: number of the first fight of this slice and sid: the id the seeds come from, both given when one matchup is split over
// several workers; with neither, the fights are numbered from 0 and the seeds come from the message id.
async function simular({id,n,confrontos,inicio=0,sid}){
 cancelado=null;const total=n*confrontos.length,resultados=[];let feitas=0;
 for(const c of confrontos){
  const r={rotulo:c.rotulo,lutas:0,vitoriasA:0,empates:0,duracaoMedia:0,hpSobraA:0},placar=c.placar?new Uint8Array(n):null;
  const acc=[...c.a,...c.b].map(()=>({dano:0,recebido:0,abates:0,caiu:0,tipos:{},efeitos:{},queda:{}}));
  let dur=0,sobra=0;
  for(let i=0;i<n;i++){
   const {luta,ponto,meuLado}=lutaDe(c.a,c.b,((sid??id)*100003+(inicio+i)*7919+(c.semente??(inicio+feitas))*1009)>>>0,(inicio+i)%2===1);if(placar)placar[i]=ponto*2;
   r.lutas++;dur+=luta.ms/1000;
   r.vitoriasA+=ponto;if(luta.empate)r.empates++;
   if(ponto===1){const meus=luta.unidades.filter(u=>u.lado===meuLado);sobra+=meus.reduce((s,u)=>s+Math.max(0,u.hp),0)/meus.reduce((s,u)=>s+u.hpMax,0);}
   // Com o lado trocado, o motor devolve primeiro os do "b": cada um volta para o seu lugar em acc ([...a, ...b]).
   const nb=c.b.length,na=c.a.length;
   luta.unidades.forEach((u,j)=>{const x=acc[meuLado?(j<nb?na+j:j-nb):j];x.dano+=u.est.dano;x.recebido+=u.est.recebido;x.abates+=u.est.abates;x.caiu+=u.est.caiu;for(const [t,v] of Object.entries(u.est.tipos)){x.tipos[t]=(x.tipos[t]||0)+v;if(u.est.caiu)x.queda[t]=(x.queda[t]||0)+v;}
    for(const [t,v] of Object.entries(u.est.efeitos)){x.efeitos[t]=(x.efeitos[t]||0)+v;if(u.est.caiu)x.queda[t]=(x.queda[t]||0)+v;}});
   if(++feitas%50===0){postMessage({t:'progresso',id,feitas,total});await new Promise(ok=>setTimeout(ok,0));if(cancelado===id){postMessage({t:'cancelado',id});return;}}
  }
  const porLuta=o=>Object.fromEntries(Object.entries(o).map(([t,v])=>[t,v/n]));
  const media=x=>{const top=Object.entries(x.tipos).sort((a,b)=>b[1]-a[1])[0];
   return {dano:x.dano/n,recebido:x.recebido/n,abates:x.abates/n,caiu:x.caiu/n,tipoRecebido:top?{tipo:top[0],pct:x.recebido?top[1]/x.recebido:0}:null,tipos:porLuta(x.tipos),efeitos:porLuta(x.efeitos),queda:porLuta(x.queda)};};
  r.duracaoMedia=dur/n;r.hpSobraA=r.vitoriasA?sobra/r.vitoriasA:0;r.porPokemon={a:acc.slice(0,c.a.length).map(media),b:acc.slice(c.a.length).map(media)};if(placar)r.placar=placar;resultados.push(r);
 }
 postMessage({t:'progresso',id,feitas:total,total});postMessage({t:'fim',id,resultados,motor:self.PokeIdleMotor.versao});
}
