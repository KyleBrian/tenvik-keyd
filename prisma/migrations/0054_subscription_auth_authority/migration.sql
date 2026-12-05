ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS auth_authority text NOT NULL DEFAULT 'automatic';
DO $migration$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.subscriptions'::regclass AND conname='subscriptions_auth_authority_check') THEN
  ALTER TABLE public.subscriptions ADD CONSTRAINT subscriptions_auth_authority_check CHECK(auth_authority IN ('automatic','freeradius','router_local'));
 END IF;
END $migration$;
