/* Estúdio HS 3D — card "Continuar produção" (esboço v5) no topo da aba Roteiro + chip "Postados".
   Depende da ponte window.HS3DPainel (js/app.js) e das tabelas da migration_v10_continuar_producao.sql.
   Sem a v10, o card aparece e avisa; nada quebra. O clique em "Continuar produção" só REGISTRA um pedido
   (hs3d_production_requests). Não renderiza, não posta, não aprova. */
(function(){
"use strict";
const P=window.HS3DPainel; if(!P) return;
const $=s=>document.querySelector(s);
const esc=P.esc, sb=P.sb;
const LIMITE_ATUALIZAR_MS=5*60*1000;
const ABERTOS=["na_fila","recebido","em_producao"];

let v10=null;                 /* null = ainda não sabemos; true/false = tabelas da v10 existem */
let tallies=[], pedidos=[], refresh=[], carregando=false, ultimoCarregamento=0;
const postadosAberto={};      /* por canal: chip "Postados" ligado */
const rascunho={};            /* por canal: texto digitado no campo (não sobrescreve enquanto digita) */
const sugestaoVista={};       /* por canal: última sugestão aplicada no campo */
let cardVisto="";

const ehPostado=v=>P.etapa(v)==="postado";
const nomeCanal=ch=>P.CANAL[ch]||ch;
const falta=e=>e&&/does not exist|schema cache|not find|PGRST205|42P01/i.test((e.message||"")+" "+(e.code||""));

/* ---------- dados ---------- */
async function carregar(forcar){
  if(carregando) return;
  if(!forcar&&Date.now()-ultimoCarregamento<15000) return;
  carregando=true;
  try{
    const [t,p,r]=await Promise.all([
      sb.from("hs3d_comment_tally").select("*").order("lido_em",{ascending:false}).limit(300),
      sb.from("hs3d_production_requests").select("*").order("requested_at",{ascending:false}).limit(300),
      sb.from("hs3d_comment_refresh").select("*").order("requested_at",{ascending:false}).limit(100)]);
    if(t.error||p.error||r.error){ if([t,p,r].some(x=>falta(x.error))) v10=false; }
    else { v10=true; tallies=t.data||[]; pedidos=p.data||[]; refresh=r.data||[]; }
    ultimoCarregamento=Date.now();
  }catch(e){ /* rede: mantém o último dado */ }
  finally{ carregando=false; }
}

/* ---------- fila da aba Roteiro: esconder postados ---------- */
function filtrarFila(its,canal){
  return postadosAberto[canal]?its.filter(ehPostado):its.filter(v=>!ehPostado(v));
}
function chipsHTML(its,itsFila,it,canal){
  const postados=its.filter(ehPostado), proximos=its.filter(v=>!ehPostado(v)), aberto=!!postadosAberto[canal];
  if(!postados.length&&proximos.length<=1) return "";
  const lista=aberto?postados:proximos;
  const chips=lista.length
    ?`<div class="chips rt-itens" role="group" aria-label="${aberto?"Episódios já postados":"Próximos roteiros"}">${lista.map(v=>`<button type="button" data-rt="${esc(v.id)}" aria-pressed="${v.id===it.id}">${esc(v.episode||v.title)}${ehPostado(v)?" · postado":""}</button>`).join("")}</div>`
    :`<span class="rt-fila-vazia">${aberto?"Nenhum episódio postado com roteiro.":"Nenhum roteiro próximo na fila. Os já postados estão em “Postados”."}</span>`;
  const btn=postados.length?`<button type="button" class="rt-postados mini-btn" data-cp-postados aria-pressed="${aberto}" title="${aberto?"Voltar para os próximos roteiros":"Ver os episódios já postados (só leitura)"}">Postados${postados.length?` <small>${postados.length}</small>`:""}</button>`:"";
  return `<div class="rt-fila">${chips}${btn}</div>`;
}

/* mesma lista de itensRoteiro() do app.js (só para saber se a fila de próximos está vazia) */
const itensDoCanal=ch=>P.itensRoteiro?P.itensRoteiro(ch):[];

/* ---------- episódio de origem do card = último postado do canal ---------- */
function origemDoCard(ch){
  const vs=P.videos.filter(v=>v.channel===ch);
  const post=vs.filter(ehPostado).sort((a,b)=>+new Date(b.produced_at||b.roteiro_at||0)-+new Date(a.produced_at||a.roteiro_at||0));
  if(post[0]) return post[0];
  return vs.sort((a,b)=>+new Date(b.produced_at||0)-+new Date(a.produced_at||0))[0]||null;
}
function tallyDe(ch,v){
  const ts=tallies.filter(t=>t.channel===ch&&(!v||t.video_id===v.id));
  return ts[0]||null;
}
function pedidoAberto(ch,v){
  return pedidos.find(p=>p.channel===ch&&ABERTOS.includes(p.status)&&(!v||!p.source_video_id||p.source_video_id===v.id))||null;
}

/* ---------- textos de tempo ---------- */
function quandoLido(iso){
  if(!iso) return "ainda sem leitura";
  const d=P.diaSP(iso), hoje=P.hojeSP();
  const ontem=new Date(Date.now()-86400000).toLocaleDateString("en-CA",{timeZone:P.TZ});
  const hora=new Date(iso).toLocaleTimeString("pt-BR",{timeZone:P.TZ,hour:"2-digit",minute:"2-digit"});
  if(d===hoje) return `lido hoje às ${hora}`;
  if(d===ontem) return `lido ontem às ${hora}`;
  return `lido em ${d.slice(8,10)}/${d.slice(5,7)} às ${hora}`;
}
function quandoInicio(iso){
  return quandoLido(iso).replace(/^lido/,"iniciada");
}

/* ---------- Zeca: opções A/B do fim do roteiro ---------- */
function opcoesAB(v){
  if(!v) return {A:"",B:""};
  const txt=String(v.roteiro_md||"")+"\n"+String(v.notes_md||"");
  const pega=l=>{ const re=new RegExp("(?:^|\\n)\\s*(?:\\*\\*)?"+l+"(?:\\*\\*)?\\s*[:\\)\\-–]\\s*(.+)","g"); let m,last=""; while((m=re.exec(txt))) last=m[1].replace(/\*\*/g,"").trim(); return last; };
  return {A:pega("A"),B:pega("B")};
}

/* ---------- partes do card ---------- */
const CK=`<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6.2l2.6 2.6L10 3.2"/></svg>`;
function platsChips(pp,lado){
  const ordem=["youtube","tiktok","instagram"];
  return ordem.filter(p=>pp&&pp[p]).map(p=>{
    const x=pp[p]||{};
    if(x.estado&&x.estado!=="ok") return `<span class="cp-pl ${p} falhou" title="${esc(x.erro||"leitura falhou")}">${esc(P.PLAT[p])} —</span>`;
    const n=lado?(x[lado]??0):(x.n??0);
    return `<span class="cp-pl ${p}">${esc(P.PLAT[p])} ${esc(n)}</span>`;
  }).join("");
}
function acoesLeitura(ch,t){
  const ult=refresh.find(r=>r.channel===ch);
  const espera=ult&&!ult.handled_at;
  const recente=ult&&(Date.now()-new Date(ult.requested_at).getTime()<LIMITE_ATUALIZAR_MS);
  const bloq=v10===false||espera||recente;
  const txt=espera?"aguardando o Mac…":recente?"aguarde 5 min":"Atualizar agora";
  const lido=t?quandoLido(t.lido_em):"ainda sem leitura";
  const plats=t&&t.por_plataforma?Object.keys(t.por_plataforma).filter(p=>t.por_plataforma[p]&&t.por_plataforma[p].estado==="ok").map(p=>({youtube:"YT",tiktok:"TikTok",instagram:"IG"}[p]||p)).join(", "):"";
  const cont=t?` · ${t.comentarios_lidos||0} comentário${t.comentarios_lidos===1?"":"s"}, ${t.pessoas_unicas||0} pessoa${t.pessoas_unicas===1?"":"s"}`:"";
  return `<span class="cp-ap-acoes"><span class="cp-lido">${esc(lido)}${plats?" · "+esc(plats):""}${esc(cont)}</span>
    <button class="mini-btn" type="button" data-cp-atualizar="${esc(ch)}"${bloq?" disabled":""} title="Lê os comentários agora. No máximo 1 vez a cada 5 min. Não dispara produção.">${txt}</button></span>`;
}
function avisoBanco(){
  return v10===false?`<p class="cp-ap-nota aviso-falha">A apuração e o pedido de continuação ligam depois da migration_v10_continuar_producao.sql no Supabase.</p>`:"";
}
function falhaLeitura(t){
  if(!t) return "";
  if(t.estado==="falhou") return `<p class="cp-ap-nota aviso-falha">A última leitura falhou${t.erro?": "+esc(t.erro):""}. O card mostra a última apuração boa.</p>`;
  const pp=t.por_plataforma||{}, fal=Object.keys(pp).filter(p=>pp[p]&&pp[p].estado&&pp[p].estado!=="ok");
  return fal.length?`<p class="cp-ap-nota aviso-falha">Sem leitura em ${fal.map(p=>esc(P.PLAT[p]||p)).join(", ")} nesta vez.</p>`:"";
}

function andamentoHTML(ch,ped){
  if(!ped) return "";
  const escolha=ped.escolha?`versão ${ped.escolha}`:(ped.direcao||ped.temas||"");
  const linha=[nomeCanal(ch),ped.episode||""].filter(Boolean).join(" ")+(escolha?" · "+escolha:"");
  const mac=ped.status==="na_fila"?"Pedido registrado. Aguardando o Mac receber (o Mac só registra e avisa; não renderiza nem posta sozinho)."
    :ped.status==="recebido"?`Pedido recebido pelo Mac${ped.picked_up_at?" "+quandoLido(ped.picked_up_at).replace(/^lido /,""):""}. A produção segue só com a sua revisão.`
    :"A produção segue só com a sua revisão.";
  return `<div class="cp-andamento" role="status"><b>Produção em andamento</b>
    <p class="linha">${esc(linha)}</p><span class="quando">${esc(quandoInicio(ped.requested_at))}</span>
    <span class="mac">${esc(mac)}</span></div>`;
}

function cardZeca(ch,v,t,ped){
  const ops=opcoesAB(v), lid=t&&t.lider, va=t?.votos_a, vb=t?.votos_b;
  const temVotos=t&&((va||0)+(vb||0))>0;
  const andamento=!!ped, escolhida=ped?.escolha||null;
  const titulo=[v?.episode,v?.title].filter(Boolean).join(" — ")||"Nenhum episódio postado ainda";
  const versao=(l,txt)=>{
    const lider=!andamento&&lid===l, esc_=andamento&&escolhida===l;
    return `<div class="cp-versao${lider?" lider":""}${esc_?" escolhida":""}">
      <div class="cp-versao-cab"><b>Versão ${l}</b>${lider?`<span class="cp-lider-tag">à frente</span>`:""}${esc_?`<span class="cp-lider-tag esc">escolhida</span>`:""}</div>
      <div class="cp-thumb ${l.toLowerCase()}" aria-hidden="true"><span class="cp-letra">${l}</span></div>
      <p class="cp-resumo${txt?"":" vazio"}">${txt?esc(txt):"A opção "+l+" aparece aqui quando estiver no roteiro deste episódio."}</p>
    </div>`; };
  let vence, placar="";
  if(!t) vence="Ainda sem votos lidos";
  else if(!temVotos) vence="Ainda sem votos lidos";
  else if(lid==="empate"){ vence="Empate"; placar=`${va} a ${vb}`; }
  else { vence=`À frente: versão ${esc(lid||"")}`; placar=`${lid==="B"?vb:va} a ${lid==="B"?va:vb}`; }
  const pp=t?.por_plataforma||{};
  const seloEstado=andamento?`<span class="selo andamento">em andamento</span>`:`<span class="selo">Continuar produção</span>`;
  const contexto=andamento?`Você escolheu a versão ${esc(escolhida||"")}. O pedido foi registrado; os botões ficam desligados para não disparar duas vezes.`
    :"O sistema lê os comentários e mostra quem vai na frente. Você ainda escolhe com qual versão seguir.";
  const btn=(l)=>`<button class="btn sm${escolhida===l?" escolhido":""}" type="button" data-cp-continuar="${l}"${andamento||v10===false||!v?" disabled":""}>Continuar produção com ${l}</button>`;
  return `<article class="cp-card zeca" data-cp-card="${esc(ch)}">
    <div class="cp-topo"><span class="cp-canal">${esc(nomeCanal(ch))}</span>${v&&ehPostado(v)?`<span class="selo fila">votação do ep. postado</span>`:""}${seloEstado}</div>
    <h3>${esc(titulo)}</h3>
    <p class="cp-contexto">${contexto}</p>
    ${andamento?andamentoHTML(ch,ped):""}
    <div class="cp-corpo cp-ab">${versao("A",ops.A)}${versao("B",ops.B)}</div>
    <div class="cp-apuracao destaque">
      <div class="cp-ap-topo"><b class="cp-vence">${vence}</b>${placar?`<span class="cp-placar">${esc(placar)}</span>`:""}${acoesLeitura(ch,t)}</div>
      ${temVotos?`<div class="cp-ap-linhas">
        <div class="cp-ap-linha"><span class="lab">A</span><span class="cp-plats">${platsChips(pp,"a")}</span><b>${va||0} voto${va===1?"":"s"}</b></div>
        <div class="cp-ap-linha"><span class="lab">B</span><span class="cp-plats">${platsChips(pp,"b")}</span><b>${vb||0} voto${vb===1?"":"s"}</b></div>
      </div>`:""}
      <p class="cp-ap-nota"><strong>Conta 1 voto por pessoa.</strong> Comentário repetido da mesma conta não soma de novo.${lid==="empate"?" Os dois botões ficam iguais: quem decide é você.":""} A escolha final continua sendo sua, nos botões abaixo.</p>
      ${falhaLeitura(t)}${avisoBanco()}
    </div>
    <div class="cp-acoes ab">${btn("A")}${btn("B")}</div>
    ${andamento?`<p class="cp-ap-nota">Os botões ficam desligados enquanto a produção roda, para não disparar duas vezes.</p>`:""}
    <p class="aviso cp-msg" role="status"></p>
  </article>`;
}

function sugestoesDe(t){ return Array.isArray(t?.sugestoes)?t.sugestoes:[]; }
function campoValor(ch,t,ped){
  if(ped) return ped.direcao||ped.temas||"";
  if(ch in rascunho) return rascunho[ch];
  return t?.sugestao_texto||"";
}

function cardCurioso(ch,v,t,ped){
  const andamento=!!ped, ss=sugestoesDe(t);
  const titulo=[v?.episode,v?.title].filter(Boolean).join(" — ")||"Nenhum episódio postado ainda";
  const lista=ss.length?ss.map(s=>`<div class="cp-pedido"><b>${esc(s.n??"")}</b><span>${esc(s.frase||("pediram "+(s.rotulo||"")))}<small>${esc(platsTxt(s.por_plataforma))}</small></span></div>`).join("")
    :`<p class="cp-vazio">${t?"Nenhum pedido claro nos comentários lidos.":"Ainda sem leitura dos comentários."}</p>`;
  return `<article class="cp-card curioso" data-cp-card="${esc(ch)}">
    <div class="cp-topo"><span class="cp-canal">${esc(nomeCanal(ch))}</span>${v&&ehPostado(v)?`<span class="selo fila">ep. postado</span>`:""}${andamento?`<span class="selo andamento">em andamento</span>`:`<span class="selo">Continuar produção</span>`}</div>
    <h3>${esc(titulo)}</h3>
    <p class="cp-contexto">${andamento?"Você já disparou a continuação. A direção enviada fica registrada abaixo, e o botão não dispara de novo.":"Escreva a direção da continuação. O que o público pediu nos comentários aparece abaixo e pode preencher o campo."}</p>
    <div class="cp-corpo">
      <div class="cp-sinais"><h4>O que o público pediu ${acoesLeitura(ch,t)}</h4>${lista}
        <p class="cp-ap-nota">Leitura automática dos comentários públicos. 1 pedido por pessoa.</p>${falhaLeitura(t)}${avisoBanco()}</div>
      <label class="cp-campo${andamento?" enviado":""}"><span>${andamento?"Direção enviada":"Direção da continuação"}</span>
        <textarea id="cpCampo" maxlength="2000" placeholder="Ex.: parte 2, foca no twist final"${andamento?" readonly disabled":""}>${esc(campoValor(ch,t,ped))}</textarea>
        ${!andamento&&t?.sugestao_texto?`<small class="cp-sugestao">Sugestão a partir dos comentários. Você pode editar antes de continuar.</small>`:""}</label>
      ${andamento?andamentoHTML(ch,ped):""}
      <div class="cp-acoes simples"><p class="nota">${andamento?"O botão fica desligado enquanto a produção roda, para não disparar duas vezes.":"O clique registra o pedido. Nada é renderizado nem postado sozinho."}</p>
        <button class="btn" type="button" data-cp-continuar=""${andamento||v10===false||!v?" disabled":""}>Continuar produção</button></div>
      <p class="aviso cp-msg" role="status"></p>
    </div>
  </article>`;
}
function platsTxt(pp){
  if(!pp) return "";
  return ["youtube","tiktok","instagram"].filter(p=>pp[p]).map(p=>`${P.PLAT[p]} ${pp[p]}`).join(" · ");
}

function cardIasm(ch,v,t,ped){
  const andamento=!!ped;
  const cobertos=P.videos.filter(x=>x.channel===ch&&ehPostado(x))
    .sort((a,b)=>+new Date(b.produced_at||0)-+new Date(a.produced_at||0)).slice(0,8);
  const ss=sugestoesDe(t);
  const titulo=[v?.episode,v?.title].filter(Boolean).join(" — ")||"Nenhum episódio postado ainda";
  const check=cobertos.length?`<ul>${cobertos.map(x=>`<li><span class="ck">${CK}</span><span>${esc(x.title||x.id)}<small>${esc(x.episode||"")} · já saiu</small></span></li>`).join("")}</ul>`
    :`<p class="cp-vazio">Nenhum episódio postado ainda.</p>`;
  const temas=ss.length?`<div class="cp-temas">${ss.map(s=>`<span class="tema-chip cp-tema">${esc(s.rotulo||"")} <em>${esc(s.n??"")}</em></span>`).join("")}</div>`
    :`<p class="cp-vazio">${t?"Nenhum tema claro nos comentários lidos.":"Ainda sem leitura dos comentários."}</p>`;
  return `<article class="cp-card iasm" data-cp-card="${esc(ch)}">
    <div class="cp-topo"><span class="cp-canal">${esc(nomeCanal(ch))}</span><span class="selo fila">série em andamento</span>${andamento?`<span class="selo andamento">em andamento</span>`:`<span class="selo">Continuar produção</span>`}</div>
    <h3>${esc(titulo)}</h3>
    <p class="cp-contexto">${andamento?"Você já disparou a continuação. Os temas enviados ficam registrados abaixo, e o botão não dispara de novo.":"Os episódios já postados viram o checklist. Os temas mais pedidos nos comentários sugerem os próximos."}</p>
    <div class="cp-corpo">
      <div class="cp-check"><h4>Temas já cobertos</h4>${check}</div>
      <div class="cp-sinais"><h4>Temas mais pedidos nos comentários ${acoesLeitura(ch,t)}</h4>${temas}
        <p class="cp-ap-nota">Esses pedidos sugerem o campo abaixo. 1 pedido por pessoa.</p>${falhaLeitura(t)}${avisoBanco()}</div>
      <label class="cp-campo${andamento?" enviado":""}"><span>${andamento?"Temas enviados":"Próximos temas"}</span>
        <input id="cpCampo" type="text" maxlength="2000" placeholder="Ex.: agentes autônomos, MCP"${andamento?" readonly disabled":""} value="${esc(campoValor(ch,t,ped))}">
        ${!andamento&&t?.sugestao_texto?`<small class="cp-sugestao">Sugestão a partir dos comentários. Você pode editar antes de continuar.</small>`:""}</label>
      ${andamento?andamentoHTML(ch,ped):""}
      <div class="cp-acoes simples"><p class="nota">${andamento?"O botão fica desligado enquanto a produção roda, para não disparar duas vezes.":"O clique registra o pedido. Nada é renderizado nem postado sozinho."}</p>
        <button class="btn" type="button" data-cp-continuar=""${andamento||v10===false||!v?" disabled":""}>Continuar produção</button></div>
      <p class="aviso cp-msg" role="status"></p>
    </div>
  </article>`;
}

function cardHTML(ch){
  const v=origemDoCard(ch), t=tallyDe(ch,v), ped=pedidoAberto(ch,v);
  if(ch==="zeca") return cardZeca(ch,v,t,ped);
  if(ch==="iasm") return cardIasm(ch,v,t,ped);
  return cardCurioso(ch,v,t,ped);
}

/* ---------- encaixe no topo de #roteiroBox ---------- */
function depoisRoteiro(){
  const box=$("#roteiroBox"); if(!box) return;
  const ch=P.canal;
  let slot=box.querySelector(":scope > .cp-slot");
  if(!slot){ slot=document.createElement("div"); slot.className="cp-slot"; box.prepend(slot); }
  else if(slot!==box.firstElementChild) box.prepend(slot);
  const ae=document.activeElement;
  if(ae&&ae.id==="cpCampo"&&slot.contains(ae)) return;   /* não redesenha enquanto digita */
  const h=cardHTML(ch);
  if(h!==cardVisto||!slot.firstElementChild){ cardVisto=h; slot.innerHTML=h; }
  /* fila sem próximos e filtro "Postados" desligado: não mostra embaixo o episódio postado (fica atrás do chip) */
  const its=itensDoCanal(ch), semProximos=its.length>0&&!its.some(v=>!ehPostado(v))&&!postadosAberto[ch];
  box.classList.toggle("cp-sem-proximos",semProximos);
  if(v10===null||Date.now()-ultimoCarregamento>20000) carregar().then(()=>{ if(!carregando) { const h2=cardHTML(P.canal); if(h2!==cardVisto){cardVisto=h2; slot.innerHTML=h2;} } });
}

/* ---------- cliques ---------- */
document.addEventListener("click",async e=>{
  const pc=e.target.closest("[data-cp-postados]");
  if(pc){ const ch=P.canal; postadosAberto[ch]=!postadosAberto[ch]; P.rerenderRoteiro();
    $(`[data-cp-postados]`)?.focus(); return; }

  const at=e.target.closest("[data-cp-atualizar]");
  if(at){
    const ch=at.dataset.cpAtualizar, v=origemDoCard(ch);
    at.disabled=true;
    const {error}=await sb.from("hs3d_comment_refresh").insert({channel:ch,video_id:v?v.id:null});
    if(error){
      P.toast(/5 min|aguarde/i.test(error.message)?"Atualizar agora: aguarde 5 minutos entre leituras.":falta(error)?"Falta rodar a migration_v10_continuar_producao.sql no Supabase.":"Não consegui pedir a leitura: "+error.message,true);
    } else P.toast("Leitura pedida. O Mac lê os comentários na próxima passada (até 2 min).");
    await carregar(true); cardVisto=""; depoisRoteiro(); return;
  }

  const bt=e.target.closest("[data-cp-continuar]");
  if(bt){
    const ch=P.canal, v=origemDoCard(ch), msg=bt.closest(".cp-card")?.querySelector(".cp-msg");
    if(!v){ if(msg){msg.className="aviso erro cp-msg";msg.textContent="Não há episódio de origem para continuar.";} return; }
    if(pedidoAberto(ch,v)){ P.toast("Já existe um pedido de continuação aberto neste canal.",true); return; }
    const escolha=bt.dataset.cpContinuar||null;
    const campo=$("#cpCampo"), txt=(campo?.value||"").trim();
    if(!escolha&&!txt){ if(msg){msg.className="aviso erro cp-msg";msg.textContent=ch==="iasm"?"Escreva os próximos temas antes de continuar.":"Escreva a direção da continuação antes de continuar.";} campo?.focus(); return; }
    const row={channel:ch,source_video_id:v.id,episode:v.episode||null};
    if(escolha) row.escolha=escolha; else if(ch==="iasm") row.temas=txt.slice(0,2000); else row.direcao=txt.slice(0,2000);
    bt.disabled=true; bt.classList.add("carregando");
    const {error}=await sb.from("hs3d_production_requests").insert(row);
    bt.disabled=false; bt.classList.remove("carregando");
    if(error){
      const dup=/duplicate|23505|hs3d_pr_aberto/i.test((error.message||"")+(error.code||""));
      if(msg){msg.className="aviso erro cp-msg";msg.textContent=dup?"Já existe um pedido de continuação aberto neste canal.":falta(error)?"Falta rodar a migration_v10_continuar_producao.sql no Supabase.":"Não consegui registrar o pedido: "+error.message;}
      return;
    }
    delete rascunho[ch];
    P.toast("Pedido de continuação registrado. O Mac recebe e avisa; nada é renderizado nem postado sozinho.");
    await carregar(true); cardVisto=""; depoisRoteiro();
  }
});
document.addEventListener("input",e=>{ if(e.target&&e.target.id==="cpCampo") rascunho[P.canal]=e.target.value; });

window.HS3DContinuar={filtrarFila,chipsHTML,depoisRoteiro,recarregar:()=>carregar(true)};
})();
