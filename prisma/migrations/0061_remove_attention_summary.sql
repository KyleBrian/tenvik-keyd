-- Action-centre aggregation was only consumed by the removed dashboard
-- destination and its duplicate home-page preview. Keep the historical
-- creation migrations intact, then remove the unused tenant-scoped function.
DROP FUNCTION IF EXISTS fn_attention_summary(uuid);
