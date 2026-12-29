/* Estúdio HS3D — painel de aprovação v2. Só lê/registra no Supabase; NUNCA posta nada nas redes. */
(function(){
"use strict";
const $=s=>document.querySelector(s), $$=s=>Array.from(document.querySelectorAll(s));
/* v7: só links https (nada de javascript:, data:, http:) */
const httpsUrl=u=>{try{const x=new URL(String(u||""));return x.protocol==="https:"?x.href:null;}catch(e){return null;}};
/* anti-clickjacking: o painel não abre dentro de iframe de outro site */
if(window.top!==window.self){try{window.top.location=window.self.location.href;}catch(e){document.documentElement.innerHTML="";throw new Error("frame");}}
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const ST={aguardando:"Aguardando aprovação",aprovado:"Aprovado",reprovado:"Reprovado",postado:"Postado"};
/* canal iasm virou Lendas do Zero (28/12/2026): o que é do formato antigo e não saiu fica no banco, fora da tela */
const ANTIGO_IASM=v=>v.status!=="postado"&&/^iasm\/(r\d+|mapa-0612)\//.test(v.id||"");
const CANAL={curioso:"O Curioso",zeca:"Missão Zeca",iasm:"Lendas do Zero"};
const PLAT={instagram:"Instagram",tiktok:"TikTok",youtube:"YouTube"};
const ETAPAS=[["roteiro","Roteiro"],["edicao","Edição"],["avaliador","Avaliador"],["aguardando","Você"],["aprovado","Aprovado"],["agendado","Agenda"],["postado","Postado"]];
const ETIQ={roteiro:"Roteiro",edicao:"Edição",avaliador:"No Avaliador",aguardando:"Aguardando você",aprovado:"Aprovado",agendado:"Agendado",postado:"Postado"};
const DEC={aprovado:"Aprovado",reprovado:"Reprovado",ajuste:"Ajuste pedido",roteiro_aprovado:"Roteiro aprovado",ideia_roteiro:"Ideia pro roteirista"};
/* só estas decisões mexem na fila do vídeo; roteiro_aprovado / ideia_roteiro (v8) são só do roteiro */
const VIDEO_DEC=["aprovado","reprovado","ajuste"];
const FMT_ST=[["novo","Novo"],["em_criacao","Em criação"],["piloto","Piloto"],["aprovado","Aprovado"]];
const cfg=window.HS3D_CONFIG||{};
const TZ="America/Sao_Paulo", OFF="-03:00"; // Brasil sem horário de verão desde 2019
const fmtData=d=>d?new Date(d).toLocaleString("pt-BR",{timeZone:TZ,day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}):"";
const fmtHora=d=>d?new Date(d).toLocaleTimeString("pt-BR",{timeZone:TZ,hour:"2-digit",minute:"2-digit"}):"";
const hojeSP=()=>new Date().toLocaleDateString("en-CA",{timeZone:TZ});
const diaSP=d=>d?new Date(d).toLocaleDateString("en-CA",{timeZone:TZ}):"";
const paraInput=iso=>{ if(!iso) return ""; const d=new Date(iso); return diaSP(d)+"T"+d.toLocaleTimeString("en-GB",{timeZone:TZ,hour:"2-digit",minute:"2-digit"}); };
const deInput=v=>v?new Date(v+":00"+OFF).toISOString():null;
const slug=t=>String(t||"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_+|_+$/g,"").slice(0,40);
const reduz=matchMedia("(prefers-reduced-motion: reduce)");

function bootErr(msg){const el=$("#boot-error");el.hidden=false;el.textContent=msg;}
if(!window.supabase||!cfg.supabaseUrl){bootErr("Não carreguei a biblioteca do Supabase. Recarregue a página.");return;}
const sb=window.supabase.createClient(cfg.supabaseUrl,cfg.supabaseAnonKey,{
  auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false,storageKey:"hs3d-studio-auth"}});

let postsVid=[],videos=[],decisoes=[],agenda=[],metas=[],metasKv=null,formatos=[],v6=null,canal="curioso",selId={curioso:null,zeca:null,iasm:null};
let canais=[]; /* v9: hs3d_channels (canal novo = 1 linha, sem SQL) */
let filaDisplay={slots:[]}; /* só exibição; nenhum job de postagem lê isto */
let semTabelas=false, v2=null, carregouUmaVez=false, telaAtual="fila";
let validacaoRot=null; /* hs3d_kv "roteiro_validacao": conferência automática do Mac (validar_roteiro.py) */
let comentRot=[], v8=false; /* v8: migration_v8_roteiro.sql (roteiro_md + hs3d_script_comments + decisões de roteiro) */
const urlCache={};
const faltaTabela=e=>e&&/does not exist|schema cache|not find|PGRST205|42P01/i.test(e.message||"");

/* ---------- feedback ---------- */
let toastT;
function toast(t,erro){const el=$("#toast");el.textContent=t;el.className="toast on"+(erro?" erro":"");clearTimeout(toastT);toastT=setTimeout(()=>el.className="toast"+(erro?" erro":""),3200);}
function pulso(btn){btn.classList.remove("ok-pulso");void btn.offsetWidth;btn.classList.add("ok-pulso");}
function stagger(root){ if(!root) return; Array.from(root.children).forEach((c,i)=>{c.style.setProperty("--i",Math.min(i,12));c.classList.add("entra");}); }

/* ---------- login ---------- */
/* P33: 402 (cota/pagamento do Supabase) ou rede caída = serviço indisponível, não tela de login.
   Senha errada (400/401, "invalid login") NÃO entra aqui. 502/503/504 contam como serviço fora. */
function falhaServico(err){
  if(!err) return false;
  const st=Number(err.status||err.statusCode||err.code);
  if(st===402||st===502||st===503||st===504) return true;
  if(/^(AbortError|TimeoutError|AuthRetryableFetchError)$/.test(err.name||"")) return true;
  return /\b402\b|payment required|failed to fetch|fetch failed|networkerror|network request failed|load failed|timed? ?out|timeout/i.test(String(err.message||err));
}
let servicoFora=false, checagemPronta=false;
async function checarServico(){
  try{
    const r=await sb.from("hs3d_videos").select("id").limit(1);
    if(r.error&&falhaServico({status:r.status,name:r.error.name,message:r.error.message})){ mostrarServicoIndisponivel(); return false; }
    return true;
  }catch(e){ mostrarServicoIndisponivel(); return false; }
}
/* ---------- P45: código de 6 dígitos (MFA/TOTP do Supabase) ----------
   (1) Login: depois da senha, se a conta já tem um código ativado e a sessão ainda está em aal1
       (getAuthenticatorAssuranceLevel: currentLevel=aal1, nextLevel=aal2), pede o código
       (challenge + verify) e só então abre o painel. Vale também para quem recarrega a página.
   (2) Primeira vez sem código: logo depois do login aparece "Ativar código de 6 dígitos"
       (enroll -> QR code + chave -> código -> challenge + verify). Dá pra adiar com "Agora não".
   (3) Depois: menu "Conta" no topo > "Código de 6 dígitos" (tela-conta): ver o status, ativar, trocar ou remover.
   Nada do código nem do segredo do QR é guardado (nem localStorage, nem log). */
const MFA_ADIADO="hs3d-mfa-adiado";
function mfaAdiado(){ try{ return localStorage.getItem(MFA_ADIADO)==="1"; }catch(e){ return false; } }
function marcarMfaAdiado(v){ try{ v?localStorage.setItem(MFA_ADIADO,"1"):localStorage.removeItem(MFA_ADIADO); }catch(e){} }
/* regra pura (testada em tests/p45_mfa.test.mjs) */
function decidirEntradaMfa(aal,adiado){
  const atual=aal&&aal.currentLevel, prox=aal&&aal.nextLevel;
  if(prox==="aal2"&&atual!=="aal2") return "codigo";
  if(prox!=="aal2"&&!adiado) return "ativar";
  return "app";
}
const soDigitos=v=>String(v||"").replace(/\D/g,"").slice(0,6);
/* o supabase-js devolve o QR como "data:image/svg+xml;utf-8,<svg…>"; codifica o SVG para o <img> */
function qrParaImg(qr){
  const s=String(qr||""), m=s.match(/^data:image\/svg\+xml[^,]*,/i);
  if(m){ const corpo=s.slice(m[0].length); let svg=corpo; try{ svg=decodeURIComponent(corpo); }catch(e){}
    return "data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg); }
  if(/^\s*<svg/i.test(s)) return "data:image/svg+xml;charset=utf-8,"+encodeURIComponent(s);
  return /^data:image\/(png|jpeg|gif|webp);base64,/i.test(s)?s:"";
}
function erroMfa(err,padrao){
  const m=String(err&&(err.message||err.msg)||err||"");
  if(/invalid.*code|code.*invalid|mfa_verification_failed|expired/i.test(m)) return "Código errado ou vencido. Confira o app autenticador e tente de novo.";
  if(/aal2 required|insufficient.*aal/i.test(m)) return "Para isso, saia e entre de novo digitando o código de 6 dígitos.";
  if(/too many|rate limit|429/i.test(m)) return "Muitas tentativas. Espere um pouco e tente de novo.";
  if(/disabled|not enabled/i.test(m)) return "O código de 6 dígitos não está ligado no projeto Supabase.";
  return padrao+(m?" ("+m+")":"");
}
async function fatoresMfa(){
  const r=await sb.auth.mfa.listFactors();
  if(r.error) throw r.error;
  const d=r.data||{}, totp=d.totp||[];
  const pendentes=(d.all||[]).filter(f=>f.factor_type==="totp"&&f.status!=="verified");
  return {verificado:totp.find(f=>f.status==="verified")||null, pendentes};
}
async function limparPendentes(lista){ for(const f of lista||[]){ try{ await sb.auth.mfa.unenroll({factorId:f.id}); }catch(e){} } }
/* challenge + verify (o código vale ~30 s) */
async function conferirCodigo(factorId,codigo){
  const c=await sb.auth.mfa.challenge({factorId});
  if(c.error) return c.error;
  const v=await sb.auth.mfa.verify({factorId,challengeId:c.data.id,code:codigo});
  return v.error||null;
}
let mfaEnroll=null; /* {id, qr, secret, trocaDe} do cadastro em andamento; só em memória */
const PORTAS=["#tela-login","#tela-servico","#tela-mfa-codigo","#tela-mfa-ativar"];
function mostrarPorta(id){
  PORTAS.forEach(s=>{ const el=$(s); if(el) el.classList.remove("on"); });
  $("#app").hidden=true; if(id) $(id).classList.add("on");
}
function mostrarLogin(){ if(servicoFora) return mostrarServicoIndisponivel(); mostrarPorta("#tela-login"); }
function mostrarServicoIndisponivel(){ servicoFora=true; mostrarPorta("#tela-servico"); }
function mostrarCodigoLogin(){
  servicoFora=false; mostrarPorta("#tela-mfa-codigo");
  const i=$("#mfaCodigo"); i.value=""; $("#mfaCodigoMsg").textContent=""; setTimeout(()=>i.focus(),0);
}
function mostrarAtivarPrimeiraVez(){ servicoFora=false; mostrarPorta("#tela-mfa-ativar"); iniciarEnroll(null,false); }
function mostrarApp(session){
  servicoFora=false; sessaoVista=true;
  PORTAS.forEach(s=>{ const el=$(s); if(el) el.classList.remove("on"); });
  $("#app").hidden=false;
  $("#quem").textContent=session?.user?.email||"";
  carregarTudo(); carregarNumeros(); ligarRealtime();
}
/* decide o que mostrar para uma sessão: painel, código do login ou ativar (primeira vez) */
let decisaoSeq=0;
async function decidirEntrada(session){
  if(mfaEtapa==="codigo") return;          /* esperando o código: não abre o painel por causa de outro evento */
  if(sessaoVista&&mfaEtapa==="app") return; /* painel já aberto */
  const meu=++decisaoSeq;
  let passo="app";
  try{
    const r=await sb.auth.mfa.getAuthenticatorAssuranceLevel();
    if(r.error) throw r.error;
    passo=decidirEntradaMfa(r.data,mfaAdiado());
  }catch(e){
    if(meu!==decisaoSeq) return;
    /* sem conseguir conferir: se for serviço fora, mostra o aviso; senão não arrisca abrir o painel sem o código */
    if(falhaServico(e)) return mostrarServicoIndisponivel();
    mostrarPorta("#tela-login"); const msg=$("#loginMsg"); msg.className="aviso erro";
    msg.textContent="Não consegui conferir o código de 6 dígitos. Tente entrar de novo."; return;
  }
  if(meu!==decisaoSeq) return;
  if(passo==="ativar"&&mfaEtapa==="ativar") return; /* já está na tela de ativar: não gera outro QR */
  mfaEtapa=passo;
  if(passo==="codigo") return mostrarCodigoLogin();
  if(passo==="ativar") return mostrarAtivarPrimeiraVez();
  mostrarApp(session);
}
let mfaEtapa=null;
async function tentarDeNovo(){
  const ok=await checarServico();
  if(!ok) return;
  servicoFora=false;
  $("#tela-servico").classList.remove("on");
  if(sessaoVista){ $("#app").hidden=false; carregarTudo(); return; }
  try{
    const {data,error}=await sb.auth.getSession();
    if(error&&falhaServico(error)) mostrarServicoIndisponivel();
    else if(data.session){ await decidirEntrada(data.session); }
    else mostrarLogin();
  }catch(e){ falhaServico(e)?mostrarServicoIndisponivel():mostrarLogin(); }
}
$("#verSenha").addEventListener("change",e=>{$("#senha").type=e.target.checked?"text":"password";});
$("#fLogin").addEventListener("submit",async e=>{
  e.preventDefault();
  const email=$("#email").value.trim(), senha=$("#senha").value;
  const msg=$("#loginMsg"); msg.className="aviso";
  if(!email||!senha){msg.textContent="Preencha e-mail e senha.";return;}
  $("#btnEntrar").disabled=true; $("#btnEntrar").classList.add("carregando"); msg.textContent="Entrando…";
  let error;
  try{ ({error}=await sb.auth.signInWithPassword({email,password:senha})); }catch(x){ error=x; }
  $("#btnEntrar").disabled=false; $("#btnEntrar").classList.remove("carregando");
  if(error&&falhaServico(error)){msg.textContent="";mostrarServicoIndisponivel();return;}
  if(error){msg.className="aviso erro";msg.textContent=/invalid/i.test(error.message)?"E-mail ou senha incorretos.":"Não consegui entrar: "+error.message;}
  else {msg.textContent="";$("#senha").value="";}
});
async function sair(){ mfaEtapa=null; mfaEnroll=null; decisaoSeq++; try{ await sb.auth.signOut(); }catch(e){} sessaoVista=false; mostrarLogin(); }
$("#btnSair").addEventListener("click",sair);
$("#contaSair").addEventListener("click",sair);
$("#mfaCodigoSair").addEventListener("click",sair);
let sessaoVista=false;
sb.auth.onAuthStateChange((ev,session)=>{
  if(ev==="SIGNED_OUT"||!session){ sessaoVista=false; mfaEtapa=null; mfaEnroll=null; decisaoSeq++; if(checagemPronta) mostrarLogin(); return; }
  decidirEntrada(session);
});
$("#tentarDeNovo").addEventListener("click",tentarDeNovo);
(async function iniciarPainel(){
  const ok=await checarServico();
  checagemPronta=true;
  if(!ok) return;
  try{
    const {data,error}=await sb.auth.getSession();
    if(error&&falhaServico(error)){ mostrarServicoIndisponivel(); return; }
    if(data.session) await decidirEntrada(data.session); else mostrarLogin();
  }catch(e){ falhaServico(e)?mostrarServicoIndisponivel():mostrarLogin(); }
})();

/* --- código no login --- */
$("#mfaCodigo").addEventListener("input",e=>{ e.target.value=soDigitos(e.target.value); });
$("#fMfaCodigo").addEventListener("submit",async e=>{
  e.preventDefault();
  const codigo=soDigitos($("#mfaCodigo").value), msg=$("#mfaCodigoMsg"), btn=$("#btnMfaCodigo");
  msg.className="aviso";
  if(codigo.length!==6){ msg.className="aviso erro"; msg.textContent="Digite os 6 números do app autenticador."; return; }
  btn.disabled=true; btn.classList.add("carregando"); msg.textContent="Conferindo…";
  try{
    const {verificado}=await fatoresMfa();
    if(!verificado){ mfaEtapa=null; const s=(await sb.auth.getSession()).data.session; return decidirEntrada(s); }
    const err=await conferirCodigo(verificado.id,codigo);
    if(err){
      if(falhaServico(err)){ mostrarServicoIndisponivel(); return; }
      msg.className="aviso erro"; msg.textContent=erroMfa(err,"Não consegui conferir o código."); $("#mfaCodigo").select(); return;
    }
    $("#mfaCodigo").value=""; msg.textContent="";
    mfaEtapa=null;
    const s=(await sb.auth.getSession()).data.session;
    await decidirEntrada(s);
  }catch(x){
    if(falhaServico(x)){ mostrarServicoIndisponivel(); return; }
    msg.className="aviso erro"; msg.textContent=erroMfa(x,"Não consegui conferir o código.");
  }finally{ btn.disabled=false; btn.classList.remove("carregando"); }
});

/* --- ativar / trocar (QR code) --- */
function htmlEnroll(troca){
  return `<ol class="mfa-passos">
      <li>Abra o app autenticador no celular (Google Authenticator, Microsoft Authenticator, 1Password…).</li>
      <li>Escaneie o QR code abaixo.</li>
      <li>Digite aqui o código de 6 dígitos que aparecer no app.</li>
    </ol>
    <div class="mfa-qr"><img id="mfaQr" alt="QR code para o app autenticador"></div>
    <details class="mfa-manual"><summary>Não consegue escanear? Digite a chave à mão</summary>
      <code class="mfa-segredo" id="mfaSegredo"></code></details>
    <form id="fMfaAtivar" novalidate>
      <label class="campo"><span>Código de 6 dígitos do app</span><input id="mfaAtivarCodigo" class="mfa-codigo" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]*" maxlength="7" required></label>
      <div class="mfa-acoes">
        <button class="btn" type="submit">Confirmar e ativar</button>
        <button class="btn fantasma" type="button" id="mfaAdiar">${troca?"Cancelar troca":"Agora não"}</button>
      </div>
      <p class="aviso" id="mfaAtivarMsg" role="status"></p>
    </form>`;
}
/* alvo: "primeira" = tela cheia depois do login; "conta" = dentro de Conta › Código de 6 dígitos */
let mfaAlvo="primeira";
async function iniciarEnroll(trocaDe,naConta){
  mfaAlvo=naConta?"conta":"primeira";
  const box=naConta?$("#contaMfaBox"):$("#mfaAtivarConteudo");
  if(!naConta) $("#mfaAtivarTit").textContent=trocaDe?"Trocar código de 6 dígitos":"Ativar código de 6 dígitos";
  box.innerHTML=`<p class="nota">Preparando o QR code…</p>`;
  try{
    const f=await fatoresMfa();
    await limparPendentes(f.pendentes.filter(x=>!mfaEnroll||x.id!==mfaEnroll.id));
    const r=await sb.auth.mfa.enroll({factorType:"totp",friendlyName:"Estúdio HS 3D "+new Date().toISOString().slice(0,16).replace("T"," ")});
    if(r.error) throw r.error;
    const t=r.data.totp||{};
    mfaEnroll={id:r.data.id, qr:qrParaImg(t.qr_code), secret:t.secret||"", trocaDe:trocaDe||null};
    box.innerHTML=(naConta?`<h2 class="sub2">${trocaDe?"Trocar o código":"Ativar o código"}</h2>`:"")+htmlEnroll(!!trocaDe);
    const img=box.querySelector("#mfaQr"); if(mfaEnroll.qr) img.src=mfaEnroll.qr; else img.parentElement.hidden=true;
    box.querySelector("#mfaSegredo").textContent=mfaEnroll.secret;
  }catch(e){
    /* falha ao preparar o QR (ex.: 500 em /auth/v1/factors) NÃO é "serviço fora": mostra o erro com "Agora não", senão o login fica travado sem saída */
    box.innerHTML=`<p class="aviso erro" role="alert">${esc(erroMfa(e,"Não consegui preparar o QR code."))}</p>
      <div class="mfa-acoes"><button class="btn fantasma" type="button" id="mfaAdiar">${naConta?"Voltar":"Agora não"}</button></div>`;
  }
}
async function cancelarEnroll(){
  const pend=mfaEnroll; mfaEnroll=null;
  if(pend){ try{ await sb.auth.mfa.unenroll({factorId:pend.id}); }catch(e){} }
  if(mfaAlvo==="conta"){ renderConta(); return; }
  marcarMfaAdiado(true);
  const s=(await sb.auth.getSession()).data.session;
  mfaEtapa=null; if(s){ mfaEtapa="app"; mostrarApp(s); } else mostrarLogin();
}
async function confirmarEnroll(form){
  const inp=form.querySelector("#mfaAtivarCodigo"), msg=form.querySelector("#mfaAtivarMsg"), btn=form.querySelector("[type=submit]");
  const codigo=soDigitos(inp.value); msg.className="aviso";
  if(!mfaEnroll){ msg.className="aviso erro"; msg.textContent="O QR code ainda não está pronto."; return; }
  if(codigo.length!==6){ msg.className="aviso erro"; msg.textContent="Digite os 6 números do app autenticador."; return; }
  btn.disabled=true; btn.classList.add("carregando"); msg.textContent="Conferindo…";
  try{
    const err=await conferirCodigo(mfaEnroll.id,codigo);
    if(err){
      if(falhaServico(err)) return mostrarServicoIndisponivel();
      msg.className="aviso erro"; msg.textContent=erroMfa(err,"Não consegui conferir o código."); inp.select(); return;
    }
    const trocaDe=mfaEnroll.trocaDe, alvo=mfaAlvo; mfaEnroll=null; inp.value="";
    marcarMfaAdiado(false);
    if(trocaDe){
      const u=await sb.auth.mfa.unenroll({factorId:trocaDe});
      if(u.error) toast("O código novo foi ativado, mas não consegui remover o antigo: "+u.error.message,true);
    }
    toast(trocaDe?"Código trocado. Use o novo no próximo login.":"Código de 6 dígitos ativado. No próximo login o painel vai pedir o código.");
    if(alvo==="conta"){ renderConta(); return; }
    const s=(await sb.auth.getSession()).data.session;
    mfaEtapa="app"; if(s) mostrarApp(s); else mostrarLogin();
  }catch(x){
    if(falhaServico(x)) return mostrarServicoIndisponivel();
    msg.className="aviso erro"; msg.textContent=erroMfa(x,"Não consegui conferir o código.");
  }finally{ btn.disabled=false; btn.classList.remove("carregando"); }
}
document.addEventListener("submit",e=>{ if(e.target&&e.target.id==="fMfaAtivar"){ e.preventDefault(); confirmarEnroll(e.target); } });
document.addEventListener("input",e=>{ if(e.target&&e.target.id==="mfaAtivarCodigo") e.target.value=soDigitos(e.target.value); });
document.addEventListener("click",e=>{ if(e.target.closest("#mfaAdiar")) cancelarEnroll(); });

/* --- Conta › Código de 6 dígitos --- */
let contaRemoverPede=false;
async function renderConta(){
  const box=$("#contaMfaBox"); contaRemoverPede=false;
  box.innerHTML=`<p class="nota">Conferindo…</p>`;
  let f;
  try{ f=await fatoresMfa(); }
  catch(e){
    if(falhaServico(e)) return mostrarServicoIndisponivel();
    box.innerHTML=`<p class="aviso erro">${esc(erroMfa(e,"Não consegui ver o status do código."))}</p><div class="mfa-acoes"><button class="btn sm fantasma" type="button" data-conta="atualizar">Tentar de novo</button></div>`;
    return;
  }
  if(f.verificado){
    const desde=f.verificado.updated_at||f.verificado.created_at;
    box.innerHTML=`<p class="conta-status ativo"><i class="pt" aria-hidden="true"></i><b>Ativado</b></p>
      <p class="nota">No login, depois da senha, o painel pede o código de 6 dígitos do app autenticador.${desde?" Ativado em "+esc(fmtData(desde))+".":""}</p>
      <div class="mfa-acoes">
        <button class="btn sm meio" type="button" data-conta="trocar">Trocar código</button>
        <button class="btn sm nao" type="button" data-conta="remover">Remover código</button>
      </div><div id="contaConfirma"></div>`;
    box.dataset.fator=f.verificado.id;
  }else{
    delete box.dataset.fator;
    box.innerHTML=`<p class="conta-status"><i class="pt" aria-hidden="true"></i><b>Não ativado</b></p>
      <p class="nota">Hoje o painel entra só com e-mail e senha. Ative o código para ter a segunda trava.</p>
      <div class="mfa-acoes"><button class="btn sm" type="button" data-conta="ativar">Ativar código de 6 dígitos</button></div>`;
  }
}
async function removerFator(){
  const box=$("#contaMfaBox"), id=box.dataset.fator; if(!id) return;
  try{
    const u=await sb.auth.mfa.unenroll({factorId:id});
    if(u.error) throw u.error;
    marcarMfaAdiado(true); /* não mostrar a tela de ativar sozinha logo depois de remover */
    toast("Código de 6 dígitos removido. O login volta a ser só com e-mail e senha.");
    renderConta();
  }catch(e){
    if(falhaServico(e)) return mostrarServicoIndisponivel();
    toast(erroMfa(e,"Não consegui remover o código."),true);
  }
}
document.addEventListener("click",e=>{
  const b=e.target.closest("[data-conta]"); if(!b) return;
  const a=b.dataset.conta, box=$("#contaMfaBox");
  if(a==="ativar") return iniciarEnroll(null,true);
  if(a==="trocar") return iniciarEnroll(box.dataset.fator||null,true);
  if(a==="atualizar") return renderConta();
  if(a==="remover"){
    $("#contaConfirma").innerHTML=`<p class="aviso">Remover o código? O login volta a ser só com e-mail e senha.</p>
      <div class="mfa-acoes"><button class="btn sm nao" type="button" data-conta="remover-sim">Sim, remover</button><button class="btn sm fantasma" type="button" data-conta="remover-nao">Cancelar</button></div>`;
    return;
  }
  if(a==="remover-sim") return removerFator();
  if(a==="remover-nao"){ $("#contaConfirma").innerHTML=""; }
});

/* menu Conta (topo) */
function fecharConta(foco){
  const m=$("#contaMenu"); if(m.hidden) return;
  m.hidden=true; $("#btnConta").setAttribute("aria-expanded","false"); if(foco) $("#btnConta").focus();
}
$("#btnConta").addEventListener("click",()=>{
  const m=$("#contaMenu"); if(!m.hidden) return fecharConta(true);
  m.hidden=false; $("#btnConta").setAttribute("aria-expanded","true"); m.querySelector("[role=menuitem]").focus();
});
document.addEventListener("keydown",e=>{ if(e.key==="Escape"&&!$("#contaMenu").hidden){ e.preventDefault(); fecharConta(true); } });
document.addEventListener("click",e=>{ if(!e.target.closest("#contaMenu,#btnConta")) fecharConta(); if(e.target.closest("#contaMenu [data-ir]")) fecharConta(); });

/* ---------- navegação ---------- */
function ir(t){
  telaAtual=t; fecharMenu();
  $$(".tela").forEach(s=>{ if(s.id!=="tela-login"&&s.id!=="tela-servico"&&s.id!=="tela-mfa-codigo"&&s.id!=="tela-mfa-ativar") s.classList.toggle("on",s.id==="tela-"+t); });
  marcaRail();
  if(t!=="fila"){const v=$("#video"); if(!v.paused) v.pause();}
  scrollTo({top:0,behavior:reduz.matches?"auto":"smooth"});
  if(t==="conta") renderConta(); if(t==="metas") renderMetas(); if(t==="diario") carregarDiario(); if(t==="novo") carregarPedidos(); if(t==="hoje") renderHoje(); if(t==="numeros") carregarNumeros(); if(t==="canais") renderCanais();
  if(t==="fila"){ renderHojeMini(); renderNumerosMini(false); }
}
/* rail: ícone ativo; os dois atalhos de "Novo" acendem conforme o modo aberto */
function marcaRail(){
  const m=$(".modo").dataset.ativo||"link";
  $$(".rail [data-ir]").forEach(b=>b.setAttribute("aria-current",b.dataset.ir===telaAtual&&(!b.dataset.novo||b.dataset.novo===m)?"page":"false"));
  $("#railMais").setAttribute("aria-current",telaAtual==="diario"?"page":"false");
}
/* rail: "⋯" abre um menu pequeno com as telas dos agentes (Diário). Esc fecha e devolve o foco. */
function fecharMenu(foco){
  const m=$("#railMenu"); if(m.hidden) return;
  m.hidden=true; $("#railMais").setAttribute("aria-expanded","false"); if(foco) $("#railMais").focus();
}
$("#railMais").addEventListener("click",()=>{
  const m=$("#railMenu"); if(!m.hidden) return fecharMenu(true);
  m.hidden=false; $("#railMais").setAttribute("aria-expanded","true"); m.querySelector("[role=menuitem]").focus();
});
document.addEventListener("keydown",e=>{ if(e.key==="Escape"&&!$("#railMenu").hidden){ e.preventDefault(); fecharMenu(true); } });
document.addEventListener("click",e=>{ if(!e.target.closest("#railMenu,#railMais")) fecharMenu(); });

/* ---------- home: abas Contas | Desenho | Roteiro (Desenho abre primeiro) ---------- */
const ABAS=["contas","desenho","roteiro"]; let aba="desenho";
function irAba(n,foco){
  aba=n; $("#abas").style.setProperty("--i",ABAS.indexOf(n));
  $$("#abas [role=tab]").forEach(b=>{const on=b.dataset.aba===n; b.setAttribute("aria-selected",on); b.tabIndex=on?0:-1; if(on&&foco) b.focus();});
  ABAS.forEach(x=>{const p=$("#aba-"+x); p.hidden=x!==n; p.classList.toggle("on",x===n);});
  if(n!=="desenho"){const v=$("#video"); if(!v.paused) v.pause();}
  if(n==="contas") renderContas(true); if(n==="roteiro") renderRoteiro(true);
}
$("#abas").addEventListener("click",e=>{const b=e.target.closest("[role=tab]"); if(b&&b.dataset.aba!==aba) irAba(b.dataset.aba);});
$("#abas").addEventListener("keydown",e=>{
  const i=ABAS.indexOf(aba), j={ArrowRight:(i+1)%3,ArrowLeft:(i+2)%3,Home:0,End:2}[e.key];
  if(j==null) return; e.preventDefault(); irAba(ABAS[j],true);
});
document.addEventListener("click",e=>{
  const b=e.target.closest("[data-ir],[data-canal],[data-vid]"); if(!b) return;
  if(b.dataset.ir){ if(b.dataset.novo) modo(b.dataset.novo); return ir(b.dataset.ir); }
  if(b.dataset.canal){ if(b.dataset.canal===canal) return; canal=b.dataset.canal;
    if(numCanal!==canal&&contas.some(c=>c.channel===canal)){ numCanal=canal; renderNumeros(true); } // os números da home acompanham o canal
    const pn=$("#aba-"+aba); pn.classList.remove("troca"); void pn.offsetWidth; pn.classList.add("troca"); }
  else { if(selId[canal]===b.dataset.vid) return; selId[canal]=b.dataset.vid; }
  $("#coment").value=""; aviso(""); renderFila();
});

/* ---------- alerta de saúde da esteira (hs3d_kv.alerta, escrito pelo worker do Mac) ---------- */
async function mostrarAlerta(){
  const {data}=await sb.from("hs3d_kv").select("value").eq("key","alerta").maybeSingle();
  let el=$("#alertaSaude");
  const its=(data?.value?.ativo&&data.value.itens)||[];
  if(!its.length){ if(el) el.hidden=true; return; }
  if(!el){ el=document.createElement("div"); el.id="alertaSaude"; el.setAttribute("role","alert");
    el.style.cssText="background:#7a1d1d;color:#fff;padding:10px 14px;font-size:14px;line-height:1.35;border-bottom:1px solid #b33";
    $("#app").prepend(el); }
  el.hidden=false;
  el.textContent="";
  its.forEach(i=>{const p=document.createElement("p"); p.style.margin="2px 0"; p.textContent="⚠ "+String(i.msg||""); el.appendChild(p);});
}

/* ---------- dados ---------- */
let carregando=false;
let postagemKv=null;
async function carregarTudo(){
  if(carregando) return; carregando=true;
  try{
    const r=await sb.from("hs3d_videos").select("*").order("produced_at",{ascending:false,nullsFirst:true});
    if(r.error&&falhaServico({status:r.status,name:r.error.name,message:r.error.message})){ mostrarServicoIndisponivel(); return; }
    if(r.error){ semTabelas=faltaTabela(r.error); videos=[];
      $("#vazio").hidden=false;
      $("#vazio").textContent=semTabelas?"As tabelas do painel ainda não foram criadas no Supabase (falta colar o schema.sql no SQL Editor).":"Erro ao carregar a fila: "+r.error.message; }
    else { semTabelas=false; videos=(r.data||[]).filter(v=>!ANTIGO_IASM(v)); }
    const [d,a,m,k,fm,sc,pv,fd,chs,vr,pg]=await Promise.all([
      sb.from("hs3d_decisions").select("*").order("created_at",{ascending:false}).limit(1000),
      sb.from("hs3d_schedule").select("*").order("scheduled_at",{ascending:true}).limit(500),
      sb.from("hs3d_metas").select("*").order("ordem",{ascending:true}).order("created_at",{ascending:true}),
      sb.from("hs3d_kv").select("*").eq("key","metas").maybeSingle(),
      sb.from("hs3d_formats").select("*"),
      sb.from("hs3d_script_comments").select("*").order("created_at",{ascending:false}).limit(1000),
      /* postados de verdade: vídeos que a coleta (agentes nos portais + números públicos) achou nas redes */
      sb.from("hs3d_stats").select("channel,platform,source,video_ref,video_title,video_date,captured_at").eq("scope","video").order("captured_at",{ascending:true}).limit(10000),
      /* fila só de exibição (data/fila_display.json). Nenhum job de postagem lê este arquivo. */
      fetch("data/fila_display.json?v=1",{cache:"no-store"}).then(r=>r.ok?r.json():{slots:[]}).catch(()=>({slots:[]})),
      /* v9: lista de canais vem do banco; sem a tabela, fica a lista fixa (CANAL) */
      sb.from("hs3d_channels").select("*").order("ordem",{ascending:true}).order("id",{ascending:true}),
      sb.from("hs3d_kv").select("value").eq("key","roteiro_validacao").maybeSingle(),
      sb.from("hs3d_kv").select("value").eq("key","postagem").maybeSingle()]);
    const fora=[r,d,a,m,k,fm,sc,pv,chs].find(x=>x&&x.error&&falhaServico({status:x.status,name:x.error.name,message:x.error.message}));
    if(fora){ mostrarServicoIndisponivel(); return; }
    aplicarCanais(chs&&!chs.error?chs.data:null);
    decisoes=d.error?[]:(d.data||[]);
    mostrarAlerta();
    v2=!(faltaTabela(a.error)||faltaTabela(m.error));
    agenda=a.error?[]:(a.data||[]);
    metas=m.error?[]:(m.data||[]);
    metasKv=k.error?null:k.data;
    v6=!fm.error; formatos=fm.error?[]:(fm.data||[]);
    /* v8 só liga com a tabela nova E a coluna roteiro_md; sem migration a aba volta ao modo antigo */
    comentRot=sc.error?[]:(sc.data||[]);
    if(vr&&!vr.error) validacaoRot=vr.data?.value||null;
    if(pg&&!pg.error) postagemKv=pg.data?.value||null;
    if(!pv.error){ postsVid=pv.data||[]; postadosCache=null; }
    filaDisplay=(fd&&Array.isArray(fd.slots))?fd:{slots:[]};
    v8=!sc.error&&!semTabelas&&(!videos.length||Object.prototype.hasOwnProperty.call(videos[0],"roteiro_md"));
    $("#faixaV2").hidden=v2||semTabelas;
    $("#faixaV2").textContent="Falta rodar o migration_v2.sql no Supabase (projeto hs3d › SQL Editor). Até lá: metas, agenda e “Criar do zero” ficam só para leitura.";
  }catch(e){ if(falhaServico(e)){ mostrarServicoIndisponivel(); return; } throw e;
  } finally { carregando=false; carregouUmaVez=true; $("#skFila").hidden=true; }
  renderFila(); renderHojeMini(); renderCalMini();
  if(telaAtual==="hoje") renderHoje();
  if(telaAtual==="metas") atualizarProgressoMetas();
}
async function assinar(path){
  const c=urlCache[path]; if(c&&c.exp>Date.now()) return c.url;
  const {data}=await sb.storage.from(cfg.bucket).createSignedUrl(path,3600);
  if(data?.signedUrl) urlCache[path]={url:data.signedUrl,exp:Date.now()+50*60*1000};
  return data?.signedUrl||null;
}
async function urlPrevia(v){
  if(!v.preview_path) return null;
  const u=await assinar(v.preview_path);
  return u||((v.preview_url&&(!v.preview_url_expires||new Date(v.preview_url_expires)>new Date()))?v.preview_url:null);
}
const urlPoster=v=>v.preview_path?assinar(v.preview_path.replace(/\.mp4$/,".jpg")):Promise.resolve(null);

/* ---------- etapa da esteira ---------- */
const agendaDe=id=>agenda.filter(s=>s.video_id===id);
function etapa(v){
  let e=v.stage;
  if(v.status==="postado") return "postado";
  const ult=decisoes.find(d=>d.video_id===v.id&&VIDEO_DEC.includes(d.decision));
  if(ult&&(ult.decision==="ajuste"||ult.decision==="reprovado")&&(!v.produced_at||new Date(ult.created_at)>new Date(v.produced_at))) return "edicao";
  if(!e){
    if(v.status==="aprovado") e="aprovado";
    else if(v.status==="reprovado") e="edicao";
    else if(!v.preview_path) e="edicao";
    else e=(v.avaliador_md||"").trim()?"aguardando":"avaliador";
  }
  if(e==="aprovado"&&agendaDe(v.id).some(s=>new Date(s.scheduled_at)>=new Date())) e="agendado"; // "Agendado" só com horário que ainda vai chegar
  return e;
}
function stepperHTML(v){
  const e=etapa(v), i=Math.max(0,ETAPAS.findIndex(x=>x[0]===e));
  const volta=v.status==="reprovado";
  return `<li class="trilho" aria-hidden="true"><span style="--p:${i/(ETAPAS.length-1)}"></span></li>`+
    ETAPAS.map(([k,n],j)=>`<li class="${j<i?"feito":j===i?"atual"+(volta?" volta":""):""}"${j===i?' aria-current="step"':""}><i></i><span>${n}</span></li>`).join("");
}
/* ---------- fila ---------- */
const aviso=(t,erro)=>{const a=$("#aviso");a.textContent=t;a.className="aviso"+(erro?" erro":"");};
const dur=s=>{s=Math.round(+s||0);return s?Math.floor(s/60)+":"+String(s%60).padStart(2,"0"):"";};
let ultimoVideo=null, ultimoAgenda=null;
const aguardandoN=k=>videos.filter(v=>v.channel===k&&v.status==="aguardando"&&v.preview_path&&etapa(v)==="aguardando").length;
function bolinha(el,n,rot){ el.hidden=!n; el.textContent=n||""; el.setAttribute("aria-label",n+" "+rot); }
async function renderFila(){
  for(const k of Object.keys(CANAL)){
    const n=aguardandoN(k);
    if(!$("#n-"+k)) continue;
    $("#n-"+k).textContent=n?", "+n+" aguardando você":(videos.some(v=>v.channel===k)?", nada aguardando":", sem vídeos ainda");
  }
  bolinha($("#bDesenho"),aguardandoN(canal),"aguardando você");
  bolinha($("#bRoteiro"),roteirosDe(canal).length,"esperando você");
  renderContas(); renderRoteiro();
  $$("[data-canal]").forEach(b=>b.setAttribute("aria-pressed",b.dataset.canal===canal));
  const its=videos.filter(v=>v.channel===canal);  // canais nunca se misturam
  $("#fila").hidden=!its.length;
  if(!semTabelas){ $("#vazio").hidden=!!its.length; if(!its.length) $("#vazio").textContent="Nenhum vídeo de "+CANAL[canal]+" saiu da esteira ainda."; }
  if(!its.length) return;
  if(!its.find(v=>v.id===selId[canal])) selId[canal]=(its.find(v=>v.status==="aguardando"&&v.preview_path)||its.find(v=>v.preview_path)||its[0]).id;
  const it=its.find(v=>v.id===selId[canal]);
  /* "Próximos na esteira": só o que está em avaliação ou em ajuste (etapas avaliador, aguardando, edicao —
     edicao inclui ajuste/reprovado sendo refeito). Fora: roteiro, aprovado, agendado e postado. */
  const ETAPAS_PROX=["avaliador","aguardando","edicao"];
  const prox=its.filter(v=>v.status!=="aprovado"&&v.status!=="postado"&&ETAPAS_PROX.includes(etapa(v))) // status manda: aprovado/postado nunca entram, mesmo com etapa antiga
    .sort((a,b)=>ETAPAS_PROX.indexOf(etapa(b))-ETAPAS_PROX.indexOf(etapa(a))||quando(b)-quando(a));
  const chaveLista=canal+prox.map(v=>v.id+etapa(v)).join(), novaLista=$("#lista").dataset.k!==chaveLista;
  $("#lista").innerHTML=prox.length?prox.map(v=>{const e=etapa(v);
    return `<li><button class="item" data-vid="${esc(v.id)}" aria-pressed="${v.id===it.id}">
    <span class="mini" data-poster="${esc(v.id)}"></span>
    <span class="t">${esc(v.title)}</span>
    <span class="m">${esc(v.episode||"")} <span>${dur(v.duration_s)}</span> <span class="et ${e}">${esc(ETIQ[e]||e)}</span>${v.auto_aprovado?`<span class="lib" title="Formato liberado: passou sozinho depois do Avaliador">liberado</span>`:""}</span></button></li>`;}).join("")
    :`<li class="nota">Nada em avaliação ou em ajuste em ${esc(CANAL[canal]||canal)} agora.</li>`;
  $("#lista").dataset.k=chaveLista; if(novaLista) stagger($("#lista"));
  prox.forEach(async v=>{const u=await urlPoster(v); const el=document.querySelector(`[data-poster="${CSS.escape(v.id)}"]`); if(u&&el) el.style.backgroundImage=`url("${u}")`;});
  $("#pTitulo").textContent=it.title; $("#pMeta").textContent=[it.episode,dur(it.duration_s)].filter(Boolean).join(", ");
  $("#dTitulo").textContent=it.title+(it.episode?", "+it.episode:"");
  if(it.preview_path&&etapa(it)==="edicao"&&it.status!=="reprovado"){ $("#dStatus").textContent="Em ajuste"; $("#dStatus").className="st aguardando"; }
  else if(it.preview_path){ $("#dStatus").innerHTML=esc(ST[it.status]||it.status)+(it.auto_aprovado&&it.status==="aprovado"?` <span class="lib">liberado</span>`:""); $("#dStatus").className="st "+it.status; }
  else { $("#dStatus").textContent="Em produção"; $("#dStatus").className="st aguardando"; }
  const stp=$("#stepper"), sh=stepperHTML(it);
  if(stp.dataset.h!==sh){ stp.dataset.h=sh; stp.classList.remove("vivo"); stp.innerHTML=sh; void stp.offsetWidth; requestAnimationFrame(()=>stp.classList.add("vivo")); }
  $("#etapaNota").hidden=!it.stage_note; $("#etapaNota").textContent=it.stage_note||"";
  const rel=$("#rel");
  if(it.avaliador_md&&it.avaliador_md.trim()){rel.textContent=it.avaliador_md.trim();rel.className="rel";}
  else {rel.textContent="O Avaliador ainda não salvou o parecer deste vídeo em AVALIADOR.md.";rel.className="rel sem";}
  const fim=it.status==="postado"||!it.preview_path;
  if($("#notaAprovar")) $("#notaAprovar").textContent=ehHermes(it.channel)?"Aprovar só libera o vídeo para a etapa de postagem no Maestri. Este painel não posta nada.":
    "Aprovar + salvar um horário abaixo = liberado: o Mac posta sozinho nesse horário. Sem horário salvo, nada é postado.";
  $("#aprovar").disabled=$("#reprovar").disabled=$("#pedirAjuste").disabled=fim;
  $("#aprovar").disabled=fim||it.status==="aprovado";
  $("#aprovar").textContent=it.status==="aprovado"?"Aprovado ✓":"Aprovar";
  const hs=decisoes.filter(d=>d.video_id===it.id&&VIDEO_DEC.includes(d.decision));
  const auto=it.auto_aprovado?`<div class="aprovado auto"><b>Aprovado automaticamente</b>${it.auto_aprovado_at?" · "+esc(fmtData(it.auto_aprovado_at))+" (Brasília)":""}<br>Formato liberado e o Avaliador aprovou. Ainda dá pra pedir ajuste ou reprovar; reprovar tira a liberação do formato.</div>`:"";
  $("#hist").innerHTML=auto+(hs.length?hs.map(d=>`<div class="${d.decision}"><b>${ehAuto(d)?"Roteiro aprovado no automático":DEC[d.decision]||esc(d.decision)}</b> · ${esc(fmtData(d.created_at))} (Brasília)${d.decided_by&&!ehAuto(d)?" · "+esc(d.decided_by):""}${d.comment?"<br>"+esc(d.comment):""}${d.synced_at?(ehHermes(it.channel)?"<br>✓ entregue ao Hermes":"<br>✓ recebido pelo Mac"):"<br>… aguardando o Mac sincronizar"}</div>`).join(""):"");
  renderAgenda(it);
  abrirAgenda(it.status==="aprovado"||it.status==="postado", ultimoVideo!==it.id);
  if(ultimoVideo!==it.id) fecharComent(true);
  // vídeo
  const vEl=$("#video"), pl=$("#player");
  if(ultimoVideo!==it.id){
    ultimoVideo=it.id; pl.classList.remove("tocando","acende"); void pl.offsetWidth; pl.classList.add("acende");
    vEl.removeAttribute("src"); vEl.load();
    const sem=!it.preview_path; $("#semVideo").hidden=!sem; vEl.hidden=sem;
    if(sem){ const e=etapa(it); $("#semVideoT").textContent=e==="roteiro"?"Em roteiro":"Em edição"; $("#semVideoS").textContent="O vídeo aparece aqui assim que o Editor renderizar."; $("#dica").textContent="Ainda não há prévia."; return; }
    $("#dica").textContent="Carregando prévia…";
    const [u,p]=await Promise.all([urlPrevia(it),urlPoster(it)]);
    if(ultimoVideo!==it.id) return;
    if(p) vEl.poster=p; else vEl.removeAttribute("poster");
    if(u){vEl.src=u;$("#dica").textContent="Prévia 540p de "+CANAL[it.channel]+(it.size_mb?" ("+(+it.size_mb).toFixed(1)+" MB)":"")+". O master fica no Mac.";}
    else $("#dica").textContent="A prévia ainda não subiu. O Mac envia em até 2 minutos.";
  }
}
$("#video").addEventListener("play",()=>$("#player").classList.add("tocando"));
$("#video").addEventListener("pause",()=>$("#player").classList.remove("tocando"));

/* ---------- agenda (o painel só registra; quem posta é o Hermes com "pode postar") ---------- */
function metasDoCanal(ch){ return metas.filter(m=>m.ativo!==false&&m.canal===ch); }
function platsDoCanal(ch){ const s=new Set(); metasDoCanal(ch).forEach(m=>(m.plataformas||[]).forEach(p=>s.add(p)));
  const perm=canalInfo(ch)?.plataformas||Object.keys(PLAT);   /* v9: só as plataformas liberadas do canal */
  return (s.size?[...s]:Object.keys(PLAT)).filter(p=>perm.includes(p)); }
function renderAgenda(it){
  const box=$("#agendaBox"), ag=agendaDe(it.id);
  const pode=v2&&it.status==="aprovado";
  const chave=it.id+"|"+JSON.stringify(ag.map(s=>[s.platform,s.scheduled_at,s.synced_at]))+"|"+v2+"|"+it.status;
  if(chave===ultimoAgenda) return; ultimoAgenda=chave;
  const plats=[...new Set([...platsDoCanal(it.channel),...ag.map(s=>s.platform)])];
  const hermes=ehHermes(it.channel);
  $("#plats").innerHTML=plats.map(p=>{const s=ag.find(x=>x.platform===p);
    return `<label class="plat ${s?"marcada":""}"><span class="pn">${PLAT[p]||esc(p)}</span>
      <input type="datetime-local" data-plat="${p}" value="${esc(paraInput(s?.scheduled_at))}" ${pode?"":"disabled"} step="300">
      <span class="ps">${s?(s.synced_at?(hermes?"✓ no AGENDA.md":"✓ na fila de postagem do Mac"):"… indo pro Mac"):"sem horário"}</span></label>`;}).join("");
  stagger($("#plats"));
  $("#sugerir").disabled=$("#salvarAgenda").disabled=!pode;
  $("#agendaDica").textContent=!v2?"Agenda liga depois do migration_v2.sql.":it.status==="postado"?"Já postado.":
    it.status!=="aprovado"?"Aprove o vídeo para definir o horário de postagem.":
    (hermes?"Horário de Brasília. O Hermes lê o AGENDA.md e só posta com o seu “pode postar”.":
     "Horário de Brasília. Vídeo aprovado + horário salvo = liberado: o Mac posta sozinho nesse horário em "+platsDoCanal(it.channel).map(p=>PLAT[p]).join(" e ")+". Para não postar, apague o horário ou peça ajuste.");
  $("#agendaMsg").textContent="";
}
function proximoHorario(ch, videoId){
  const hs=[...new Set(metasDoCanal(ch).flatMap(m=>m.horarios||[]))].sort();
  if(!hs.length) return null;
  const ocupados=new Set(agenda.filter(s=>s.channel===ch&&s.video_id!==videoId).map(s=>paraInput(s.scheduled_at)));
  const agora=Date.now()+10*60*1000;
  for(let d=0;d<14;d++){
    const dia=new Date(Date.now()+d*864e5).toLocaleDateString("en-CA",{timeZone:TZ});
    for(const h of hs){const v=dia+"T"+h; if(new Date(v+":00"+OFF).getTime()>agora&&!ocupados.has(v)) return v;}
  }
  return null;
}
$("#sugerir").addEventListener("click",e=>{
  const it=videos.find(v=>v.id===selId[canal]); if(!it) return;
  const v=proximoHorario(it.channel,it.id);
  if(!v){toast("Defina os horários na aba Metas primeiro.",true);return;}
  $$("#plats input[data-plat]").forEach(i=>{i.value=v;i.closest(".plat").classList.add("brilha");});
  pulso(e.currentTarget); $("#agendaMsg").className="aviso"; $("#agendaMsg").textContent="Sugestão: "+v.replace("T"," às ")+". Toque em Salvar horários para confirmar.";
});
$("#salvarAgenda").addEventListener("click",async e=>{
  const it=videos.find(v=>v.id===selId[canal]); if(!it) return;
  const btn=e.currentTarget, msg=$("#agendaMsg"); msg.className="aviso";
  const ins=$$("#plats input[data-plat]"), ag=agendaDe(it.id);
  const up=ins.filter(i=>i.value).map(i=>({video_id:it.id,channel:it.channel,platform:i.dataset.plat,scheduled_at:deInput(i.value)}));
  const del=ag.filter(s=>!ins.find(i=>i.dataset.plat===s.platform&&i.value)).map(s=>s.id);
  btn.disabled=true; btn.classList.add("carregando");
  let erro=null;
  if(up.length){const r=await sb.from("hs3d_schedule").upsert(up,{onConflict:"video_id,platform"}); erro=r.error;}
  if(!erro&&del.length){const r=await sb.from("hs3d_schedule").delete().in("id",del); erro=r.error;}
  btn.disabled=false; btn.classList.remove("carregando");
  if(erro){msg.className="aviso erro";msg.textContent=erroCanalFk(erro)||("Não consegui salvar: "+erro.message);return;}
  pulso(btn); toast(up.length?"Horários salvos. O Mac leva pro AGENDA.md em até 2 min.":"Horários removidos.");
  ultimoAgenda=null; await carregarTudo();
});

/* ---------- decisão: Aprovar | Pedir ajuste | Reprovar ---------- */
function recolhe(el,abrir,instant){
  if(instant){el.classList.add("instant");requestAnimationFrame(()=>requestAnimationFrame(()=>el.classList.remove("instant")));}
  el.classList.toggle("aberto",abrir); el.firstElementChild.inert=!abrir;
}
let agendaAberta=null;
function abrirAgenda(abrir,instant){
  const w=$("#agendaWrap"), mudou=agendaAberta!==abrir;
  recolhe(w,abrir,instant||agendaAberta===null); agendaAberta=abrir;
  $("#agendaFechada").hidden=abrir;
  if(abrir&&mudou&&!instant) setTimeout(()=>w.scrollIntoView({behavior:reduz.matches?"auto":"smooth",block:"nearest"}),reduz.matches?0:260);
}
let modoComent=null;
function abrirComent(m){
  if(modoComent===m){fecharComent();return;}
  modoComent=m; const aj=m==="ajuste";
  $("#comentRot").textContent=aj?"O que mudar na edição?":"Por que reprovar? (obrigatório)";
  $("#coment").placeholder=aj?"Ex.: legenda maior no 0:10, trocar a música do final, cortar a pausa no começo":"O que está errado e precisa refazer?";
  $("#enviarComent").textContent=aj?"Enviar ajuste":"Enviar reprovação";
  $("#enviarComent").classList.toggle("nao",!aj);
  const hz=ehHermes(canal);
  $("#comentNota").textContent=aj?(hz?"Vai pro Hermes → Editor → Avaliador → volta pra sua fila.":"Vai para o agente do canal no Mac (DECISOES_IASM.md); o vídeo volta pra sua fila corrigido."):"Volta pro Editor com o seu comentário.";
  $("#pedirAjuste").setAttribute("aria-expanded",aj); $("#reprovar").setAttribute("aria-expanded",!aj);
  $("#pedirAjuste").classList.toggle("ativo",aj); $("#reprovar").classList.toggle("ativo",!aj);
  recolhe($("#ajusteBox"),true);
  setTimeout(()=>$("#coment").focus({preventScroll:true}),reduz.matches?0:200);
}
function fecharComent(instant){
  pararDitado();
  modoComent=null; recolhe($("#ajusteBox"),false,instant);
  ["#pedirAjuste","#reprovar"].forEach(x=>{$(x).setAttribute("aria-expanded","false");$(x).classList.remove("ativo");});
}
async function decidir(decisao,btn){
  const it=videos.find(v=>v.id===selId[canal]); if(!it) return;
  const c=$("#coment").value.trim();
  if(decisao!=="aprovado"&&!c){aviso(decisao==="ajuste"?"Escreva o que mudar na edição.":"Escreva o que precisa mudar antes de reprovar.",true);$("#coment").focus();$("#coment").classList.remove("treme");void $("#coment").offsetWidth;$("#coment").classList.add("treme");return;}
  pararDitado();
  const bs=["#aprovar","#reprovar","#pedirAjuste","#enviarComent"].map(x=>$(x));
  bs.forEach(b=>b.disabled=true); btn.classList.add("carregando"); aviso("Registrando…");
  const {error}=await sb.from("hs3d_decisions").insert({video_id:it.id,channel:it.channel,decision:decisao,comment:decisao==="aprovado"?null:c});
  btn.classList.remove("carregando");
  if(error){
    const canalFk=erroCanalFk(error);
    if(canalFk){aviso(canalFk,true);bs.forEach(b=>b.disabled=false);return;}
    const semV3=decisao==="ajuste"&&/check constraint|violates|decision/i.test(error.message);
    aviso(semV3?"“Pedir ajuste” liga depois do migration_v3.sql no Supabase (projeto hs3d › SQL Editor).":"Não consegui registrar: "+error.message,true);
    bs.forEach(b=>b.disabled=false); return;}
  if(decisao==="reprovado"&&it.auto_aprovado&&v6){
    const f=formatos.find(x=>x.id===formatoDe(it));
    if(f&&f.status==="liberado") await sb.rpc("hs3d_set_format_status",{p_id:f.id,p_status:"em_teste",p_reason:`Você reprovou “${it.title}”, que tinha passado sozinho: voltou a precisar de você.`});
  }
  $("#coment").value=""; pulso(btn); if(decisao!=="aprovado") fecharComent();
  bs.forEach(b=>b.disabled=false); // religa também no sucesso: antes o #enviarComent ficava travado até recarregar a página
  await carregarTudo();
  if(!ehHermes(it.channel)) aviso(decisao==="aprovado"?"Aprovado. Agora salve o horário abaixo: com horário salvo, o Mac posta sozinho nesse horário."
    :decisao==="ajuste"?"Ajuste pedido. O agente do canal recebe no Mac e o vídeo volta pra sua fila.":"Reprovado com comentário. Nada será postado."); else
  aviso(decisao==="aprovado"?"Aprovado. Defina abaixo quando posta. O Hermes recebe no Mac em até 2 minutos."
    :decisao==="ajuste"?"Ajuste pedido. O Hermes manda pro Editor, depois o Avaliador confere e o vídeo volta pra sua fila."
    :"Reprovado com comentário. O Hermes devolve para ajuste.");
}
$("#aprovar").addEventListener("click",e=>decidir("aprovado",e.currentTarget));
$("#pedirAjuste").addEventListener("click",()=>abrirComent("ajuste"));
$("#reprovar").addEventListener("click",()=>abrirComent("reprovado"));
$("#cancelarComent").addEventListener("click",()=>{$("#coment").value="";aviso("");fecharComent();});
$("#enviarComent").addEventListener("click",e=>{ if(modoComent) decidir(modoComent,e.currentTarget); });

/* ditado por voz no #coment (Pedir ajuste / Reprovar). Não altera o envio. */
const SpeechRec=window.SpeechRecognition||window.webkitSpeechRecognition;
let recComent=null, ditando=false, ditadoBase="";
function juntarTxt(a,b){
  a=String(a||""); b=String(b||"").replace(/^\s+/,"");
  if(!b) return a;
  if(!a) return b;
  return /[\s\n]$/.test(a)?a+b:a+" "+b;
}
function pintarDitado(on){
  const btn=$("#ditadoComent"); if(!btn) return;
  btn.classList.toggle("ouvindo",!!on);
  btn.setAttribute("aria-pressed",on?"true":"false");
  const t=$("#ditadoTxt"); if(t) t.textContent=on?"Ouvindo…":"Ditar";
  btn.setAttribute("aria-label",on?"Parar ditado":"Ditar o comentário");
}
function pararDitado(){
  ditando=false;
  if(recComent){ try{recComent.stop();}catch(e){} }
  pintarDitado(false);
}
function msgDitado(err){
  if(err==="not-allowed"||err==="service-not-allowed") return "Sem permissão para o microfone. Libere no navegador e tente de novo.";
  if(err==="no-speech") return "Não ouvi nada. Toque em Ditar e fale de novo.";
  if(err==="audio-capture") return "Não achei um microfone neste aparelho.";
  if(err==="network") return "A transcrição precisa de internet. Confira a conexão e tente de novo.";
  if(err==="aborted") return "";
  return err?"Não consegui transcrever ("+err+").":"Não consegui transcrever.";
}
function ligarDitado(){
  if(!SpeechRec) return;
  if(ditando){pararDitado();return;}
  if(!recComent){
    const rec=new SpeechRec();
    rec.lang="pt-BR"; rec.interimResults=true; rec.continuous=true;
    rec.onresult=e=>{
      let fin="", inter="";
      for(let i=0;i<e.results.length;i++){
        const t=e.results[i][0].transcript;
        if(e.results[i].isFinal) fin+=t; else inter+=t;
      }
      $("#coment").value=juntarTxt(juntarTxt(ditadoBase,fin),inter);
    };
    rec.onerror=e=>{
      const msg=msgDitado(e.error);
      if(msg) aviso(msg,true);
      if(e.error!=="no-speech") ditando=false;
    };
    rec.onend=()=>{
      if(ditando){ ditadoBase=$("#coment").value; try{rec.start();}catch(err){ditando=false;pintarDitado(false);} }
      else pintarDitado(false);
    };
    recComent=rec;
  }
  ditadoBase=$("#coment").value;
  ditando=true; pintarDitado(true);
  try{recComent.start();}catch(err){ditando=false;pintarDitado(false);aviso("Não consegui ligar o microfone.",true);}
}
(function(){
  const b=$("#ditadoComent"); if(!b) return;
  if(!SpeechRec){ b.hidden=true; return; }
  b.hidden=false;
  b.addEventListener("click",ligarDitado);
})();

/* ---------- hoje ---------- */
function canaisComMeta(){
  const m=new Map();
  metas.filter(x=>x.ativo!==false).forEach(x=>{ if(!m.has(x.canal)) m.set(x.canal,{nome:x.canal_nome||CANAL[x.canal]||x.canal,metas:[]}); m.get(x.canal).metas.push(x); });
  Object.keys(CANAL).forEach(k=>{ if(!m.has(k)) m.set(k,{nome:CANAL[k],metas:[]}); });
  return m;
}
function minutos(h){if(!/^\d/.test(h||"")) return 1439;const [a,b]=h.split(":").map(Number);return a*60+(b||0);}
function agoraMinSP(){ return minutos(new Date().toLocaleTimeString("en-GB",{timeZone:TZ,hour:"2-digit",minute:"2-digit"})); }
/* ---------- POSTADOS (fonte única para Hoje, home, Fila e Metas) ----------
   Um vídeo conta como postado num dia quando:
   1) está "postado" no painel: dia e hora vêm da nota da Postagem ("Postado 19/11/2026 14:52 …");
      sem essa nota, vale o dia do agendamento (hs3d_schedule); ou
   2) a coleta achou o post na rede (hs3d_stats, scope=video) com a data do post (video_date, lida nos portais);
      sem data, vale o dia em que ele APARECEU pela 1ª vez na coleta (só para posts que surgiram depois da
      1ª coleta daquela conta). Posts da coleta que são o mesmo link de um vídeo do painel não contam 2 vezes.
   Como o mesmo episódio vai pras 3 redes, a parte da coleta conta a rede com MAIS posts no dia (não soma). */
let postadosCache=null;
function refPost(r){
  const t=String(r||"");
  const m=t.match(/(?:shorts\/|watch\?v=|youtu\.be\/)([\w-]{6,})/)||t.match(/\/(?:reel|p)\/([\w-]+)/)||t.match(/\/video\/(\d+)/);
  return m?m[1]:t.replace(/[?#].*$/,"").replace(/\/+$/,"");
}
/* lê "Postado 19/11/2026 14:52" / "Postado 18/11 22:40" da nota do vídeo */
function quandoPostou(v){
  const m=String(v.stage_note||"").match(/postad[oa]\s+(?:em\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?(?:,?\s*(?:às\s*)?(\d{1,2})[:h](\d{2}))?/i);
  if(!m) return null;
  const ano=m[3]||hojeSP().slice(0,4), dia=`${ano}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}`;
  return {dia,hora:m[4]?`${m[4].padStart(2,"0")}:${m[5]}`:""};
}
/* links https do stage_note, com a plataforma quando o endereço permite */
const PLAT_LINK=[["tiktok","TikTok",/tiktok\.com/i],["youtube","YouTube",/youtube\.com|youtu\.be/i],["instagram","Instagram",/instagram\.com/i]];
function linksDoPost(nota){
  const vistos=new Set();
  return (String(nota||"").match(/https?:\/\/[^\s<>"')\]]+/g)||[]).map(u=>httpsUrl(u.replace(/[.,;:!?]+$/,""))).filter(u=>u&&!vistos.has(u)&&vistos.add(u))
    .map(u=>{const p=PLAT_LINK.find(x=>x[2].test(u));return {plat:p?p[0]:"link",nome:p?p[1]:"Link",url:u};})
    .sort((a,b)=>PLAT_LINK.findIndex(x=>x[0]===a.plat)-PLAT_LINK.findIndex(x=>x[0]===b.plat));
}
const linksHTML=p=>(p&&p.links&&p.links.length)?` <span class="post-links">${p.links.map(l=>`<a class="post-link" href="${esc(httpsUrl(l.url))}" target="_blank" rel="noopener noreferrer">${esc(l.nome)}</a>`).join("")}</span>`:"";
function postadosIndex(){
  if(postadosCache) return postadosCache;
  const dias={}; // canal -> dia -> {painel:[...], plats:{plat:[...]}}
  const no=(c,d)=>((dias[c]=dias[c]||{})[d]=dias[c][d]||{painel:[],plats:{}});
  const refsPainel=new Set();
  videos.filter(v=>v.status==="postado").forEach(v=>{
    (String(v.stage_note||"").match(/https?:\/\/\S+/g)||[]).forEach(u=>refsPainel.add(v.channel+"|"+refPost(u)));
    let q=quandoPostou(v);
    /* rede que faltava, completada em outro dia: o vídeo conta só no dia da 1ª publicação (posted_at) */
    if(q&&v.posted_at&&diaSP(v.posted_at)<q.dia) q={dia:diaSP(v.posted_at),hora:fmtHora(v.posted_at)};
    const ds=q?[q.dia]:[...new Set(agenda.filter(s=>s.video_id===v.id).map(s=>diaSP(s.scheduled_at)))];
    ds.forEach(d=>no(v.channel,d).painel.push({titulo:v.title||v.id,aprox:false,id:v.id,hora:q?q.hora:"",links:linksDoPost(v.stage_note)}));
  });
  const base={}, porRef={};
  postsVid.forEach(x=>{
    const kp=x.channel+"|"+x.platform; if(!(kp in base)) base[kp]=x.captured_at;
    const ref=refPost(x.video_ref); if(refsPainel.has(x.channel+"|"+ref)) return;
    const k=kp+"|"+ref;
    const o=porRef[k]||(porRef[k]={canal:x.channel,plat:x.platform,titulo:"",dia:"",primeiro:x.captured_at,kp});
    if(x.video_title) o.titulo=x.video_title;
    if(x.video_date&&!o.dia) o.dia=String(x.video_date).slice(0,10);
  });
  Object.values(porRef).forEach(o=>{
    let d=o.dia, aprox=false;
    if(!d&&new Date(o.primeiro)-new Date(base[o.kp])>30*60000){ d=diaSP(o.primeiro); aprox=true; }
    if(d){ const a=no(o.canal,d).plats; (a[o.plat]=a[o.plat]||[]).push({titulo:o.titulo||"(sem título)",aprox,hora:""}); }
  });
  return postadosCache=dias;
}
/* lista dos vídeos postados de um canal num dia: os do painel + os só vistos pela coleta (rede com mais posts) */
function postadosDoDia(canal,dia){
  const a=(postadosIndex()[canal]||{})[dia]; if(!a) return [];
  const extra=Object.values(a.plats).sort((x,y)=>y.length-x.length)[0]||[];
  return [...a.painel.slice().sort((x,y)=>minutos(x.hora)-minutos(y.hora)),...extra];
}
const contarPostados=(canal,dia)=>postadosDoDia(canal,dia).length;
const postadosNaSemana=canal=>[...diasDaSemanaSP()].reduce((s,d)=>s+contarPostados(canal,d),0);

/* cadência padrão de exibição (fallback; a agenda e a meta salva continuam valendo) */
const CADENCIA={curioso:{por_dia:3,horarios:["12:00","14:00","19:00"]},zeca:{por_dia:1,horarios:["15:00"]}};
/* Fila datada só de exibição: NÃO usa hs3d_schedule (isso dispararia os jobs do Mac).
   Fonte 1: data/fila_display.json. Fonte 2 (reserva): "slot AAAA-MM-DD HH:MM" / "Agenda pretendida" no stage_note.
   Se o vídeo já tiver linha em hs3d_schedule (ex.: z01 liberado), a agenda real prevalece e não se duplica. */
function parseSlotNota(t){
  t=String(t||"");
  let m=t.match(/slot(?:\s+provis[oó]rio)?\s+(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})/i);
  if(m) return {dia:`${m[1]}-${m[2]}-${m[3]}`,hora:`${m[4].padStart(2,"0")}:${m[5]}`};
  m=t.match(/agenda\s+pretendida:?\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?(?:\s*(?:às\s*)?(\d{1,2})(?:[:h](\d{2})?)?)?/i);
  return m?{dia:`${m[3]||hojeSP().slice(0,4)}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}`,hora:m[4]?`${m[4].padStart(2,"0")}:${m[5]||"00"}`:""}:null;
}
function videoDaFila(s){
  if(!s) return null;
  if(s.video_id||s.id){ const v=videos.find(x=>x.id===(s.video_id||s.id)); if(v) return v; }
  const ep=String(s.episode||"").toLowerCase(), ch=s.channel||s.canal;
  if(!ep) return null;
  const epn=ep.replace(/^ep/,"ep");
  return videos.find(v=>{
    if(ch&&v.channel!==ch) return false;
    const id=String(v.id||"").toLowerCase(), ev=String(v.episode||"").toLowerCase();
    return id.includes("/"+epn+"_")||id.includes("/"+epn+"/")||id.endsWith("/"+epn)||id.includes(epn+"_")||ev===ep||ev===epn||ev.includes(epn);
  })||null;
}
function slotsDisplay(){
  const hoje=hojeSP(), out=[], seen=new Set();
  const add=s=>{
    if(!s||!s.dia||s.dia<hoje) return;
    const k=(s.id||s.episode||"")+"|"+s.dia+"|"+(s.hora||"");
    if(seen.has(k)) return; seen.add(k); out.push(s);
  };
  (filaDisplay.slots||[]).forEach(s=>{
    const v=videoDaFila(s), st=s.status||(v&&v.status)||"";
    add({id:v?v.id:s.video_id,canal:s.channel||(v&&v.channel),dia:s.date||s.dia,hora:s.time||s.hora||"",
      episode:s.episode,title:(v&&v.title)||s.title,status:st,aguarda:st==="aguardando",display:true});
  });
  const ja=new Set(out.map(s=>s.id).filter(Boolean));
  videos.forEach(v=>{
    if(ja.has(v.id)||(v.status!=="aprovado"&&v.status!=="aguardando")) return;
    const q=parseSlotNota(v.stage_note); if(!q||q.dia<hoje) return;
    add({id:v.id,canal:v.channel,dia:q.dia,hora:q.hora,title:v.title,status:v.status,aguarda:v.status==="aguardando",display:true,viaNota:true});
  });
  return out;
}
const rotuloFila=s=>s&&s.aguarda?"previsto · espera tua aprovação":"na fila · espera pode postar";
/* um registro por canal: horários da meta casados com a agenda de hoje (usado pela aba Hoje e pelo painel da home) */
function dadosHoje(){
  const hoje=hojeSP();
  return [...canaisComMeta()].map(([k,c])=>{
    const cad=CADENCIA[k]||{por_dia:0,horarios:[]};
    const salvos=c.metas.flatMap(m=>m.horarios||[]);
    const hs=[...new Set(salvos.length?salvos:cad.horarios)].sort();   // a meta salva manda; CADENCIA só quando ela está vazia
    const meta=Math.max(c.metas.reduce((s,m)=>s+(+m.por_dia||0),0),cad.por_dia);
    const ag=agenda.filter(s=>s.channel===k&&diaSP(s.scheduled_at)===hoje);
    const porHora={}; ag.forEach(s=>{const h=fmtHora(s.scheduled_at);(porHora[h]=porHora[h]||[]).push(s);});
    const usados=new Set();
    const slots=hs.map(h=>{ // casa agendamento com o horário da meta (até 90 min de diferença)
      const prox=Object.keys(porHora).filter(x=>!usados.has(x)&&Math.abs(minutos(x)-minutos(h))<=90).sort((a,b)=>Math.abs(minutos(a)-minutos(h))-Math.abs(minutos(b)-minutos(h)))[0];
      if(prox) usados.add(prox);
      return {h,its:prox?porHora[prox]:[],meta:true};
    });
    Object.keys(porHora).filter(x=>!usados.has(x)).forEach(h=>slots.push({h,its:porHora[h],meta:false}));
    slots.sort((a,b)=>minutos(a.h)-minutos(b.h));
    /* postados de hoje ocupam os horários: primeiro os que já casam com o agendamento, depois na ordem do dia */
    const posts=postadosDoDia(k,hoje).slice(), restantes=[];
    posts.forEach(p=>{ const s=p.id&&slots.find(x=>!x.post&&x.its.some(i=>i.video_id===p.id)); if(s) s.post=p; else restantes.push(p); });
    /* sem agendamento: vai pro horário da meta em que foi postado (o último horário até 1 h depois da hora do post);
       sem hora conhecida, pro 1º horário livre; sobrando, aparece como extra "além dos horários da meta" */
    restantes.forEach(p=>{
      const livres=slots.filter(x=>!x.post&&x.meta);
      const s=(p.hora&&livres.filter(x=>minutos(x.h)<=minutos(p.hora)+60).pop())||livres[0];
      if(s) s.post=p; else slots.push({h:p.hora||"—",its:[],meta:false,post:p,semHora:true});
    });
    /* preenche horários vagos com a fila só de exibição (não cria hs3d_schedule).
       Se o vídeo já está na agenda real (ex.: z01), a agenda prevalece e não se duplica. */
    const disp=slotsDisplay().filter(s=>s.canal===k&&s.dia===hoje);
    const jaNaAgenda=new Set(slots.flatMap(s=>(s.its||[]).map(i=>i.video_id)));
    const usadosDisp=new Set(disp.filter(x=>jaNaAgenda.has(x.id)).map(x=>x.id+"|"+(x.hora||"")));
    slots.forEach(s=>{
      if(s.post||(s.its&&s.its.length)) return;
      const prox=disp.filter(x=>!usadosDisp.has(x.id+"|"+x.hora)&&!jaNaAgenda.has(x.id)&&x.hora&&Math.abs(minutos(x.hora)-minutos(s.h))<=90)
        .sort((a,b)=>Math.abs(minutos(a.hora)-minutos(s.h))-Math.abs(minutos(b.hora)-minutos(s.h)))[0];
      if(prox){ usadosDisp.add(prox.id+"|"+prox.hora); s.fila=prox; }
    });
    disp.filter(x=>!usadosDisp.has(x.id+"|"+(x.hora||""))&&!jaNaAgenda.has(x.id)).forEach(x=>{
      slots.push({h:x.hora||"—",its:[],meta:false,fila:x});
    });
    slots.sort((a,b)=>minutos(a.h)-minutos(b.h));
    return {k,nome:c.nome,hs,ehCanalVideo:k in CANAL,slots,meta,feitos:posts.length,
      produzidos:videos.filter(v=>v.channel===k&&diaSP(v.produced_at)===hoje).length};
  });
}
const reguaHTML=(slots,agoraMin,vivo)=>`<div class="regua${vivo?" vivo":""}" aria-hidden="true"><span class="agora" style="--x:${agoraMin/1440}"></span>${
  slots.filter(s=>!s.semHora).map(s=>`<i class="${s.post?"cheio":s.its.length||s.fila?"previsto":"vago"}" style="--x:${minutos(s.h)/1440}" title="${esc(s.h)}"></i>`).join("")}<em style="--x:0">0h</em><em style="--x:.25">6h</em><em style="--x:.5">12h</em><em style="--x:.75">18h</em></div>`;
function renderHoje(){
  const box=$("#hoje"), agoraMin=agoraMinSP();
  $("#hojeTitulo").textContent="Hoje, "+new Date().toLocaleDateString("pt-BR",{timeZone:TZ,weekday:"long",day:"2-digit",month:"2-digit"});
  if(!carregouUmaVez){box.innerHTML=skel(3);return;}
  if(!v2){
    const rows=metasKv?.value?.rows||[];
    box.innerHTML=`<p class="faixa local">A linha do tempo usa a agenda, que liga depois do migration_v2.sql. Metas atuais (do METAS.md):</p>`+
      rows.map(r=>`<div class="dia-canal"><h2>${esc(r.canal)}</h2><p class="nota">${esc(r.formato)} · ${esc(r.por_dia)} por dia · ${esc(r.horarios)}</p></div>`).join("");
    stagger(box); return;
  }
  const html=dadosHoje().map(({k,nome,ehCanalVideo,slots,meta,feitos,produzidos})=>{
    const linhas=slots.map(s=>{
      const passou=minutos(s.h)<agoraMin;
      const v=s.its.length?videos.find(x=>x.id===s.its[0].video_id):null;
      const pl=s.its.map(x=>PLAT[x.platform]||x.platform).join(" · ");
      if(s.post) return `<li class="slot2 cheio postado ${passou?"passou":""}">
        <b class="hh">${esc(s.h)}</b><span class="pt"></span>
        <span class="tx"><strong>${esc(s.post.titulo)}</strong><small>postado hoje${s.post.hora?" às "+esc(s.post.hora):""}${s.semHora?" · além dos horários da meta":""}${s.post.aprox?" · visto pela coleta":""}${linksHTML(s.post)}</small></span></li>`;
      if(s.its.length) return `<li class="slot2 cheio ${passou?"passou":""}">
        <b class="hh">${esc(s.h)}</b><span class="pt"></span>
        <span class="tx">${v?`<strong>${esc(v.title)}</strong><small>${passou?"agendado, ainda não apareceu como postado":"agendado"} · ${esc(pl)}${s.meta?"":" · fora dos horários da meta"}</small>`
          :`<strong>Agendado</strong><small>${esc(pl)||"horário salvo no painel"}</small>`}</span></li>`;
      if(s.fila){ const fv=videos.find(x=>x.id===s.fila.id)||{title:s.fila.title}; return `<li class="slot2 cheio fila ${passou?"passou":""}">
        <b class="hh">${esc(s.h)}</b><span class="pt"></span>
        <span class="tx"><strong>${esc(fv.title||s.fila.title||s.fila.episode)}</strong><small>${esc(rotuloFila(s.fila))}</small></span></li>`; }
      return `<li class="slot2 vago ${passou?"passou":""}">
        <b class="hh">${esc(s.h)}</b><span class="pt"></span>
        <span class="tx"><strong>Vago</strong><small>${passou?"horário já passou sem vídeo postado":"nenhum vídeo postado ou na fila ainda"}</small></span></li>`;}).join("");
    return `<div class="dia-canal ${k}">
      <div class="dc-topo"><h2>${esc(nome)}</h2>
        <span class="placar"><b>${feitos}</b>/${meta||"–"} <small>postados hoje</small></span>
        ${ehCanalVideo?`<span class="placar"><b>${produzidos}</b> <small>produzidos hoje</small></span>`:""}</div>
      ${reguaHTML(slots,agoraMin)}
      ${slots.length?`<ol class="slots2">${linhas}</ol>`:`<p class="nota">Sem horários na meta. <button class="link" data-ir="metas">Definir na aba Metas</button></p>`}
      ${(meta&&feitos<meta)?`<p class="falta">Faltam ${meta-feitos} vídeo(s) postado(s) para bater a meta de hoje.</p>`:""}
    </div>`;
  }).join("");
  box.innerHTML=html; stagger(box);
  $$("#hoje .regua").forEach(r=>requestAnimationFrame(()=>r.classList.add("vivo")));
}
/* Hoje condensado na home: mesmos dados, uma linha por horário. Só anima na primeira vez (o painel se redesenha a cada 60 s). */
let hojeMiniVisto=false;
/* cores dos blocos do Hoje: verde = saiu em todas as redes; amarelo = ainda vai sair; vermelho = passou a folga e falta rede */
const FOLGA_POST=45, FOLGA_NATIVO=180; // minutos; "nativo" = programado na própria rede, confirmado depois
function estadoPost(s,v,agoraMin){
  if(!s.post&&!s.its.length&&!s.fila) return {cor:"",faltam:[]};
  const ok=new Set();
  ((s.post&&s.post.links)||[]).forEach(l=>ok.add(l.plat));
  if(v){ linksDoPost(v.stage_note).forEach(l=>ok.add(l.plat)); Object.keys(v.post_urls||{}).forEach(p=>ok.add(p)); }
  const robo=(postagemKv&&postagemKv.itens)||[];   // resultado que o Mac envia (inclui "link pendente")
  s.its.forEach(i=>{ if(robo.some(r=>r.id===i.id&&r.estado==="postado")) ok.add(i.platform); });
  const faltam=[...new Set(s.its.map(i=>i.platform))].filter(p=>!ok.has(p));
  if((s.post||s.its.length)&&!faltam.length) return {cor:"st-verde",faltam};
  const nativo=!!faltam.length&&s.its.filter(i=>faltam.includes(i.platform)).every(i=>/^nativo/i.test(i.note||""));
  const atraso=agoraMin-minutos(s.h);
  return {cor:atraso>(nativo?FOLGA_NATIVO:FOLGA_POST)?"st-vermelho":"st-amarelo",faltam,conferir:nativo&&atraso>0};
}
function renderHojeMini(){
  const box=$("#hojeMini"), agoraMin=agoraMinSP();
  $("#hojeMiniData").textContent=new Date().toLocaleDateString("pt-BR",{timeZone:TZ,weekday:"long",day:"2-digit",month:"2-digit"});
  if(!carregouUmaVez) return; // o esqueleto já está no HTML
  if(!v2){
    const rows=metasKv?.value?.rows||[];
    box.innerHTML=`<p class="vazio-mini"><b>Agenda desligada</b>A linha do tempo liga depois do migration_v2.sql.${rows.length?" Metas do METAS.md: "+rows.map(r=>esc(r.canal)+" "+esc(r.horarios)).join(" · "):""}</p>`;
    return;
  }
  const ANEL=113.1;
  box.innerHTML=dadosHoje().map(({k,nome,hs,slots,meta,feitos})=>{
    const proxima=slots.find(s=>!s.semHora&&minutos(s.h)>=agoraMin);
    const linhas=slots.map(s=>{
      const passou=minutos(s.h)<agoraMin;
      const v=s.its.length?videos.find(x=>x.id===s.its[0].video_id):null;
      const fv=s.fila?(videos.find(x=>x.id===s.fila.id)||{title:s.fila.title}):null;
      const est=estadoPost(s,v,agoraMin);
      const erro=est.cor==="st-vermelho"?` <em class="erro-tag">${est.faltam.length?"erro: "+esc(est.faltam.map(p=>PLAT[p]||p).join(", ")):"não saiu"}</em>`:"";
      const txt=s.post?`${esc(s.post.titulo)} <em class="post-tag">postado${s.post.hora?" "+esc(s.post.hora):""}</em>${linksHTML(s.post)}`:v?`${esc(v.title)} ${erro||`<em class="ag-tag">${est.cor==="st-verde"?"postado":est.conferir?"conferindo":"agendado"}</em>`}`:s.its.length?(passou?"Agendado, não saiu":"Agendado"):fv?`${esc(fv.title||s.fila.title||s.fila.episode)} <em class="fila-tag">${s.fila.aguarda?"espera aprovação":"na fila"}</em>`:passou?"Vago, já passou":"Vago";
      return `<li class="${s.post||s.its.length||s.fila?"cheio":"vago"}${s.post?" postado":""}${s.fila&&!s.post&&!s.its.length?" fila":""}${passou?" passou":""}${s===proxima?" agora":""} ${est.cor}"><b>${esc(s.h)}</b><span class="pt"></span><span class="tx">${txt}${s.post||!v?erro:""}${s===proxima&&!s.post?` <em class="agora-tag">próximo</em>`:""}</span></li>`;}).join("");
        const sem=postadosNaSemana(k);
    const fila=videos.filter(v=>v.channel===k&&v.status==="aprovado").length;
    const pct=meta?Math.min(1,feitos/meta):0;
    return `<div class="hm-canal ${esc(k)}">
      <div class="hm-topo"><div><h3>${esc(nome)}</h3><small>${meta?`meta: ${meta} por dia${hs.length?" · "+esc(hs.join(", ")):""}`:"sem meta diária"}</small></div>
        <span class="anel-m" role="img" aria-label="${feitos} de ${meta||0} postados hoje"><svg viewBox="0 0 46 46" aria-hidden="true"><circle class="f" cx="23" cy="23" r="18"/><circle class="v" cx="23" cy="23" r="18" data-o="${(ANEL*(1-pct)).toFixed(1)}" style="stroke-dashoffset:${hojeMiniVisto?(ANEL*(1-pct)).toFixed(1):ANEL}"/></svg><b>${feitos}/${meta||"–"}</b></span></div>
      ${slots.length?`<ol class="hm-slots">${linhas}</ol>`:`<p class="vazio-mini"><b>Sem horários na meta</b><button class="link" data-ir="metas">Definir em Metas</button></p>`}
      <div class="metas-l">
        <div><span>Semana</span><b>${sem} de ${meta?meta*7:"–"} postados</b><span class="bar" style="--p:${meta?Math.min(1,sem/(meta*7)).toFixed(3):0}"><i></i></span></div>
        <div title="Aprovados por você e ainda não postados. A barra mostra quanto da meta da semana eles cobrem."><span>Fila aprovada</span><b>${fila} vídeo${fila===1?"":"s"}</b><span class="bar" style="--p:${meta?Math.min(1,fila/(meta*7)).toFixed(3):0}"><i></i></span></div>
      </div>
    </div>`;}).join("");
  if(!hojeMiniVisto){ hojeMiniVisto=true; stagger(box); }
  requestAnimationFrame(()=>requestAnimationFrame(()=>$$("#hojeMini .anel-m .v").forEach(c=>c.style.strokeDashoffset=c.dataset.o)));
  bindHojeCarrossel();
}
function bindHojeCarrossel(){
  const box=$("#hojeMini"), prev=$("#hojePrev"), next=$("#hojeNext");
  if(!box||!prev||!next) return;
  const cards=()=>$$("#hojeMini .hm-canal");
  const atualiza=()=>{
    const max=Math.max(0, box.scrollWidth-box.clientWidth-2);
    const overflow=max>4 && cards().length>1;
    prev.hidden=!overflow; next.hidden=!overflow;
    prev.disabled=box.scrollLeft<=2;
    next.disabled=box.scrollLeft>=max;
  };
  const ir=dir=>{
    const cs=cards(); if(!cs.length) return;
    const x=box.scrollLeft;
    const alvo=dir>0?[...cs].find(c=>c.offsetLeft>x+8):[...cs].reverse().find(c=>c.offsetLeft<x-8);
    const el=alvo||(dir>0?cs[cs.length-1]:cs[0]);
    const reduzir=window.matchMedia("(prefers-reduced-motion:reduce)").matches;
    el.scrollIntoView({behavior:reduzir?"auto":"smooth",inline:"start",block:"nearest"});
  };
  prev.onclick=()=>ir(-1);
  next.onclick=()=>ir(1);
  if(!box._hojeCarrossel){
    box.addEventListener("scroll", atualiza, {passive:true});
    box._hojeCarrossel=true;
  }
  if(box._hojeRO) box._hojeRO.disconnect();
  if(window.ResizeObserver){ box._hojeRO=new ResizeObserver(atualiza); box._hojeRO.observe(box); }
  requestAnimationFrame(atualiza);
}
/* Metas: atualiza só o "Hoje x/y postados" de cada cartão, sem redesenhar o formulário (não atrapalha quem edita) */
function atualizarProgressoMetas(){
  const hoje=hojeSP();
  $$("#metas .progresso-mini[data-pcanal]").forEach(el=>{
    const b=el.querySelector("b"), n=contarPostados(el.dataset.pcanal,hoje), txt=`${n}/${el.dataset.pordia||"–"}`;
    if(b&&b.textContent!==txt){ b.textContent=txt; pulso(b); }
  });
}
/* Calendário compacto da home: vídeos PRONTOS (aprovados, ainda sem data) e AGENDADOS (hs3d_schedule), por dia */
function renderCalMini(){
  const box=$("#calMini"); if(!box) return;
  if(!carregouUmaVez) return;
  const hoje=hojeSP(), nomeC=k=>CANAL[k]||k;
  const jaPost=new Set(videos.filter(v=>v.status==="postado").map(v=>v.id));
  const futuros=agenda.filter(s=>diaSP(s.scheduled_at)>=hoje&&!jaPost.has(s.video_id));
  const porDia={};
  futuros.forEach(s=>{
    const d=diaSP(s.scheduled_at), k=s.video_id+"|"+d;
    const it=((porDia[d]=porDia[d]||{})[k]=porDia[d][k]||{id:s.video_id,canal:s.channel,hora:fmtHora(s.scheduled_at),plats:[]});
    it.plats.push(PLAT[s.platform]||s.platform);
  });
  /* agenda real (hs3d_schedule) já entrou em porDia. Completa com a fila só de exibição, sem duplicar quem já tem agenda. */
  const temAgenda=new Set(futuros.map(s=>s.video_id));
  slotsDisplay().forEach(s=>{
    if(!s.id||temAgenda.has(s.id)||!s.dia||s.dia<hoje) return;
    const k=s.id+"|"+s.dia;
    if((porDia[s.dia]=porDia[s.dia]||{})[k]) return;
    porDia[s.dia][k]={id:s.id,canal:s.canal,hora:s.hora||"",plats:[],prev:true,aguarda:!!s.aguarda,fila:!s.aguarda};
  });
  const postHoje=[...Object.keys(CANAL)].flatMap(k=>postadosDoDia(k,hoje).map(p=>({...p,canal:k})));
  const comData=new Set(Object.values(porDia).flatMap(o=>Object.values(o).map(it=>it.id)));
  const prontos=videos.filter(v=>v.status==="aprovado"&&!comData.has(v.id));
  const pAprovar=videos.filter(v=>v.status==="aguardando"&&(v.preview_path||v.produced_at)&&!comData.has(v.id)).length;
  const ultimo=Object.keys(porDia).sort().pop()||hoje;
  const dias=[], base=new Date(hoje+"T12:00:00"+OFF);
  for(let i=0;i<21;i++){ const d=new Date(base.getTime()+i*864e5).toLocaleDateString("en-CA",{timeZone:TZ}); if(i>=7&&d>ultimo) break; dias.push(d); }
  const chip=(v,canalK,extra,cls)=>`<span class="cal-chip ${cls} ${esc(canalK)}" title="${esc(nomeC(canalK))}${extra?" · "+esc(extra):""}"><i></i>${esc((v&&v.title)||"(sem título)")}</span>`;
  const linhaDia=d=>{
    const its=Object.values(porDia[d]||{}).sort((a,b)=>a.hora.localeCompare(b.hora));
    const dt=new Date(d+"T12:00:00"+OFF), dd=dt.toLocaleDateString("pt-BR",{timeZone:TZ,day:"2-digit",month:"2-digit"}), sem=dt.toLocaleDateString("pt-BR",{timeZone:TZ,weekday:"short"}).replace(".","");
    const ph=d===hoje?postHoje:[];
    return `<li class="${d===hoje?"hj":""}${its.length||ph.length?"":" vazio"}"><span class="cal-d"><b>${dd}</b><small>${esc(sem)}</small></span><span class="cal-its">${
      ph.map(p=>(p.hora?`<span class="cal-h">${esc(p.hora)}</span>`:"")+chip({title:p.titulo},p.canal,"postado hoje","po")).join("")}${its.length?its.map(it=>
      (it.hora?`<span class="cal-h">${esc(it.hora)}</span>`:"")+chip(videos.find(v=>v.id===it.id)||{title:it.id},it.canal,it.prev?(it.aguarda?"previsto na fila · espera tua aprovação":"na fila · espera pode postar"):it.plats.join(" · "),it.prev?(it.aguarda?"pv":"fl"):"ag")).join(""):ph.length?"":"<em>—</em>"}</span></li>`;
  };
  const nFila=Object.values(porDia).reduce((n,o)=>n+Object.values(o).filter(it=>it.prev&&!it.aguarda).length,0), nAgd=Object.values(porDia).reduce((n,o)=>n+Object.values(o).filter(it=>!it.prev).length,0);
  box.innerHTML=`<p class="cal-resumo"><span class="ok"><b>${postHoje.length}</b> postado${postHoje.length===1?"":"s"} hoje</span><span><b>${nFila}</b> na fila</span><span><b>${nAgd}</b> agendado${nAgd===1?"":"s"}</span>${pAprovar?`<span><b>${pAprovar}</b> esperando tua aprovação</span>`:""}</p><ol class="cal-lista">
    ${prontos.length||pAprovar?`<li class="cal-prontos"><span class="cal-d"><b>Prontos</b><small>sem data</small></span><span class="cal-its">${prontos.length?prontos.map(v=>chip(v,v.channel,"pronto, aprovado","pr")).join(""):"<em>nenhum</em>"}${pAprovar?`<button class="link cal-aprovar" type="button" data-ir="fila">+${pAprovar} esperando tua aprovação</button>`:""}</span></li>`:""}
    ${dias.map(linhaDia).join("")}</ol>
    <p class="cal-leg"><span class="cal-chip pr"><i></i>pronto sem data</span><span class="cal-chip po"><i></i>postado</span><span class="cal-chip fl"><i></i>na fila</span><span class="cal-chip ag"><i></i>agendado</span><span class="cal-chip pv"><i></i>previsto</span>${Object.entries(CANAL).map(([k,n])=>`<span class="cal-chip ${esc(k)}"><i></i>${esc(n)}</span>`).join("")}</p>`;
}
/* segunda a domingo da semana atual, em datas de Brasília */
function diasDaSemanaSP(){
  const hoje=hojeSP(), base=new Date(hoje+"T12:00:00"+OFF), dow=(base.getUTCDay()+6)%7;
  return new Set(Array.from({length:7},(_,i)=>new Date(base.getTime()+(i-dow)*864e5).toLocaleDateString("en-CA",{timeZone:TZ})));
}
const skel=n=>Array.from({length:n},()=>`<div class="sk sk-bloco"></div>`).join("");

/* ---------- metas (editáveis) ---------- */
let metasRascunho=null;
function renderMetas(){
  const box=$("#metas");
  if(!carregouUmaVez){box.innerHTML=skel(2);setTimeout(renderMetas,600);return;}
  renderFormatos();
  $("#novaMeta").hidden=!v2;
  if(!v2){
    const rows=metasKv?.value?.rows||[];
    box.innerHTML=`<p class="faixa local">Edição liga depois do migration_v2.sql. Lendo o METAS.md do Mac:</p>`+(rows.length?rows.map(r=>
      `<div class="meta-card ro"><h2>${esc(r.formato)}</h2><dl><dt>Canal</dt><dd>${esc(r.canal)}</dd><dt>Por dia</dt><dd>${esc(r.por_dia)}</dd><dt>Horários</dt><dd>${esc(r.horarios)}</dd><dt>Status</dt><dd>${esc(r.status)}</dd></dl></div>`).join(""):"<p class='nota'>Sem metas ainda.</p>");
    $("#metasSync").textContent=metasKv?.updated_at?"METAS.md sincronizado em "+fmtData(metasKv.updated_at)+" (Brasília).":"";
    stagger(box); return;
  }
  metasRascunho=metas.map(m=>({...m,horarios:[...(m.horarios||[])],plataformas:[...(m.plataformas||[])]}));
  if(!metasRascunho.length) metasRascunho.push(metaVazia());
  desenharMetas();
  const ult=metas.map(m=>m.updated_at).sort().pop();
  $("#metasSync").textContent=ult?"Última mudança em "+fmtData(ult)+" (Brasília). O Mac reescreve o METAS.md em até 2 min.":"";
}
const metaVazia=()=>({_novo:true,id:"",formato:"",canal:"curioso",canal_nome:"O Curioso",por_dia:1,horarios:["12:00"],plataformas:["instagram","tiktok","youtube"],status:"",ativo:true,ordem:(metas.length||0)});
function desenharMetas(foco){
  const box=$("#metas"), hoje=hojeSP();
  box.innerHTML=metasRascunho.map((m,i)=>{
    const outro=!(m.canal in CANAL);
    const feitos=contarPostados(m.canal,hoje);
    const falta=(+m.por_dia||0)-m.horarios.length;
    return `<form class="meta-card ${m.ativo===false?"pausada":""}" data-i="${i}">
      <div class="mc-topo">
        <input class="mc-nome" data-f="formato" value="${esc(m.formato)}" placeholder="nome_do_formato" aria-label="Nome do formato" ${m._novo?"":"readonly"}>
        <label class="chave"><input type="checkbox" data-f="ativo" ${m.ativo!==false?"checked":""}><span></span><em>${m.ativo!==false?"Ativa":"Pausada"}</em></label>
      </div>
      <div class="campo"><span>Canal</span>
        <select data-f="canal">${Object.entries(CANAL).map(([k,n])=>`<option value="${k}" ${!outro&&m.canal===k?"selected":""}>${esc(n)}</option>`).join("")}<option value="_outro" ${outro?"selected":""}>Outro canal / série</option></select>
        <input class="extra" data-f="canal_nome" value="${esc(outro?m.canal_nome:"")}" placeholder="Nome do canal novo" ${outro?"":"hidden"}></div>
      <div class="mc-linha">
        <div class="campo"><span>Vídeos por dia</span>
          <div class="contador"><button type="button" data-acao="menos" aria-label="Menos">−</button><output>${m.por_dia??"–"}</output><button type="button" data-acao="mais" aria-label="Mais">+</button></div></div>
        <div class="campo progresso-mini" data-pcanal="${esc(m.canal)}" data-pordia="${esc(m.por_dia||"")}" title="Postados hoje nas redes (inclui os que saíram fora da agenda)"><span>Hoje</span><b>${feitos}/${m.por_dia||"–"}</b><small>postados</small></div>
      </div>
      <div class="campo"><span>Horários de postagem (Brasília)</span>
        <div class="horarios">${m.horarios.map((h,j)=>`<span class="hchip"><input type="time" data-h="${j}" value="${esc(h)}" step="300" aria-label="Horário ${j+1}"><button type="button" data-acao="tirar" data-h="${j}" aria-label="Remover horário">×</button></span>`).join("")}
          <button type="button" class="hmais" data-acao="addh">+ horário</button></div>
        ${falta>0?`<small class="dica-m">Faltam ${falta} horário(s) para ${m.por_dia} vídeos por dia.</small>`:""}</div>
      <div class="campo"><span>Plataformas</span><div class="pchips">${Object.entries(PLAT).map(([k,n])=>`<label><input type="checkbox" data-p="${k}" ${m.plataformas.includes(k)?"checked":""}><span>${n}</span></label>`).join("")}</div></div>
      <label class="campo"><span>Status / observação</span><input data-f="status" value="${esc(m.status||"")}" placeholder="Ex.: em teste (não postar sem aprovação)"></label>
      <div class="mc-acoes"><button class="btn sm" type="submit">${m._novo?"Criar meta":"Salvar"}</button><span class="aviso" role="status"></span></div>
    </form>`;}).join("");
  if(!foco) stagger(box);
  else { const fs=box.querySelectorAll(`form[data-i="${foco.i}"] ${foco.sel}`); const f=fs[fs.length-1]; if(f) f.focus({preventScroll:true}); }
}
function lerCard(f){
  const m=metasRascunho[+f.dataset.i];
  m.formato=f.querySelector('[data-f=formato]').value.trim();
  const c=f.querySelector('[data-f=canal]').value;
  if(c==="_outro"){ m.canal_nome=f.querySelector('[data-f=canal_nome]').value.trim(); m.canal=slug(m.canal_nome)||"novo"; }
  else { m.canal=c; m.canal_nome=CANAL[c]; }
  m.ativo=f.querySelector('[data-f=ativo]').checked;
  m.status=f.querySelector('[data-f=status]').value.trim();
  m.horarios=$$.call(null,`form[data-i="${f.dataset.i}"] input[type=time]`).map(i=>i.value).filter(Boolean);
  m.plataformas=Object.keys(PLAT).filter(k=>f.querySelector(`[data-p=${k}]`).checked);
  return m;
}
$("#metas").addEventListener("click",e=>{
  const b=e.target.closest("[data-acao]"); if(!b) return;
  const f=b.closest("form"), m=lerCard(f), i=+f.dataset.i;
  if(b.dataset.acao==="mais") m.por_dia=Math.min(24,(+m.por_dia||0)+1);
  if(b.dataset.acao==="menos") m.por_dia=Math.max(0,(+m.por_dia||0)-1);
  if(b.dataset.acao==="addh"){ const ult=m.horarios[m.horarios.length-1]; m.horarios.push(ult?String(Math.min(23,minutos(ult)/60+3|0)).padStart(2,"0")+":00":"12:00"); }
  if(b.dataset.acao==="tirar") m.horarios.splice(+b.dataset.h,1);
  desenharMetas({i,sel:b.dataset.acao==="addh"?"input[type=time]":b.dataset.acao==="tirar"?".hmais":`[data-acao="${b.dataset.acao}"]`});
  const card=$("#metas").querySelector(`form[data-i="${i}"]`); card.classList.add("mexeu");
  if(b.dataset.acao==="addh"){const hs=card.querySelectorAll(".hchip");hs[hs.length-1]?.classList.add("nasce");}
});
$("#metas").addEventListener("change",e=>{
  const f=e.target.closest("form"); if(!f) return;
  if(e.target.matches("[data-f=canal]")){ const x=f.querySelector("[data-f=canal_nome]"); x.hidden=e.target.value!=="_outro"; if(!x.hidden) x.focus(); }
  if(e.target.matches("[data-f=ativo]")){ f.classList.toggle("pausada",!e.target.checked); f.querySelector(".chave em").textContent=e.target.checked?"Ativa":"Pausada"; }
  f.classList.add("mexeu");
});
$("#metas").addEventListener("submit",async e=>{
  e.preventDefault();
  const f=e.target, m=lerCard(f), msg=f.querySelector(".mc-acoes .aviso"), btn=f.querySelector("button[type=submit]");
  msg.className="aviso";
  if(!m.formato){msg.className="aviso erro";msg.textContent="Dê um nome ao formato.";return;}
  if(!m.canal_nome){msg.className="aviso erro";msg.textContent="Escreva o nome do canal novo.";return;}
  const row={id:m.id||slug(m.formato),formato:m.formato,canal:m.canal,canal_nome:m.canal_nome,por_dia:m.por_dia===""||m.por_dia==null?null:+m.por_dia,
    horarios:[...new Set(m.horarios)].sort(),plataformas:m.plataformas,status:m.status||null,ativo:m.ativo,ordem:m.ordem??+f.dataset.i};
  if(m._novo&&metas.some(x=>x.id===row.id)){msg.className="aviso erro";msg.textContent="Já existe uma meta com esse nome.";return;}
  btn.disabled=true; btn.classList.add("carregando");
  const {error}=await sb.from("hs3d_metas").upsert(row,{onConflict:"id"});
  btn.disabled=false; btn.classList.remove("carregando");
  if(error){msg.className="aviso erro";msg.textContent="Não consegui salvar: "+error.message;return;}
  pulso(btn); toast("Meta salva. O METAS.md do Mac atualiza em até 2 min.");
  await carregarTudo(); renderMetas();
});
$("#novaMeta").addEventListener("click",()=>{
  if(!metasRascunho) return;
  metasRascunho.push(metaVazia()); desenharMetas({i:metasRascunho.length-1,sel:"[data-f=formato]"});
  const c=$("#metas").lastElementChild; c.classList.add("entra"); c.scrollIntoView({behavior:reduz.matches?"auto":"smooth",block:"center"});
});

/* ---------- diário ---------- */
async function carregarDiario(){
  const ol=$("#diario"); ol.innerHTML=Array.from({length:5},()=>"<li class='sk sk-l'></li>").join("");
  const {data,error}=await sb.from("hs3d_kv").select("*").eq("key","diario").maybeSingle();
  if(error){ol.innerHTML=`<li class="aviso erro">${esc(semTabelas?"Tabelas ainda não criadas no Supabase.":error.message)}</li>`;return;}
  const ls=(data?.value?.lines||[]).slice().reverse();
  ol.innerHTML=ls.length?ls.map(l=>{const p=l.split(" · ");
    return p.length>=3?`<li><span class="h">${esc(p[0])} · ${esc(p[1])}</span>${esc(p.slice(2).join(" · "))}</li>`:`<li>${esc(l)}</li>`;}).join(""):"<li class='nota'>Nenhuma linha ainda.</li>";
  stagger(ol);
  $("#diarioSync").textContent=data?.updated_at?"Sincronizado do Maestri em "+fmtData(data.updated_at)+" (Brasília). Mais recentes primeiro.":"";
}

/* ---------- novo formato: copiar de link | criar do zero ---------- */
function modo(m){
  $$(".modo [data-modo]").forEach(b=>b.setAttribute("aria-selected",b.dataset.modo===m));
  $(".modo").dataset.ativo=m;
  $("#fLink").classList.toggle("on",m==="link"); $("#fNova").classList.toggle("on",m==="nova");
  marcaRail();
}
/* soltar ou colar um link https em qualquer lugar do painel abre Novo › Copiar de um link com o campo preenchido.
   Nada é enviado sozinho, e arquivo não sobe: o painel não tem upload. */
function receberLink(txt){
  const u=httpsUrl(String(txt||"").split(/\r?\n/).map(l=>l.trim()).find(l=>l&&!l.startsWith("#")));
  if(!u){ toast("Só aceito link começando com https://",true); return; }
  modo("link"); ir("novo");
  const i=$("#link"); i.value=u; i.dispatchEvent(new Event("input",{bubbles:true})); i.focus({preventScroll:true});
  toast("Link colocado em Novo. Confira o canal e envie o pedido.");
}
const emCampo=e=>e.target instanceof Element&&e.target.closest("input,textarea,select,[contenteditable]");
const arrasteUtil=e=>!$("#app").hidden&&!emCampo(e)&&["Files","text/uri-list","text/plain"].some(t=>Array.from(e.dataTransfer?.types||[]).includes(t));
document.addEventListener("dragover",e=>{ if(!arrasteUtil(e)) return; e.preventDefault(); e.dataTransfer.dropEffect="copy"; document.body.classList.add("arrastando"); });
document.addEventListener("dragleave",e=>{ if(!e.relatedTarget) document.body.classList.remove("arrastando"); });
document.addEventListener("dragend",()=>document.body.classList.remove("arrastando"));
document.addEventListener("drop",e=>{
  document.body.classList.remove("arrastando");
  if(!arrasteUtil(e)) return; e.preventDefault();
  const dt=e.dataTransfer;
  if(dt.files&&dt.files.length){ modo("link"); ir("novo"); $("#link").focus({preventScroll:true});
    toast("O painel não recebe arquivo de vídeo. Cole o link https do vídeo, ou descreva em “Criar do zero”.",true); return; }
  receberLink(dt.getData("text/uri-list")||dt.getData("text/plain"));
});
document.addEventListener("paste",e=>{
  if($("#app").hidden||emCampo(e)) return;
  const t=(e.clipboardData?.getData("text/plain")||"").trim();
  if(httpsUrl(t)&&!/\s/.test(t)){ e.preventDefault(); receberLink(t); } // texto comum colado fora de campo é ignorado
});
$$(".modo [data-modo]").forEach(b=>b.addEventListener("click",()=>modo(b.dataset.modo)));
$("#link").addEventListener("input",e=>{const v=e.target.value;
  const p=/youtu\.?be/i.test(v)?"YouTube":/tiktok/i.test(v)?"TikTok":/instagram/i.test(v)?"Instagram":v.trim()?"outro site":"";
  $("#plat").textContent=p?"Link reconhecido: "+p:"";});
document.addEventListener("change",e=>{
  if(e.target.name==="canalL") $("#canalNovoL").hidden=e.target.value!=="novo";
  if(e.target.name==="canalN") $("#canalNovoN").hidden=e.target.value!=="novo";
  if(e.target.name==="estiloN") $("#estiloOutro").hidden=e.target.value!=="outro";
});
function canalEscolhido(nome,extra){
  const v=document.querySelector(`input[name=${nome}]:checked`)?.value||"novo";
  if(v!=="novo") return {channel:v,channel_name:CANAL[v]};
  const n=$(extra).value.trim(); return n?{channel:slug(n)||"novo",channel_name:n}:null;
}
async function enviarPedido(row,btn,msg,form,ok){
  msg.className="aviso";
  btn.disabled=true; btn.classList.add("carregando"); msg.textContent="Enviando…";
  const {error}=await sb.from("hs3d_format_requests").insert(row);
  btn.disabled=false; btn.classList.remove("carregando");
  if(error){msg.className="aviso erro";msg.textContent="Não consegui enviar: "+error.message;return;}
  pulso(btn); msg.textContent=ok; form.reset(); $("#plat").textContent="";
  $("#canalNovoL").hidden=true; $("#estiloOutro").hidden=true; $("#canalNovoN").hidden=false;
  carregarPedidos();
}
$("#fLink").addEventListener("submit",e=>{
  e.preventDefault();
  const link=$("#link").value.trim(), msg=$("#linkMsg");
  if(!/^https?:\/\//i.test(link)){msg.className="aviso erro";msg.textContent="Cole um link começando com https://";return;}
  const c=canalEscolhido("canalL","#canalNovoL");
  if(!c){msg.className="aviso erro";msg.textContent="Escreva o nome do canal novo.";return;}
  if(!v2&&!(c.channel in CANAL)){msg.className="aviso erro";msg.textContent="Canal novo liga depois do migration_v2.sql. Por enquanto escolha O Curioso ou Missão Zeca.";return;}
  const row={link,channel:c.channel,name:$("#nomeFmt").value.trim()||null,notes:$("#notasFmt").value.trim()||null,status:"novo"};
  if(v2) Object.assign(row,{mode:"link",channel_name:c.channel_name});
  enviarPedido(row,$("#btnLink"),msg,e.target,"Pedido enviado para "+c.channel_name+". O Hermes vê em PEDIDOS_FORMATO.md no Mac. Nada é produzido nem postado automaticamente.");
});
$("#fNova").addEventListener("submit",e=>{
  e.preventDefault();
  const msg=$("#novaMsg");
  if(!v2){msg.className="aviso erro";msg.textContent="“Criar do zero” liga depois do migration_v2.sql no Supabase.";return;}
  const nome=$("#nNome").value.trim(), prem=$("#nPremissa").value.trim();
  if(!nome||!prem){msg.className="aviso erro";msg.textContent="Preencha pelo menos o nome e a premissa.";return;}
  const c=canalEscolhido("canalN","#canalNovoN");
  if(!c){msg.className="aviso erro";msg.textContent="Escreva o nome do canal ou série nova.";return;}
  const est=document.querySelector("input[name=estiloN]:checked")?.value||"outro";
  const refs=$("#nRefs").value.trim();
  const row={mode:"nova",name:nome,channel:c.channel,channel_name:c.channel_name,
    style:est==="outro"?($("#estiloOutro").value.trim()||"outro"):est,premise:prem,characters:$("#nPers").value.trim()||null,
    duration:$("#nDur").value.trim()||null,tone:$("#nTom").value.trim()||null,frequency:$("#nFreq").value.trim()||null,
    reference_links:refs||null,link:(refs.match(/https?:\/\/\S+/)||[null])[0],status:"novo"};
  enviarPedido(row,$("#btnNova"),msg,e.target,"História enviada para "+c.channel_name+". O Mac cria formatos/pedidos/… e o Roteirista monta a receita fora da esteira.");
});
async function carregarPedidos(){
  const ul=$("#pedidos"); if(!ul.children.length) ul.innerHTML=Array.from({length:3},()=>"<li class='sk sk-l'></li>").join("");
  const {data,error}=await sb.from("hs3d_format_requests").select("*").order("created_at",{ascending:false}).limit(30);
  if(error){ul.innerHTML=`<li class="aviso erro">${esc(semTabelas?"Tabelas ainda não criadas no Supabase.":error.message)}</li>`;return;}
  ul.innerHTML=(data||[]).length?data.map(p=>{
    const i=Math.max(0,FMT_ST.findIndex(x=>x[0]===p.status));
    const canalN=p.channel_name||CANAL[p.channel]||p.channel;
    return `<li class="ped"><div class="ped-topo"><b>${esc(p.name||"Formato sem nome")}</b><span class="tag">${p.mode==="nova"?"do zero":"de link"}</span></div>
      <span class="ped-sub">${esc(canalN)}${p.style?" · "+esc(p.style):""}${p.duration?" · "+esc(p.duration):""}${p.frequency?" · "+esc(p.frequency):""}</span>
      ${p.premise?`<p class="ped-prem">${esc(p.premise.slice(0,220))}${p.premise.length>220?"…":""}</p>`:""}
      ${p.link?`<span class="ped-link">${esc(p.link)}</span>`:""}
      <ol class="mini-steps" aria-label="Status do pedido">${FMT_ST.map(([k,n],j)=>`<li class="${j<i?"feito":j===i?"atual":""}">${n}</li>`).join("")}</ol>
      <div class="ped-rodape"><span>${esc(fmtData(p.created_at))} (Brasília)${p.synced_at?" · ✓ no Mac"+(p.slug?` (formatos/pedidos/${esc(p.slug)}.md)`:""):" · indo pro Mac"}</span>
      ${v2?`<label class="ped-st"><span class="sr">Mudar status</span><select data-ped="${esc(p.id)}">${FMT_ST.map(([k,n])=>`<option value="${k}" ${k===p.status?"selected":""}>${n}</option>`).join("")}</select></label>`:""}</div></li>`;}).join(""):"<li class='nota'>Nenhum pedido ainda.</li>";
  stagger(ul);
}
$("#pedidos").addEventListener("change",async e=>{
  const s=e.target.closest("select[data-ped]"); if(!s) return;
  s.disabled=true;
  const {error}=await sb.from("hs3d_format_requests").update({status:s.value,status_updated_at:new Date().toISOString()}).eq("id",s.dataset.ped);
  s.disabled=false;
  if(error){toast("Não consegui mudar: "+error.message,true);return;}
  toast("Status atualizado. O arquivo do pedido no Mac acompanha em até 2 min."); carregarPedidos();
});


/* ---------- números (cada canal só vê as contas dele) ---------- */
const CONTAS_PADRAO=[
  {id:"curioso:youtube",channel:"curioso",channel_name:"O Curioso",platform:"youtube",handle:"O Curioso 3D",url:"https://www.youtube.com/channel/UCXkf6fbirGpyb834eWgt3TA",auto:true,ordem:0},
  {id:"curioso:instagram",channel:"curioso",channel_name:"O Curioso",platform:"instagram",handle:"@ocurioso.3d",url:"https://www.instagram.com/ocurioso.3d/",auto:true,ordem:1},
  {id:"curioso:tiktok",channel:"curioso",channel_name:"O Curioso",platform:"tiktok",handle:"@ocurioso.3d",url:"https://www.tiktok.com/@ocurioso.3d",auto:true,ordem:2},
  {id:"zeca:youtube",channel:"zeca",channel_name:"Missão Zeca",platform:"youtube",handle:"@missaodozeca",url:"https://www.youtube.com/@missaodozeca",auto:true,ordem:10},
  {id:"zeca:instagram",channel:"zeca",channel_name:"Missão Zeca",platform:"instagram",handle:"@missaodozeca",url:"https://www.instagram.com/missaodozeca/",auto:true,ordem:11},
  {id:"zeca:tiktok",channel:"zeca",channel_name:"Missão Zeca",platform:"tiktok",handle:"@missaodozeca",url:"https://www.tiktok.com/@missaodozeca",auto:true,ordem:12}];
const SEGUIDOR={youtube:"inscritos",instagram:"seguidores",tiktok:"seguidores"};
const PERIODO={total:"total",recentes:"vídeos recentes","28d":"últimos 28 dias","7d":"últimos 7 dias"};
const CONECTAR={
  youtube:["Em breve","Para conectar de verdade (views por período, retenção) precisa criar um cliente OAuth no Google Cloud com a conta do canal (YouTube Data/Analytics API). Até lá, inscritos e views dos vídeos vêm da página pública, sozinhos."],
  instagram:["Em breve","Precisa a conta ser profissional (Criador ou Empresa), ligada a uma Página do Facebook, e um app na Meta. Até lá, seguidores e posts vêm do perfil público."],
  tiktok:["Manual por enquanto","A API do TikTok exige um app aprovado por eles. Seguidores, curtidas e vídeos vêm do perfil público quando ele responde; views de cada vídeo você informa à mão."]};
const CONECTAR_PADRAO=["Em breve","Conexão ainda não disponível para esta rede."];  /* P43 */
let contas=[],contasBanco=[],nums=[],numStatus={},v4=null,numCanal="curioso";
const fmtN=n=>n==null?"–":Number(n).toLocaleString("pt-BR");
async function carregarNumeros(){
  if(!$("#numCards").children.length) $("#numCards").innerHTML=skel(3);
  const [a,s,k]=await Promise.all([
    sb.from("hs3d_accounts").select("*").order("ordem",{ascending:true}),
    sb.from("hs3d_stats").select("*").order("captured_at",{ascending:false}).limit(2000),
    sb.from("hs3d_kv").select("*").eq("key","stats_status").maybeSingle()]);
  v4=!(faltaTabela(a.error)||faltaTabela(s.error));
  contasBanco=v4&&!a.error?(a.data||[]):[];
  contas=contasBanco.length?contasBanco:CONTAS_PADRAO;
  nums=v4&&!s.error?(s.data||[]):[];
  numStatus=k.data?.value||{};
  renderNumeros(true);
}
function canaisNumeros(){
  const m=new Map(); contas.forEach(c=>{ if(!m.has(c.channel)) m.set(c.channel,c.channel_name||CANAL[c.channel]||c.channel); });
  metas.forEach(x=>{ if(!m.has(x.canal)) m.set(x.canal,x.canal_nome||x.canal); });
  return m;
}
function ultimo(ch,pl,campo){ return nums.find(n=>n.channel===ch&&n.platform===pl&&n.scope==="conta"&&n[campo]!=null); }
function serie(ch,pl){
  const pts=nums.filter(n=>n.channel===ch&&n.platform===pl&&n.scope==="conta"&&n.followers!=null).slice().reverse();
  const porDia=new Map(); pts.forEach(n=>porDia.set(diaSP(n.captured_at),n)); return [...porDia.values()].slice(-30);
}
function spark(pts){
  if(pts.length<2) return `<div class="spark vazio">histórico aparece com o tempo</div>`;
  const vs=pts.map(p=>+p.followers), mn=Math.min(...vs), mx=Math.max(...vs), r=(mx-mn)||1;
  const xy=vs.map((v,i)=>[(i/(vs.length-1))*120,30-((v-mn)/r)*26]);
  const l=xy.map(p=>p.map(x=>x.toFixed(1)).join(",")).join(" ");
  return `<svg class="spark" viewBox="0 0 120 32" preserveAspectRatio="none" aria-hidden="true"><polygon class="area" points="0,32 ${l} 120,32"/><polyline pathLength="1" points="${l}"/><circle cx="${xy[xy.length-1][0]}" cy="${xy[xy.length-1][1]}" r="2.4"/></svg>`;
}
function delta(pts){
  if(pts.length<2) return "";
  const fim=pts[pts.length-1], lim=Date.now()-7*864e5;
  const ini=pts.find(p=>new Date(p.captured_at).getTime()>=lim&&p!==fim)||pts[pts.length-2];
  const d=fim.followers-ini.followers; if(!d) return `<span class="delta">= sem mudança</span>`;
  return `<span class="delta ${d>0?"up":"down"}">${d>0?"▲ +":"▼ "}${fmtN(d)}</span>`;
}
const FONTE={auto:"automático",manual:"manual",agente:"agente"};
const nomeFonte=s=>FONTE[s]||"manual";
function fonte(n){ return n?`<span class="fonte ${esc(n.source)}"${n.source==="agente"?` title="Coletado pelo agente de postagem no portal do próprio canal (só leitura)"`:""}>${nomeFonte(n.source)} · ${esc(fmtData(n.captured_at))}</span>`:""; }
/* cabeçalho + número grande + histórico + métricas: igual na aba Números e no painel da home */
function numTopoHTML(c){
    const pl=c.platform, f=ultimo(c.channel,pl,"followers"), v=ultimo(c.channel,pl,"views"), lk=ultimo(c.channel,pl,"likes"), ps=ultimo(c.channel,pl,"posts");
    const pts=serie(c.channel,pl), st=numStatus[c.id];
    const novo=[f,v,lk,ps].filter(Boolean).sort((a,b)=>new Date(b.captured_at)-new Date(a.captured_at))[0];
    return `      <header><span class="ico ${pl}" aria-hidden="true"></span><b>${PLAT[pl]}</b>${httpsUrl(c.url)?`<a href="${esc(httpsUrl(c.url))}" target="_blank" rel="noopener noreferrer">${esc(c.handle||"abrir")}</a>`:`<span>${esc(c.handle||"")}</span>`}</header>
      <div class="big"><b data-conta="${f?.followers??""}">${fmtN(f?.followers)}</b><small>${SEGUIDOR[pl]||"seguidores"}</small>${delta(pts)}</div>
      ${spark(pts)}
      <dl class="mets">
        <div><dt>Views</dt><dd>${fmtN(v?.views)}${v?.views_period?`<small>${esc(PERIODO[v.views_period]||v.views_period)}</small>`:""}</dd></div>
        <div><dt>Curtidas</dt><dd>${fmtN(lk?.likes)}</dd></div>
        <div><dt>Posts</dt><dd>${fmtN(ps?.posts)}</dd></div>
      </dl>
      <p class="fonte-linha">${novo?fonte(novo):"<span class='fonte'>sem números ainda</span>"}${st&&!st.ok?`<span class="falhou">busca automática falhou: informe à mão</span>`:""}</p>`;
}
function renderNumerosMini(animar){
  if(v4===null) return; // ainda não carregou: o esqueleto do HTML fica
  const cs=canaisNumeros();
  $("#numMiniCanais").innerHTML=[...cs].map(([k,n])=>`<button type="button" data-ncanal="${esc(k)}" aria-pressed="${k===numCanal}">${esc(n)}</button>`).join("");
  const cards=contas.filter(c=>c.channel===numCanal);  // canais nunca se misturam
  const box=$("#numMini");
  box.innerHTML=cards.length?cards.map(c=>`<article class="num-card ${c.platform}">${numTopoHTML(c)}</article>`).join("")
    :`<p class="vazio-mini"><b>Nenhuma conta neste canal</b><button class="link" data-ir="numeros">Adicionar em Números</button></p>`;
  if(animar){ stagger(box); requestAnimationFrame(()=>$$("#numMini .spark").forEach(s=>s.classList.add("vivo"))); contar(box); }
  else $$("#numMini .spark").forEach(s=>s.classList.add("vivo","instant"));
}
function renderNumeros(animar){
  const cs=canaisNumeros(); if(!cs.has(numCanal)) numCanal=cs.keys().next().value;
  renderNumerosMini(animar);
  $("#numCanais").innerHTML=[...cs].map(([k,n])=>`<button type="button" data-ncanal="${esc(k)}" aria-pressed="${k===numCanal}">${esc(n)}</button>`).join("");
  $("#numAviso").hidden=!!v4; $("#numAviso").textContent="Falta rodar o migration_v4.sql no Supabase (projeto hs3d › SQL Editor). Até lá, os números ficam vazios e não dá pra salvar.";
  const cards=contas.filter(c=>c.channel===numCanal);  // canais nunca se misturam
  $("#numCards").innerHTML=cards.length?cards.map(c=>{
    const pl=c.platform, cn=CONECTAR[pl]||CONECTAR_PADRAO, sg=SEGUIDOR[pl]||"seguidores";
    return `<article class="num-card ${pl}" data-acc="${esc(c.id)}">
      ${numTopoHTML(c)}
      <div class="num-acoes">
        <button class="mini-btn" type="button" data-nacao="informar" ${v4?"":"disabled"}>Informar números</button>
        ${c.auto!==false?`<button class="mini-btn" type="button" data-nacao="atualizar" ${v4?"":"disabled"}>Atualizar agora</button>`:""}
        <button class="mini-btn conectar" type="button" data-nacao="conectar">Conectar conta</button>
      </div>
      <div class="recolhe" data-painel="informar"><div class="recolhe-in" inert><form class="num-form" data-form="${esc(c.id)}">
        <div class="duas"><label class="campo"><span>${sg[0].toUpperCase()+sg.slice(1)}</span><input name="followers" type="number" inputmode="numeric" min="0"></label>
          <label class="campo"><span>Curtidas</span><input name="likes" type="number" inputmode="numeric" min="0"></label></div>
        <div class="duas"><label class="campo"><span>Views</span><input name="views" type="number" inputmode="numeric" min="0"></label>
          <label class="campo"><span>Período das views</span><select name="views_period"><option value="total">Total</option><option value="28d">Últimos 28 dias</option><option value="7d">Últimos 7 dias</option></select></label></div>
        <div class="duas"><label class="campo"><span>Posts</span><input name="posts" type="number" inputmode="numeric" min="0"></label>
          <label class="campo"><span>Observação</span><input name="note" type="text" placeholder="opcional"></label></div>
        <div class="ajuste-acoes"><span class="aviso" role="status"></span><button class="btn sm" type="submit">Salvar</button></div>
      </form></div></div>
      <div class="recolhe" data-painel="conectar"><div class="recolhe-in" inert><p class="conectar-nota"><b>${cn[0]}</b> ${cn[1]}</p></div></div>
    </article>`;}).join(""):`<p class="nota">Nenhuma conta cadastrada para este canal. Use “Adicionar conta” abaixo.</p>`;
  if(animar){ stagger($("#numCards")); requestAnimationFrame(()=>$$("#numCards .spark").forEach(s=>s.classList.add("vivo"))); contar($("#numCards")); }
  else $$("#numCards .spark").forEach(s=>s.classList.add("vivo","instant"));
  // vídeos do canal
  const vistos=new Map();
  nums.filter(n=>n.channel===numCanal&&n.scope==="video").forEach(n=>{const k=n.platform+"|"+(n.video_ref||n.video_title); if(!vistos.has(k)) vistos.set(k,n);});
  const vids=[...vistos.values()].sort((a,b)=>(b.views||0)-(a.views||0));
  $("#numVideos").innerHTML=vids.length?vids.map(n=>{const mx=vids[0].views||1;
    const link=n.platform==="youtube"&&n.video_ref&&/^[A-Za-z0-9_-]{6,20}$/.test(n.video_ref)?"https://youtube.com/shorts/"+n.video_ref:httpsUrl(n.video_ref);
    return `<li><span class="pl-chip ${n.platform}">${PLAT[n.platform]}</span>
      <span class="vt">${link?`<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${esc(n.video_title||n.video_ref)}</a>`:esc(n.video_title||n.video_ref)}</span>
      <span class="vv"><b>${fmtN(n.views)}</b> views${n.likes!=null?` · ${fmtN(n.likes)} curt.`:""}${n.comments!=null?` · ${fmtN(n.comments)} coment.`:""}${n.shares!=null?` · ${fmtN(n.shares)} compart.`:""}${n.saves!=null?` · ${fmtN(n.saves)} salv.`:""}</span>
      <span class="barra"><i style="--p:${((n.views||0)/mx).toFixed(3)}"></i></span>
      <small class="${n.source==="agente"?"fonte agente":""}">${nomeFonte(n.source)} · ${esc(fmtData(n.captured_at))}</small></li>`;}).join(""):"<li class='nota'>Sem números de vídeos ainda.</li>";
  if(animar){ stagger($("#numVideos")); requestAnimationFrame(()=>$("#numVideos").classList.add("vivo")); }
  $("#numVidNota").textContent="Views mais recentes de cada vídeo deste canal. YouTube vem sozinho; Instagram e TikTok chegam pela coleta dos agentes (todo dia às 9h) ou você informa à mão.";
  // formulários de baixo
  $("#nvPlat").innerHTML=[...new Set(cards.map(c=>c.platform))].map(p=>`<option value="${p}">${PLAT[p]}</option>`).join("")||Object.entries(PLAT).map(([k,n])=>`<option value="${k}">${n}</option>`).join("");
  $("#ncCanal").innerHTML=[...cs].map(([k,n])=>`<option value="${esc(k)}" ${k===numCanal?"selected":""}>${esc(n)}</option>`).join("")+`<option value="_novo">+ Canal novo</option>`;
  $("#fNumVid").querySelector("button").disabled=$("#fNumConta").querySelector("button").disabled=!v4;
  renderContas();
}
function contar(root){
  if(reduz.matches) return;
  root.querySelectorAll(".big b[data-conta]").forEach(el=>{const alvo=+el.dataset.conta; if(!alvo||alvo<10) return; const t0=performance.now();
    const passo=t=>{const k=Math.min(1,(t-t0)/700), e=1-Math.pow(1-k,3); el.textContent=fmtN(Math.round(alvo*e)); if(k<1) requestAnimationFrame(passo);}; requestAnimationFrame(passo);});
}
document.addEventListener("click",async e=>{
  const c=e.target.closest("[data-ncanal]");
  if(c){ if(c.dataset.ncanal!==numCanal){numCanal=c.dataset.ncanal; renderNumeros(true);} return; }
  const b=e.target.closest("[data-nacao]"); if(!b) return;
  const card=b.closest(".num-card"), id=card.dataset.acc, ac=b.dataset.nacao;
  if(ac==="atualizar"){
    b.disabled=true; b.classList.add("carregando");
    const {error}=await sb.from("hs3d_accounts").update({refresh_requested_at:new Date().toISOString()}).eq("id",id);
    b.disabled=false; b.classList.remove("carregando");
    if(error){toast("Não consegui pedir: "+error.message,true);return;}
    pulso(b); toast("Pedido enviado. O Mac busca os números públicos em até 2 min e pede a coleta aos agentes de postagem."); return;
  }
  const painel=card.querySelector(`[data-painel="${ac}"]`), outro=card.querySelector(`[data-painel]:not([data-painel="${ac}"])`);
  recolhe(outro,false); const abrir=!painel.classList.contains("aberto"); recolhe(painel,abrir);
  b.classList.toggle("ativo",abrir); card.querySelectorAll("[data-nacao]").forEach(x=>{if(x!==b) x.classList.remove("ativo");});
  if(abrir&&ac==="informar") setTimeout(()=>painel.querySelector("input")?.focus({preventScroll:true}),reduz.matches?0:220);
});
document.addEventListener("submit",async e=>{
  const f=e.target.closest("form[data-form]"); if(!f) return; e.preventDefault();
  const acc=contas.find(c=>c.id===f.dataset.form), msg=f.querySelector(".aviso"), btn=f.querySelector("button[type=submit]");
  const n=k=>{const v=f.elements[k].value.trim(); return v===""?null:Math.max(0,parseInt(v,10));};
  const row={channel:acc.channel,platform:acc.platform,scope:"conta",source:"manual",followers:n("followers"),views:n("views"),likes:n("likes"),posts:n("posts"),
    views_period:f.elements.views.value.trim()?f.elements.views_period.value:null,note:f.elements.note.value.trim()||null};
  if([row.followers,row.views,row.likes,row.posts].every(x=>x==null)){msg.className="aviso erro";msg.textContent="Preencha pelo menos um número.";return;}
  btn.disabled=true; btn.classList.add("carregando");
  const {error}=await sb.from("hs3d_stats").insert(row);
  btn.disabled=false; btn.classList.remove("carregando");
  if(error){msg.className="aviso erro";msg.textContent="Não consegui salvar: "+error.message;return;}
  toast("Números de "+PLAT[acc.platform]+" ("+(acc.channel_name||acc.channel)+") salvos."); await carregarNumeros();
});
$("#fNumVid").addEventListener("submit",async e=>{
  e.preventDefault(); const msg=$("#nvMsg"), ref=$("#nvRef").value.trim(), views=$("#nvViews").value.trim();
  if(!ref||views===""){msg.className="aviso erro";msg.textContent="Informe o vídeo e as views.";return;}
  const row={channel:numCanal,platform:$("#nvPlat").value,scope:"video",source:"manual",video_ref:ref,video_title:/^https?:/.test(ref)?null:ref,
    views:Math.max(0,parseInt(views,10)),likes:$("#nvLikes").value.trim()===""?null:Math.max(0,parseInt($("#nvLikes").value,10))};
  const {error}=await sb.from("hs3d_stats").insert(row);
  if(error){msg.className="aviso erro";msg.textContent="Não consegui salvar: "+error.message;return;}
  e.target.reset(); msg.className="aviso"; msg.textContent=""; toast("Números do vídeo salvos."); await carregarNumeros();
});
$("#ncCanal").addEventListener("change",e=>{$("#ncCanalNovo").hidden=e.target.value!=="_novo";});
$("#fNumConta").addEventListener("submit",async e=>{
  e.preventDefault(); const msg=$("#ncMsg");
  let ch=$("#ncCanal").value, nome=canaisNumeros().get(ch);
  if(ch==="_novo"){nome=$("#ncCanalNovo").value.trim(); ch=slug(nome); if(!ch){msg.className="aviso erro";msg.textContent="Escreva o nome do canal.";return;}}
  const pl=$("#ncPlat").value, h=$("#ncHandle").value.trim(); if(!h) return;
  if(/^[a-z][a-z0-9+.-]*:/i.test(h)&&!httpsUrl(h)){msg.className="aviso erro";msg.textContent="Use um link https:// (ou só o @ da conta).";return;}
  const u=httpsUrl(h), handle=u?null:(h.startsWith("@")?h:"@"+h.replace(/[^A-Za-z0-9._-]/g,""));
  const url=u||(pl==="youtube"?"https://www.youtube.com/"+handle:pl==="instagram"?"https://www.instagram.com/"+handle.slice(1)+"/":"https://www.tiktok.com/"+handle);
  const {error}=await sb.from("hs3d_accounts").insert({id:ch+":"+pl,channel:ch,channel_name:nome,platform:pl,handle:handle||u,url,auto:true,ordem:100});
  if(error){msg.className="aviso erro";msg.textContent=/duplicate|unique/i.test(error.message)?"Esse canal já tem conta nessa plataforma.":"Não consegui adicionar: "+error.message;return;}
  e.target.reset(); $("#ncCanalNovo").hidden=true; msg.textContent=""; numCanal=ch; toast("Conta adicionada. O Mac busca os números públicos em até 2 min."); await carregarNumeros();
});

/* ---------- aba Contas: só o que está em hs3d_accounts (nada fixo no código) ---------- */
const CONEXAO={conectada:"conectada",connected:"conectada",ok:"conectada",pendente:"pendente",pending:"pendente",manual:"manual",erro:"com erro",error:"com erro",desconectada:"desconectada"};
let contasVisto="";
function renderContas(animar){
  const box=$("#contasBox"); if(!box||aba!=="contas"&&!animar) return;
  if(v4===null){ box.innerHTML=skel(2); return; }
  const nomeC=canaisNumeros().get(canal)||CANAL[canal]||canal;
  const cs=contasBanco.filter(c=>c.channel===canal);  // canais nunca se misturam
  const ms=metasDoCanal(canal);
  const fmts=listaFormatos().filter(f=>f.canal===canal);
  const lista=cs.length?`<div class="contas-lista">${cs.map(c=>{
      const f=ultimo(c.channel,c.platform,"followers"), u=httpsUrl(c.url), st=c.connect_status;
      return `<div class="conta ${esc(c.platform)}"><span class="pl"><span class="ico ${esc(c.platform)}" aria-hidden="true"></span>${esc(PLAT[c.platform]||c.platform)}</span>
        ${u?`<a class="h" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(c.handle||"abrir perfil")}</a>`:`<span class="h">${esc(c.handle||"")}</span>`}
        <span class="cnum">${f?fmtN(f.followers):"–"}<span class="u">${f?esc(SEGUIDOR[c.platform]||"seguidores"):"sem números ainda"}</span></span>
        <span class="estado ${st&&!/conect|connect|^ok$/i.test(st)?"alerta":""}${st?"":" sem"}">${st?"● "+esc(CONEXAO[st]||st):"conexão não informada"}</span></div>`;}).join("")}</div>`
    :`<p class="vazio-mini"><b>Nenhuma conta cadastrada para este canal</b>${v4?"Cadastre o @ de cada rede para os números aparecerem.":"Falta rodar o migration_v4.sql no Supabase para as contas aparecerem."}<button class="mini-btn" type="button" data-conta-add>+ Cadastrar conta</button></p>`;
  const html=`<div class="canal-bloco ${esc(canal)}">
      <div class="cb-topo"><div><h3>${esc(nomeC)}</h3><small>${ms.length?ms.map(m=>`${esc(m.formato||m.id)} · ${m.por_dia??"–"} por dia${(m.horarios||[]).length?" ("+esc(m.horarios.join(", "))+")":""}`).join(" · "):"sem meta cadastrada"}</small></div>
        <button class="mini-btn" type="button" data-conta-add>+ Conta</button></div>
      ${lista}
    </div>
    ${filaPerfilHTML(nomeC)}
    ${fmts.length?`<div class="fmt-lista"><h4>Formatos de ${esc(nomeC)}</h4><ul>${fmts.map(f=>{const st=statsFormato(f).st;
      return `<li><b>${esc(f.nome)}</b><span class="fst ${st}">${(FST[st]||FST.em_teste)[0]}</span></li>`;}).join("")}</ul><button class="link" type="button" data-ir="metas">Ver em Metas</button></div>`:""}
    <div class="novo-canal">
      <span class="mais-ic" aria-hidden="true">+</span>
      <div><b>Criar canal novo</b><span>Abre o “Novo formato › Criar do zero” com “Canal novo”. As contas você cadastra aqui depois.</span></div>
      <button class="btn sm" type="button" data-ir="novo" data-novo="nova">Criar canal novo</button>
    </div>`;
  const k=canal+"|"+html; if(k===contasVisto) return; const mudouCanal=!contasVisto.startsWith(canal+"|"); contasVisto=k;
  box.innerHTML=html; if(animar||mudouCanal) stagger(box);
}
/* fila do perfil: o que está na esteira deste canal (nunca postado), na ordem da esteira */
const ORDEM_FILA=["roteiro","edicao","avaliador","aguardando","aprovado","agendado"];
function filaPerfilHTML(nomeC){
  const its=videos.filter(v=>v.channel===canal&&etapa(v)!=="postado")
    .sort((a,b)=>ORDEM_FILA.indexOf(etapa(a))-ORDEM_FILA.indexOf(etapa(b))||quando(b)-quando(a));
  const posts=videos.filter(v=>v.channel===canal&&etapa(v)==="postado").sort((a,b)=>quando(b)-quando(a)).slice(0,3);
  const card=v=>{const e=etapa(v), ag=agendaDe(v.id).filter(s=>new Date(s.scheduled_at)>=new Date()).sort((a,b)=>new Date(a.scheduled_at)-new Date(b.scheduled_at))[0];
    const fl=!ag&&slotsDisplay().find(s=>s.id===v.id);
    const flTxt=fl?`${(fl.hora||"")} ${fl.dia?fl.dia.slice(8)+"/"+fl.dia.slice(5,7):""} · ${fl.aguarda?"previsto":"na fila"}`.trim():"";
    return `<li><button type="button" class="fp-item" data-fila="${esc(v.id)}">
      <span class="t">${esc(v.title||"Sem título ainda")}</span>
      <span class="m">${v.episode?`<span>${esc(v.episode)}</span>`:""}<span class="et ${e}">${esc(ETIQ[e]||e)}</span>${e!=="postado"?`<span class="${v.roteiro_md?"ok":""}">${v.roteiro_md?"roteiro ✓":"sem roteiro"}</span><span class="${v.preview_path?"ok":""}">${v.preview_path?"vídeo ✓":"sem vídeo"}</span>`:""}${ag?`<span class="ag">${esc(PLAT[ag.platform]||ag.platform)} · ${esc(fmtData(ag.scheduled_at))}</span>`:fl?`<span class="ag">${esc(flTxt)}</span>`:""}</span></button></li>`;};
  return `<div class="fila-perfil"><h4>Fila de ${esc(nomeC)}</h4>
    ${its.length?`<ul class="fp-lista">${its.map(card).join("")}</ul>`:`<p class="nota">Nada na fila deste canal no painel agora.</p>`}
    ${posts.length?`<h5>Últimos postados</h5><ul class="fp-lista fp-post">${posts.map(card).join("")}</ul>`:""}</div>`;
}
document.addEventListener("click",e=>{
  const b=e.target.closest("[data-fila]"); if(!b) return;
  const v=videos.find(x=>x.id===b.dataset.fila); if(!v) return;
  const et=etapa(v);
  if(et==="roteiro"||(!v.preview_path&&et!=="postado")){ rtSel[canal]=v.id; rtVer[canal]=gruposRoteiro(canal).de(v)||"novo"; rtLinhaAberta=null; irAba("roteiro"); return; }
  selId[canal]=v.id; $("#coment").value=""; aviso(""); renderFila(); irAba("desenho");
});
/* "+ Conta" leva ao formulário que já existe em Números › Adicionar conta, com o canal escolhido */
document.addEventListener("click",e=>{
  if(!e.target.closest("[data-conta-add]")) return;
  if(canaisNumeros().has(canal)) numCanal=canal;
  ir("numeros");
  const d=$("#numAddConta"); d.open=true;
  $("#ncCanal").value=canal; d.scrollIntoView({behavior:reduz.matches?"auto":"smooth",block:"center"});
  $("#ncHandle").focus({preventScroll:true});
});

/* ---------- aba Roteiro ----------
   v8 (migration_v8_roteiro.sql): texto inteiro vem de hs3d_videos.roteiro_md (o worker lê o roteiro.txt no Mac);
   "Aprovar roteiro" grava decision='roteiro_aprovado' (NÃO aprova o vídeo nem libera postagem);
   "Enviar ideia" grava decision='ideia_roteiro' (o item NÃO volta pra edição);
   comentário por linha vai pra hs3d_script_comments. O Mac entrega tudo em painel/ROTEIRO_PAINEL.md.
   Sem a v8: modo antigo (só título/trecho do NOTAS.md, ideia = pedido de ajuste, aprovar/comentar desligados). */
/* 27/12/2026: a lista principal só mostra roteiro novo esperando aprovação. O resto fica no Histórico (nada é apagado):
   correcao = voltou sozinho para o Roteirista ou ainda em conferência (não conta no número vermelho) ·
   aprovado = aprovado por você ou pelo automático, já em produção · postado ·
   copia = registro antigo de episódio que já existe pronto · vaga = horário reservado sem roteiro de verdade. */
const RT_GRUPOS=[["aprovado","Aprovados e em produção"],["postado","Postados"],["copia","Cópias antigas"],["vaga","Vagas sem roteiro"]];
const AUTOR_AUTO="automatico@worker.hs3d";
const ehAuto=d=>d.decision==="roteiro_aprovado"&&d.decided_by===AUTOR_AUTO;
function quando(v){ return +new Date(v.roteiro_at||v.produced_at||0); }
const baseRot=id=>String(id).split("/").pop().replace(/_envio$/,"");
function gruposRoteiro(ch){
  const its=videos.filter(v=>v.channel===ch), usos={}, prontos={};
  its.forEach(v=>{ if(v.roteiro_md) usos[v.roteiro_md]=(usos[v.roteiro_md]||0)+1; if(etapa(v)!=="roteiro") prontos[baseRot(v.id)]=v; });
  const generico=v=>!!v.roteiro_md&&usos[v.roteiro_md]>1; // mesmo texto em vários episódios = arquivo geral da pasta, não o roteiro dele
  const copiaDe=v=>etapa(v)==="roteiro"?prontos[baseRot(v.id)]||null:null;
  const de=v=>{
    const e=etapa(v), tem=!!((v8&&v.roteiro_md&&!generico(v))||trechoRoteiro(v.notes_md));
    if(e==="postado") return v.roteiro_md||trechoRoteiro(v.notes_md)?"postado":null;
    if(e!=="roteiro") return v.roteiro_md||trechoRoteiro(v.notes_md)||!v.preview_path?"aprovado":null;
    if(copiaDe(v)) return "copia";
    if(!tem) return "vaga";
    const ap=v8?aprovacaoRoteiro(v):null;
    return grupoAutomatico(v,ap);
  };
  const g={novo:[],correcao:[],aprovado:[],postado:[],copia:[],vaga:[]};
  its.forEach(v=>{ const k=de(v); if(k) g[k].push(v); });
  Object.values(g).forEach(l=>l.sort((a,b)=>quando(b)-quando(a)));
  return {g,de,copiaDe,generico};
}
function roteirosDe(ch){ return gruposRoteiro(ch).g.novo; }
/* segunda-feira desta semana, em Brasília */
function inicioSemana(){ const d=new Date(hojeSP()+"T12:00:00Z"); d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7); return d.toISOString().slice(0,10); }
const destaSemana=v=>!!v.roteiro_at&&diaSP(v.roteiro_at)>=inicioSemana();
/* trecho "## Roteiro" do NOTAS.md, se houver: só o que o Mac sincronizou */
function trechoRoteiro(md){
  const ls=String(md||"").split(/\r?\n/), i=ls.findIndex(l=>/^#{1,4}\s*.*roteiro/i.test(l));
  if(i<0) return null;
  const nivel=ls[i].match(/^#+/)[0].length, fim=ls.findIndex((l,j)=>j>i&&new RegExp("^#{1,"+nivel+"}\\s").test(l));
  const corpo=ls.slice(i+1,fim<0?undefined:fim).map(l=>l.trim()).filter(Boolean);
  return corpo.length?corpo:null;
}
/* linhas do roteiro: uma por linha do arquivo; roteiro de um parágrafo só (O Curioso) quebra por frase */
function linhasRoteiro(t){
  let ls=String(t||"").split(/\n/).map(l=>l.trim()).filter(Boolean);
  if(ls.length<=2&&ls.join(" ").length>160) ls=ls.flatMap(l=>l.split(/(?<=[.!?…])\s+(?=\S)/).map(x=>x.trim()).filter(Boolean));
  return ls.length?ls:null;
}
const rtSel={curioso:null,zeca:null}, rtVer={}; let roteiroVisto="", rtVistoId=null, rtLinhaAberta=null;
const ICON_COM=`<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>`;
/* a aprovação de quem usa o painel vale mais que a do automático */
function aprovacaoRoteiro(it){
  const aps=decisoes.filter(d=>d.video_id===it.id&&d.decision==="roteiro_aprovado")
    .map(d=>({d,auto:ehAuto(d),mudou:!!it.roteiro_at&&new Date(it.roteiro_at)>new Date(d.created_at)}));
  return aps.find(a=>!a.auto&&!a.mudou)||aps.find(a=>!a.mudou)||aps.find(a=>!a.auto)||aps[0]||null;
}
/* o Mac confere e aprova sozinho só os canais com padrão escrito; fora deles (ou desligado) o roteiro espera você */
const temAutomatico=ch=>!!validacaoRot&&!validacaoRot.desligado&&(validacaoRot.canais||[]).includes(ch);
/* conferência da versão que está no painel, ou null */
function conferenciaDe(v){
  const c=(validacaoRot?.itens||{})[v.id];
  return c&&c.status&&(!c.roteiro_at||!v.roteiro_at||+new Date(c.roteiro_at)===+new Date(v.roteiro_at))?c:null;
}
/* ideia ou comentário seu, sem versão nova ainda: está com o Roteirista por até 2 dias */
function ideiaPendente(v){
  const t=Math.max(0,...decisoes.filter(d=>d.video_id===v.id&&["ideia_roteiro","ajuste","reprovado"].includes(d.decision)).map(d=>+new Date(d.created_at)),
    ...comentRot.filter(c=>c.video_id===v.id).map(c=>+new Date(c.created_at)));
  return t>quando(v)&&Date.now()-t<48*36e5;
}
function grupoAutomatico(v,ap){
  const vale=!!ap&&!ap.mudou;
  if(vale&&!ap.auto) return "aprovado";
  if(!temAutomatico(v.channel)) return vale?"aprovado":"novo";
  if(ideiaPendente(v)) return "correcao";
  const c=conferenciaDe(v);
  if(c&&c.status==="matheus") return "novo";
  if(c&&(c.status==="correcao"||c.status==="conferindo")) return "correcao";
  if(ap&&(vale||!ap.auto)) return "aprovado"; // texto que você aprovou e o Roteirista retocou depois segue valendo
  return Date.now()-quando(v)<2*36e5?"correcao":"novo"; // sem conferência em 2 h: o Mac parou, volta para você
}
const MOTIVO_ROT={seguranca:"risco de segurança",tentativas:"o Roteirista tentou 2 vezes e não resolveu",sem_resposta:"o Roteirista não respondeu a 2 pedidos",views:"não deu para confirmar as views da referência"};
/* o que o Mac conferiu sozinho: motivo de cada item que falta */
function conferenciaHTML(it,g){
  if(!validacaoRot||!["novo","correcao","aprovado"].includes(g)||etapa(it)!=="roteiro") return "";
  const nota=(t,x)=>`<div class="rt-conf"><b>${t}</b><p>${x}</p></div>`;
  const c=conferenciaDe(it);
  if(g==="aprovado"){ if(!c||c.status!=="aprovado") return ""; }
  else if(!temAutomatico(it.channel))
    return nota("Este roteiro espera você",validacaoRot.desligado?"A aprovação automática está desligada no Mac.":`O automático ainda não confere ${esc(CANAL[it.channel]||it.channel)}: não existe padrão escrito para este canal.`);
  else if(g==="correcao"&&ideiaPendente(it)) return nota("Sua ideia está com o Roteirista","Quando ele salvar a versão nova, o Mac confere de novo sozinho.");
  else if(!c) return g==="novo"?nota("Este roteiro espera você","O Mac não conferiu este roteiro nas últimas 2 horas."):nota("Conferência automática a caminho","O Mac confere este roteiro em alguns minutos.");
  const cs=c.criterios||[], nao=cs.filter(x=>!x.ok), sim=cs.filter(x=>x.ok);
  const li=x=>`<li class="${x.ok?"ok":"nao"}"><b>${esc(x.nome)}</b><span>${esc(x.txt)}</span></li>`;
  const tit=g==="aprovado"?"Aprovado no automático e mandado para a produção"
    :g==="novo"?`Ficou para você: ${MOTIVO_ROT[c.motivo]||"o automático não resolveu"}`
    :c.status==="conferindo"?"Falta confirmar as views da referência"
    :c.ideia?"Sua ideia está com o Roteirista":`Voltou para o Roteirista: pedido ${c.tentativas||1} de ${validacaoRot.max_tentativas||2}`;
  const sub=g==="aprovado"?"O vídeo pronto ainda passa por você.":g==="correcao"?(c.status==="conferindo"?"O Mac tenta de novo sozinho.":"Você não precisa fazer nada. Quando a versão nova chegar, o Mac confere sozinho."):"";
  return `<div class="rt-conf${g==="aprovado"?" passou":""}"><b>${tit}</b>${sub?`<p>${sub}</p>`:""}${nao.length?`<ul>${nao.map(li).join("")}</ul>`:""}
    ${sim.length?`<details><summary>Ver ${sim.length===1?"o item que passou":`os ${sim.length} itens que passaram`}</summary><ul>${sim.map(li).join("")}</ul></details>`:""}</div>`;
}
function cartaoRoteiro(v,sel,g){
  const c=conferenciaDe(v), auto=temAutomatico(v.channel);
  const n=!auto?"":g==="novo"?(c?MOTIVO_ROT[c.motivo]||"":""):ideiaPendente(v)||c?.ideia?"sua ideia, com o Roteirista":c?.status==="correcao"?`pedido ${c.tentativas||1} de ${validacaoRot.max_tentativas||2}`:"em conferência";
  return `<button type="button" class="rt-card" data-rt="${esc(v.id)}" aria-pressed="${v.id===sel}"><small>${v.episode?`${esc(v.episode)} · `:""}${v.roteiro_at?esc(fmtData(v.roteiro_at)):"sem data"}</small><b>${esc(v.title||"Sem título ainda")}</b>${n?`<span>${esc(n)}</span>`:""}</button>`;
}
/* topo da aba: roteiros novos (os desta semana na frente) ou o Histórico, por grupo */
function listaRoteiro(G,ver,lista,sel){
  if(ver==="novo"){
    const sem=lista.filter(destaSemana), ant=lista.filter(v=>!destaSemana(v));
    const nHist=RT_GRUPOS.reduce((n,[k])=>n+G.g[k].length,0), cor=G.g.correcao.length;
    const bloco=(t,l,cl)=>l.length?`<section class="rt-sec ${cl}"><h4>${t} <i>${l.length}</i></h4><div class="rt-itens rt-cards" role="group" aria-label="${t}">${l.map(v=>cartaoRoteiro(v,sel,"novo")).join("")}</div></section>`:"";
    return `<div class="rt-topo"><h3>${lista.length?`${lista.length} ${lista.length>1?"roteiros esperam":"roteiro espera"} você`:"Nenhum roteiro espera você"}</h3>${nHist?`<button type="button" class="btn sm fantasma" data-rtver="hist">Histórico (${nHist})</button>`:""}</div>
      ${cor?`<button type="button" class="rt-corr" data-rtver="correcao"><b>${cor} em correção com o Roteirista</b><span>Não precisa de você. Ver</span></button>`:""}
      ${bloco("Desta semana",sem,"semana")}${bloco(sem.length?"Mais antigos":"De outras semanas",ant,"")}`;
  }
  if(ver==="correcao") return `<div class="rt-topo"><h3>Em correção</h3><button type="button" class="btn sm fantasma" data-rtver="novo">Voltar aos novos (${G.g.novo.length})</button></div>
    <div class="rt-itens rt-cards" role="group" aria-label="Roteiros em correção">${lista.map(v=>cartaoRoteiro(v,sel,ver)).join("")}</div>`;
  return `<div class="rt-topo"><h3>Histórico</h3><button type="button" class="btn sm fantasma" data-rtver="novo">Voltar aos novos (${G.g.novo.length})</button></div>
    <div class="chips rt-grupos" role="group" aria-label="Grupos do histórico">${RT_GRUPOS.filter(([k])=>G.g[k].length).map(([k,n])=>`<button type="button" data-rtver="${k}" aria-pressed="${k===ver}">${n} (${G.g[k].length})</button>`).join("")}</div>
    <div class="rt-itens rt-cards" role="group" aria-label="Roteiros do grupo">${lista.map(v=>`<button type="button" class="rt-card" data-rt="${esc(v.id)}" aria-pressed="${v.id===sel}"><small>${v.episode?esc(v.episode)+" · ":""}${esc(ETIQ[etapa(v)]||"")}</small><b>${esc(v.title||"Sem título ainda")}</b></button>`).join("")}</div>`;
}
function renderRoteiro(animar){
  const box=$("#roteiroBox"); if(!box||aba!=="roteiro"&&!animar) return;
  if(!carregouUmaVez){ box.innerHTML=skel(2); return; }
  const G=gruposRoteiro(canal);
  let ver=rtVer[canal]||"novo";
  if(ver!=="novo"&&!(G.g[ver]||[]).length) ver=ver==="correcao"?"novo":RT_GRUPOS.map(x=>x[0]).find(k=>G.g[k].length)||"novo";
  rtVer[canal]=ver;
  const its=G.g[ver];
  if(!its.length){
    const h=`${listaRoteiro(G,ver,its,null)}<p class="vazio-mini rt-vazio"><b>Tudo em dia em ${esc(CANAL[canal]||canal)}</b>${temAutomatico(canal)?"Roteiro que cumpre os padrões vai direto para a produção. Aqui só aparece o que precisa de você.":"Quando o Roteirista salvar um roteiro novo, ele aparece aqui."}<button class="btn sm fantasma" type="button" data-ir="novo" data-novo="nova">Escrever do zero</button></p>`;
    if(roteiroVisto!==h){ roteiroVisto=h; rtVistoId=null; box.innerHTML=h; stagger(box); } return;
  }
  if(!its.find(v=>v.id===rtSel[canal])) rtSel[canal]=(ver==="novo"&&its.find(destaSemana)||its[0]).id;
  const it=its.find(v=>v.id===rtSel[canal]), e=etapa(it);
  const parado=ver==="copia"||ver==="vaga", outro=G.copiaDe(it); // sem botão de aprovar
  // não redesenha enquanto você digita (ideia ou comentário de linha)
  const ae=document.activeElement;
  if(ae&&(ae.id==="rtIdeia"||ae.classList?.contains("rt-ctxt"))) return;
  const rascunho=$("#rtIdeia")?.value||"", rascLinha=$(".rt-ctxt")?.value||"";
  const doMac=v8&&it.roteiro_md&&!(ver==="vaga")?linhasRoteiro(it.roteiro_md):null;
  const linhas=doMac||trechoRoteiro(it.notes_md);
  const coms=v8?comentRot.filter(c=>c.video_id===it.id):[];
  const porLinha={}; coms.forEach(c=>{(porLinha[c.linha]=porLinha[c.linha]||[]).unshift(c);});
  const ds=decisoes.filter(d=>d.video_id===it.id&&d.comment&&(v8?d.decision==="ideia_roteiro"||d.decision==="ajuste":true));
  const ap=v8?aprovacaoRoteiro(it):null;
  const postado=e==="postado";  // já postado: só leitura
  const podeComentar=v8&&!!doMac&&!postado&&!parado;
  if(rtLinhaAberta&&(rtLinhaAberta.id!==it.id||!podeComentar||rtLinhaAberta.n>(doMac||[]).length)) rtLinhaAberta=null;
  const fonte=doMac?`${esc(it.roteiro_fonte||"roteiro")}${it.roteiro_at?" · salvo no Mac "+esc(fmtData(it.roteiro_at)):""}`:"Trecho “Roteiro” do NOTAS.md do episódio.";
  const avisoTexto=ver==="copia"?`Registro antigo. A versão que vale é “${esc(outro?.title||outro?.id||"")}”, ${esc((ETIQ[outro?etapa(outro):""]||"").toLowerCase())}.`
    :doMac&&G.generico(it)?"Este mesmo texto aparece em outros episódios. É provável que não seja o roteiro certo deste.":"";
  const semTexto=ver==="vaga"?`<p class="rt-sem">Horário reservado, ainda sem roteiro. Quando o Roteirista salvar o texto deste episódio, ele vai para a lista de novos.</p>`
    :v8?`<p class="rt-sem">O Mac ainda não achou o arquivo de roteiro deste episódio. Assim que o Roteirista salvar o <code>roteiro.txt</code> na pasta do episódio, o texto inteiro aparece aqui (em até 2 min).</p>`
    :`<p class="rt-sem">O texto completo do roteiro ainda não vem para o painel. Por enquanto só chega o título (a 1ª frase do roteiro.txt).</p>`;
  const li=(l,i)=>{ const n=i+1, cs=porLinha[n]||[], aberta=rtLinhaAberta&&rtLinhaAberta.id===it.id&&rtLinhaAberta.n===n;
    return `<li class="${cs.length?"tem-com":""}${aberta?" aberta":""}"><span>${esc(l)}</span>${podeComentar?`<button type="button" class="rt-lc" data-ln="${n}" aria-expanded="${aberta}" aria-label="Comentar a linha ${n}${cs.length?` (${cs.length} comentário${cs.length>1?"s":""})`:""}" title="Comentar esta linha">${ICON_COM}${cs.length?`<b>${cs.length}</b>`:""}</button>`:""}
      ${cs.length?`<div class="rt-lcoms">${cs.map(c=>`<p><small>você · ${esc(fmtData(c.created_at))}${c.synced_at?" · ✓ entregue":" · aguardando o Mac"}</small>${esc(c.comentario)}</p>`).join("")}</div>`:""}
      ${aberta?`<div class="rt-lform"><label class="sr" for="rtC${n}">Comentário da linha ${n}</label><textarea id="rtC${n}" class="rt-ctxt" maxlength="2000" placeholder="O que mudar nesta linha?">${esc(rascLinha)}</textarea><div><button type="button" class="btn sm meio" data-lenviar="${n}">Comentar linha ${n}</button><button type="button" class="btn sm fantasma" data-lfechar>Cancelar</button></div></div>`:""}</li>`; };
  const btnAprovar=postado?`<button class="btn sm" type="button" disabled title="Episódio já postado: só leitura">Aprovar roteiro</button>`
    :parado?""
    :!v8
    ?`<button class="btn sm" type="button" disabled title="Falta rodar a migration_v8_roteiro.sql no Supabase. “Aprovar” do vídeo significaria aprovado para postar, por isso aqui fica desligado.">Aprovar roteiro <span class="selo fila">em breve</span></button>`
    :ap&&!ap.mudou&&ver!=="novo"&&ver!=="correcao"?`<button class="btn sm" type="button" id="rtAprovar" disabled>${ap.auto?"Aprovado no automático":"Roteiro aprovado"} ✓ <span class="selo voce">${esc(fmtData(ap.d.created_at))}</span></button>`
    :`<button class="btn sm" type="button" id="rtAprovar"${doMac?"":` disabled title="Aprovar fica disponível quando o texto do roteiro chegar do Mac."`}>${ap?"Aprovar nova versão do roteiro":"Aprovar roteiro"}</button>`;
  const h=`${listaRoteiro(G,ver,its,it.id)}
    <div class="rt-cab"><b>${esc(it.title||"Sem título ainda")}</b>${it.episode?`<span>${esc(it.episode)}</span>`:""}<span class="selo ${e==="roteiro"?"voce":"fila"}${postado?" postado":""}">${esc(ETIQ[e]||e)}</span>
      ${ap?`<span class="selo ${ap.mudou?"fila":"voce"}">${ap.mudou?"roteiro mudou depois da aprovação":ap.auto?"aprovado no automático":"roteiro aprovado"}</span>`:""}
      ${avisoTexto?`<p class="rt-nota">${avisoTexto}</p>`:""}${it.stage_note?`<p class="rt-nota">${esc(it.stage_note)}</p>`:""}</div>
    ${conferenciaHTML(it,ver)}
    <div class="rt-cols">
      <div class="rt-col">
        <header><span class="av ag" aria-hidden="true">R</span><b>${doMac?"Roteiro":"Rascunho do roteirista"}</b><small>${doMac&&it.roteiro_at?esc(fmtData(it.roteiro_at)):it.produced_at?esc(fmtData(it.produced_at)):"agente"}</small></header>
        ${linhas?`<ol class="rasc${podeComentar?" comentavel":""}">${linhas.map(li).join("")}</ol><p class="nota rt-fonte">${fonte}</p>`:semTexto}
        ${podeComentar?`<p class="rt-embreve">${ICON_COM} Toque no balão de uma linha pra comentar só ela.${coms.length?` · ${coms.length} comentário${coms.length>1?"s":""}`:""}</p>`
          :postado?"":v8?"":`<p class="rt-embreve"><span class="selo fila">em breve</span> Comentar linha a linha</p>`}
      </div>
      <div class="rt-col">
        <header><span class="av vc" aria-hidden="true">V</span><b>Suas ideias e ajustes</b><small>só você edita</small></header>
        <div class="ideias">
          <label class="sr" for="rtIdeia">Sua ideia para o roteirista</label>
          <textarea id="rtIdeia" maxlength="2000"${postado?" disabled":""} placeholder="Ex.: começa com o relógio na tela; mais tensão antes da virada">${esc(rascunho)}</textarea>
          ${postado?`<p class="nota rt-so-leitura">Episódio já postado: só leitura</p>`:v8?`<p class="nota">Vai como <b>ideia pro Roteirista</b> de “${esc(it.title||it.episode||"este episódio")}”. O item continua no roteiro, não volta pra edição.</p>`
            :`<p class="nota">Vira um <b>pedido de ajuste</b> de “${esc(it.title||it.episode||"este episódio")}”: o Hermes entrega o comentário aos agentes e o item volta para edição.</p>`}
          ${ds.map(d=>`<div class="coment"><em>${d.decision==="ideia_roteiro"?"I":d.decision==="ajuste"?"A":d.decision==="reprovado"?"R":"✓"}</em><div><small>você · ${esc(DEC[d.decision]||d.decision)} · ${esc(fmtData(d.created_at))}${d.synced_at?" · ✓ entregue":" · aguardando o Mac"}</small>${esc(d.comment)}</div></div>`).join("")}
        </div>
      </div>
    </div>
    <div class="rt-acoes">
      <button class="btn meio sm" type="button" id="rtEnviar"${postado?' disabled title="Episódio já postado: só leitura"':""}>Enviar ideia pro roteirista</button>
      ${btnAprovar}
      <button class="btn fantasma sm" type="button" data-ir="novo" data-novo="nova">Escrever do zero</button>
      <p class="aviso" id="rtMsg" role="status"></p>
    </div>`;
  if(h===roteiroVisto) return; const novo=rtVistoId!==it.id; roteiroVisto=h; rtVistoId=it.id;
  box.innerHTML=h; if(animar||novo) stagger(box);
}
function erroCanalFk(error){
  const m=String(error?.message||""), c=String(error?.code||"");
  if(c==="23503"||/_channel_fk/i.test(m))
    return "Esse canal não está cadastrado em Canais (aba Metas › Canais). Cadastre o canal e tente de novo.";
  return null;
}
function erroV8(error){
  const m=String(error?.message||""), c=String(error?.code||"");
  const canal=erroCanalFk(error);
  if(canal) return canal;
  if(/check constraint|23514|hs3d_dec_decision_check|hs3d_script_comments|does not exist|schema cache/i.test(m+" "+c))
    return "O banco ainda não tem a parte nova do Roteiro (falta rodar a migration_v8_roteiro.sql).";
  return m;
}
$("#roteiroBox").addEventListener("click",async e=>{
  const vb=e.target.closest("[data-rtver]");
  if(vb){ const k=vb.dataset.rtver, g=gruposRoteiro(canal).g; rtVer[canal]=k==="hist"?(RT_GRUPOS.map(x=>x[0]).find(x=>g[x].length)||"novo"):k;
    rtLinhaAberta=null; roteiroVisto=""; renderRoteiro(true); $("#roteiroBox .rt-topo button")?.focus({preventScroll:true}); return; }
  const c=e.target.closest("[data-rt]"); if(c){ rtSel[canal]=c.dataset.rt; rtLinhaAberta=null; renderRoteiro(true); return; }
  const it=videos.find(v=>v.id===rtSel[canal]), msg=$("#rtMsg");
  if(!it||etapa(it)==="postado") return;  // postado: só leitura
  /* comentar linha */
  const lc=e.target.closest(".rt-lc");
  if(lc){ const n=+lc.dataset.ln, t0=$(".rt-ctxt"); if(t0&&rtLinhaAberta?.n!==n) t0.value=""; rtLinhaAberta=(rtLinhaAberta&&rtLinhaAberta.n===n&&rtLinhaAberta.id===it.id)?null:{id:it.id,n};
    roteiroVisto=""; renderRoteiro(); const t=$(".rt-ctxt"); if(t) t.focus(); else $(`.rt-lc[data-ln="${n}"]`)?.focus(); return; }
  if(e.target.closest("[data-lfechar]")){ const n=rtLinhaAberta?.n; const t=$(".rt-ctxt"); if(t) t.value=""; rtLinhaAberta=null; roteiroVisto=""; renderRoteiro(); $(`.rt-lc[data-ln="${n}"]`)?.focus(); return; }
  const le=e.target.closest("[data-lenviar]");
  if(le){
    const n=+le.dataset.lenviar, t=$(".rt-ctxt"), txt=(t?.value||"").trim();
    const ls=linhasRoteiro(it.roteiro_md)||[];
    if(!txt){ msg.className="aviso erro"; msg.textContent="Escreva o comentário da linha antes de enviar."; t?.focus(); return; }
    le.disabled=true; le.classList.add("carregando");
    const {error}=await sb.from("hs3d_script_comments").insert({video_id:it.id,channel:it.channel,linha:n,trecho:(ls[n-1]||"").slice(0,500),comentario:txt.slice(0,2000)});
    le.disabled=false; le.classList.remove("carregando");
    if(error){ msg.className="aviso erro"; msg.textContent="Não consegui comentar: "+erroV8(error); return; }
    t.value=""; rtLinhaAberta=null; t.blur(); toast(`Comentário da linha ${n} enviado. O Mac entrega ao Roteirista em até 2 min.`);
    roteiroVisto=""; await carregarTudo(); return;
  }
  /* aprovar roteiro: só o texto, nunca o vídeo */
  const ab=e.target.closest("#rtAprovar");
  if(ab&&!ab.disabled){
    if(!v8) return;
    if(!confirm(`Aprovar o ROTEIRO de “${it.title||it.episode}”?\n\nIsso aprova só o texto pra seguir pra produção. Não aprova o vídeo e não libera postagem.`)) return;
    ab.disabled=true; ab.classList.add("carregando");
    const {error}=await sb.from("hs3d_decisions").insert({video_id:it.id,channel:it.channel,decision:"roteiro_aprovado",comment:null});
    ab.disabled=false; ab.classList.remove("carregando");
    if(error){ msg.className="aviso erro"; msg.textContent="Não consegui aprovar: "+erroV8(error); return; }
    pulso(ab); toast("Roteiro aprovado e guardado no Histórico. O Mac avisa o Roteirista em até 2 min."); roteiroVisto=""; await carregarTudo(); return;
  }
  /* ideia pro roteirista */
  const btn=e.target.closest("#rtEnviar"); if(!btn) return;
  const t=$("#rtIdeia"), txt=t.value.trim();
  msg.className="aviso";
  if(!txt){ msg.className="aviso erro"; msg.textContent="Escreva a ideia antes de enviar."; t.focus(); return; }
  if(!v8&&!confirm(`Enviar como pedido de ajuste de “${it.title||it.episode}”? O item volta para edição com o seu comentário.`)) return;
  btn.disabled=true; btn.classList.add("carregando");
  const {error}=await sb.from("hs3d_decisions").insert({video_id:it.id,channel:it.channel,decision:v8?"ideia_roteiro":"ajuste",comment:v8?txt.slice(0,2000):txt});
  btn.disabled=false; btn.classList.remove("carregando");
  if(error){ msg.className="aviso erro"; msg.textContent="Não consegui enviar: "+(v8?erroV8(error):error.message); return; }
  t.value=""; pulso(btn); toast(v8?"Ideia enviada pro Roteirista. O Mac entrega em até 2 min.":"Ideia enviada como pedido de ajuste. O Mac entrega aos agentes em até 2 min.");
  roteiroVisto=""; await carregarTudo();
});
$("#roteiroBox").addEventListener("keydown",e=>{
  if(e.key==="Escape"&&e.target.classList?.contains("rt-ctxt")){ e.preventDefault(); $("[data-lfechar]")?.click(); }
  if(e.key==="Enter"&&(e.ctrlKey||e.metaKey)&&e.target.classList?.contains("rt-ctxt")){ e.preventDefault(); $("[data-lenviar]")?.click(); }
});

/* atualiza sozinho a cada 30 s enquanto aberto (sem atrapalhar quem está editando) */
setInterval(()=>{
  if($("#app").hidden||document.visibilityState!=="visible"||!$("#video").paused) return;
  if(telaAtual==="metas"&&$("#metas .mexeu")) return;
  if(document.activeElement&&/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  carregarTudo();
},30000);
/* ao voltar pra aba/janela, recarrega na hora */
let ultimoFoco=0;
const recarregarFoco=()=>{ if($("#app").hidden||document.visibilityState!=="visible"||Date.now()-ultimoFoco<5000) return; ultimoFoco=Date.now(); carregarTudo(); };
document.addEventListener("visibilitychange",recarregarFoco); window.addEventListener("focus",recarregarFoco);
/* realtime do Supabase: se hs3d_videos/hs3d_schedule/hs3d_stats estiverem na publicação supabase_realtime, a tela
   atualiza no instante em que o worker grava; se não estiverem, nada chega e o polling de 30 s cobre */
let rtLigado=false, rtTimer=null;
function ligarRealtime(){
  if(rtLigado||!sb.channel) return; rtLigado=true;
  const tocar=()=>{ clearTimeout(rtTimer); rtTimer=setTimeout(()=>{ if(!$("#app").hidden) carregarTudo(); },1500); };
  try{
    sb.channel("hs3d-postados")
      .on("postgres_changes",{event:"*",schema:"public",table:"hs3d_videos"},tocar)
      .on("postgres_changes",{event:"*",schema:"public",table:"hs3d_schedule"},tocar)
      .on("postgres_changes",{event:"INSERT",schema:"public",table:"hs3d_stats"},tocar)
      .subscribe();
  }catch(e){ /* sem realtime: fica no polling */ }
}
/* ---------- formatos: aprovação de formato ("Liberar formato") ---------- */
const FST={em_teste:["Em teste","Os vídeos passam por você."],liberavel:["Liberável","Já dá pra liberar."],liberado:["Liberado","Passa sozinho depois do Avaliador."],pausado:["Pausado","Liberação suspensa: passa por você."]};
function formatoDe(v){
  if(v.formato) return v.formato;
  const c=metas.filter(m=>m.canal===v.channel); return c.length===1?c[0].id:null;
}
function listaFormatos(){
  const m=new Map();
  metas.forEach(x=>m.set(x.id,{id:x.id,nome:x.formato||x.id,canal:x.canal,canal_nome:x.canal_nome||CANAL[x.canal]||x.canal,status:"em_teste",min_reviews:10,min_rate:0.8,avaliador_recent:[],_sem:true}));
  formatos.forEach(f=>m.set(f.id,{...(m.get(f.id)||{}),...f,_sem:false}));
  return [...m.values()];
}
function statsFormato(f){
  const vs=videos.filter(v=>formatoDe(v)===f.id);
  const rev=[];
  vs.forEach(v=>{const d=decisoes.find(x=>x.video_id===v.id&&["aprovado","reprovado","ajuste"].includes(x.decision)); if(d) rev.push({v,d});});
  rev.sort((a,b)=>new Date(a.d.created_at)-new Date(b.d.created_at));
  const ok=rev.filter(r=>r.d.decision==="aprovado").length, n=rev.length, taxa=n?ok/n:0;
  const min=+f.min_reviews||10, minT=+f.min_rate||0.8;
  const rec=f.avaliador_recent||[], rep=rec.filter(e=>e.verdict==="reprovado").length;
  let st=f.status||"em_teste"; if(st==="em_teste"&&n>=min&&taxa>=minT) st="liberavel";
  return {vs,rev,n,ok,taxa,min,minT,rec,rep,st,autos:vs.filter(v=>v.auto_aprovado).length};
}
function renderFormatos(){
  const box=$("#formatos"); if(!box) return;
  const fs=listaFormatos();
  $("#faixaV6").hidden=!!v6||!v2;
  if(!fs.length){ box.innerHTML="<p class='nota'>Crie uma meta abaixo para o formato aparecer aqui.</p>"; return; }
  box.innerHTML=fs.map(f=>{const s=statsFormato(f), [nome,sub]=FST[s.st]||FST.em_teste;
    const pct=Math.min(1,s.n/s.min), anel=2*Math.PI*26;
    const dots=Array.from({length:s.min},(_,i)=>{const r=s.rev[i]; return `<i class="${r?r.d.decision:""}" title="${r?esc(r.v.title)+": "+esc(DEC[r.d.decision]||r.d.decision):"ainda não revisado"}"></i>`;}).join("");
    const pode=!!v6;
    let acoes="";
    if(s.st==="liberavel") acoes=`<button class="btn sm" data-facao="liberar" ${pode?"":"disabled"}>Liberar formato</button>`;
    else if(s.st==="liberado") acoes=`<button class="mini-btn" data-facao="pausar">Pausar</button><button class="mini-btn" data-facao="revogar">Voltar a revisar tudo</button>`;
    else if(s.st==="pausado") acoes=`<button class="btn sm" data-facao="retomar">Retomar liberação</button><button class="mini-btn" data-facao="revogar">Voltar a revisar tudo</button>`;
    else acoes=`<span class="nota">Faltam ${Math.max(0,s.min-s.n)} revisão(ões)${s.n&&s.taxa<s.minT?` e a taxa precisa chegar a ${Math.round(s.minT*100)}%`:""}.</span>`;
    return `<article class="fmt-card ${s.st}" data-fid="${esc(f.id)}">
      <header><div><h3>${esc(f.nome)}</h3><span class="canal-tag ${esc(f.canal)}">${esc(f.canal_nome)}</span></div>
        <span class="fst ${s.st}">${nome}</span></header>
      <div class="fmt-corpo">
        <svg class="anel" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="26"/><circle class="v" cx="32" cy="32" r="26" style="--c:${anel.toFixed(1)};--o:${(anel*(1-pct)).toFixed(1)}"/></svg>
        <div class="fmt-num"><b>${Math.min(s.n,s.min)}/${s.min}</b><small>revisados por você</small></div>
        <div class="fmt-num"><b>${s.n?Math.round(s.taxa*100)+"%":"–"}</b><small>aprovados (mín. ${Math.round(s.minT*100)}%)</small></div>
      </div>
      <div class="dots" aria-label="Suas últimas decisões">${dots}</div>
      <p class="fmt-sub">${sub}${s.st==="liberado"?` ${s.autos} vídeo(s) passaram sozinhos.`:""} Avaliador: ${s.rep} reprovado(s) nos últimos ${s.rec.length||0} (3 tiram a liberação).</p>
      ${f.status_reason&&s.st!=="liberado"?`<p class="fmt-motivo">${esc(f.status_reason)}</p>`:""}
      <div class="fmt-acoes">${acoes}<span class="aviso" role="status"></span></div>
    </article>`;}).join("");
  stagger(box);
  requestAnimationFrame(()=>box.querySelectorAll(".anel").forEach(a=>a.classList.add("vivo")));
}
$("#formatos")?.addEventListener("click",async e=>{
  const b=e.target.closest("[data-facao]"); if(!b) return;
  const card=b.closest(".fmt-card"), f=listaFormatos().find(x=>x.id===card.dataset.fid), ac=b.dataset.facao;
  const av=card.querySelector(".aviso");
  if(!v6){ av.textContent="Liga depois do migration_v6.sql no Supabase."; av.className="aviso erro"; return; }
  const msgs={liberar:`Liberar “${f.nome}”? Os próximos vídeos dele vão direto pra Aprovado quando o Avaliador aprovar (você ainda vê tudo na Fila). Postar continua precisando do seu ok.`,
    revogar:`Voltar “${f.nome}” a passar tudo por você?`};
  if(msgs[ac]&&!confirm(msgs[ac])) return;
  const novo={liberar:"liberado",retomar:"liberado",pausar:"pausado",revogar:"em_teste"}[ac];
  const motivo=ac==="pausar"?"Pausado por você.":ac==="revogar"?"Você voltou o formato a passar tudo por você.":null;
  b.disabled=true; b.classList.add("carregando");
  /* v7: a regra (>= 10 revisões e >= 80% aprovados) é conferida no banco; o navegador não grava status direto */
  const {error}=await sb.rpc("hs3d_set_format_status",{p_id:f.id,p_status:novo,p_reason:motivo});
  b.classList.remove("carregando"); b.disabled=false;
  if(error){ av.textContent="Não consegui salvar: "+error.message; av.className="aviso erro"; return; }
  pulso(b);
  toast(novo==="liberado"?`“${f.nome}” liberado. O Mac aplica em até 2 min.`:novo==="pausado"?"Liberação pausada: volta a passar por você.":"Formato voltou a passar tudo por você.");
  await carregarTudo(); renderFormatos();
});
/* ---------- v9: canais (hs3d_channels). Canal novo = 1 linha aqui, sem SQL. ---------- */
const canalInfo=id=>canais.find(c=>c.id===id)||null;
const ehHermes=id=>{const c=canalInfo(id); return !c||(c.orquestrador||"hermes")==="hermes";};
let assinaturaCanais="";
function aplicarCanais(rows){
  if(!Array.isArray(rows)||!rows.length) return;          /* sem tabela/erro: mantém a lista fixa */
  canais=rows;
  rows.forEach(c=>{ CANAL[c.id]=c.nome||c.id; if(!(c.id in selId)) selId[c.id]=null; if(!(c.id in rtSel)) rtSel[c.id]=null; });
  const ativos=rows.filter(c=>c.ativo!==false);
  const sig=JSON.stringify(ativos.map(c=>[c.id,c.nome]));
  if(sig===assinaturaCanais) return; assinaturaCanais=sig;
  if(!ativos.some(c=>c.id===canal)) canal=ativos[0]?.id||canal;
  const box=$(".est-canais");
  if(box) box.innerHTML=ativos.map(c=>`<button type="button" data-canal="${esc(c.id)}" aria-pressed="${c.id===canal}">${esc(c.nome||c.id)}<small class="sr" id="n-${esc(c.id)}"></small></button>`).join("");
  for(const nome of ["canalL","canalN"]){
    const marcado=document.querySelector(`input[name=${nome}]:checked`)?.value;
    const grupo=document.querySelector(`input[name=${nome}]`)?.closest(".seg"); if(!grupo) continue;
    grupo.innerHTML=ativos.map(c=>`<label><input type="radio" name="${nome}" value="${esc(c.id)}" ${marcado===c.id?"checked":""}><span>${esc(c.nome||c.id)}</span></label>`).join("")+
      `<label><input type="radio" name="${nome}" value="novo" ${marcado==="novo"||!ativos.some(c=>c.id===marcado)?"checked":""}><span>Canal novo</span></label>`;
  }
}
function renderCanais(){
  const box=$("#canaisLista"); if(!box) return;
  if(!canais.length){ box.innerHTML=`<p class="aviso">A tabela de canais ainda não existe no banco (migration v9). Até lá, a lista fixa vale.</p>`; return; }
  box.innerHTML=canais.map(c=>`<form class="canal-card" data-canal-id="${esc(c.id)}">
    <div class="cc-topo"><b>${esc(c.nome||c.id)}</b><small>${esc(c.id)}${c.id_prefix?" · vídeos "+esc(c.id_prefix)+"…":""} · ${(c.orquestrador||"hermes")==="hermes"?"produção: Hermes (HS3D)":"produção: "+esc(c.orquestrador)}</small></div>
    <label class="campo"><span>Nome</span><input name="nome" type="text" maxlength="80" value="${esc(c.nome||"")}" required></label>
    <div class="campo"><span>Plataformas em que o painel deixa agendar</span><div class="pchips">${Object.entries(PLAT).map(([k,n])=>`<label><input type="checkbox" name="p_${k}" ${(c.plataformas||[]).includes(k)?"checked":""}><span>${n}</span></label>`).join("")}</div></div>
    <label class="campo"><span>Pasta dos vídeos no Mac (o worker procura &lt;pasta&gt;/&lt;id&gt;/out/)</span><input name="pasta" type="text" maxlength="200" value="${esc(c.pasta_videos||"")}" placeholder="~/Iasm/studio"></label>
    <label class="chave"><input type="checkbox" name="ativo" ${c.ativo!==false?"checked":""}><span></span><em>${c.ativo!==false?"Ativo":"Desativado"}</em></label>
    <button class="btn" type="submit">Salvar</button><p class="aviso" role="status"></p></form>`).join("");
}
document.addEventListener("submit",async e=>{
  const f=e.target.closest("form.canal-card, #fCanalNovo"); if(!f) return; e.preventDefault();
  const msg=f.querySelector(".aviso"), btn=f.querySelector("button[type=submit]"); msg.className="aviso"; msg.textContent="";
  const plats=Object.keys(PLAT).filter(k=>f.querySelector(`[name=p_${k}]`)?.checked);
  if(!plats.length){ msg.className="aviso erro"; msg.textContent="Marque pelo menos uma plataforma."; return; }
  const pasta=(f.querySelector("[name=pasta]")?.value||"").trim()||null;
  if(pasta&&!/^~\/[A-Za-z0-9._ \/-]{1,200}$/.test(pasta)){ msg.className="aviso erro"; msg.textContent="A pasta precisa começar com ~/ (ex.: ~/Iasm/studio)."; return; }
  btn.disabled=true; let r;
  if(f.id==="fCanalNovo"){
    const nome=f.querySelector("[name=nome]").value.trim(); const id=(f.querySelector("[name=id]").value.trim()||slug(nome)).toLowerCase().replace(/[^a-z0-9_-]/g,"").slice(0,40);
    if(!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(id)){ btn.disabled=false; msg.className="aviso erro"; msg.textContent="Id inválido: use letras minúsculas, números, - ou _."; return; }
    r=await sb.from("hs3d_channels").insert({id,nome,plataformas:plats,id_prefix:id+"/",pasta_videos:pasta,ordem:100});
  } else {
    r=await sb.from("hs3d_channels").update({nome:f.querySelector("[name=nome]").value.trim(),plataformas:plats,pasta_videos:pasta,
      ativo:f.querySelector("[name=ativo]").checked}).eq("id",f.dataset.canalId);
  }
  btn.disabled=false;
  if(r.error){ msg.className="aviso erro"; msg.textContent="Não consegui salvar: "+r.error.message; return; }
  pulso(btn); toast(f.id==="fCanalNovo"?"Canal criado. Já aparece na Fila, nas Metas e em Novo.":"Canal salvo.");
  if(f.id==="fCanalNovo") f.reset();
  assinaturaCanais=""; await carregarTudo(); renderCanais();
});

})();
