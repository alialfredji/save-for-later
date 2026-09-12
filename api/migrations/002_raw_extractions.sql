CREATE TABLE raw_extractions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  saved_item_id bigint NOT NULL REFERENCES saved_items(id) ON DELETE CASCADE,
  capture_id text NOT NULL CHECK (length(capture_id) BETWEEN 1 AND 128),
  platform text NOT NULL,
  source_url text NOT NULL,
  extractor jsonb NOT NULL CHECK (jsonb_typeof(extractor) = 'object'),
  data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  captured_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (saved_item_id, capture_id)
);

CREATE INDEX raw_extractions_item_created_idx ON raw_extractions (saved_item_id, created_at DESC);
CREATE INDEX raw_extractions_platform_created_idx ON raw_extractions (platform, created_at DESC);
