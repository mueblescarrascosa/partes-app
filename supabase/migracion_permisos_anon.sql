-- migracion_permisos_anon.sql (28/12/2026)
-- Defensa en profundidad: sin sesión (anon) no hay ningún permiso sobre tablas, vistas ni funciones de public.
-- Las reglas RLS ya lo impedían; esto lo cierra también por si un día falla una regla.
revoke all on all tables in schema public from anon;
revoke truncate, trigger, references on all tables in schema public from authenticated;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke truncate, trigger, references on tables from authenticated;
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;
alter default privileges in schema public revoke execute on functions from public, anon;
revoke execute on function public.rls_auto_enable() from authenticated;
revoke execute on function public.datos_en_otras_apps(uuid) from authenticated;