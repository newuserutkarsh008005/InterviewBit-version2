-- Contests can now change a rating: a new kind of rating-history source.
-- Additive: no row is rewritten, no rating is reset, and no table or column changes, so a client generated before this runs keeps working.
-- The constraint that names a row's source is widened in the next migration, because PostgreSQL cannot use a new enum value
-- in the same transaction that adds it.
ALTER TYPE "RatingSource" ADD VALUE 'CONTEST';
