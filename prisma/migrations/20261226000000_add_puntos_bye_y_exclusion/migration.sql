-- Puntos que vale el bye en cada torneo (0, 0.5 o 1)
ALTER TABLE `torneos` ADD COLUMN `puntos_bye` DECIMAL(2, 1) NOT NULL DEFAULT 0.0;

-- Jugador excluido del torneo: no se le parea más (conserva lo jugado)
ALTER TABLE `inscripciones`
    ADD COLUMN `excluido` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `motivo_exclusion` VARCHAR(255) NULL,
    ADD COLUMN `fecha_exclusion` DATETIME(3) NULL;
