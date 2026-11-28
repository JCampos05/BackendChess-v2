-- Bye solicitado / ausencia avisada por ronda, guardado en la inscripción: {"3": "bye", "5": "ausente"}
ALTER TABLE `inscripciones` ADD COLUMN `rondas_estado` JSON NULL;
