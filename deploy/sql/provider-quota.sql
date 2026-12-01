BEGIN;

CREATE SCHEMA IF NOT EXISTS provider_quota;
REVOKE ALL ON SCHEMA provider_quota FROM PUBLIC;

CREATE TABLE IF NOT EXISTS provider_quota.namespaces (
  login_role name PRIMARY KEY,
  namespace text NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS provider_quota.checks (
  provider text PRIMARY KEY CHECK (provider IN ('r2', 'resend')),
  verified_through timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS provider_quota.limits (
  meter text PRIMARY KEY,
  ceiling bigint NOT NULL CHECK (ceiling >= 0),
  maximum bigint NOT NULL CHECK (ceiling <= maximum),
  external_reserve bigint NOT NULL DEFAULT 0 CHECK (external_reserve >= 0)
);

CREATE TABLE IF NOT EXISTS provider_quota.usage (
  meter text NOT NULL REFERENCES provider_quota.limits,
  bucket timestamptz NOT NULL,
  attempts bigint NOT NULL CHECK (attempts > 0),
  PRIMARY KEY (meter, bucket)
);

CREATE TABLE IF NOT EXISTS provider_quota.objects (
  namespace text NOT NULL REFERENCES provider_quota.namespaces (namespace),
  id uuid NOT NULL,
  bytes integer NOT NULL CHECK (bytes BETWEEN 1 AND 2097152),
  deleting boolean NOT NULL DEFAULT false,
  PRIMARY KEY (namespace, id)
);

CREATE TABLE IF NOT EXISTS provider_quota.request_rate (
  namespace text NOT NULL REFERENCES provider_quota.namespaces (namespace),
  action text NOT NULL,
  subject text NOT NULL,
  bucket timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0),
  PRIMARY KEY (namespace, action, subject, bucket)
);

CREATE INDEX IF NOT EXISTS provider_quota_old_rate ON provider_quota.request_rate (bucket);

INSERT INTO provider_quota.limits (meter, ceiling, maximum) VALUES
  ('r2_storage', 6000000000, 8000000000),
  ('r2_write', 500000, 800000),
  ('r2_read', 5000000, 8000000),
  ('r2_delete', 100000, 500000),
  ('resend_daily', 80, 90),
  ('resend_monthly', 2400, 2700),
  ('resend_announcements_daily', 50, 65),
  ('resend_announcements_monthly', 1500, 2000)
ON CONFLICT (meter) DO NOTHING;

CREATE OR REPLACE VIEW provider_quota.status AS
SELECT limits.meter, ceiling, external_reserve,
  CASE WHEN limits.meter = 'r2_storage' THEN (SELECT COALESCE(sum(bytes), 0) FROM provider_quota.objects)
  ELSE (SELECT COALESCE(sum(attempts), 0) FROM provider_quota.usage
    WHERE usage.meter = limits.meter AND bucket >= CASE WHEN limits.meter LIKE '%_daily'
      THEN date_trunc('hour', statement_timestamp(), 'UTC') - interval '24 hours'
      ELSE date_trunc('day', statement_timestamp(), 'UTC') - interval '32 days' END)
  END AS reserved
FROM provider_quota.limits;

CREATE OR REPLACE FUNCTION provider_quota.reserve(action text, target_namespace text, object_id uuid, object_bytes integer)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, provider_quota
SET timezone = 'UTC'
AS $$
DECLARE
  actual_namespace text;
  provider_name text;
  meters text[];
  meter_name text;
  observation timestamptz;
  usage_bucket timestamptz;
  window_start timestamptz;
  available bigint;
  total bigint;
  request_window interval;
  request_ceiling integer;
  reserved provider_quota.objects%ROWTYPE;
BEGIN
  SELECT namespace INTO actual_namespace FROM provider_quota.namespaces WHERE login_role = session_user;
  IF actual_namespace IS NULL THEN
    RETURN 'unavailable';
  END IF;

  CASE action
    WHEN 'r2_put' THEN meters := ARRAY['r2_write'];
    WHEN 'r2_read' THEN meters := ARRAY['r2_read'];
    WHEN 'r2_public_read' THEN meters := ARRAY['r2_read'];
    WHEN 'r2_delete' THEN meters := ARRAY['r2_delete'];
    WHEN 'r2_deleted' THEN meters := ARRAY[]::text[];
    WHEN 'resend_identity' THEN meters := ARRAY['resend_daily', 'resend_monthly'];
    WHEN 'resend_request' THEN meters := ARRAY['resend_daily', 'resend_monthly'];
    WHEN 'resend_announcement' THEN
      meters := ARRAY['resend_daily', 'resend_monthly', 'resend_announcements_daily', 'resend_announcements_monthly'];
    ELSE RETURN 'unavailable';
  END CASE;

  IF action LIKE 'r2_%' THEN
    provider_name := 'r2';
    PERFORM pg_advisory_xact_lock(19820924, 1);
    IF action IN ('r2_put', 'r2_delete', 'r2_deleted') AND
      (target_namespace IS DISTINCT FROM actual_namespace OR object_id IS NULL) THEN
      RETURN 'unavailable';
    END IF;
  ELSE
    provider_name := 'resend';
    PERFORM pg_advisory_xact_lock(19820924, 2);
  END IF;

  observation := clock_timestamp();
  IF action = 'r2_deleted' THEN
    DELETE FROM provider_quota.objects
      WHERE namespace = actual_namespace AND id = object_id AND deleting;
    RETURN 'allowed';
  END IF;

  -- Free deletions still have a persistent abuse limit. They can proceed while
  -- a billing check is stale so withdrawal and retention can complete.
  IF action <> 'r2_delete' AND NOT EXISTS (
    SELECT 1 FROM provider_quota.checks
      WHERE provider = provider_name AND verified_through > observation
  ) THEN
    RETURN 'unavailable';
  END IF;

  IF action IN ('r2_public_read', 'resend_request') THEN
    IF target_namespace IS NULL OR target_namespace !~ '^[A-Za-z0-9_-]{43}$' THEN
      RETURN 'unavailable';
    END IF;
    request_window := CASE WHEN action = 'r2_public_read' THEN interval '5 minutes' ELSE interval '15 minutes' END;
    request_ceiling := CASE WHEN action = 'r2_public_read' THEN 240 ELSE 60 END;
    -- Include the entire oldest minute so resetting a clock bucket cannot
    -- admit a second burst before the requested interval elapses.
    usage_bucket := date_trunc('minute', observation, 'UTC');
    SELECT COALESCE(sum(attempts), 0) INTO total FROM provider_quota.request_rate
      WHERE namespace = actual_namespace AND request_rate.action = reserve.action
        AND subject = target_namespace AND bucket >= usage_bucket - request_window;
    IF total >= request_ceiling THEN RETURN 'rate'; END IF;
    INSERT INTO provider_quota.request_rate AS rate (namespace, action, subject, bucket, attempts)
      VALUES (actual_namespace, reserve.action, target_namespace, usage_bucket, 1)
      ON CONFLICT ON CONSTRAINT request_rate_pkey
      DO UPDATE SET attempts = rate.attempts + 1 WHERE rate.attempts < request_ceiling
      RETURNING attempts INTO total;
    IF total IS NULL THEN RETURN 'rate'; END IF;
  END IF;

  IF action = 'r2_put' THEN
    IF object_bytes IS NULL OR object_bytes NOT BETWEEN 1 AND 2097152 THEN
      RETURN 'unavailable';
    END IF;
    SELECT * INTO reserved FROM provider_quota.objects
      WHERE namespace = actual_namespace AND id = object_id;
    IF FOUND THEN
      IF reserved.deleting OR reserved.bytes <> object_bytes THEN
        RETURN 'unavailable';
      END IF;
    ELSE
      SELECT ceiling - external_reserve INTO available FROM provider_quota.limits WHERE meter = 'r2_storage';
      SELECT COALESCE(sum(bytes), 0) INTO total FROM provider_quota.objects;
      IF available IS NULL THEN RETURN 'unavailable'; END IF;
      IF total + object_bytes > available THEN RETURN 'limit'; END IF;
    END IF;
  END IF;

  -- Rounded rolling windows include an extra bucket so differing billing
  -- boundaries, clock offsets and delayed observations cannot grant capacity.
  FOREACH meter_name IN ARRAY meters LOOP
    SELECT ceiling - external_reserve INTO available FROM provider_quota.limits WHERE meter = meter_name;
    IF available IS NULL THEN RETURN 'unavailable'; END IF;
    window_start := CASE WHEN meter_name LIKE '%_daily'
      THEN date_trunc('hour', observation, 'UTC') - interval '24 hours'
      ELSE date_trunc('day', observation, 'UTC') - interval '32 days' END;
    SELECT COALESCE(sum(attempts), 0) INTO total FROM provider_quota.usage
      WHERE meter = meter_name AND bucket >= window_start;
    IF total >= available THEN RETURN 'limit'; END IF;
  END LOOP;

  IF action = 'resend_request' THEN RETURN 'allowed'; END IF;

  FOREACH meter_name IN ARRAY meters LOOP
    usage_bucket := CASE WHEN meter_name LIKE '%_daily' THEN date_trunc('hour', observation, 'UTC')
      ELSE date_trunc('day', observation, 'UTC') END;
    INSERT INTO provider_quota.usage AS usage (meter, bucket, attempts) VALUES (meter_name, usage_bucket, 1)
      ON CONFLICT (meter, bucket) DO UPDATE SET attempts = usage.attempts + 1;
  END LOOP;

  IF action = 'r2_put' THEN
    INSERT INTO provider_quota.objects (namespace, id, bytes)
      VALUES (actual_namespace, object_id, object_bytes) ON CONFLICT DO NOTHING;
  ELSIF action = 'r2_delete' THEN
    UPDATE provider_quota.objects SET deleting = true WHERE namespace = actual_namespace AND id = object_id;
  END IF;
  RETURN 'allowed';
END;
$$;

REVOKE ALL ON FUNCTION provider_quota.reserve(text, text, uuid, integer) FROM PUBLIC;

COMMIT;
