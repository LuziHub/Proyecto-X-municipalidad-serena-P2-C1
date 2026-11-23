-- ─────────────────────────────────────────────────────────────────────────────
-- Mejoras pedidas en la revisión con la Municipalidad:
--   · Directiva de cada organización comunitaria (presidente, secretario, etc.)
--   · RUT del solicitante en atenciones ciudadanas y en el registro de gestiones
-- Ejecutar DESPUÉS de 04_matriz_ampliacion.sql. Es idempotente: se puede repetir.
--     mysql -u root -p sgr_laserena_db < database/05_mejoras.sql
-- ─────────────────────────────────────────────────────────────────────────────
SET NAMES utf8mb4;

-- Agrega una columna solo si todavía no existe (MySQL no tiene ADD COLUMN IF NOT EXISTS).
DROP PROCEDURE IF EXISTS sgr_agregar_columna;
DELIMITER $$
CREATE PROCEDURE sgr_agregar_columna(IN tabla VARCHAR(64), IN columna VARCHAR(64), IN definicion TEXT)
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tabla AND COLUMN_NAME = columna) THEN
    SET @sgr_sql = CONCAT('ALTER TABLE `', tabla, '` ADD COLUMN `', columna, '` ', definicion);
    PREPARE sgr_st FROM @sgr_sql; EXECUTE sgr_st; DEALLOCATE PREPARE sgr_st;
  END IF;
END$$
DELIMITER ;

-- ── RUT del vecino ───────────────────────────────────────────────────────────
-- Se guarda normalizado, sin puntos y con guion (12345678-5). Evita que la misma
-- consulta se registre muchas veces sin forma de identificar a quién corresponde.
CALL sgr_agregar_columna('atenciones_ciudadanas', 'rut_solicitante', "varchar(12) COLLATE utf8mb4_unicode_ci DEFAULT NULL");
CALL sgr_agregar_columna('gestiones', 'contacto_rut', "varchar(12) COLLATE utf8mb4_unicode_ci DEFAULT NULL");

-- ── Directiva de las organizaciones comunitarias ─────────────────────────────
-- Una fila por integrante. El cargo es libre pero la interfaz propone los
-- habituales: Presidente, Vicepresidente, Secretario, Tesorero, Director.
CREATE TABLE IF NOT EXISTS `organizacion_directiva` (
  `id_directiva` int NOT NULL AUTO_INCREMENT,
  `id_organizacion` int NOT NULL,
  `cargo` varchar(60) COLLATE utf8mb4_unicode_ci NOT NULL,
  `nombre` varchar(150) COLLATE utf8mb4_unicode_ci NOT NULL,
  `rut` varchar(12) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `telefono` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `correo` varchar(150) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `fecha_inicio` date DEFAULT NULL,
  `fecha_termino` date DEFAULT NULL,
  `estado` enum('Activo','Inactivo') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'Activo',
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id_directiva`),
  KEY `idx_directiva_organizacion` (`id_organizacion`),
  KEY `idx_directiva_cargo` (`cargo`),
  CONSTRAINT `fk_directiva_organizacion` FOREIGN KEY (`id_organizacion`)
    REFERENCES `organizaciones` (`id_organizacion`) ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Índices de apoyo para buscar por RUT (sin unicidad: un vecino puede consultar varias veces).
DROP PROCEDURE IF EXISTS sgr_agregar_indice;
DELIMITER $$
CREATE PROCEDURE sgr_agregar_indice(IN tabla VARCHAR(64), IN indice VARCHAR(64), IN columnas TEXT)
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS
                  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tabla AND INDEX_NAME = indice) THEN
    SET @sgr_sql = CONCAT('ALTER TABLE `', tabla, '` ADD INDEX `', indice, '` (', columnas, ')');
    PREPARE sgr_st FROM @sgr_sql; EXECUTE sgr_st; DEALLOCATE PREPARE sgr_st;
  END IF;
END$$
DELIMITER ;

CALL sgr_agregar_indice('atenciones_ciudadanas', 'idx_atencion_rut', '`rut_solicitante`');
CALL sgr_agregar_indice('gestiones', 'idx_gestion_rut', '`contacto_rut`');

DROP PROCEDURE IF EXISTS sgr_agregar_columna;
DROP PROCEDURE IF EXISTS sgr_agregar_indice;
