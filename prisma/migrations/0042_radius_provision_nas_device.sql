-- 0042_radius_provision_nas_device.sql
-- Remember the NAS/router selected for a subscriber so renewals, expiry,
-- password resets and disconnects target the same device.
ALTER TABLE radius_provisions
  ADD COLUMN IF NOT EXISTS nas_device_id uuid;

ALTER TABLE radius_provisions
  ADD CONSTRAINT radius_provisions_nas_device_id_fkey
  FOREIGN KEY (nas_device_id)
  REFERENCES nas_devices(id)
  ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS radius_provisions_nas_device_id_idx
  ON radius_provisions(nas_device_id);
