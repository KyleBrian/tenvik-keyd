-- 0042_radius_provision_nas_device.sql
-- Remember the NAS/router selected for a subscriber so renewals, expiry,
-- password resets and disconnects target the same device.
--
-- The migration runner creates an empty database from prisma/schema.prisma
-- before applying these SQL files. In that case Prisma has already created
-- this column and foreign key. Live databases may have reached the same
-- shape through an earlier schema push, so the migration must validate and
-- reuse the existing constraint instead of attempting to add it twice.
ALTER TABLE radius_provisions
  ADD COLUMN IF NOT EXISTS nas_device_id uuid;

DO $migration$
DECLARE
  existing_fk record;
  source_att smallint;
  target_att smallint;
BEGIN
  SELECT attnum
    INTO source_att
    FROM pg_attribute
   WHERE attrelid = 'public.radius_provisions'::regclass
     AND attname = 'nas_device_id'
     AND NOT attisdropped;

  SELECT attnum
    INTO target_att
    FROM pg_attribute
   WHERE attrelid = 'public.nas_devices'::regclass
     AND attname = 'id'
     AND NOT attisdropped;

  SELECT contype, confrelid, conkey, confkey, confdeltype
    INTO existing_fk
    FROM pg_constraint
   WHERE conrelid = 'public.radius_provisions'::regclass
     AND conname = 'radius_provisions_nas_device_id_fkey';

  IF NOT FOUND THEN
    ALTER TABLE public.radius_provisions
      ADD CONSTRAINT radius_provisions_nas_device_id_fkey
      FOREIGN KEY (nas_device_id)
      REFERENCES public.nas_devices(id)
      ON DELETE SET NULL;
  ELSIF existing_fk.contype <> 'f'
     OR existing_fk.confrelid <> 'public.nas_devices'::regclass
     OR existing_fk.conkey <> ARRAY[source_att]::smallint[]
     OR existing_fk.confkey <> ARRAY[target_att]::smallint[]
     OR existing_fk.confdeltype <> 'n' THEN
    RAISE EXCEPTION
      'Constraint radius_provisions_nas_device_id_fkey exists with an unexpected definition';
  END IF;
END
$migration$;

CREATE INDEX IF NOT EXISTS radius_provisions_nas_device_id_idx
  ON radius_provisions(nas_device_id);