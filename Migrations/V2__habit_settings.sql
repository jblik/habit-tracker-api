ALTER TABLE habits DROP CONSTRAINT habits_check;
ALTER TABLE habits ALTER COLUMN binary TYPE text USING CASE WHEN binary THEN 'boolean' ELSE 'count' END;
ALTER TABLE habits RENAME COLUMN binary TO type;
ALTER TABLE habits ADD CONSTRAINT habits_type_check CHECK (type IN ('boolean', 'count'));
ALTER TABLE habits ADD CONSTRAINT habits_boolean_target_check CHECK (type <> 'boolean' OR target = 1);
ALTER TABLE habits ADD COLUMN unit text NOT NULL DEFAULT '';
ALTER TABLE habits ADD COLUMN inverted boolean NOT NULL DEFAULT false;
