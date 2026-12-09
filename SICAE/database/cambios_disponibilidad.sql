-- SICAE: cambios para excepciones de disponibilidad por fecha
-- Ejecutar una sola vez en MySQL, seleccionando primero la base de datos sicae.

CREATE TABLE IF NOT EXISTS excepciones_horario (
    id_excepcion INT NOT NULL AUTO_INCREMENT,
    id_especialista INT NOT NULL,
    fecha DATE NOT NULL,
    tipo ENUM('ausencia', 'horario_especial') NOT NULL,
    hora_inicio TIME NULL,
    hora_fin TIME NULL,
    PRIMARY KEY (id_excepcion),
    UNIQUE KEY uq_especialista_fecha (id_especialista, fecha),
    CONSTRAINT fk_excepciones_horario_especialista
        FOREIGN KEY (id_especialista)
        REFERENCES especialistas (id_especialista)
        ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
