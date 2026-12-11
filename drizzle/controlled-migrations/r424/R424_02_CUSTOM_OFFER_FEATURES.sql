BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

-- R424: Owner-written "package content" bullets shown on a custom offer card.
-- Additive only; existing offers get an empty list.
ALTER TABLE public.r6_custom_offers
  ADD COLUMN IF NOT EXISTS features_json jsonb NOT NULL DEFAULT '[]'::jsonb
  CHECK (jsonb_typeof(features_json) = 'array');

COMMIT;
