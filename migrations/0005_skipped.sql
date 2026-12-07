-- Countries the Captain chose to skip (JSON array of pavilion ids). A drink logged there later wins over the skip.
ALTER TABLE crawls ADD COLUMN skipped TEXT NOT NULL DEFAULT '[]';
