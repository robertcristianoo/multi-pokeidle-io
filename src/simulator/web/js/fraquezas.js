// Fraquezas do Comparador (decisões de 01/12/2026). As contas são estimativas pelos golpes de cada espécie, sem simular.
// Tabela de tipos do PokeIdle (medida em 125 mil golpes do Ranqueado): cada tipo do defensor que leva super efetivo soma
// +1 degrau, cada um que resiste soma −1; a soma fica entre −2 e +2 e vale ×1/6, ×1/3, ×1, ×2,5 ou ×5,5. Imunidade não
// zera o dano: o Pokémon só não usa esse golpe contra aquele alvo.
// Peso de cada golpe numa luta de D segundos (90, a média medida): power × usos × ATK ou SP.ATK de quem bate × nível
// do PvP. Usos: o golpe sai quando fica pronto (D ÷ recarga); o Z-Move, 1 + (D − 1,5) ÷ 60; a Investida preenche o resto.
(function(root){
 'use strict';
 const SE={FIRE:['GRASS','ICE','BUG','STEEL'],WATER:['FIRE','GROUND','ROCK'],ELECTRIC:['WATER','FLYING'],GRASS:['WATER','GROUND','ROCK'],ICE:['GRASS','GROUND','FLYING','DRAGON'],FIGHTING:['NORMAL','ICE','ROCK','DARK','STEEL'],POISON:['GRASS','FAIRY'],GROUND:['FIRE','ELECTRIC','POISON','ROCK','STEEL'],FLYING:['GRASS','FIGHTING','BUG'],PSYCHIC:['FIGHTING','POISON'],BUG:['GRASS','PSYCHIC','DARK'],ROCK:['FIRE','ICE','FLYING','BUG'],GHOST:['PSYCHIC','GHOST'],DRAGON:['DRAGON'],DARK:['PSYCHIC','GHOST'],STEEL:['ICE','ROCK','FAIRY'],FAIRY:['FIGHTING','DRAGON','DARK']};
 const NVE={NORMAL:['ROCK','STEEL'],FIRE:['FIRE','WATER','ROCK','DRAGON'],WATER:['WATER','GRASS','DRAGON'],ELECTRIC:['ELECTRIC','GRASS','DRAGON'],GRASS:['FIRE','GRASS','POISON','FLYING','BUG','DRAGON','STEEL'],ICE:['FIRE','WATER','ICE','STEEL'],FIGHTING:['POISON','FLYING','PSYCHIC','BUG','FAIRY'],POISON:['POISON','GROUND','ROCK','GHOST'],GROUND:['GRASS','BUG'],FLYING:['ELECTRIC','ROCK','STEEL'],PSYCHIC:['PSYCHIC','STEEL'],BUG:['FIRE','FIGHTING','POISON','FLYING','GHOST','STEEL','FAIRY'],ROCK:['FIGHTING','GROUND','STEEL'],GHOST:['DARK'],DRAGON:['STEEL'],DARK:['FIGHTING','DARK','FAIRY'],STEEL:['FIRE','WATER','ELECTRIC','STEEL'],FAIRY:['FIRE','POISON','STEEL']};
 const IMUNE={NORMAL:['GHOST'],FIGHTING:['GHOST'],ELECTRIC:['GROUND'],POISON:['STEEL'],GROUND:['FLYING'],PSYCHIC:['DARK'],GHOST:['NORMAL'],DRAGON:['FAIRY']};
 const TIPOS=['NORMAL','FIRE','WATER','GRASS','ELECTRIC','ICE','FIGHTING','POISON','GROUND','FLYING','PSYCHIC','BUG','ROCK','GHOST','DRAGON','DARK','STEEL','FAIRY'];
 const MULT={'-2':1/6,'-1':1/3,0:1,1:2.5,2:5.5},K=0.01121,D=90;
 const passos=(g,def)=>Math.max(-2,Math.min(2,def.reduce((s,t)=>s+(SE[g]?.includes(t)?1:0)-(NVE[g]?.includes(t)?1:0),0)));
 const mult=(g,def)=>MULT[passos(g,def)];
 const imune=(g,def)=>def.some(t=>IMUNE[g]?.includes(t));
 // Os golpes de um Pokémon na luta ({nome, tipos, nivel, stats, golpes (do catálogo), zmove, fisico, nivelReal}).
 function arsenal(p){
  const lista=(p.golpes||[]).filter(m=>(m[5]??1)<=(p.nivelReal??9999)).map(m=>({nome:m[0],tipo:m[1],fisico:m[2]!==1,power:m[3],usos:D/Math.max(.4,m[4]/1000)}));
  if(p.zmove&&(p.tipos||[]).includes(p.zmove))lista.push({nome:`${p.zInicial===true?"TM":"Z-Move"} ${p.zmove}`,tipo:p.zmove,fisico:!!p.fisico,power:p.zInicial===true?900:1800,usos:1+(D-1.5)/60,z:true});
  const ocupado=lista.filter(g=>!g.z).reduce((s,g)=>s+g.usos,0);
  lista.push({nome:'Investida',tipo:p.tipos[0],fisico:true,power:30,usos:Math.max(0,(D-ocupado)/2)});
  return lista;
 }
 const peso=(p,g)=>g.power*g.usos*(g.fisico?p.stats.atk:p.stats.spAtk)*p.nivel;
 // Pressão de cada tipo de golpe de um time adversário: {total, fisico, porTipo:{X:{p, fisico, maior:{nome, de, p}}}}.
 function pressao(time){
  const r={total:0,fisico:0,porTipo:{}};
  for(const p of time)for(const g of arsenal(p)){
   const w=peso(p,g);r.total+=w;if(g.fisico)r.fisico+=w;
   const x=r.porTipo[g.tipo]??={p:0,fisico:0,maior:null};x.p+=w;if(g.fisico)x.fisico+=w;
   if(!x.maior||w>x.maior.p)x.maior={nome:g.nome,de:p.nome,p:w};
  }
  return r;
 }
 // Soma as pressões de vários times (média por time).
 function pressaoMedia(times){
  const r={total:0,fisico:0,porTipo:{}},n=times.length||1;
  for(const t of times){const x=pressao(t);r.total+=x.total/n;r.fisico+=x.fisico/n;for(const [k,v] of Object.entries(x.porTipo)){const y=r.porTipo[k]??={p:0,fisico:0,maior:null};y.p+=v.p/n;y.fisico+=v.fisico/n;}}
  return r;
 }
 // Fraquezas do meu time a cada tipo, pela ordem da ameaça (pressão × multiplicador médio no meu time).
 function fraquezas(meu,P){
  return Object.entries(P.porTipo).map(([tipo,x])=>{
   const c={tipo,pct:x.p/(P.total||1),maior:x.maior,fracos:0,duplos:0,resistem:0,imunes:0,quem:[]};let soma=0;
   for(const p of meu){const d=passos(tipo,p.tipos);
    if(imune(tipo,p.tipos)){c.imunes++;c.quem.push({nome:p.nome,d:'imune'});continue;}
    soma+=MULT[d];if(d>=1){c.fracos++;if(d===2)c.duplos++;c.quem.push({nome:p.nome,d});}else if(d<=-1){c.resistem++;c.quem.push({nome:p.nome,d});}}
   c.ameaca=c.pct*soma/(meu.length||1);
   c.protegem=TIPOS.filter(t=>NVE[tipo]?.includes(t)||IMUNE[tipo]?.includes(t));
   return c;
  }).sort((a,b)=>b.ameaca-a.ameaca);
 }
 // Físico × especial: quanto aguenta cada um do meu time se o time adversário inteiro focasse nele.
 function resistencia(meu,adv){
  return meu.map(dp=>{
   let dfis=0,desp=0;const porTipo={};
   for(const a of adv)for(const g of arsenal(a)){if(imune(g.tipo,dp.tipos))continue;
    const v=K*g.power*(g.usos/D)*(g.fisico?a.stats.atk/dp.stats.def:a.stats.spAtk/dp.stats.spDef)*a.nivel*mult(g.tipo,dp.tipos);
    if(g.fisico)dfis+=v;else desp+=v;const ch=`${g.tipo}|${g.fisico?'F':'E'}`;porTipo[ch]=(porTipo[ch]||0)+v;}
   const hp=dp.stats.hp*12*1.5,pior=Object.entries(porTipo).sort((a,b)=>b[1]-a[1])[0];
   return {nome:dp.nome,hpDef:hp*dp.stats.def,hpSpDef:hp*dp.stats.spDef,vida:hp/((dfis+desp)||1),fisico:dfis/((dfis+desp)||1),porTipo,pior:pior?{tipo:pior[0].split('|')[0],fisico:pior[0].endsWith('F')}:null};
  });
 }
 // Cobertura: para cada Pokémon do adversário, o melhor golpe do meu time contra ele (sem os que ele anula).
 function cobertura(meu,adv){
  return adv.map(e=>{let melhor=null;
   for(const p of meu)for(const g of arsenal(p)){if(imune(g.tipo,e.tipos))continue;const d=passos(g.tipo,e.tipos),v=peso(p,g)*MULT[d];
    if(!melhor||d>melhor.d||(d===melhor.d&&v>melhor.v))melhor={d,v,golpe:g.nome,tipo:g.tipo,de:p.nome};}
   return {nome:e.nome,tipos:e.tipos,melhor};});
 }
 // Mapa dos 18 tipos: quantos do meu time são fracos, resistem ou são imunes a cada tipo de golpe.
 function mapa(meu){return TIPOS.map(tipo=>{const c={tipo,fracos:0,resistem:0,imunes:0};for(const p of meu){if(imune(tipo,p.tipos)){c.imunes++;continue;}const d=passos(tipo,p.tipos);if(d>=1)c.fracos++;else if(d<=-1)c.resistem++;}return c;});}
 root.PokeIdleFraquezas={TIPOS,MULT,passos,mult,imune,arsenal,pressao,pressaoMedia,fraquezas,resistencia,cobertura,mapa,D};
})(typeof window==='object'?window:globalThis);
