-- migracion_2fa.sql (28/12/2026)
-- Código en el móvil (2FA, TOTP): quien lo tiene activado necesita haberlo puesto en esta sesión (aal2)
-- para ser «miembro» del equipo. Sin 2FA activado todo sigue igual. Todas las reglas RLS, las vistas del lector,
-- el bucket «archivos» y las Edge Functions pasan por estas funciones. En la app: vistaCodigo2fa() y sheet2fa().
create or replace function public.mfa_cumplida()
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce((select auth.jwt() ->> 'aal'), 'aal1') = 'aal2'
      or not exists (select 1 from auth.mfa_factors f
                     where f.user_id = (select auth.uid()) and f.status = 'verified');
$$;
revoke execute on function public.mfa_cumplida() from public, anon;
grant execute on function public.mfa_cumplida() to authenticated, service_role;
create or replace function public.es_miembro()
returns boolean language sql stable security definer set search_path to 'public'
as $$ select public.mfa_cumplida() and exists (select 1 from public.miembros where user_id = auth.uid()); $$;
create or replace function public.es_admin()
returns boolean language sql stable security definer set search_path to 'public'
as $$ select public.mfa_cumplida() and exists (select 1 from public.miembros where user_id = auth.uid() and es_admin); $$;
create or replace function public.es_lector()
returns boolean language sql stable security definer set search_path to 'public'
as $$ select public.mfa_cumplida() and exists (select 1 from public.miembros where user_id = auth.uid() and solo_lectura and not es_admin); $$;
create or replace function public.puede_escribir()
returns boolean language sql stable security definer set search_path to 'public'
as $$ select public.mfa_cumplida() and exists (select 1 from public.miembros where user_id = auth.uid() and (es_admin or not solo_lectura)); $$;