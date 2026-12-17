-- Keep the sync requirement on the private visit, independent of intake.
-- The calendar URL is deterministic. Read current appointment status from Beluga.
alter table public.beluga_visits
  add column booking_requirement text,
  add constraint beluga_booking_requirement_valid check (
    booking_requirement is null or (
      booking_requirement in ('check', 'required') and
      creation_status in ('uncertain', 'created') and
      order_id is not null and
      master_id = 'legacyrx_' || order_id::text
    )
  );
