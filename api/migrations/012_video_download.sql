BEGIN;

ALTER TABLE media_download_jobs
  DROP CONSTRAINT media_download_jobs_role_check,
  ADD CONSTRAINT media_download_jobs_role_check
    CHECK (role IN ('image', 'thumbnail', 'avatar', 'video'));

COMMIT;
