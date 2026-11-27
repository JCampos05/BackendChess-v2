-- Reembolso al cancelar una inscripción de torneo (indicador + monto, sin depender de las notas)
ALTER TABLE `inscripciones` ADD COLUMN `reembolsado` BOOLEAN NOT NULL DEFAULT false, ADD COLUMN `monto_reembolsado` DECIMAL(10, 2) NOT NULL DEFAULT 0.00;
