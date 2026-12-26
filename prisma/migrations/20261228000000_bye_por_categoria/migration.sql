-- El límite de rondas para solicitar bye pasa de torneo a CATEGORÍA (cada categoría tiene su número de rondas)
ALTER TABLE `torneo_categorias`
    ADD COLUMN `bye_hasta_ronda` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `bye_primera_ronda` BOOLEAN NOT NULL DEFAULT true;

-- Se conserva lo configurado en el torneo (sin pasarse de las rondas de la categoría)
UPDATE `torneo_categorias` tc
    JOIN `torneos` t ON t.`idTorneo` = tc.`idTorneo`
SET tc.`bye_hasta_ronda` = LEAST(t.`bye_hasta_ronda`, tc.`rondas`),
    tc.`bye_primera_ronda` = t.`bye_primera_ronda`;

ALTER TABLE `torneos` DROP COLUMN `bye_hasta_ronda`, DROP COLUMN `bye_primera_ronda`;
