-- Reembolso al cancelar una inscripción de liga (indicador + monto, sin depender de las notas)
ALTER TABLE `jugadores_liga` ADD COLUMN `reembolsado` BOOLEAN NOT NULL DEFAULT false, ADD COLUMN `monto_reembolsado` DECIMAL(10, 2) NOT NULL DEFAULT 0.00;
