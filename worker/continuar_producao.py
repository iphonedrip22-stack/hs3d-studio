#!/usr/bin/env python3
"""Estúdio HS3D — card "Continuar produção" (esboço v5): leitura de comentários + fila de pedidos.

Módulo SEPARADO. Não altera worker.py, roteiro.py, stats.py, subir.py nem status_override.json.
Pode rodar sozinho (launchd próprio) ou ser chamado por outro processo:

    python3 continuar_producao.py            # ciclo normal (leitura diária às 09:00 BRT + "Atualizar agora" + pedidos)
    python3 continuar_producao.py --ler zeca # força a leitura de um canal agora (teste)
    python3 continuar_producao.py --seco     # lê e mostra a apuração, sem gravar nada

O que faz:
  1) Leitura diária: 1x por dia, a partir das 09:00 (America/Sao_Paulo). Lê os comentários PÚBLICOS do último
     episódio postado de cada canal e grava a apuração em hs3d_comment_tally (+ auditoria em hs3d_comments).
  2) "Atualizar agora": pedidos em hs3d_comment_refresh ainda sem handled_at -> lê na hora e marca handled_at.
  3) Pedidos de continuação (hs3d_production_requests, status na_fila) -> marca "recebido", escreve em
     painel/CONTINUAR_PRODUCAO.md e manda uma notificação do macOS. NÃO renderiza, NÃO posta, NÃO aprova.

Fontes (gratuitas, sem login):
  - YouTube:   yt-dlp --write-comments (testado no Mac em 03/12: z01 trouxe os 8 comentários).
  - TikTok:    endpoint público /api/comment/list/ da página do vídeo (testado no Mac em 03/12).
  - Instagram: yt-dlp --write-comments (testado no Mac em 03/12: 1 comentário lido num reel do Zeca).
  Nada pago (Apify etc.). Se uma plataforma falhar, ela fica marcada como falha e não entra número inventado.

Links dos posts: ~/Maestri/HS3D/painel/postagem/state.json -> "feitos" {"canal/episodio|plataforma": url}
(só leitura).
"""
from __future__ import annotations

import datetime as dt
import json
import re
import subprocess
import sys
import unicodedata
import urllib.parse
import urllib.request
from pathlib import Path
from zoneinfo import ZoneInfo

WORKER = Path(__file__).resolve().parent
PAINEL = WORKER.parent
POSTAGEM_STATE = PAINEL / "postagem" / "state.json"
AVISOS_MD = PAINEL / "CONTINUAR_PRODUCAO.md"
ESTADO = WORKER / "cache" / "continuar_producao_state.json"
KEYFILE = WORKER / "service_key"
URL = "https://vansiidabiwptxmydazn.supabase.co"
YTDLP = str(Path.home() / ".local/bin/yt-dlp")
TZ = ZoneInfo("America/Sao_Paulo")
HORA_DIARIA = 9
CANAIS = ["curioso", "zeca", "iasm"]
PLATS = ["youtube", "tiktok", "instagram"]
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
      "Chrome/124 Safari/537.36")


def log(msg: str):
    print(dt.datetime.now(TZ).strftime("%Y-%m-%d %H:%M:%S"), msg, flush=True)


# ---------------- Supabase (service role, só no Mac) ----------------
class SB:
    def __init__(self):
        self.key = KEYFILE.read_text().strip()

    def req(self, method, path, body=None, headers=None):
        h = {"apikey": self.key}
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            h["Content-Type"] = "application/json"
        h.update(headers or {})
        r = urllib.request.Request(URL + path, data=data, method=method, headers=h)
        try:
            with urllib.request.urlopen(r, timeout=60) as resp:
                b = resp.read()
                return json.loads(b) if b and b[:1] in (b"{", b"[") else b
        except urllib.error.HTTPError as e:
            msg = e.read().decode("utf-8", "replace")[:400]
            raise RuntimeError(f"HTTP {e.code} {method} {path.split('?')[0]}: {msg}") from None


def tabela_falta(err: Exception) -> bool:
    s = str(err)
    return "PGRST205" in s or "does not exist" in s or "schema cache" in s or "HTTP 404" in s


# ---------------- links dos posts ----------------
def links_do_episodio(video_id: str) -> dict:
    try:
        feitos = json.loads(POSTAGEM_STATE.read_text()).get("feitos", {})
    except (OSError, ValueError):
        return {}
    out = {}
    for k, u in feitos.items():
        vid, _, plat = k.partition("|")
        if vid == video_id and plat in PLATS and isinstance(u, str) and u.startswith("http"):
            out[plat] = u
    return out


# ---------------- leitura de comentários ----------------
def _ytdlp_comments(url: str) -> list[dict]:
    import tempfile
    with tempfile.TemporaryDirectory() as tmp:
        base = str(Path(tmp) / "c")
        p = subprocess.run([YTDLP, "--skip-download", "--write-comments", "--no-warnings",
                            "--extractor-args", "youtube:comment_sort=new;max_comments=1000",
                            "-o", base, url], capture_output=True, text=True, timeout=240)
        f = Path(base + ".info.json")
        if not f.exists():
            err = (p.stderr or "yt-dlp não gravou os comentários").strip().splitlines()
            raise RuntimeError(err[-1][:200] if err else "yt-dlp falhou")
        d = json.loads(f.read_text())
    out = []
    for c in d.get("comments") or []:
        out.append({"ref": c.get("id"), "autor": c.get("author"),
                    "autor_id": c.get("author_id") or c.get("author"),
                    "texto": c.get("text") or "", "ts": c.get("timestamp"),
                    "canal": bool(c.get("author_is_uploader"))})
    return out


def _tiktok_id(url: str) -> str | None:
    m = re.search(r"/video/(\d+)", url)
    return m.group(1) if m else None


def _tiktok_comments(url: str) -> list[dict]:
    vid = _tiktok_id(url)
    if not vid:
        raise RuntimeError("link do TikTok sem id de vídeo")
    out, cursor = [], 0
    for _ in range(20):
        q = urllib.parse.urlencode({"aid": "1988", "aweme_id": vid, "count": 50, "cursor": cursor})
        r = urllib.request.Request(f"https://www.tiktok.com/api/comment/list/?{q}", headers={"User-Agent": UA})
        with urllib.request.urlopen(r, timeout=30) as resp:
            d = json.loads(resp.read() or b"{}")
        for c in d.get("comments") or []:
            u = c.get("user") or {}
            out.append({"ref": c.get("cid"), "autor": u.get("unique_id") or u.get("nickname"),
                        "autor_id": u.get("uid") or u.get("unique_id"), "texto": c.get("text") or "",
                        "ts": c.get("create_time"), "canal": False})
        if not d.get("has_more"):
            break
        cursor = d.get("cursor") or 0
    return out


def ler_plataforma(plat: str, url: str) -> list[dict]:
    if plat == "tiktok":
        try:
            return _tiktok_comments(url)
        except Exception:  # noqa: BLE001 — tenta yt-dlp como reserva
            return _ytdlp_comments(url)
    return _ytdlp_comments(url)


# ---------------- classificação ----------------
def _norm(t: str) -> str:
    t = unicodedata.normalize("NFKD", t or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"\s+", " ", t).strip()


VOTO_A = re.compile(r"^(?:eu\s+)?(?:voto\s+(?:n[oa]\s+)?|vou\s+de\s+|escolho\s+(?:a\s+)?|opcao\s+|versao\s+|letra\s+|alternativa\s+)?a[\s!.\)👍❤️]*$")
VOTO_B = re.compile(r"^(?:eu\s+)?(?:voto\s+(?:n[oa]\s+)?|vou\s+de\s+|escolho\s+(?:a\s+)?|opcao\s+|versao\s+|letra\s+|alternativa\s+)?b[\s!.\)👍❤️]*$")


def classificar_voto(texto: str) -> str | None:
    t = _norm(texto)
    if not t or len(t) > 40:
        return None
    a, b = bool(VOTO_A.match(t)), bool(VOTO_B.match(t))
    if a and not b:
        return "A"
    if b and not a:
        return "B"
    return None


# pedidos/temas (Curioso e IASM): frases-chave simples; o worker só sugere, quem decide é o Matheus
TEMAS = [
    ("parte 2", r"\bparte\s*(2|dois|ii)\b|\bcontinua(cao|r)?\b|\bproximo\b"),
    ("twist", r"\btwist\b|\bvirada\b|\bfinal\b"),
    ("agentes autônomos", r"\bagentes?\b"),
    ("MCP", r"\bmcp\b"),
    ("memória de longo prazo", r"\bmemoria\b"),
    ("prompt", r"\bprompts?\b"),
    ("automação", r"\bautomacao|\bautomatizar\b"),
]


def temas_do_comentario(texto: str) -> list[str]:
    t = _norm(texto)
    return [nome for nome, rx in TEMAS if re.search(rx, t)]


def _quando(ts):
    try:
        return dt.datetime.fromtimestamp(int(ts), dt.timezone.utc).isoformat() if ts else None
    except (TypeError, ValueError, OSError):
        return None


def apurar(canal: str, por_plat: dict, estados: dict) -> dict:
    """por_plat: {plat: [comentarios]}; estados: {plat: {"estado": ok|falhou, "erro": ...}}"""
    auditoria, pessoas = [], {}   # pessoas: chave -> último voto claro (ou temas)
    lidos = 0
    dup = 0
    for plat, cs in por_plat.items():
        cs = sorted(cs, key=lambda c: c.get("ts") or 0)
        for c in cs:
            lidos += 1
            chave = f"{plat}:{c.get('autor_id') or c.get('autor') or c.get('ref')}"
            reg = {"platform": plat, "comment_ref": c.get("ref"), "autor": c.get("autor"), "autor_chave": chave,
                   "texto": (c.get("texto") or "")[:4000], "publicado_em": _quando(c.get("ts")), "classe": "ignorado",
                   "tema": None}
            repetido = False
            if c.get("canal"):
                reg["classe"] = "canal"
            elif canal == "zeca":
                v = classificar_voto(c.get("texto"))
                if v:
                    if chave in pessoas and pessoas[chave].get("voto"):
                        dup += 1
                        repetido = True               # mesma pessoa de novo: vale o último voto claro
                    pessoas.setdefault(chave, {"plat": plat})["voto"] = v
                    reg["classe"] = "duplicado" if repetido else ("voto_a" if v == "A" else "voto_b")
            else:
                ts_ = temas_do_comentario(c.get("texto"))
                if ts_:
                    if chave in pessoas:
                        dup += 1
                        repetido = True
                    p = pessoas.setdefault(chave, {"plat": plat, "temas": set()})
                    p["temas"] = set(p.get("temas") or set()) | set(ts_)
                    reg["classe"] = "duplicado" if repetido else "pedido"
                    reg["tema"] = ", ".join(ts_)
            auditoria.append(reg)
    res = {"comentarios_lidos": lidos, "duplicatas_descartadas": dup, "por_plataforma": {}, "sugestoes": [],
           "sugestao_texto": None, "votos_a": None, "votos_b": None, "lider": None}
    pp = {p: {"estado": estados.get(p, {}).get("estado", "ok"), **({"erro": estados[p]["erro"]} if estados.get(p, {}).get("erro") else {})}
          for p in PLATS if p in estados}
    if canal == "zeca":
        va = sum(1 for p in pessoas.values() if p.get("voto") == "A")
        vb = sum(1 for p in pessoas.values() if p.get("voto") == "B")
        for p in pessoas.values():
            pp.setdefault(p["plat"], {"estado": "ok"})
            k = "a" if p.get("voto") == "A" else "b"
            pp[p["plat"]][k] = pp[p["plat"]].get(k, 0) + 1
        res.update(votos_a=va, votos_b=vb, lider=None if va + vb == 0 else ("empate" if va == vb else ("A" if va > vb else "B")))
    else:
        cont = {}
        for p in pessoas.values():
            for tema in p.get("temas") or []:
                c = cont.setdefault(tema, {"rotulo": tema, "n": 0, "por_plataforma": {}})
                c["n"] += 1
                c["por_plataforma"][p["plat"]] = c["por_plataforma"].get(p["plat"], 0) + 1
        res["sugestoes"] = sorted(cont.values(), key=lambda c: -c["n"])[:5]
        res["sugestao_texto"] = ", ".join(c["rotulo"] for c in res["sugestoes"][:3]) or None
    for p, cs in por_plat.items():
        pp.setdefault(p, {"estado": "ok"})["comentarios"] = len(cs)
    res["pessoas_unicas"] = len({a["autor_chave"] for a in auditoria if a["classe"] != "canal"})
    res["por_plataforma"] = pp
    ok = [p for p in estados if estados[p].get("estado") == "ok"]
    res["estado"] = "ok" if ok and len(ok) == len(estados) else ("parcial" if ok else "falhou")
    if res["estado"] == "ok" and lidos == 0:
        res["estado"] = "vazio"
    return res | {"_auditoria": auditoria}


# ---------------- episódio de origem = último postado do canal ----------------
def ultimo_postado(sb: SB, canal: str) -> dict | None:
    rows = sb.req("GET", f"/rest/v1/hs3d_videos?select=id,channel,title,episode,status,stage,produced_at"
                         f"&channel=eq.{urllib.parse.quote(canal)}&status=eq.postado&order=produced_at.desc.nullslast&limit=1")
    return rows[0] if rows else None


def ler_canal(sb: SB | None, canal: str, origem: str, seco: bool = False) -> dict | None:
    v = ultimo_postado(sb, canal) if sb else None
    if not v:
        log(f"{canal}: nenhum episódio postado encontrado")
        return None
    links = links_do_episodio(v["id"])
    por_plat, estados = {}, {}
    for plat in PLATS:
        if plat not in links:
            continue
        try:
            por_plat[plat] = ler_plataforma(plat, links[plat])
            estados[plat] = {"estado": "ok"}
        except Exception as e:  # noqa: BLE001
            estados[plat] = {"estado": "falhou", "erro": str(e)[:200]}
    if not links:
        estados = {}
    r = apurar(canal, por_plat, estados)
    aud = r.pop("_auditoria")
    if not links:
        r["estado"] = "falhou"
        r["erro"] = "sem links de postagem deste episódio em postagem/state.json"
    log(f"{canal}: {v['id']} -> {r['estado']}; comentários {r['comentarios_lidos']}, pessoas {r['pessoas_unicas']}"
        + (f", A {r['votos_a']} x B {r['votos_b']} ({r['lider']})" if canal == "zeca" else f", sugestões {len(r['sugestoes'])}"))
    if seco or not sb:
        print(json.dumps(r, ensure_ascii=False, indent=1))
        return r
    if r["estado"] == "falhou":
        # mantém a última apuração boa: grava só o registro de falha se nunca houve leitura boa
        ant = sb.req("GET", f"/rest/v1/hs3d_comment_tally?select=id,estado&video_id=eq.{urllib.parse.quote(v['id'])}"
                            f"&estado=in.(ok,parcial,vazio)&order=lido_em.desc&limit=1")
        if ant:
            log(f"{canal}: leitura falhou; mantendo a última apuração boa")
            return r
    row = {k: r.get(k) for k in ("estado", "comentarios_lidos", "pessoas_unicas", "duplicatas_descartadas", "votos_a",
                                 "votos_b", "lider", "por_plataforma", "sugestoes", "sugestao_texto", "erro")}
    row.update(channel=canal, video_id=v["id"], episode=v.get("episode"), origem=origem,
               lido_em=dt.datetime.now(dt.timezone.utc).isoformat())
    ins = sb.req("POST", "/rest/v1/hs3d_comment_tally", row, headers={"Prefer": "return=representation"})
    tid = ins[0]["id"] if ins else None
    if tid and aud:
        cols = ("platform", "comment_ref", "autor", "autor_chave", "texto", "publicado_em", "classe", "tema")
        sb.req("POST", "/rest/v1/hs3d_comments",
               [dict({k: a.get(k) for k in cols}, tally_id=tid, channel=canal, video_id=v["id"]) for a in aud],
               headers={"Prefer": "return=minimal"})
    return r


# ---------------- pedidos ----------------
def ler_estado() -> dict:
    try:
        return json.loads(ESTADO.read_text())
    except (OSError, ValueError):
        return {}


def gravar_estado(s: dict):
    ESTADO.parent.mkdir(parents=True, exist_ok=True)
    ESTADO.write_text(json.dumps(s, indent=1))


def leitura_diaria(sb: SB) -> list[str]:
    st = ler_estado()
    agora = dt.datetime.now(TZ)
    hoje = agora.date().isoformat()
    if agora.hour < HORA_DIARIA or st.get("diaria") == hoje:
        return []
    feitos = []
    for canal in CANAIS:
        try:
            ler_canal(sb, canal, "diario")
            feitos.append(canal)
        except Exception as e:  # noqa: BLE001
            log(f"ERRO leitura diária {canal}: {e}")
    st["diaria"] = hoje
    gravar_estado(st)
    return feitos


def atualizar_agora(sb: SB) -> int:
    peds = sb.req("GET", "/rest/v1/hs3d_comment_refresh?select=*&handled_at=is.null&order=requested_at.asc&limit=20")
    n = 0
    for p in peds or []:
        try:
            r = ler_canal(sb, p["channel"], "manual")
            res = (r or {}).get("estado", "sem episódio")
        except Exception as e:  # noqa: BLE001
            res = f"erro: {e}"[:200]
        sb.req("PATCH", f"/rest/v1/hs3d_comment_refresh?id=eq.{p['id']}",
               {"handled_at": dt.datetime.now(dt.timezone.utc).isoformat(), "resultado": res},
               headers={"Prefer": "return=minimal"})
        n += 1
    return n


def notificar(titulo: str, texto: str):
    try:
        subprocess.run(["osascript", "-e", f'display notification {json.dumps(texto)} with title {json.dumps(titulo)}'],
                       timeout=10, capture_output=True)
    except Exception:  # noqa: BLE001
        pass


NOMES = {"curioso": "O Curioso", "zeca": "Missão Zeca", "iasm": "IA Sem Manual"}


def pedidos_continuacao(sb: SB) -> int:
    peds = sb.req("GET", "/rest/v1/hs3d_production_requests?select=*&status=eq.na_fila&order=requested_at.asc&limit=20")
    n = 0
    for p in peds or []:
        escolha = f"versão {p['escolha']}" if p.get("escolha") else (p.get("direcao") or p.get("temas") or "")
        quando = dt.datetime.fromisoformat(p["requested_at"].replace("Z", "+00:00")).astimezone(TZ)
        linha = (f"- {quando:%d/%m %H:%M} · {NOMES.get(p['channel'], p['channel'])} {p.get('episode') or p.get('source_video_id') or ''}"
                 f" · {escolha} · pedido de {p.get('requested_by') or 'painel'} · registrado, aguardando revisão do Matheus"
                 " (nada renderizado, nada postado)\n")
        novo = not AVISOS_MD.exists()
        with AVISOS_MD.open("a", encoding="utf-8") as fh:
            if novo:
                fh.write("# Continuar produção — pedidos do painel\n\nO worker só registra e avisa. Não renderiza nem posta.\n\n")
            fh.write(linha)
        notificar("Continuar produção", f"{NOMES.get(p['channel'], p['channel'])} {p.get('episode') or ''} · {escolha}".strip())
        agora = dt.datetime.now(dt.timezone.utc).isoformat()
        sb.req("PATCH", f"/rest/v1/hs3d_production_requests?id=eq.{p['id']}",
               {"status": "recebido", "picked_up_at": agora, "notified_at": agora,
                "worker_note": "registrado em CONTINUAR_PRODUCAO.md; sem render/postagem automática"},
               headers={"Prefer": "return=minimal"})
        n += 1
    return n


def main(argv: list[str]) -> int:
    seco = "--seco" in argv
    if "--ler" in argv:
        canal = argv[argv.index("--ler") + 1]
        sb = None if seco else SB()
        ler_canal(sb, canal, "manual", seco=seco)
        return 0
    sb = SB()
    try:
        d = leitura_diaria(sb)
        a = atualizar_agora(sb)
        p = pedidos_continuacao(sb)
        if d or a or p:
            log(f"continuar produção: diária {d or '-'}, atualizar agora {a}, pedidos recebidos {p}")
    except Exception as e:  # noqa: BLE001
        if tabela_falta(e):
            log("sem migration_v10_continuar_producao.sql; nada a fazer")
            return 0
        raise
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
