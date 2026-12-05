ALTER TABLE public.plans
 ADD COLUMN IF NOT EXISTS online_time_limit_seconds integer NOT NULL DEFAULT 0,
 ADD COLUMN IF NOT EXISTS max_devices integer NOT NULL DEFAULT 1,
 ADD COLUMN IF NOT EXISTS hotspot_data_limit_bytes bigint NOT NULL DEFAULT 0;
DO $migration$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.plans'::regclass AND conname='plans_online_time_limit_seconds_check') THEN ALTER TABLE public.plans ADD CONSTRAINT plans_online_time_limit_seconds_check CHECK (online_time_limit_seconds>=0); END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.plans'::regclass AND conname='plans_max_devices_check') THEN ALTER TABLE public.plans ADD CONSTRAINT plans_max_devices_check CHECK (max_devices BETWEEN 1 AND 100); END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.plans'::regclass AND conname='plans_hotspot_data_limit_bytes_check') THEN ALTER TABLE public.plans ADD CONSTRAINT plans_hotspot_data_limit_bytes_check CHECK (hotspot_data_limit_bytes>=0); END IF;
END $migration$;
