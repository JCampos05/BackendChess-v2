-- La zona horaria que se usa es siempre la de Configuración general; la del torneo nunca se leía.
-- DropForeignKey
ALTER TABLE `torneos` DROP FOREIGN KEY `torneos_idZonaHoraria_fkey`;

-- DropIndex
DROP INDEX `torneos_idZonaHoraria_idx` ON `torneos`;

-- AlterTable
ALTER TABLE `torneos` DROP COLUMN `idZonaHoraria`;
