
const express = require('express');
const router = express.Router();
const db = require('../config/db');

function verificarSesion(req, res, next) {
    if (!req.session.user) {
        return res.redirect('/auth/login');
    }
    next();
}

// ============================================
// ESTUDIANTE: CONSULTAR ATENCIONES Y JUSTIFICANTES
// ============================================

router.get('/mis-justificantes', verificarSesion, async (req, res) => {
    if (req.session.user.rol !== 'estudiante') {
        return res.redirect('/auth/login');
    }

    try {
        const [atenciones] = await db.promise().query(
            `SELECT
                a.id_atencion,
                a.fecha_atencion,
                a.tipo_atencion,
                a.observaciones,
                s.nombre AS servicio,
                j.id_justificante,
                j.estado,
                j.fecha_solicitud,
                j.fecha_respuesta
             FROM atenciones a
             INNER JOIN servicios s
                ON a.id_servicio = s.id_servicio
             LEFT JOIN justificantes j
                ON a.id_atencion = j.id_atencion
             WHERE a.id_usuario = ?
             ORDER BY a.fecha_atencion DESC`,
            [req.session.user.id_usuario]
        );

        res.render('mis-justificantes', {
            atenciones,
            mensaje: req.query.mensaje || '',
            error: req.query.error || ''
        });

    } catch (error) {
        console.error('Error al consultar atenciones:', error);
        res.status(500).send(
            'Error al consultar tus atenciones y justificantes.'
        );
    }
});

// ============================================
// ESTUDIANTE: SOLICITAR JUSTIFICANTE
// ============================================

router.post('/justificantes/solicitar', verificarSesion, async (req, res) => {
    if (req.session.user.rol !== 'estudiante') {
        return res.redirect('/auth/login');
    }

    let conexion;

    try {
        const idAtencion = String(req.body.id_atencion || '');

        if (!/^\d+$/.test(idAtencion) || Number(idAtencion) <= 0) {
            return res.redirect(
                '/mis-justificantes?error=La atención indicada no es válida.'
            );
        }

        conexion = await db.promise().getConnection();
        await conexion.beginTransaction();

        // Bloquear la atención para evitar solicitudes simultáneas
        const [atenciones] = await conexion.query(
            `SELECT
                id_atencion,
                tipo_atencion,
                id_cita
             FROM atenciones
             WHERE id_atencion = ?
             AND id_usuario = ?
             FOR UPDATE`,
            [idAtencion, req.session.user.id_usuario]
        );

        if (atenciones.length === 0) {
            await conexion.rollback();

            return res.redirect(
                '/mis-justificantes?error=No se encontró esa atención.'
            );
        }

        const atencion = atenciones[0];

        // Validar las atenciones programadas
        if (atencion.tipo_atencion === 'programada') {
            if (!atencion.id_cita) {
                await conexion.rollback();

                return res.redirect(
                    '/mis-justificantes?error=La atención no tiene una cita asociada.'
                );
            }

            const [citas] = await conexion.query(
                `SELECT estado
                 FROM citas
                 WHERE id_cita = ?
                 AND id_usuario = ?
                 LIMIT 1`,
                [atencion.id_cita, req.session.user.id_usuario]
            );

            if (
                citas.length === 0 ||
                citas[0].estado !== 'completada'
            ) {
                await conexion.rollback();

                return res.redirect(
                    '/mis-justificantes?error=La cita todavía no está completada.'
                );
            }
        } else if (atencion.tipo_atencion !== 'sin_cita') {
            await conexion.rollback();

            return res.redirect(
                '/mis-justificantes?error=El tipo de atención no permite solicitar un justificante.'
            );
        }

        // Comprobar que no exista una solicitud anterior
        const [existentes] = await conexion.query(
            `SELECT id_justificante
             FROM justificantes
             WHERE id_atencion = ?
             LIMIT 1`,
            [idAtencion]
        );

        if (existentes.length > 0) {
            await conexion.rollback();

            return res.redirect(
                '/mis-justificantes?error=Ya existe una solicitud para esta atención.'
            );
        }

        await conexion.query(
            `INSERT INTO justificantes
             (id_atencion, estado)
             VALUES (?, 'pendiente')`,
            [idAtencion]
        );

        await conexion.commit();

        res.redirect(
            '/mis-justificantes?mensaje=Solicitud enviada correctamente.'
        );

    } catch (error) {
        if (conexion) {
            await conexion.rollback();
        }

        console.error('Error al solicitar justificante:', error);

        if (error.code === 'ER_DUP_ENTRY') {
            return res.redirect(
                '/mis-justificantes?error=Ya existe una solicitud para esta atención.'
            );
        }

        res.redirect(
            '/mis-justificantes?error=No se pudo enviar la solicitud.'
        );

    } finally {
        if (conexion) {
            conexion.release();
        }
    }
});

// ============================================
// ESPECIALISTA: CONSULTAR SUS JUSTIFICANTES
// ============================================

router.get('/justificantes', verificarSesion, async (req, res) => {
    if (req.session.user.rol !== 'especialista') {
        return res.redirect('/auth/login');
    }

    try {
        const [especialistas] = await db.promise().query(
            `SELECT id_especialista
             FROM especialistas
             WHERE id_usuario = ?`,
            [req.session.user.id_usuario]
        );

        if (especialistas.length === 0) {
            return res.status(403).send(
                'No tienes un perfil de especialista registrado.'
            );
        }

        const [justificantes] = await db.promise().query(
            `SELECT
                j.id_justificante,
                j.estado,
                j.fecha_solicitud,
                j.fecha_respuesta,
                a.fecha_atencion,
                a.tipo_atencion,
                u.nombre,
                u.apellidos,
                u.numero_control,
                s.nombre AS servicio
             FROM justificantes j
             INNER JOIN atenciones a
                ON j.id_atencion = a.id_atencion
             INNER JOIN usuarios u
                ON a.id_usuario = u.id_usuario
             INNER JOIN servicios s
                ON a.id_servicio = s.id_servicio
             WHERE a.id_especialista = ?
             ORDER BY j.fecha_solicitud DESC`,
            [especialistas[0].id_especialista]
        );

        res.render('justificantes', {
            justificantes,
            mensaje: req.query.mensaje || '',
            error: req.query.error || ''
        });

    } catch (error) {
        console.error('Error al consultar justificantes:', error);
        res.status(500).send(
            'Error al consultar las solicitudes.'
        );
    }
});

// ============================================
// ESPECIALISTA: AUTORIZAR O RECHAZAR
// ============================================

router.post(
    '/justificantes/estado/:id',
    verificarSesion,
    async (req, res) => {
        if (req.session.user.rol !== 'especialista') {
            return res.redirect('/auth/login');
        }

        let conexion;

        try {
            const estado = req.body.estado;
            const id = String(req.params.id || '');

            if (
                !/^\d+$/.test(id) ||
                Number(id) <= 0 ||
                !['autorizado', 'rechazado'].includes(estado)
            ) {
                return res.redirect(
                    '/justificantes?error=Los datos no son válidos.'
                );
            }

            const [especialistas] = await db.promise().query(
                `SELECT id_especialista
                 FROM especialistas
                 WHERE id_usuario = ?`,
                [req.session.user.id_usuario]
            );

            if (especialistas.length === 0) {
                return res.status(403).send(
                    'No tienes un perfil de especialista registrado.'
                );
            }

            conexion = await db.promise().getConnection();
            await conexion.beginTransaction();

            // Bloquear la solicitud y comprobar que pertenezca
            // a una atención del especialista actual
            const [solicitudes] = await conexion.query(
                `SELECT j.id_justificante, j.estado
                 FROM justificantes j
                 INNER JOIN atenciones a
                    ON j.id_atencion = a.id_atencion
                 WHERE j.id_justificante = ?
                 AND a.id_especialista = ?
                 FOR UPDATE`,
                [id, especialistas[0].id_especialista]
            );

            if (solicitudes.length === 0) {
                await conexion.rollback();

                return res.redirect(
                    '/justificantes?error=La solicitud no existe o no te pertenece.'
                );
            }

            if (solicitudes[0].estado !== 'pendiente') {
                await conexion.rollback();

                return res.redirect(
                    '/justificantes?error=Esta solicitud ya fue atendida.'
                );
            }

            await conexion.query(
                `UPDATE justificantes
                 SET estado = ?,
                     fecha_respuesta = NOW()
                 WHERE id_justificante = ?
                 AND estado = 'pendiente'`,
                [estado, id]
            );

            await conexion.commit();

            res.redirect(
                '/justificantes?mensaje=Respuesta registrada correctamente.'
            );

        } catch (error) {
            if (conexion) {
                await conexion.rollback();
            }

            console.error('Error al actualizar justificante:', error);

            res.redirect(
                '/justificantes?error=No se pudo actualizar la solicitud.'
            );

        } finally {
            if (conexion) {
                conexion.release();
            }
        }
    }
);


// ============================================
// ESTUDIANTE Y ESPECIALISTA: VER JUSTIFICANTE
// ============================================

router.get('/justificantes/descargar/:id', verificarSesion, async (req, res) => {
    let conexion;

    try {
        const id = String(req.params.id || '');

        if (!/^\d+$/.test(id) || Number(id) <= 0) {
            return res.status(400).send('El identificador no es válido.');
        }

        const rol = req.session.user.rol;
        const idUsuario = req.session.user.id_usuario;

        conexion = await db.promise().getConnection();

        let condiciones = '';
        let parametros = [id];

        if (rol === 'estudiante') {
            condiciones = 'AND a.id_usuario = ?';
            parametros.push(idUsuario);

        } else if (rol === 'especialista') {
            const [especialistas] = await conexion.query(
                `SELECT id_especialista
                 FROM especialistas
                 WHERE id_usuario = ?`,
                [idUsuario]
            );

            if (especialistas.length === 0) {
                return res.status(403).send('Perfil de especialista no encontrado.');
            }

            condiciones = 'AND a.id_especialista = ?';
            parametros.push(especialistas[0].id_especialista);

        } else {
            return res.status(403).send('No tienes permiso para consultar este documento.');
        }

        const [resultados] = await conexion.query(
            `SELECT
                j.id_justificante,
                j.estado,
                j.fecha_solicitud,
                j.fecha_respuesta,
                a.fecha_atencion,
                a.tipo_atencion,
                a.observaciones,
                u.nombre,
                u.apellidos,
                u.numero_control,
                s.nombre AS servicio
             FROM justificantes j
             INNER JOIN atenciones a
                ON j.id_atencion = a.id_atencion
             INNER JOIN usuarios u
                ON a.id_usuario = u.id_usuario
             INNER JOIN servicios s
                ON a.id_servicio = s.id_servicio
             WHERE j.id_justificante = ?
             AND j.estado = 'autorizado'
             ${condiciones}
             LIMIT 1`,
            parametros
        );

        if (resultados.length === 0) {
            return res.status(404).send(
                'No se encontró un justificante autorizado disponible.'
            );
        }

        res.render('justificante-documento', {
            justificante: resultados[0]
        });

    } catch (error) {
        console.error('Error al generar justificante:', error);
        res.status(500).send('No se pudo generar el documento.');

    } finally {
        if (conexion) {
            conexion.release();
        }
    }
});


module.exports = router;
