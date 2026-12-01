CREATE TABLE habits (
    id text PRIMARY KEY CHECK (id ~ '^[a-z][a-z0-9-]{0,63}$'),
    name text NOT NULL CHECK (length(trim(name)) > 0),
    color text NOT NULL CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
    target integer NOT NULL CHECK (target > 0),
    type text NOT NULL CHECK (type IN ('boolean', 'count')),
    unit text NOT NULL,
    inverted boolean NOT NULL
);

CREATE TABLE daily_values (
    habit text NOT NULL REFERENCES habits(id),
    day date NOT NULL,
    value integer NOT NULL CHECK (value >= 0),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (habit, day)
);
