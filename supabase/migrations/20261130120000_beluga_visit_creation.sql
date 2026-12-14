ALTER TABLE public.beluga_visits
  ADD COLUMN form_link text CHECK (
    form_link IS NULL OR (
      creation_status = 'created' AND form_link LIKE 'https://%' AND char_length(form_link) <= 8192
    )
  );

-- Preserve the original synthetic QA references, which can have multiple rows.
-- The staging runner uses one reservation per explicit batch and slot.
CREATE UNIQUE INDEX beluga_visits_staging_runner_reference
  ON public.beluga_visits (test_reference)
  WHERE environment = 'test' AND left(test_reference, 15) = 'staging_runner_';
