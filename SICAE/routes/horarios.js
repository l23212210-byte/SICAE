
const express = require('express');
const router = express.Router();
const db = require('../config/db');

function verificarEstudiante(req, res, next) {
    if (!req.session.user || req.session.user.rol !== 'estudiante') {
        return res.redirect('/auth/login');
    }
    next();
}

function fechaTijuana() {
    const partes = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Tijuana',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(new Date());

    const valores = {};
    partes.forEach(p => valores[p.type] = p.value);
    return `${valores.year}-${valores.month}-${valores.day}`;
}

function verificarEspecialista(req, res, next) {
    if (!req.session.user || req.session.user.rol !== 'especialista') {
        return res.redirect('/auth/login');
    }
    next();
}

const diasValidos = [
    'lunes', 'martes', 'miercoles',
    'jueves', 'viernes', 'sabado'
];

function horaValida(hora) {
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(hora || '');
}

function validarHorario(dia, inicio, fin, duracion) {
    return diasValidos.includes(dia) &&
        horaValida(inicio) &&
        horaValida(fin) &&
        inicio < fin &&
        [15, 30, 45, 60].includes(Number(duracion));
}

async function obtenerEspecialista(idUsuario) {
    const [especialistas] = await db.promise().query(
        `SELECT id_especialista
         FROM especialistas
         WHERE id_usuario = ?`,
        [idUsuario]
    );

    return especialistas[0] || null;
}

async function tieneCitasEnHorario(conexion, idEspecialista, dia, inicio, fin) {
    const [citas] = await conexion.query(
        `SELECT c.id_cita
         FROM citas c
         WHERE c.id_especialista = ?
         AND c.estado IN ('pendiente', 'aprobada')
         AND DAYOFWEEK(c.fecha_hora) = FIELD(
             ?, 'domingo', 'lunes', 'martes',
             'miercoles', 'jueves', 'viernes', 'sabado'
         )
         AND TIME(c.fecha_hora) >= ?
         AND TIME(c.fecha_hora) < ?
         LIMIT 1`,
        [idEspecialista, dia, inicio, fin]
    );

    return citas.length > 0;
}

// Consultar las próximas fechas de atención de Enfermería como estudiante.
router.get('/disponibilidad/enfermeria', verificarEstudiante, async (req, res) => {
    try {
        const hoy = fechaTijuana();
        const fechaLimiteDate = new Date(`${hoy}T00:00:00Z`);
        fechaLimiteDate.setUTCDate(fechaLimiteDate.getUTCDate() + 90);
        const fechaLimite = fechaLimiteDate.toISOString().slice(0, 10);

        const [especialistas] = await db.promise().query(
            `SELECT e.id_especialista, u.nombre, u.apellidos,
                    h.dia_semana, h.hora_inicio, h.hora_fin
             FROM especialistas e
             INNER JOIN usuarios u ON e.id_usuario = u.id_usuario
             LEFT JOIN horarios h
                ON h.id_especialista = e.id_especialista
                AND h.activo = TRUE
             WHERE e.especialidad = 'enfermeria'
             AND u.activo = TRUE
             ORDER BY u.apellidos, u.nombre, h.hora_inicio`
        );

        const [excepciones] = await db.promise().query(
            `SELECT id_especialista, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha,
                    tipo, hora_inicio, hora_fin
             FROM excepciones_horario
             WHERE fecha >= ? AND fecha <= ?`,
            [hoy, fechaLimite]
        );

        const mapaExcepciones = new Map();
        for (const ex of excepciones) {
            const fechaEx = String(ex.fecha).slice(0, 10);
            mapaExcepciones.set(`${ex.id_especialista}_${fechaEx}`, ex);
        }

        const dias = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
        const especialistasMap = new Map();

        for (const fila of especialistas) {
            if (!especialistasMap.has(fila.id_especialista)) {
                especialistasMap.set(fila.id_especialista, {
                    id_especialista: fila.id_especialista,
                    nombre: fila.nombre,
                    apellidos: fila.apellidos,
                    horarios: []
                });
            }

            if (fila.dia_semana) {
                especialistasMap.get(fila.id_especialista).horarios.push({
                    dia_semana: fila.dia_semana,
                    hora_inicio: String(fila.hora_inicio).slice(0, 5),
                    hora_fin: String(fila.hora_fin).slice(0, 5)
                });
            }
        }

        const agenda = new Map();

        for (let desplazamiento = 0; desplazamiento <= 90; desplazamiento++) {
            const fechaDate = new Date(`${hoy}T00:00:00Z`);
            fechaDate.setUTCDate(fechaDate.getUTCDate() + desplazamiento);
            const fecha = fechaDate.toISOString().slice(0, 10);
            const dia = dias[fechaDate.getUTCDay()];

            for (const especialista of especialistasMap.values()) {
                const clave = `${especialista.id_especialista}_${fecha}`;
                const excepcion = mapaExcepciones.get(clave);
                let rangos = [];

                if (excepcion) {
                    if (excepcion.tipo === 'horario_especial') {
                        rangos = [{
                            hora_inicio: String(excepcion.hora_inicio).slice(0, 5),
                            hora_fin: String(excepcion.hora_fin).slice(0, 5)
                        }];
                    }
                    // Si es ausencia, no se agrega horario para esa fecha.
                } else {
                    rangos = especialista.horarios
                        .filter(h => h.dia_semana === dia)
                        .map(h => ({
                            hora_inicio: h.hora_inicio,
                            hora_fin: h.hora_fin
                        }));
                }

                if (rangos.length === 0) continue;

                if (!agenda.has(fecha)) agenda.set(fecha, []);
                for (const rango of rangos) {
                    agenda.get(fecha).push({
                        especialista: `${especialista.nombre} ${especialista.apellidos}`,
                        hora_inicio: rango.hora_inicio,
                        hora_fin: rango.hora_fin
                    });
                }
            }
        }

        const fechas = Array.from(agenda.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([fecha, atenciones]) => ({
                fecha,
                dia: dias[new Date(`${fecha}T00:00:00Z`).getUTCDay()],
                atenciones
            }));

        res.render('disponibilidad-enfermeria', { fechas });

    } catch (error) {
        console.error('Error al consultar disponibilidad de Enfermería:', error);
        res.status(500).send('No se pudo consultar la disponibilidad de Enfermería.');
    }
});

// Registrar o actualizar una excepción de horario para una fecha concreta.
router.post('/horarios/excepcion', verificarEspecialista, async (req, res) => {
    try {
        const especialista = await obtenerEspecialista(req.session.user.id_usuario);
        if (!especialista) {
            return res.status(403).send('No tienes un perfil de especialista registrado.');
        }

        const fecha = String(req.body.fecha || '');
        const tipo = String(req.body.tipo || '');
        const horaInicio = String(req.body.hora_inicio || '');
        const horaFin = String(req.body.hora_fin || '');
        const hoy = fechaTijuana();

        if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha < hoy ||
            !['ausencia', 'horario_especial'].includes(tipo)) {
            return res.redirect('/horarios?error=Revisa los datos del cambio por fecha.');
        }

        if (tipo === 'horario_especial' &&
            (!horaValida(horaInicio) || !horaValida(horaFin) || horaInicio >= horaFin)) {
            return res.redirect('/horarios?error=Indica un horario especial válido.');
        }

        await db.promise().query(
            `INSERT INTO excepciones_horario
             (id_especialista, fecha, tipo, hora_inicio, hora_fin)
             VALUES (?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
                tipo = VALUES(tipo),
                hora_inicio = VALUES(hora_inicio),
                hora_fin = VALUES(hora_fin)`,
            [
                especialista.id_especialista,
                fecha,
                tipo,
                tipo === 'horario_especial' ? horaInicio : null,
                tipo === 'horario_especial' ? horaFin : null
            ]
        );

        res.redirect('/horarios?mensaje=Cambio de disponibilidad guardado correctamente.');

    } catch (error) {
        console.error(error);
        res.redirect('/horarios?error=No se pudo guardar el cambio de disponibilidad.');
    }
});

// Eliminar una excepción y volver al horario semanal habitual.
router.post('/horarios/excepcion/eliminar/:id', verificarEspecialista, async (req, res) => {
    try {
        if (!/^\d+$/.test(req.params.id || '')) {
            return res.redirect('/horarios?error=Cambio no válido.');
        }

        const especialista = await obtenerEspecialista(req.session.user.id_usuario);
        if (!especialista) {
            return res.status(403).send('No tienes un perfil de especialista registrado.');
        }

        await db.promise().query(
            `DELETE FROM excepciones_horario
             WHERE id_excepcion = ? AND id_especialista = ?`,
            [req.params.id, especialista.id_especialista]
        );

        res.redirect('/horarios?mensaje=Se restableció el horario semanal para esa fecha.');

    } catch (error) {
        console.error(error);
        res.redirect('/horarios?error=No se pudo restablecer el horario.');
    }
});

// Consultar horarios
router.get('/horarios', verificarEspecialista, async (req, res) => {
    try {
        const especialista = await obtenerEspecialista(req.session.user.id_usuario);

        if (!especialista) {
            return res.status(403).send('No tienes un perfil de especialista registrado.');
        }

        const [horarios] = await db.promise().query(
            `SELECT *
             FROM horarios
             WHERE id_especialista = ?
             ORDER BY FIELD(dia_semana,
             'lunes','martes','miercoles','jueves','viernes','sabado'),
             hora_inicio`,
            [especialista.id_especialista]
        );

        const [excepciones] = await db.promise().query(
            `SELECT id_excepcion, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha,
                    tipo, hora_inicio, hora_fin
             FROM excepciones_horario
             WHERE id_especialista = ? AND fecha >= ?
             ORDER BY fecha`,
            [especialista.id_especialista, fechaTijuana()]
        );

        res.render('horarios', {
            horarios,
            excepciones,
            usuario: req.session.user,
            mensaje: req.query.mensaje || '',
            error: req.query.error || ''
        });

    } catch (error) {
        console.error(error);
        res.status(500).send('Error al consultar los horarios.');
    }
});

// Registrar horario
router.post('/horarios/crear', verificarEspecialista, async (req, res) => {
    let conexion;

    try {
        const { dia_semana, hora_inicio, hora_fin, duracion_minutos } = req.body;

        if (!validarHorario(dia_semana, hora_inicio, hora_fin, duracion_minutos)) {
            return res.redirect('/horarios?error=Revisa los datos del horario.');
        }

        const especialista = await obtenerEspecialista(req.session.user.id_usuario);

        if (!especialista) {
            return res.status(403).send('No tienes un perfil de especialista registrado.');
        }

        conexion = await db.promise().getConnection();
        await conexion.beginTransaction();

        await conexion.query(
            'SELECT id_especialista FROM especialistas WHERE id_especialista = ? FOR UPDATE',
            [especialista.id_especialista]
        );

        const [conflictos] = await conexion.query(
            `SELECT id_horario
             FROM horarios
             WHERE id_especialista = ?
             AND dia_semana = ?
             AND activo = TRUE
             AND NOT (hora_fin <= ? OR hora_inicio >= ?)
             FOR UPDATE`,
            [especialista.id_especialista, dia_semana, hora_inicio, hora_fin]
        );

        if (conflictos.length > 0) {
            await conexion.rollback();
            return res.redirect('/horarios?error=Ese horario se cruza con otro registrado.');
        }

        await conexion.query(
            `INSERT INTO horarios
             (id_especialista, dia_semana, hora_inicio, hora_fin, duracion_minutos)
             VALUES (?, ?, ?, ?, ?)`,
            [
                especialista.id_especialista,
                dia_semana,
                hora_inicio,
                hora_fin,
                Number(duracion_minutos)
            ]
        );

        await conexion.commit();
        res.redirect('/horarios?mensaje=Horario registrado correctamente.');

    } catch (error) {
        if (conexion) await conexion.rollback();
        console.error(error);
        res.redirect('/horarios?error=No se pudo registrar el horario.');
    } finally {
        if (conexion) conexion.release();
    }
});

// Modificar horario
router.post('/horarios/actualizar/:id', verificarEspecialista, async (req, res) => {
    let conexion;

    try {
        const { dia_semana, hora_inicio, hora_fin, duracion_minutos } = req.body;
        const idHorario = req.params.id;

        if (!/^\d+$/.test(idHorario || '') ||
            !validarHorario(dia_semana, hora_inicio, hora_fin, duracion_minutos)) {
            return res.redirect('/horarios?error=Revisa los datos del horario.');
        }

        const especialista = await obtenerEspecialista(req.session.user.id_usuario);

        if (!especialista) {
            return res.status(403).send('No tienes un perfil de especialista registrado.');
        }

        conexion = await db.promise().getConnection();
        await conexion.beginTransaction();

        await conexion.query(
            'SELECT id_especialista FROM especialistas WHERE id_especialista = ? FOR UPDATE',
            [especialista.id_especialista]
        );

        const [propio] = await conexion.query(
            `SELECT *
             FROM horarios
             WHERE id_horario = ?
             AND id_especialista = ?
             FOR UPDATE`,
            [idHorario, especialista.id_especialista]
        );

        if (propio.length === 0) {
            await conexion.rollback();
            return res.redirect('/horarios?error=Horario no encontrado.');
        }

        const [conflictos] = await conexion.query(
            `SELECT id_horario
             FROM horarios
             WHERE id_especialista = ?
             AND dia_semana = ?
             AND activo = TRUE
             AND id_horario <> ?
             AND NOT (hora_fin <= ? OR hora_inicio >= ?)
             FOR UPDATE`,
            [
                especialista.id_especialista,
                dia_semana,
                idHorario,
                hora_inicio,
                hora_fin
            ]
        );

        if (conflictos.length > 0) {
            await conexion.rollback();
            return res.redirect('/horarios?error=Ese horario se cruza con otro registrado.');
        }

        if (Number(propio[0].activo) === 1) {
            const hayCitas = await tieneCitasEnHorario(
                conexion,
                especialista.id_especialista,
                propio[0].dia_semana,
                propio[0].hora_inicio,
                propio[0].hora_fin
            );

            if (hayCitas) {
                await conexion.rollback();
                return res.redirect('/horarios?error=No puedes modificar un horario que tiene citas pendientes o aprobadas.');
            }
        }

        await conexion.query(
            `UPDATE horarios
             SET dia_semana = ?,
                 hora_inicio = ?,
                 hora_fin = ?,
                 duracion_minutos = ?
             WHERE id_horario = ?
             AND id_especialista = ?`,
            [
                dia_semana,
                hora_inicio,
                hora_fin,
                Number(duracion_minutos),
                idHorario,
                especialista.id_especialista
            ]
        );

        await conexion.commit();
        res.redirect('/horarios?mensaje=Horario actualizado correctamente.');

    } catch (error) {
        if (conexion) await conexion.rollback();
        console.error(error);
        res.redirect('/horarios?error=No se pudo actualizar el horario.');
    } finally {
        if (conexion) conexion.release();
    }
});

// Activar o desactivar horario
router.post('/horarios/estado/:id', verificarEspecialista, async (req, res) => {
    let conexion;

    try {
        if (!/^\d+$/.test(req.params.id || '')) {
            return res.redirect('/horarios?error=Horario no válido.');
        }

        const especialista = await obtenerEspecialista(req.session.user.id_usuario);

        if (!especialista) {
            return res.status(403).send('No tienes un perfil de especialista registrado.');
        }

        conexion = await db.promise().getConnection();
        await conexion.beginTransaction();

        await conexion.query(
            'SELECT id_especialista FROM especialistas WHERE id_especialista = ? FOR UPDATE',
            [especialista.id_especialista]
        );

        const [horarios] = await conexion.query(
            `SELECT *
             FROM horarios
             WHERE id_horario = ?
             AND id_especialista = ?
             FOR UPDATE`,
            [req.params.id, especialista.id_especialista]
        );

        if (horarios.length === 0) {
            await conexion.rollback();
            return res.redirect('/horarios?error=No se encontró ese horario.');
        }

        if (Number(horarios[0].activo) === 1) {
            const hayCitas = await tieneCitasEnHorario(
                conexion,
                especialista.id_especialista,
                horarios[0].dia_semana,
                horarios[0].hora_inicio,
                horarios[0].hora_fin
            );

            if (hayCitas) {
                await conexion.rollback();
                return res.redirect('/horarios?error=No puedes desactivar un horario que tiene citas pendientes o aprobadas.');
            }
        }

        await conexion.query(
            `UPDATE horarios
             SET activo = NOT activo
             WHERE id_horario = ?
             AND id_especialista = ?`,
            [req.params.id, especialista.id_especialista]
        );

        await conexion.commit();
        res.redirect('/horarios?mensaje=Estado del horario actualizado.');

    } catch (error) {
        if (conexion) await conexion.rollback();
        console.error(error);
        res.redirect('/horarios?error=No se pudo cambiar el estado.');
    } finally {
        if (conexion) conexion.release();
    }
});

module.exports = router;
