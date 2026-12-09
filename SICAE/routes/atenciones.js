
const express = require('express');
const router = express.Router();
const db = require('../config/db');

// Verificar que el usuario sea especialista
function verificarEspecialista(req, res, next) {
    if (!req.session.user || req.session.user.rol !== 'especialista') {
        return res.redirect('/auth/login');
    }
    next();
}

// Obtener especialista de Enfermería
async function obtenerEnfermeria(req) {
    const [rows] = await db.promise().query(
        `SELECT id_especialista
         FROM especialistas
         WHERE id_usuario = ?
         AND especialidad = 'enfermeria'`,
        [req.session.user.id_usuario]
    );

    return rows[0] || null;
}

// Obtener especialista de Psicología
async function obtenerPsicologia(req) {
    const [rows] = await db.promise().query(
        `SELECT id_especialista
         FROM especialistas
         WHERE id_usuario = ?
         AND especialidad = 'psicologia'`,
        [req.session.user.id_usuario]
    );

    return rows[0] || null;
}

// ============================================
// ENFERMERÍA: MOSTRAR ATENCIONES
// ============================================

router.get('/atenciones', verificarEspecialista, async (req, res) => {
    try {
        const especialista = await obtenerEnfermeria(req);

        if (!especialista) {
            return res.status(403).send(
                'Esta sección es exclusiva para especialistas de Enfermería.'
            );
        }

        const [atenciones] = await db.promise().query(
            `SELECT
                a.id_atencion,
                a.fecha_atencion,
                a.tipo_atencion,
                a.observaciones,
                u.nombre,
                u.apellidos,
                u.numero_control
             FROM atenciones a
             INNER JOIN usuarios u
                ON a.id_usuario = u.id_usuario
             WHERE a.id_especialista = ?
             ORDER BY a.fecha_atencion DESC`,
            [especialista.id_especialista]
        );

        res.render('atenciones', {
            atenciones,
            mensaje: req.query.mensaje || '',
            error: req.query.error || ''
        });

    } catch (error) {
        console.error('Error al consultar atenciones:', error);
        res.status(500).send('Error al consultar las atenciones.');
    }
});

// ============================================
// ENFERMERÍA: REGISTRAR ATENCIÓN SIN CITA
// ============================================

router.post('/atenciones/crear', verificarEspecialista, async (req, res) => {
    try {
        const numeroControl = String(req.body.numero_control || '').trim();
        const observaciones = String(req.body.observaciones || '').trim();

        if (!numeroControl) {
            return res.redirect(
                '/atenciones?error=Ingresa el número de control.'
            );
        }

        if (observaciones.length > 1000) {
            return res.redirect(
                '/atenciones?error=Las observaciones son demasiado extensas.'
            );
        }

        const especialista = await obtenerEnfermeria(req);

        if (!especialista) {
            return res.status(403).send(
                'Esta sección es exclusiva para especialistas de Enfermería.'
            );
        }

        const [estudiantes] = await db.promise().query(
            `SELECT id_usuario
             FROM usuarios
             WHERE numero_control = ?
             AND rol = 'estudiante'
             AND activo = TRUE`,
            [numeroControl]
        );

        if (estudiantes.length === 0) {
            return res.redirect(
                '/atenciones?error=No se encontró un estudiante activo con ese número de control.'
            );
        }

        const [servicios] = await db.promise().query(
            `SELECT id_servicio
             FROM servicios
             WHERE nombre = 'Enfermería'
             AND activo = TRUE`
        );

        if (servicios.length === 0) {
            return res.redirect(
                '/atenciones?error=No se encontró el servicio activo de Enfermería.'
            );
        }

        await db.promise().query(
            `INSERT INTO atenciones
             (id_usuario, id_especialista, id_servicio,
              tipo_atencion, observaciones)
             VALUES (?, ?, ?, 'sin_cita', ?)`,
            [
                estudiantes[0].id_usuario,
                especialista.id_especialista,
                servicios[0].id_servicio,
                observaciones || null
            ]
        );

        res.redirect(
            '/atenciones?mensaje=Atención registrada correctamente.'
        );

    } catch (error) {
        console.error('Error al registrar atención de Enfermería:', error);
        res.redirect(
            '/atenciones?error=No se pudo registrar la atención.'
        );
    }
});

// ============================================
// PSICOLOGÍA: MOSTRAR CITAS PARA REGISTRAR
// ASISTENCIA
// ============================================

router.get(
    '/atenciones/psicologia',
    verificarEspecialista,
    async (req, res) => {
        try {
            const especialista = await obtenerPsicologia(req);

            if (!especialista) {
                return res.status(403).send(
                    'Esta sección es exclusiva para especialistas de Psicología.'
                );
            }

            const [citas] = await db.promise().query(
                `SELECT
                    c.id_cita,
                    c.fecha_hora,
                    c.estado,
                    u.nombre,
                    u.apellidos,
                    u.numero_control,
                    s.nombre AS servicio,
                    a.id_atencion
                 FROM citas c
                 INNER JOIN usuarios u
                    ON c.id_usuario = u.id_usuario
                 INNER JOIN servicios s
                    ON c.id_servicio = s.id_servicio
                 LEFT JOIN atenciones a
                    ON a.id_cita = c.id_cita
                 WHERE c.id_especialista = ?
                 AND s.nombre = 'Psicología'
                 AND c.estado IN ('aprobada', 'completada')
                 ORDER BY c.fecha_hora DESC`,
                [especialista.id_especialista]
            );

            res.render('atenciones-psicologia', {
                citas,
                mensaje: req.query.mensaje || '',
                error: req.query.error || ''
            });

        } catch (error) {
            console.error('Error al consultar citas de Psicología:', error);
            res.status(500).send(
                'Error al consultar las citas de Psicología.'
            );
        }
    }
);

// ============================================
// PSICOLOGÍA: REGISTRAR ASISTENCIA
// ============================================

router.post(
    '/atenciones/psicologia/registrar/:id',
    verificarEspecialista,
    async (req, res) => {
        let conexion;

        try {
            const idCita = Number(req.params.id);

            if (!Number.isInteger(idCita) || idCita <= 0) {
                return res.redirect(
                    '/atenciones/psicologia?error=La cita indicada no es válida.'
                );
            }

            const especialista = await obtenerPsicologia(req);

            if (!especialista) {
                return res.status(403).send(
                    'Esta sección es exclusiva para especialistas de Psicología.'
                );
            }

            conexion = await db.promise().getConnection();
            await conexion.beginTransaction();

            // Bloquear la cita para evitar registros simultáneos
            const [citas] = await conexion.query(
                `SELECT
                    id_cita,
                    id_usuario,
                    id_especialista,
                    id_servicio,
                    estado
                 FROM citas
                 WHERE id_cita = ?
                 AND id_especialista = ?
                 FOR UPDATE`,
                [idCita, especialista.id_especialista]
            );

            if (citas.length === 0) {
                await conexion.rollback();
                return res.redirect(
                    '/atenciones/psicologia?error=No se encontró esa cita.'
                );
            }

            const cita = citas[0];

            if (cita.estado !== 'aprobada') {
                await conexion.rollback();
                return res.redirect(
                    '/atenciones/psicologia?error=La cita no está aprobada o ya fue atendida.'
                );
            }

            // Comprobar que la cita pertenece al servicio de Psicología
            const [servicios] = await conexion.query(
                `SELECT id_servicio
                 FROM servicios
                 WHERE nombre = 'Psicología'
                 LIMIT 1`
            );

            if (
                servicios.length === 0 ||
                Number(cita.id_servicio) !== Number(servicios[0].id_servicio)
            ) {
                await conexion.rollback();
                return res.redirect(
                    '/atenciones/psicologia?error=La cita no pertenece al servicio de Psicología.'
                );
            }

            // Comprobar que no exista otra atención para esa cita
            const [atencionesExistentes] = await conexion.query(
                `SELECT id_atencion
                 FROM atenciones
                 WHERE id_cita = ?
                 LIMIT 1`,
                [idCita]
            );

            if (atencionesExistentes.length > 0) {
                await conexion.rollback();
                return res.redirect(
                    '/atenciones/psicologia?error=Esta cita ya tiene una atención registrada.'
                );
            }

            // Crear el registro de atención programada
            await conexion.query(
                `INSERT INTO atenciones
                 (id_usuario, id_especialista, id_cita,
                  id_servicio, tipo_atencion, observaciones)
                 VALUES (?, ?, ?, ?, 'programada', NULL)`,
                [
                    cita.id_usuario,
                    cita.id_especialista,
                    cita.id_cita,
                    cita.id_servicio
                ]
            );

            // Actualizar el estado de la cita
            await conexion.query(
                `UPDATE citas
                 SET estado = 'completada'
                 WHERE id_cita = ?
                 AND id_especialista = ?`,
                [idCita, especialista.id_especialista]
            );

            await conexion.commit();

            res.redirect(
                '/atenciones/psicologia?mensaje=Asistencia registrada correctamente.'
            );

        } catch (error) {
            if (conexion) {
                await conexion.rollback();
            }

            console.error('Error al registrar asistencia de Psicología:', error);

            res.redirect(
                '/atenciones/psicologia?error=No se pudo registrar la asistencia.'
            );

        } finally {
            if (conexion) {
                conexion.release();
            }
        }
    }
);

module.exports = router;
