-- SPEC-47: a qué admisiones puede mandar cada portero (vacío = todas).
-- Se puede correr varias veces. No cambia datos.
CREATE TABLE IF NOT EXISTS user_admission_rooms (
  "userId" uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  "roomId" uuid NOT NULL REFERENCES rooms (id) ON DELETE CASCADE,
  PRIMARY KEY ("userId", "roomId")
);
CREATE INDEX IF NOT EXISTS user_admission_rooms_room
  ON user_admission_rooms ("roomId");
