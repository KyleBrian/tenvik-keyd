-- Separate HotSpot enforcement limits from prepaid validity and fair-use.
ALTER TABLE public.plans
  ADD COLUMN online_time_limit_seconds integer NOT NULL DEFAULT 0
    CHECK (online_time_limit_seconds >= 0),
  ADD COLUMN max_devices integer NOT NULL DEFAULT 1
    CHECK (max_devices BETWEEN 1 AND 100),
  ADD COLUMN hotspot_data_limit_bytes bigint NOT NULL DEFAULT 0
    CHECK (hotspot_data_limit_bytes >= 0);
