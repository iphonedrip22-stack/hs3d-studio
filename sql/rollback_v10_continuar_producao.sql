-- Desfaz a v10 (card Continuar produção). Apaga só as tabelas novas da v10.
begin;
drop table if exists public.hs3d_comments;
drop table if exists public.hs3d_comment_tally;
drop table if exists public.hs3d_comment_refresh;
drop table if exists public.hs3d_production_requests;
drop function if exists public.hs3d_cp_autor();
drop function if exists public.hs3d_cr_limite();
commit;
notify pgrst, 'reload schema';
