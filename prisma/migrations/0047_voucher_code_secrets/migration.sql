-- Voucher codes are bearer credentials. New rows keep a tenant-bound HMAC
-- in vouchers.code for lookup and the AES-GCM ciphertext here for authorized
-- print/export. NULL marks legacy rows that still need the keyed backfill.
ALTER TABLE public.vouchers
  ADD COLUMN code_encrypted text;
