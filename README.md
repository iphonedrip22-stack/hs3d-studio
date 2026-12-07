# Estúdio HS3D — painel de aprovação

Só a interface (HTML/CSS/JS estático no GitHub Pages). **Não tem senha, vídeo, token nem dado da fila aqui.**

- Login: Supabase do projeto dedicado **hs3d**. Só entra o **administrador** (e-mail na lista `hs3d_admins`); outro usuário logado não vê nada.
- Abas: Fila (vídeo, etapa da esteira, onde está no Mac, horário de postagem por plataforma), Hoje (horários do dia x meta), Metas (editáveis), Novo (copiar formato de link ou criar história do zero), Diário.
- Vídeos, diário e arquivos do Maestri vêm do worker que roda no Mac do Matheus (`~/Maestri/HS3D/painel/worker`), que também escreve METAS.md, AGENDA.md, DECISOES.md e PEDIDOS_FORMATO.md para o Hermes.
- Aprovar, agendar, metas e pedidos só **registram**. **Este painel nunca posta nada nas redes.**
- A chave em `js/config.js` é a anônima (pública por desenho). As tabelas `hs3d_*` e o bucket `hs3d-previews` têm RLS que exige `hs3d_is_admin()` (migration_v7_security.sql): usuário logado que não é admin e anônimo não leem nem gravam. O worker usa a chave de serviço e ignora o RLS.
- Schema: `schema.sql` + `migration_v2.sql` (no worker, no Mac).
- Biblioteca: `js/supabase.umd.js` = **@supabase/supabase-js 2.120.0** (UMD, de cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.js).
  - sha256: `41d8bb734a812c41b876a55beb410fe817b5f3910effa2c0cae5199efdd1e474`
  - SRI: `sha256-Qdi7c0qBLEG4dqVb60EP6Be185EO/6LAyuUZnv3R5HQ=` (usado no `<script integrity>` do index.html)
