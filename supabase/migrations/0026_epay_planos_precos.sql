-- ============================================================
-- ContaCerta — Planos comerciais + pagamento automático ePay
-- Migration: 0026_epay_planos_precos.sql
--
-- 1. Actualiza apenas os preços dos planos comerciais:
--      Grátis       0 MT/mês       0 MT/ano
--      Básico      99 MT/mês     990 MT/ano
--      Profissional 159 MT/mês  1590 MT/ano
--      Empresarial 250 MT/mês   2500 MT/ano
--    O anual equivale a 10 mensalidades (2 meses grátis).
--
--    Os benefícios (features), limites reais (limits), descrições,
--    período de tolerância, plano de teste, assinaturas, pagamentos
--    e histórico existentes NÃO são alterados. Os valores antigos de
--    pagamentos já criados permanecem gravados em subscription_payments.
--
-- 2. Permite comprar o plano Básico em create_subscription_payment
--    (continua a excluir o Grátis e o plano de teste).
--
-- 3. Cria pagamentos ePay com provider='epay' atomicamente numa RPC
--    dedicada; create_subscription_payment permanece manual/legada.
--    Inclui uma RPC de contingência manual exclusiva da administração.
--
-- 4. Prepara os campos de acompanhamento do fornecedor de pagamento
--    (ePay, futuro RIHA, manual) e de reconciliação de pagamentos
--    tardios. O fornecedor de transacções já iniciadas nunca é alterado.
--
-- Executar no Supabase de testes primeiro. NÃO executar em produção
-- sem revisão e aprovação. É seguro executar esta migração mais de
-- uma vez (idempotente).
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- 1. Preços dos planos (preserva features/limits/descrição/grace)
--    O INSERT só é usado numa base nova onde o plano ainda não exista.
-- ------------------------------------------------------------

INSERT INTO public.plans (
  name, slug, description, monthly_price, yearly_price, currency,
  active, display_order, limits, features, grace_period_days
)
VALUES
  (
    'Grátis',
    'gratis',
    'Para começar e organizar um negócio pequeno.',
    0,
    0,
    'MZN',
    true,
    1,
    '{"users":1,"clients":-1,"products":5,"storage_mb":100,"sales_per_month":30,"invoices_per_month":30}'::jsonb,
    '["Vendas, stock, dívidas e clientes","Funciona mesmo sem internet","Recibos por WhatsApp e em PDF","Relatório do mês em Excel e PDF"]'::jsonb,
    0
  ),
  (
    'Básico',
    'basico',
    'Para negócios em crescimento que já vendem todos os dias.',
    99,
    990,
    'MZN',
    true,
    2,
    '{"users":2,"clients":300,"products":300,"storage_mb":500,"sales_per_month":300,"invoices_per_month":300}'::jsonb,
    '["Tudo do plano Grátis","Gestão de stock","Gestão de despesas","Relatórios avançados","Exportação de dados","Faturação","Dashboard completo"]'::jsonb,
    3
  ),
  (
    'Profissional',
    'profissional',
    'Para negócios que crescem e têm funcionários.',
    159,
    1590,
    'MZN',
    true,
    3,
    '{"users":5,"clients":-1,"products":-1,"storage_mb":2000,"sales_per_month":-1,"invoices_per_month":-1}'::jsonb,
    '["Tudo do Grátis, sem limites","Faturas numeradas com o NUIT","Equipa: você + 4 funcionários","Avisos diários no telemóvel"]'::jsonb,
    7
  ),
  (
    'Empresarial',
    'empresarial',
    'Para lojas maiores, com muitas pessoas a vender.',
    250,
    2500,
    'MZN',
    true,
    4,
    '{"users":15,"clients":-1,"products":-1,"storage_mb":10000,"sales_per_month":-1,"invoices_per_month":-1}'::jsonb,
    '["Tudo do Profissional","Equipa: você + 14 funcionários","Suporte prioritário"]'::jsonb,
    14
  )
ON CONFLICT (slug) DO UPDATE
SET
  monthly_price = EXCLUDED.monthly_price,
  yearly_price = EXCLUDED.yearly_price,
  currency = 'MZN',
  active = true,
  display_order = EXCLUDED.display_order
WHERE
  public.plans.monthly_price IS DISTINCT FROM EXCLUDED.monthly_price
  OR public.plans.yearly_price IS DISTINCT FROM EXCLUDED.yearly_price
  OR public.plans.currency IS DISTINCT FROM 'MZN'
  OR public.plans.active IS DISTINCT FROM true
  OR public.plans.display_order IS DISTINCT FROM EXCLUDED.display_order;

-- ------------------------------------------------------------
-- 2. Acompanhamento do fornecedor e reconciliação
--    (inclui as colunas da migração 0023 caso ainda não existam)
-- ------------------------------------------------------------

ALTER TABLE public.subscription_payments
  ADD COLUMN IF NOT EXISTS provider text;

ALTER TABLE public.subscription_payments
  ADD COLUMN IF NOT EXISTS provider_payment_id text;

ALTER TABLE public.subscription_payments
  ADD COLUMN IF NOT EXISTS provider_checkout_url text;

ALTER TABLE public.subscription_payments
  ADD COLUMN IF NOT EXISTS provider_status text;

ALTER TABLE public.subscription_payments
  ADD COLUMN IF NOT EXISTS provider_livemode boolean;

ALTER TABLE public.subscription_payments
  ADD COLUMN IF NOT EXISTS provider_paid_at timestamptz;

ALTER TABLE public.subscription_payments
  ADD COLUMN IF NOT EXISTS reconciliation_required boolean NOT NULL DEFAULT false;

ALTER TABLE public.subscription_payments
  ADD COLUMN IF NOT EXISTS reconciliation_reason text;

ALTER TABLE public.subscription_payments
  ADD COLUMN IF NOT EXISTS reconciliation_flagged_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS subscription_payments_provider_payment_id_key
  ON public.subscription_payments (provider, provider_payment_id)
  WHERE provider_payment_id IS NOT NULL;

-- ------------------------------------------------------------
-- 3. Criar pedido de pagamento: permite Básico, Profissional e
--    Empresarial. Mantém todas as regras anteriores (só admin,
--    bloqueio de pedidos concorrentes/pendentes, preço lido da BD,
--    histórico de subscrições preservado).
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.create_subscription_payment(
  p_plan_id uuid,
  p_billing_cycle text,
  p_payment_method text,
  p_transaction_id text DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS public.subscription_payments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_business uuid;
  v_plan public.plans;
  v_sub public.subscriptions;
  v_payment public.subscription_payments;
  v_amount numeric;
  v_reference text;
BEGIN
  SELECT business_id
    INTO v_business
    FROM public.business_users
   WHERE user_id = auth.uid()
   LIMIT 1;

  IF v_business IS NULL THEN
    RAISE EXCEPTION 'Negócio não encontrado';
  END IF;

  -- Apenas o administrador do negócio pode iniciar pedidos de pagamento.
  IF public.current_user_role(v_business) IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'admin_required';
  END IF;

  -- Serializa pedidos concorrentes do mesmo negócio.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_business::text)::bigint
  );

  -- Impede a criação de outro pedido enquanto houver um pendente.
  IF EXISTS (
    SELECT 1
      FROM public.subscription_payments
     WHERE business_id = v_business
       AND status = 'pending'
  ) THEN
    RAISE EXCEPTION 'payment_already_pending';
  END IF;

  SELECT *
    INTO v_plan
    FROM public.plans
   WHERE id = p_plan_id
     AND active;

  IF v_plan.id IS NULL THEN
    RAISE EXCEPTION 'Plano indisponível';
  END IF;

  IF v_plan.slug NOT IN ('basico', 'profissional', 'empresarial') THEN
    RAISE EXCEPTION 'plan_not_available_for_purchase';
  END IF;

  IF p_billing_cycle NOT IN ('monthly', 'yearly')
     OR p_payment_method NOT IN (
       'mpesa', 'emola', 'mkesh',
       'bank_transfer', 'cash', 'other'
     )
  THEN
    RAISE EXCEPTION 'Pedido de pagamento inválido';
  END IF;

  v_amount := CASE
    WHEN p_billing_cycle = 'monthly' THEN v_plan.monthly_price
    ELSE v_plan.yearly_price
  END;

  SELECT *
    INTO v_sub
    FROM public.subscriptions
   WHERE business_id = v_business
     AND status IN ('active', 'pending', 'past_due', 'suspended')
   ORDER BY created_at DESC
   LIMIT 1
   FOR UPDATE;

  IF v_sub.id IS NULL THEN
    INSERT INTO public.subscriptions (
      business_id, plan_id, billing_cycle, status, auto_renew
    )
    VALUES (
      v_business, v_plan.id, p_billing_cycle, 'pending', false
    )
    RETURNING * INTO v_sub;

    INSERT INTO public.subscription_audit_logs (
      business_id, actor_id, action, details
    )
    VALUES (
      v_business, auth.uid(), 'subscription_created',
      jsonb_build_object('subscription_id', v_sub.id)
    );

  ELSIF v_sub.status = 'pending' THEN
    UPDATE public.subscriptions
       SET plan_id = v_plan.id,
           billing_cycle = p_billing_cycle,
           auto_renew = false
     WHERE id = v_sub.id
    RETURNING * INTO v_sub;
  END IF;

  v_reference :=
    'CC-' || to_char(now(), 'YYYYMMDD') || '-' ||
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  INSERT INTO public.subscription_payments (
    business_id, subscription_id, plan_id, amount, currency,
    billing_cycle, payment_method, reference, transaction_id,
    notes, paid_at, confirmed_at, confirmed_by
  )
  VALUES (
    v_business, v_sub.id, v_plan.id, v_amount, v_plan.currency,
    p_billing_cycle, p_payment_method, v_reference,
    nullif(trim(p_transaction_id), ''), p_notes,
    NULL, NULL, NULL
  )
  RETURNING * INTO v_payment;

  INSERT INTO public.subscription_audit_logs (
    business_id, actor_id, action, details
  )
  VALUES (
    v_business, auth.uid(), 'payment_created',
    jsonb_build_object(
      'payment_id', v_payment.id,
      'reference', v_reference
    )
  );

  RETURN v_payment;

EXCEPTION
  WHEN unique_violation THEN
    IF SQLERRM LIKE '%transaction_id%' THEN
      RAISE EXCEPTION 'Esta transação já foi utilizada';
    END IF;
    RAISE;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.create_subscription_payment(
  uuid, text, text, text, text
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.create_subscription_payment(
  uuid, text, text, text, text
) TO authenticated;

-- ------------------------------------------------------------
-- 3b. Criação e reivindicação ePay numa só transacção.
--     A RPC manual/legada acima continua a inserir provider NULL; só esta
--     RPC, com a mesma autorização de admin de negócio, cria provider=epay.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.create_epay_subscription_payment(
  p_plan_id uuid,
  p_billing_cycle text
)
RETURNS public.subscription_payments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_business uuid;
  v_plan public.plans;
  v_sub public.subscriptions;
  v_payment public.subscription_payments;
  v_amount numeric;
  v_reference text;
BEGIN
  SELECT business_id
    INTO v_business
    FROM public.business_users
   WHERE user_id = auth.uid()
   LIMIT 1;

  IF v_business IS NULL THEN
    RAISE EXCEPTION 'Negócio não encontrado';
  END IF;

  IF public.current_user_role(v_business) IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'admin_required';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_business::text)::bigint
  );

  IF EXISTS (
    SELECT 1
      FROM public.subscription_payments
     WHERE business_id = v_business
       AND status = 'pending'
  ) THEN
    RAISE EXCEPTION 'payment_already_pending';
  END IF;

  SELECT *
    INTO v_plan
    FROM public.plans
   WHERE id = p_plan_id
     AND active;

  IF v_plan.id IS NULL THEN
    RAISE EXCEPTION 'Plano indisponível';
  END IF;

  IF v_plan.slug NOT IN ('basico', 'profissional', 'empresarial') THEN
    RAISE EXCEPTION 'plan_not_available_for_purchase';
  END IF;

  IF p_billing_cycle NOT IN ('monthly', 'yearly') THEN
    RAISE EXCEPTION 'Pedido de pagamento inválido';
  END IF;

  v_amount := CASE
    WHEN p_billing_cycle = 'monthly' THEN v_plan.monthly_price
    ELSE v_plan.yearly_price
  END;
  IF v_amount < 1 THEN
    RAISE EXCEPTION 'plan_price_invalid';
  END IF;

  SELECT *
    INTO v_sub
    FROM public.subscriptions
   WHERE business_id = v_business
     AND status IN ('active', 'pending', 'past_due', 'suspended')
   ORDER BY created_at DESC
   LIMIT 1
   FOR UPDATE;

  IF v_sub.id IS NULL THEN
    INSERT INTO public.subscriptions (
      business_id, plan_id, billing_cycle, status, auto_renew
    )
    VALUES (
      v_business, v_plan.id, p_billing_cycle, 'pending', false
    )
    RETURNING * INTO v_sub;

    INSERT INTO public.subscription_audit_logs (
      business_id, actor_id, action, details
    )
    VALUES (
      v_business, auth.uid(), 'subscription_created',
      jsonb_build_object('subscription_id', v_sub.id)
    );

  ELSIF v_sub.status = 'pending' THEN
    UPDATE public.subscriptions
       SET plan_id = v_plan.id,
           billing_cycle = p_billing_cycle,
           auto_renew = false
     WHERE id = v_sub.id
    RETURNING * INTO v_sub;
  END IF;

  v_reference :=
    'CC-' || to_char(now(), 'YYYYMMDD') || '-' ||
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  INSERT INTO public.subscription_payments (
    business_id, subscription_id, plan_id, amount, currency,
    billing_cycle, payment_method, status, reference, notes, provider
  )
  VALUES (
    v_business, v_sub.id, v_plan.id, v_amount, v_plan.currency,
    p_billing_cycle, 'other', 'pending', v_reference,
    'Pagamento automático EPay', 'epay'
  )
  RETURNING * INTO v_payment;

  INSERT INTO public.subscription_audit_logs (
    business_id, actor_id, action, details
  )
  VALUES (
    v_business, auth.uid(), 'payment_created',
    jsonb_build_object(
      'payment_id', v_payment.id,
      'reference', v_reference,
      'provider', 'epay'
    )
  );

  RETURN v_payment;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.create_epay_subscription_payment(
  uuid, text
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.create_epay_subscription_payment(
  uuid, text
) TO authenticated;

-- ------------------------------------------------------------
-- 3c. Contingência manual exclusivamente para administrador da plataforma.
--     A confirmação/rejeição continua na RPC confirm_subscription_payment.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.create_manual_subscription_payment(
  p_business_id uuid,
  p_plan_id uuid,
  p_billing_cycle text,
  p_payment_method text,
  p_transaction_id text DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS public.subscription_payments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_plan public.plans;
  v_sub public.subscriptions;
  v_payment public.subscription_payments;
  v_amount numeric;
  v_reference text;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'platform_admin_required';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.businesses WHERE id = p_business_id) THEN
    RAISE EXCEPTION 'Negócio não encontrado';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(p_business_id::text)::bigint
  );

  IF EXISTS (
    SELECT 1
      FROM public.subscription_payments
     WHERE business_id = p_business_id
       AND status = 'pending'
  ) THEN
    RAISE EXCEPTION 'payment_already_pending';
  END IF;

  SELECT *
    INTO v_plan
    FROM public.plans
   WHERE id = p_plan_id
     AND active;

  IF v_plan.id IS NULL THEN
    RAISE EXCEPTION 'Plano indisponível';
  END IF;

  IF v_plan.slug NOT IN ('basico', 'profissional', 'empresarial') THEN
    RAISE EXCEPTION 'plan_not_available_for_purchase';
  END IF;

  IF p_billing_cycle NOT IN ('monthly', 'yearly')
     OR p_payment_method NOT IN (
       'mpesa', 'emola', 'mkesh', 'bank_transfer', 'cash', 'other'
     )
  THEN
    RAISE EXCEPTION 'Pedido de pagamento inválido';
  END IF;

  v_amount := CASE
    WHEN p_billing_cycle = 'monthly' THEN v_plan.monthly_price
    ELSE v_plan.yearly_price
  END;
  IF v_amount < 1 THEN
    RAISE EXCEPTION 'plan_price_invalid';
  END IF;

  SELECT *
    INTO v_sub
    FROM public.subscriptions
   WHERE business_id = p_business_id
     AND status IN ('active', 'pending', 'past_due', 'suspended')
   ORDER BY created_at DESC
   LIMIT 1
   FOR UPDATE;

  IF v_sub.id IS NULL THEN
    INSERT INTO public.subscriptions (
      business_id, plan_id, billing_cycle, status, auto_renew
    )
    VALUES (
      p_business_id, v_plan.id, p_billing_cycle, 'pending', false
    )
    RETURNING * INTO v_sub;

    INSERT INTO public.subscription_audit_logs (
      business_id, actor_id, action, details
    )
    VALUES (
      p_business_id, auth.uid(), 'subscription_created',
      jsonb_build_object('subscription_id', v_sub.id, 'provider', 'manual')
    );

  ELSIF v_sub.status = 'pending' THEN
    UPDATE public.subscriptions
       SET plan_id = v_plan.id,
           billing_cycle = p_billing_cycle,
           auto_renew = false
     WHERE id = v_sub.id
    RETURNING * INTO v_sub;
  END IF;

  v_reference :=
    'CC-' || to_char(now(), 'YYYYMMDD') || '-' ||
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  INSERT INTO public.subscription_payments (
    business_id, subscription_id, plan_id, amount, currency,
    billing_cycle, payment_method, status, reference, transaction_id,
    notes, provider
  )
  VALUES (
    p_business_id, v_sub.id, v_plan.id, v_amount, v_plan.currency,
    p_billing_cycle, p_payment_method, 'pending', v_reference,
    nullif(trim(p_transaction_id), ''), p_notes, 'manual'
  )
  RETURNING * INTO v_payment;

  INSERT INTO public.subscription_audit_logs (
    business_id, actor_id, action, details
  )
  VALUES (
    p_business_id, auth.uid(), 'payment_created',
    jsonb_build_object(
      'payment_id', v_payment.id,
      'reference', v_reference,
      'provider', 'manual'
    )
  );

  RETURN v_payment;
EXCEPTION
  WHEN unique_violation THEN
    IF SQLERRM LIKE '%transaction_id%' THEN
      RAISE EXCEPTION 'Esta transação já foi utilizada';
    END IF;
    RAISE;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.create_manual_subscription_payment(
  uuid, uuid, text, text, text, text
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.create_manual_subscription_payment(
  uuid, uuid, text, text, text, text
) TO authenticated;

-- ------------------------------------------------------------
-- 4. Confirmação/rejeição atómica: mantém a mesma regra de negócio
--    (bloqueio por negócio, pagamento pendente, pedido posterior,
--    renovação a partir do fim do período activo, auditoria) e
--    permite ao servidor (service_role) confirmar via ePay/webhook.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.confirm_subscription_payment(
  p_payment_id uuid,
  p_confirm boolean,
  p_notes text DEFAULT NULL
)
RETURNS public.subscription_payments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_payment public.subscription_payments;
  v_sub public.subscriptions;
  v_start timestamptz;
BEGIN
  -- Administrador da plataforma (à mão) ou o servidor (ePay / webhooks).
  IF NOT (public.is_platform_admin() OR coalesce(auth.role(), '') = 'service_role') THEN
    RAISE EXCEPTION 'Sem permissão de plataforma';
  END IF;

  SELECT *
    INTO v_payment
    FROM public.subscription_payments
   WHERE id = p_payment_id;

  IF v_payment.id IS NULL THEN
    RAISE EXCEPTION 'Pagamento não está pendente';
  END IF;

  -- Adquire primeiro o mesmo bloqueio usado na criação de pagamentos.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_payment.business_id::text)::bigint
  );

  -- Só depois bloqueia a linha e valida novamente o estado.
  SELECT *
    INTO v_payment
    FROM public.subscription_payments
   WHERE id = p_payment_id
   FOR UPDATE;

  IF v_payment.id IS NULL OR v_payment.status <> 'pending' THEN
    RAISE EXCEPTION 'Pagamento não está pendente';
  END IF;

  IF NOT p_confirm THEN
    UPDATE public.subscription_payments
       SET status = 'rejected',
           notes = coalesce(p_notes, notes),
           confirmed_at = now(),
           confirmed_by = auth.uid()
     WHERE id = v_payment.id
    RETURNING * INTO v_payment;

    INSERT INTO public.subscription_audit_logs (
      business_id, actor_id, action, details
    )
    VALUES (
      v_payment.business_id, auth.uid(), 'payment_rejected',
      jsonb_build_object('payment_id', v_payment.id, 'provider', v_payment.provider)
    );

    RETURN v_payment;
  END IF;

  -- Se existir um pedido posterior ainda pendente ou já confirmado,
  -- este pedido antigo não pode activar ou substituir o plano.
  IF EXISTS (
    SELECT 1
      FROM public.subscription_payments AS newer
     WHERE newer.subscription_id = v_payment.subscription_id
       AND (newer.created_at, newer.id) >
           (v_payment.created_at, v_payment.id)
       AND newer.status IN ('pending', 'confirmed')
  ) THEN
    RAISE EXCEPTION 'payment_superseded';
  END IF;

  SELECT *
    INTO v_sub
    FROM public.subscriptions
   WHERE id = v_payment.subscription_id
   FOR UPDATE;

  IF v_sub.id IS NULL
     OR v_sub.business_id IS DISTINCT FROM v_payment.business_id THEN
    RAISE EXCEPTION 'subscription_payment_mismatch';
  END IF;

  -- Se o período actual ainda estiver válido, a renovação começa
  -- no seu fim; caso contrário, começa agora.
  v_start := CASE
    WHEN v_sub.status = 'active'
     AND v_sub.current_period_end > now()
    THEN v_sub.current_period_end
    ELSE now()
  END;

  UPDATE public.subscriptions
     SET plan_id = v_payment.plan_id,
         billing_cycle = v_payment.billing_cycle,
         status = 'active',
         start_date = coalesce(start_date, now()),
         current_period_start = v_start,
         current_period_end = CASE
           WHEN v_payment.billing_cycle = 'monthly'
             THEN v_start + interval '1 month'
           ELSE v_start + interval '1 year'
         END,
         cancelled_at = NULL,
         auto_renew = false
   WHERE id = v_sub.id;

  UPDATE public.subscription_payments
     SET status = 'confirmed',
         paid_at = coalesce(paid_at, now()),
         notes = coalesce(p_notes, notes),
         confirmed_at = now(),
         confirmed_by = auth.uid()
   WHERE id = v_payment.id
  RETURNING * INTO v_payment;

  INSERT INTO public.subscription_audit_logs (
    business_id, actor_id, action, details
  )
  VALUES (
    v_payment.business_id, auth.uid(), 'payment_confirmed',
    jsonb_build_object('payment_id', v_payment.id, 'provider', v_payment.provider)
  );

  RETURN v_payment;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.confirm_subscription_payment(
  uuid, boolean, text
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.confirm_subscription_payment(
  uuid, boolean, text
) TO authenticated, service_role;

COMMIT;
