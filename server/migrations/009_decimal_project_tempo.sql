-- UP
-- The studio plays decimal tempos (116.5 BPM); an integer column could not hold them
ALTER TABLE projects ALTER COLUMN bpm TYPE DOUBLE PRECISION;

-- DOWN
ALTER TABLE projects ALTER COLUMN bpm TYPE INTEGER USING ROUND(bpm)::INTEGER;
