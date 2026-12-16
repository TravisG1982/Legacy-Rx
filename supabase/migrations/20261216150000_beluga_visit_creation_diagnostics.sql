ALTER TABLE public.beluga_visits
  ADD COLUMN creation_attempted_at timestamptz,
  ADD COLUMN creation_error_code text,
  ADD CONSTRAINT beluga_visit_creation_error_is_safe CHECK (
    creation_error_code IS NULL OR (
      creation_attempted_at IS NOT NULL
      AND creation_status <> 'pending'
      AND form_link IS NULL
      AND creation_error_code IN (
        'timeout', 'access_denied', 'network_error',
        'http_error', 'invalid_response', 'request_rejected'
      )
    )
  );
