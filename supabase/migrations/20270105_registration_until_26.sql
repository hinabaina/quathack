-- Registration is extended by one day: it closes on 26.12.2026 23:59:59 (UTC+5) instead of 25.12.2026.
-- Only the previous announced date is moved; a date set by an admin stays.
-- Idempotent; runs after 20270104_case_judging.sql.
update public.registration_settings set closes_at = '2026-12-26 23:59:59+05'
where id and closes_at = '2026-12-25 23:59:59+05';
