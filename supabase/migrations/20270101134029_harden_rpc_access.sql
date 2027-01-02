-- Restrict privileged RPCs and keep anonymous access to active public plans.
-- Applied only after isolated regression tests and explicit release approval.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '20s';
-- Policies that depend on authenticated-only helper functions must not run for anon.
ALTER POLICY plans_public_read ON public.plans TO anon, authenticated USING (active);
ALTER POLICY plans_platform_manage ON public.plans TO authenticated;
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT tablename, policyname FROM pg_policies
    WHERE schemaname = 'public' AND roles = ARRAY['public']::name[]
      AND (coalesce(qual, '') ~ '(current_user_role|is_member_of_business|is_platform_admin|has_active_subscription|require_active_subscription)\('
        OR coalesce(with_check, '') ~ '(current_user_role|is_member_of_business|is_platform_admin|has_active_subscription|require_active_subscription)\(')
  LOOP
    EXECUTE format('ALTER POLICY %I ON public.%I TO authenticated', r.policyname, r.tablename);
  END LOOP;
END $$;
-- These APIs are user-facing only for signed-in clients, or called by trusted backend.
REVOKE EXECUTE ON FUNCTION
  public.adjust_stock(uuid,text,integer,text),
  public.create_product(uuid,text,uuid,numeric,numeric,integer,integer),
  public.create_sale_idempotent(uuid,text,uuid,jsonb,uuid,timestamptz),
  public.current_user_role(uuid),
  public.expire_due_subscriptions(),
  public.has_active_subscription(uuid),
  public.is_member_of_business(uuid),
  public.is_platform_admin(),
  public.register_debt_payment(uuid,numeric,text)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.adjust_stock(uuid,text,integer,text),
  public.create_product(uuid,text,uuid,numeric,numeric,integer,integer),
  public.create_sale_idempotent(uuid,text,uuid,jsonb,uuid,timestamptz),
  public.current_user_role(uuid),
  public.expire_due_subscriptions(),
  public.has_active_subscription(uuid),
  public.is_member_of_business(uuid),
  public.is_platform_admin(),
  public.register_debt_payment(uuid,numeric,text)
TO authenticated, service_role;
-- Trigger-only and internal functions are not public RPCs.
REVOKE EXECUTE ON FUNCTION public.handle_new_user(),
  public.prevent_business_users_business_change(),
  public.require_active_subscription(uuid)
FROM PUBLIC, anon, authenticated;
-- Preserve the subscription semantics already installed in this database.
-- Live currently uses active period checks; historical fresh migrations may use
-- effective_plan_slug for the trial-to-free transition. Never overwrite one with the other.
DO $migration$
DECLARE prior text; effective_gate boolean := false;
BEGIN
  SELECT p.prosrc INTO prior FROM pg_proc p WHERE p.oid = 'public.has_active_subscription(uuid)'::regprocedure;
  IF prior ~ 'effective_plan_slug' AND to_regprocedure('public.effective_plan_slug(uuid)') IS NOT NULL THEN
    effective_gate := true;
    EXECUTE $ddl$
      CREATE OR REPLACE FUNCTION public.has_active_subscription(p_business_id uuid)
      RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
      SET search_path = pg_catalog, public AS $fn$
        SELECT (public.is_member_of_business(p_business_id) OR public.is_platform_admin()
                OR coalesce(auth.role(), '') = 'service_role')
           AND public.effective_plan_slug(p_business_id) IS NOT NULL;
      $fn$
    $ddl$;
  ELSIF prior ~ 'public.subscriptions' AND prior ~ 'current_period_end' THEN
    EXECUTE $ddl$
      CREATE OR REPLACE FUNCTION public.has_active_subscription(p_business_id uuid)
      RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
      SET search_path = pg_catalog, public AS $fn$
        SELECT (public.is_member_of_business(p_business_id) OR public.is_platform_admin()
                OR coalesce(auth.role(), '') = 'service_role')
           AND EXISTS (SELECT 1 FROM public.subscriptions
             WHERE business_id = p_business_id AND status = 'active' AND current_period_end > now());
      $fn$
    $ddl$;
  ELSE
    RAISE EXCEPTION 'Unknown has_active_subscription definition; stop migration for review';
  END IF;
  SELECT p.prosrc INTO prior FROM pg_proc p WHERE p.oid = 'public.require_active_subscription(uuid)'::regprocedure;
  IF prior ~ 'effective_plan_slug' OR (effective_gate AND prior ~ 'has_active_subscription') THEN
    EXECUTE $ddl$
      CREATE OR REPLACE FUNCTION public.require_active_subscription(p_business_id uuid)
      RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
      BEGIN
        IF NOT (public.is_member_of_business(p_business_id) OR public.is_platform_admin()
                OR coalesce(auth.role(), '') = 'service_role') THEN
          RAISE EXCEPTION 'Sem permissão para este negócio.' USING ERRCODE = '42501';
        END IF;
        IF public.has_active_subscription(p_business_id) THEN RETURN; END IF;
        RAISE EXCEPTION 'A subscrição expirou. Escolha um plano para continuar a realizar operações.' USING ERRCODE = '42501';
      END;
      $fn$
    $ddl$;
  ELSIF prior ~ 'has_active_subscription' AND prior ~ 'public.subscriptions' THEN
    EXECUTE $ddl$
      CREATE OR REPLACE FUNCTION public.require_active_subscription(p_business_id uuid)
      RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
      BEGIN
        IF NOT (public.is_member_of_business(p_business_id) OR public.is_platform_admin()
                OR coalesce(auth.role(), '') = 'service_role') THEN
          RAISE EXCEPTION 'Sem permissão para este negócio.' USING ERRCODE = '42501';
        END IF;
        IF public.has_active_subscription(p_business_id) THEN RETURN; END IF;
        IF EXISTS (SELECT 1 FROM public.subscriptions WHERE business_id = p_business_id) THEN
          RAISE EXCEPTION 'A assinatura deste negócio expirou. Renove o plano para continuar a realizar operações.' USING ERRCODE = '42501';
        ELSE
          RAISE EXCEPTION 'Este negócio não possui uma assinatura ativa. Escolha um plano para continuar.' USING ERRCODE = '42501';
        END IF;
      END;
      $fn$
    $ddl$;
  ELSE
    RAISE EXCEPTION 'Unknown require_active_subscription definition; stop migration for review';
  END IF;
END $migration$;
ALTER FUNCTION public.fase8_updated_at() SET search_path TO pg_catalog;
ALTER FUNCTION public.set_debt_status() SET search_path TO pg_catalog;
ALTER FUNCTION public.set_updated_at() SET search_path TO pg_catalog;
COMMIT;
