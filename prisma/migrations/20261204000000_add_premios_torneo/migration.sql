-- CreateTable
CREATE TABLE `premios_torneo` (
    `idPremio` INTEGER NOT NULL AUTO_INCREMENT,
    `idTorneo` INTEGER NOT NULL,
    `idTorneoCategoria` INTEGER NOT NULL,
    `lugar` INTEGER NOT NULL,
    `idJugador` INTEGER NULL,
    `nombre_ganador` VARCHAR(255) NULL,
    `descripcion` VARCHAR(255) NOT NULL,
    `monto` DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
    `estado` ENUM('pendiente', 'autorizado', 'entregado') NOT NULL DEFAULT 'pendiente',
    `ganador_manual` BOOLEAN NOT NULL DEFAULT false,
    `nota` VARCHAR(500) NULL,
    `idAdminAutorizo` INTEGER NULL,
    `fecha_autorizacion` DATETIME(3) NULL,
    `idAdminEntrego` INTEGER NULL,
    `fecha_entrega` DATETIME(3) NULL,
    `fecha_actualizacion` DATETIME(3) NULL,

    INDEX `premios_torneo_idTorneo_idx`(`idTorneo`),
    INDEX `premios_torneo_idJugador_idx`(`idJugador`),
    UNIQUE INDEX `premios_torneo_idTorneoCategoria_lugar_key`(`idTorneoCategoria`, `lugar`),
    PRIMARY KEY (`idPremio`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `premios_torneo` ADD CONSTRAINT `premios_torneo_idTorneo_fkey` FOREIGN KEY (`idTorneo`) REFERENCES `torneos`(`idTorneo`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `premios_torneo` ADD CONSTRAINT `premios_torneo_idTorneoCategoria_fkey` FOREIGN KEY (`idTorneoCategoria`) REFERENCES `torneo_categorias`(`idTorneoCat`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `premios_torneo` ADD CONSTRAINT `premios_torneo_idJugador_fkey` FOREIGN KEY (`idJugador`) REFERENCES `jugadores`(`idJugador`) ON DELETE SET NULL ON UPDATE CASCADE;

