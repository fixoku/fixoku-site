BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

-- R424: timed custom offers that a student adds to the normal cart.
-- Additive only: no existing row, price or entitlement is changed.
ALTER TABLE public.r6_custom_offers
  ADD COLUMN IF NOT EXISTS validity_hours integer
  CHECK (validity_hours IS NULL OR validity_hours IN (12,24,36,72));

CREATE TABLE IF NOT EXISTS public.r6_custom_offer_reminders (
  offer_id uuid NOT NULL REFERENCES public.r6_custom_offers(id) ON DELETE RESTRICT,
  reminder_key text NOT NULL,
  hours_before integer NOT NULL CHECK (hours_before > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (offer_id, reminder_key)
);

ALTER TABLE public.student_cart_items
  ADD COLUMN IF NOT EXISTS custom_offer_id uuid
  REFERENCES public.r6_custom_offers(id) ON DELETE SET NULL;

COMMIT;
