-- Survey row order affects repeatable sizing and installer review. Preserve a
-- deterministic order for existing records, then require an explicit position
-- for all future writes.
ALTER TABLE project_appliances ADD COLUMN position integer;

WITH ordered_appliances AS (
  SELECT id, row_number() OVER (PARTITION BY project_id ORDER BY id) - 1 AS position
  FROM project_appliances
)
UPDATE project_appliances AS appliance
SET position = ordered_appliances.position
FROM ordered_appliances
WHERE appliance.id = ordered_appliances.id;

ALTER TABLE project_appliances
  ALTER COLUMN position SET NOT NULL,
  ADD CONSTRAINT project_appliances_position_nonnegative CHECK (position >= 0),
  ADD CONSTRAINT project_appliances_project_position_unique UNIQUE (project_id, position);
