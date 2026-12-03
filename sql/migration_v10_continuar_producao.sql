-- Estúdio HS3D — migração v10: card "Continuar produção" (esboço v5) na aba Roteiro.
-- Projeto Supabase "hs3d" > SQL Editor > New query > colar > Run. Pode rodar de novo sem problema.
-- SÓ CRIA coisas novas. Não altera nenhuma tabela, coluna, gatilho ou política existente.
-- Pré-requisito: migration_v7_security.sql (hs3d_is_admin). Se faltar, esta migração para e não muda nada.
--
--   1) hs3d_comment_tally        apuração por episódio e leitura (votos A/B do Zeca, pedidos do Curioso, temas do IASM)
--   2) hs3d_comments             comentários públicos lidos + classificação (auditoria: 1 voto por pessoa)
--   3) hs3d_comment_refresh      "Atualizar agora" do painel (no máximo 1 pedido por canal a cada 5 min)
--   4) hs3d_production_requests  pedido de continuação (o clique é o disparo; o worker do Mac só registra e avisa)
--
-- O painel só lê 1–2 e cria 3–4. Quem escreve apuração e marca pedidos como recebidos é o worker do Mac
-- (service_role, ignora RLS): worker/continuar_producao.py.

begin;

do $$
begin
  if to_regprocedure('public.hs3d_is_admin()') is null then
    raise exception 'Falta a migration_v7_security.sql (hs3d_is_admin). Rode a v7 antes da v10.';
  end if;
end $$;

-- 1) apuração -----------------------------------------------------------------------
create table if not exists public.hs3d_comment_tally (
  id                     uuid primary key default gen_random_uuid(),
  channel                text not null,
  video_id               text not null references public.hs3d_videos(id) on delete cascade,
  episode                text,
  lido_em                timestamptz not null default now(),
  origem                 text not null default 'diario' check (origem in ('diario','manual')),
  estado                 text not null default 'ok' check (estado in ('ok','parcial','falhou','vazio')),
  comentarios_lidos      integer not null default 0,
  pessoas_unicas         integer not null default 0,
  duplicatas_descartadas integer not null default 0,
  votos_a                integer,            -- pessoas (1 voto por pessoa)
  votos_b                integer,
  lider                  text check (lider is null or lider in ('A','B','empate')),
  por_plataforma         jsonb not null default '{}'::jsonb,  -- {"youtube":{"a":3,"b":3,"comentarios":8,"estado":"ok"}, ...}
  sugestoes              jsonb not null default '[]'::jsonb,  -- [{"rotulo":"parte 2","n":8,"por_plataforma":{...}}]
  sugestao_texto         text,               -- texto sugerido pro campo (direção / próximos temas)
  erro                   text,
  created_at             timestamptz not null default now()
);
create index if not exists hs3d_ct_video_idx on public.hs3d_comment_tally(video_id, lido_em desc);
create index if not exists hs3d_ct_canal_idx on public.hs3d_comment_tally(channel, lido_em desc);

-- 2) comentários lidos (auditoria) ----------------------------------------------------
create table if not exists public.hs3d_comments (
  id            uuid primary key default gen_random_uuid(),
  tally_id      uuid references public.hs3d_comment_tally(id) on delete cascade,
  channel       text not null,
  video_id      text not null references public.hs3d_videos(id) on delete cascade,
  platform      text not null check (platform in ('youtube','tiktok','instagram')),
  comment_ref   text,                         -- id do comentário na plataforma
  autor_chave   text,                         -- plataforma + id/@ da conta (chave do "1 voto por pessoa")
  autor         text,
  texto         text check (texto is null or length(texto) <= 4000),
  publicado_em  timestamptz,
  classe        text not null default 'ignorado'
                check (classe in ('voto_a','voto_b','pedido','ignorado','canal','duplicado')),
  tema          text,
  created_at    timestamptz not null default now()
);
create index if not exists hs3d_comments_tally_idx on public.hs3d_comments(tally_id);

-- 3) "Atualizar agora" ----------------------------------------------------------------
create table if not exists public.hs3d_comment_refresh (
  id            uuid primary key default gen_random_uuid(),
  channel       text not null,
  video_id      text references public.hs3d_videos(id) on delete cascade,
  requested_by  text,
  requested_at  timestamptz not null default now(),
  handled_at    timestamptz,
  resultado     text
);
create index if not exists hs3d_cr_pend_idx on public.hs3d_comment_refresh(channel, requested_at desc);

-- 4) pedido de continuação -------------------------------------------------------------
create table if not exists public.hs3d_production_requests (
  id               uuid primary key default gen_random_uuid(),
  channel          text not null,
  source_video_id  text references public.hs3d_videos(id) on delete set null,
  episode          text,
  escolha          text check (escolha is null or escolha in ('A','B')),
  direcao          text check (direcao is null or length(direcao) <= 2000),
  temas            text check (temas is null or length(temas) <= 2000),
  status           text not null default 'na_fila'
                   check (status in ('na_fila','recebido','em_producao','concluido','cancelado')),
  requested_by     text,
  requested_at     timestamptz not null default now(),
  picked_up_at     timestamptz,
  notified_at      timestamptz,
  worker_note      text
);
-- um pedido aberto por canal + episódio de origem: impede disparo duplo mesmo com dois cliques
create unique index if not exists hs3d_pr_aberto_uidx on public.hs3d_production_requests(channel, coalesce(source_video_id,''))
  where status in ('na_fila','recebido','em_producao');

-- servidor preenche autor e horários quando vem do painel (worker = service_role passa direto) ----------
create or replace function public.hs3d_cp_autor() returns trigger
language plpgsql set search_path = public, pg_temp as $$
declare e text := lower(auth.jwt() ->> 'email');
begin
  if e is null then return new; end if;
  if tg_table_name = 'hs3d_comment_refresh' then
    new.requested_by := e; new.requested_at := now(); new.handled_at := null; new.resultado := null;
  else
    new.requested_by := e; new.requested_at := now(); new.status := 'na_fila';
    new.picked_up_at := null; new.notified_at := null; new.worker_note := null;
  end if;
  return new;
end $$;
drop trigger if exists hs3d_cr_autor on public.hs3d_comment_refresh;
create trigger hs3d_cr_autor before insert on public.hs3d_comment_refresh
  for each row execute function public.hs3d_cp_autor();
drop trigger if exists hs3d_pr_autor on public.hs3d_production_requests;
create trigger hs3d_pr_autor before insert on public.hs3d_production_requests
  for each row execute function public.hs3d_cp_autor();

-- "Atualizar agora": no máximo 1 pedido por canal a cada 5 min (vale também entre aparelhos)
create or replace function public.hs3d_cr_limite() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if auth.jwt() ->> 'email' is not null and exists (
    select 1 from public.hs3d_comment_refresh r
    where r.channel = new.channel and r.requested_at > now() - interval '5 minutes') then
    raise exception 'Atualizar agora: aguarde 5 minutos entre leituras.' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists hs3d_cr_limite on public.hs3d_comment_refresh;
create trigger hs3d_cr_limite before insert on public.hs3d_comment_refresh
  for each row execute function public.hs3d_cr_limite();

-- RLS: mesmas regras da v7 (só admin logado; anon sem nada) --------------------------------------------
alter table public.hs3d_comment_tally       enable row level security;
alter table public.hs3d_comments            enable row level security;
alter table public.hs3d_comment_refresh     enable row level security;
alter table public.hs3d_production_requests enable row level security;

revoke all on public.hs3d_comment_tally, public.hs3d_comments, public.hs3d_comment_refresh, public.hs3d_production_requests
  from anon, authenticated;
grant select         on public.hs3d_comment_tally, public.hs3d_comments to authenticated;
grant select, insert on public.hs3d_comment_refresh, public.hs3d_production_requests to authenticated;

drop policy if exists hs3d_ct_read on public.hs3d_comment_tally;
create policy hs3d_ct_read on public.hs3d_comment_tally for select to authenticated using (public.hs3d_is_admin());
drop policy if exists hs3d_cm_read on public.hs3d_comments;
create policy hs3d_cm_read on public.hs3d_comments for select to authenticated using (public.hs3d_is_admin());
drop policy if exists hs3d_cr_read on public.hs3d_comment_refresh;
create policy hs3d_cr_read on public.hs3d_comment_refresh for select to authenticated using (public.hs3d_is_admin());
drop policy if exists hs3d_cr_insert on public.hs3d_comment_refresh;
create policy hs3d_cr_insert on public.hs3d_comment_refresh for insert to authenticated with check (public.hs3d_is_admin());
drop policy if exists hs3d_pr_read on public.hs3d_production_requests;
create policy hs3d_pr_read on public.hs3d_production_requests for select to authenticated using (public.hs3d_is_admin());
drop policy if exists hs3d_pr_insert on public.hs3d_production_requests;
-- pedido sempre nasce "na_fila" e aponta para um episódio do mesmo canal (ou nenhum)
create policy hs3d_pr_insert on public.hs3d_production_requests for insert to authenticated
  with check (public.hs3d_is_admin() and status = 'na_fila'
              and (source_video_id is null
                   or exists (select 1 from public.hs3d_videos v where v.id = source_video_id and v.channel = hs3d_production_requests.channel)));

commit;

notify pgrst, 'reload schema';
