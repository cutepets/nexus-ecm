ALTER TABLE "leave_requests"
ADD COLUMN "evidencePhotoUrls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
