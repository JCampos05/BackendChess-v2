-- Estado "anunciado": torneo confirmado (solo nombre y fecha) que se muestra en la landing antes de publicarse.
ALTER TABLE `torneos` MODIFY `estado` ENUM('borrador', 'publicado', 'en_curso', 'finalizado', 'cancelado', 'anunciado') NOT NULL DEFAULT 'borrador';
