-- 0040_mobile_sasa_delivery_reports.sql
-- Keep provider acceptance (notifications.status) separate from handset delivery.
ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS delivery_status text,
  ADD COLUMN IF NOT EXISTS delivery_status_at timestamptz(6),
  ADD COLUMN IF NOT EXISTS delivery_error text,
  ADD COLUMN IF NOT EXISTS delivery_network text,
  ADD COLUMN IF NOT EXISTS delivery_cost text;

CREATE INDEX IF NOT EXISTS notifications_delivery_status_idx
  ON notifications (tenant_id, delivery_status, delivery_status_at);
