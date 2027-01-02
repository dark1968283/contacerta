-- Independent optional reactivation. No backfill, no sends; database consent and dispatch gates CLOSED.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '20s';

-- Independent server-side switch also protects direct RPC calls. It starts closed.
CREATE TABLE retention_private.reactivation_consent_control (
  purpose text PRIMARY KEY CHECK (purpose = 'reactivation_email_7_21_days'),
  consent_open boolean NOT NULL DEFAULT false,
  send_open boolean NOT NULL DEFAULT false,
  CHECK (NOT send_open OR consent_open)
);
ALTER TABLE retention_private.reactivation_consent_control ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE retention_private.reactivation_consent_control FROM PUBLIC, anon, authenticated, service_role;
INSERT INTO retention_private.reactivation_consent_control(purpose,consent_open)
VALUES('reactivation_email_7_21_days',false);

CREATE TABLE retention_private.reactivation_email_consent (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  consent_version integer NOT NULL CHECK (consent_version = 1),
  purpose text NOT NULL CHECK (purpose = 'reactivation_email_7_21_days'),
  enabled boolean NOT NULL DEFAULT false,
  email_sha256 bytea,
  consented_at timestamptz NOT NULL,
  last_seen_at timestamptz,
  revoked_at timestamptz,
  CHECK (
    (enabled AND email_sha256 IS NOT NULL AND octet_length(email_sha256) = 32 AND last_seen_at IS NOT NULL AND revoked_at IS NULL)
    OR (NOT enabled AND email_sha256 IS NULL AND last_seen_at IS NULL AND revoked_at IS NOT NULL)
  )
);
ALTER TABLE retention_private.reactivation_email_consent ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE retention_private.reactivation_email_consent FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.reactivation_email_preference(
  p_enabled boolean DEFAULT NULL,
  p_consent_version integer DEFAULT 1
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_digest bytea;
  v_enabled boolean;
  v_saved_digest bytea;
  v_consent_open boolean;
  v_can_enable boolean;
BEGIN
  IF v_user IS NULL THEN RETURN pg_catalog.jsonb_build_object('ok',false,'enabled',false,'valid',false,'eligible',false); END IF;
  -- Revocation is allowed even with an older submitted consent version or after loss of access to a business.
  IF p_enabled IS false THEN
    UPDATE retention_private.reactivation_email_consent
      SET enabled=false, email_sha256=NULL, last_seen_at=NULL, revoked_at=now()
      WHERE user_id=v_user AND enabled;
    RETURN pg_catalog.jsonb_build_object('ok',true,'enabled',false,'valid',false,'eligible',false);
  END IF;

  SELECT c.enabled,c.email_sha256 INTO v_enabled,v_saved_digest
    FROM retention_private.reactivation_email_consent c WHERE c.user_id=v_user;
  v_enabled := coalesce(v_enabled,false);
  SELECT pg_catalog.sha256(pg_catalog.convert_to(lower(trim(u.email)),'UTF8'))
    INTO v_digest
    FROM auth.users u
    WHERE u.id=v_user AND u.email_confirmed_at IS NOT NULL
      AND u.email IS NOT NULL AND trim(u.email) <> ''
      AND (u.banned_until IS NULL OR u.banned_until <= now())
      AND EXISTS (
        SELECT 1 FROM public.businesses b
        JOIN public.business_users bu ON bu.business_id=b.id AND bu.user_id=v_user AND bu.role='admin'
        WHERE b.owner_id=v_user
      );

  SELECT c.consent_open INTO v_consent_open FROM retention_private.reactivation_consent_control c WHERE c.purpose='reactivation_email_7_21_days';
  v_can_enable := v_digest IS NOT NULL AND coalesce(v_consent_open,false);
  IF p_enabled IS true THEN
    IF NOT v_can_enable OR p_consent_version IS DISTINCT FROM 1 THEN
      RETURN pg_catalog.jsonb_build_object('ok',false,'enabled',v_enabled,'valid',v_enabled AND v_digest IS NOT NULL AND v_saved_digest=v_digest,'eligible',v_can_enable);
    END IF;
    INSERT INTO retention_private.reactivation_email_consent(user_id,consent_version,purpose,enabled,email_sha256,consented_at,last_seen_at,revoked_at)
    VALUES(v_user,1,'reactivation_email_7_21_days',true,v_digest,now(),now(),NULL)
    ON CONFLICT (user_id) DO UPDATE
       SET enabled=true,
           email_sha256=excluded.email_sha256,
           consented_at=CASE
             WHEN reactivation_email_consent.enabled AND reactivation_email_consent.email_sha256=excluded.email_sha256
               THEN reactivation_email_consent.consented_at
             ELSE now() END,
           last_seen_at=now(),
           revoked_at=NULL;
    RETURN pg_catalog.jsonb_build_object('ok',true,'enabled',true,'valid',true,'eligible',true);
  END IF;
  -- Preference may remain enabled but invalid (changed email/ownership); surface it so the user can revoke.
  RETURN pg_catalog.jsonb_build_object('ok',true,'enabled',v_enabled,'valid',v_enabled AND v_digest IS NOT NULL AND coalesce(v_saved_digest=v_digest,false),'eligible',v_can_enable);
END;
$function$;
REVOKE ALL ON FUNCTION public.reactivation_email_preference(boolean,integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reactivation_email_preference(boolean,integer) TO authenticated;
-- Only an opted-in, verified owner can update their own coarse timestamp.
CREATE FUNCTION public.reactivation_email_touch()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
 UPDATE retention_private.reactivation_email_consent c SET last_seen_at=now()
 FROM auth.users u
 WHERE c.user_id=auth.uid() AND u.id=c.user_id AND c.enabled
   AND u.email_confirmed_at IS NOT NULL AND u.email IS NOT NULL
   AND (u.banned_until IS NULL OR u.banned_until<=now())
   AND c.email_sha256=pg_catalog.sha256(pg_catalog.convert_to(lower(trim(u.email)),'UTF8'))
   AND (c.last_seen_at IS NULL OR c.last_seen_at<now()-interval '30 minutes')
   AND EXISTS (SELECT 1 FROM retention_private.reactivation_consent_control g WHERE g.purpose='reactivation_email_7_21_days' AND g.consent_open)
   AND EXISTS (SELECT 1 FROM public.businesses b
       JOIN public.business_users bu ON bu.business_id=b.id AND bu.user_id=c.user_id AND bu.role='admin'
       WHERE b.owner_id=c.user_id);
$$;
REVOKE ALL ON FUNCTION public.reactivation_email_touch() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reactivation_email_touch() TO authenticated;

-- Separate candidate selector: only this purpose's consent, never welcome permission.
CREATE FUNCTION retention_private.reactivation_due()
RETURNS TABLE(user_id uuid,email text,kind text,episode timestamptz)
LANGUAGE sql STABLE SET search_path = '' AS $$
WITH opted AS (
 SELECT c.user_id,c.consented_at,c.last_seen_at,lower(trim(u.email)) AS email,
        u.last_sign_in_at,b.id AS business_id,b.created_at AS onboarded_at
 FROM retention_private.reactivation_email_consent c
 JOIN auth.users u ON u.id=c.user_id
 JOIN public.users pu ON pu.id=c.user_id
 JOIN public.businesses b ON b.owner_id=c.user_id
 JOIN public.business_users bu ON bu.business_id=b.id AND bu.user_id=c.user_id AND bu.role='admin'
 WHERE c.enabled AND c.consent_version=1 AND c.purpose='reactivation_email_7_21_days'
   AND EXISTS (SELECT 1 FROM retention_private.reactivation_consent_control g WHERE g.purpose=c.purpose AND g.consent_open)
   AND c.email_sha256=pg_catalog.sha256(pg_catalog.convert_to(lower(trim(u.email)),'UTF8'))
   AND c.last_seen_at IS NOT NULL
   AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
   AND u.email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
   AND lower(u.email) !~ '(^|[+._-])(qa|test|teste|demo|sandbox)([+._@-]|$)'
   AND lower(u.email) !~ '@(example\.(com|invalid|org|net)|resend\.dev|localhost)$'
   AND lower(b.name) !~ '(^|[[:space:]_+.-])(qa|test|teste|demo|sandbox)([[:space:]_+.-]|$)'
   AND NOT EXISTS (SELECT 1 FROM public.platform_admins p
       WHERE p.active AND (p.auth_user_id=u.id OR lower(p.email)=lower(u.email)))
   AND (SELECT count(*) FROM public.businesses b2 WHERE b2.owner_id=c.user_id)=1
   AND (SELECT count(*) FROM public.subscriptions s
        WHERE s.business_id=b.id AND s.status='active' AND s.current_period_end>now())=1
), activity AS (
 SELECT o.*,greatest(
   (SELECT max(s.created_at) FROM public.sales s WHERE s.business_id=o.business_id),
   (SELECT max(x.created_at) FROM public.stock_movements x WHERE x.business_id=o.business_id),
   (SELECT max(x.created_at) FROM public.debt_payments x WHERE x.business_id=o.business_id),
   (SELECT max(x.created_at) FROM public.expenses x WHERE x.business_id=o.business_id),
   (SELECT max(greatest(x.created_at,x.updated_at)) FROM public.products x WHERE x.business_id=o.business_id),
   (SELECT max(greatest(x.created_at,x.updated_at)) FROM public.customers x WHERE x.business_id=o.business_id)
 ) AS last_operation FROM opted o
), epochs AS (
 SELECT a.*,greatest(a.consented_at,a.last_seen_at,a.last_sign_in_at,a.onboarded_at,a.last_operation) AS last_activity
 FROM activity a
), proposed AS (
 SELECT e.user_id,e.email,'inactive_7'::text AS kind,e.last_activity AS episode FROM epochs e
 WHERE e.last_operation IS NOT NULL AND e.last_activity<=now()-interval '7 days'
       AND e.last_activity>now()-interval '21 days'
 UNION ALL
 SELECT e.user_id,e.email,'inactive_21',e.last_activity FROM epochs e
 WHERE e.last_operation IS NOT NULL AND e.last_activity<=now()-interval '21 days'
       AND e.last_activity>now()-interval '35 days'
       AND EXISTS (SELECT 1 FROM public.retention_email_events s
         WHERE s.user_id=e.user_id AND s.kind='inactive_7' AND s.episode=e.last_activity AND s.status='accepted')
)
SELECT d.user_id,d.email,d.kind,d.episode FROM proposed d
WHERE NOT EXISTS (SELECT 1 FROM public.retention_email_events h
  WHERE h.user_id=d.user_id AND h.kind=d.kind AND h.episode=d.episode)
AND NOT EXISTS (SELECT 1 FROM public.retention_email_events h
  WHERE h.user_id=d.user_id AND h.claimed_at>now()-interval '6 days')
ORDER BY d.episode,d.user_id;
$$;
REVOKE ALL ON FUNCTION retention_private.reactivation_due() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.reactivation_email_due_counts()
RETURNS TABLE(kind text,eligible integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF coalesce(auth.role(),'')<>'service_role' THEN RAISE EXCEPTION 'unauthorized'; END IF;
 RETURN QUERY SELECT d.kind,count(*)::int FROM retention_private.reactivation_due() d GROUP BY d.kind;
END; $$;
REVOKE ALL ON FUNCTION public.reactivation_email_due_counts() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reactivation_email_due_counts() TO service_role;

CREATE FUNCTION public.reactivation_email_due()
RETURNS TABLE(user_id uuid,email text,kind text,episode timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF coalesce(auth.role(),'')<>'service_role' THEN RAISE EXCEPTION 'unauthorized'; END IF;
 IF NOT EXISTS (SELECT 1 FROM retention_private.reactivation_consent_control g
    WHERE g.purpose='reactivation_email_7_21_days' AND g.consent_open AND g.send_open) THEN RETURN; END IF;
 RETURN QUERY SELECT d.user_id,d.email,d.kind,d.episode FROM retention_private.reactivation_due() d LIMIT 50;
END; $$;
REVOKE ALL ON FUNCTION public.reactivation_email_due() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reactivation_email_due() TO service_role;

-- Same transaction lock and durable ledger cap as welcomes, separate consent and due recheck.
CREATE FUNCTION public.reactivation_email_claim(p_user uuid,p_email text,p_kind text,p_episode timestamptz,p_token_hash text)
RETURNS TABLE(id uuid,email text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF coalesce(auth.role(),'')<>'service_role' THEN RAISE EXCEPTION 'unauthorized'; END IF;
 IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$'
    OR p_kind IS NULL OR p_kind NOT IN ('inactive_7','inactive_21') THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('contacerta_retention_email_claim'));
 PERFORM 1 FROM retention_private.reactivation_consent_control g
    WHERE g.purpose='reactivation_email_7_21_days' AND g.consent_open AND g.send_open FOR SHARE;
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM 1 FROM retention_private.reactivation_email_consent c WHERE c.user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 IF (SELECT count(*) FROM public.retention_email_events e WHERE e.claimed_at>now()-interval '24 hours')>=5
    OR (SELECT count(*) FROM public.retention_email_events e WHERE e.claimed_at>=
      (date_trunc('month',now() AT TIME ZONE 'Africa/Maputo') AT TIME ZONE 'Africa/Maputo'))>=100
 THEN RETURN; END IF;
 RETURN QUERY
 WITH candidate AS (SELECT d.user_id,d.email,d.kind,d.episode FROM retention_private.reactivation_due() d
   WHERE d.user_id=p_user AND d.email=p_email AND d.kind=p_kind AND d.episode=p_episode LIMIT 1),
 inserted AS (INSERT INTO public.retention_email_events(user_id,kind,episode,token_hash)
   SELECT c.user_id,c.kind,c.episode,p_token_hash FROM candidate c
   ON CONFLICT (user_id,kind,episode) DO NOTHING RETURNING retention_email_events.id)
 SELECT i.id,c.email FROM inserted i CROSS JOIN candidate c;
END; $$;
REVOKE ALL ON FUNCTION public.reactivation_email_claim(uuid,text,text,timestamptz,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reactivation_email_claim(uuid,text,text,timestamptz,text) TO service_role;

-- Separate opt-out, never touches welcome or team-wide Resend suppression.
CREATE FUNCTION public.reactivation_email_unsubscribe(p_token_hash text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF coalesce(auth.role(),'')<>'service_role' THEN RAISE EXCEPTION 'unauthorized'; END IF;
 IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' THEN RETURN; END IF;
 UPDATE retention_private.reactivation_email_consent c
 SET enabled=false,email_sha256=NULL,last_seen_at=NULL,revoked_at=now()
 FROM public.retention_email_events e
 WHERE e.token_hash=p_token_hash AND e.kind IN ('inactive_7','inactive_21') AND e.user_id=c.user_id AND c.enabled;
END; $$;
REVOKE ALL ON FUNCTION public.reactivation_email_unsubscribe(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reactivation_email_unsubscribe(text) TO service_role;

-- Preserve existing welcome opt-out while ensuring other-purpose tokens do not change it.
CREATE OR REPLACE FUNCTION public.retention_email_unsubscribe(p_token_hash text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF coalesce(auth.role(),'')<>'service_role' THEN RAISE EXCEPTION 'unauthorized'; END IF;
 IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' THEN RETURN; END IF;
 UPDATE public.retention_email_preferences p SET enabled=false,opted_out_at=now()
 FROM public.retention_email_events e
 WHERE e.token_hash=p_token_hash AND e.kind='welcome' AND e.user_id=p.user_id AND p.enabled;
END; $$;
REVOKE ALL ON FUNCTION public.retention_email_unsubscribe(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.retention_email_unsubscribe(text) TO service_role;
COMMIT;
