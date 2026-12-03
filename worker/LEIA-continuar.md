# worker/continuar_producao.py — card "Continuar produção" (esboço v5)

Módulo separado. Não mexe em worker.py, roteiro.py, stats.py, subir.py nem status_override.json.
Tem um job próprio no launchd (`com.hs3d.continuar.plist`, a cada 2 min). **Nada foi instalado no Mac.**

- Leitura diária: a partir das 09:00 (America/Sao_Paulo), 1x por dia, do último episódio postado de cada canal.
- "Atualizar agora": lê `hs3d_comment_refresh` pendente, lê na hora e marca `handled_at`. O limite de 1 a cada 5 min é do banco (gatilho) e do botão.
- Pedidos de continuação: `hs3d_production_requests` com status `na_fila` → `recebido`, linha em `painel/CONTINUAR_PRODUCAO.md` e notificação do macOS. Não renderiza, não posta, não aprova.
- Fontes grátis: YouTube e Instagram via yt-dlp `--write-comments`; TikTok via `/api/comment/list/` público (reserva: yt-dlp).
- Links dos posts: `painel/postagem/state.json` → `feitos` (só leitura).
- Teste sem gravar: `python3 continuar_producao.py --ler zeca --seco`.
