-- Bye solicitado: vale 0.5 por defecto. Descanso por número impar: vale 1 por defecto (cualquier ronda).
ALTER TABLE `torneos`
    MODIFY `puntos_bye` DECIMAL(2, 1) NOT NULL DEFAULT 0.5,
    ADD COLUMN `puntos_descanso` DECIMAL(2, 1) NOT NULL DEFAULT 1.0,
    -- Hasta qué ronda se puede solicitar bye (0 = no se permite solicitar)
    ADD COLUMN `bye_hasta_ronda` INTEGER NOT NULL DEFAULT 0,
    -- Si el bye solicitado puede ser en la ronda 1
    ADD COLUMN `bye_primera_ronda` BOOLEAN NOT NULL DEFAULT true;

-- Los torneos existentes ya permitían registrar bye en cualquier ronda: se conserva ese comportamiento
UPDATE `torneos` SET `puntos_bye` = 0.5, `bye_hasta_ronda` = `rondas`;
