
const express = require('express');
const router = express.Router();
const db = require('../config/db');

function verificarEstudiante(req, res, next) {
    if (!req.session.user || req.session.user.rol !== 'estudiante') {
        return res.redirect('/auth/login');
    }
    next();
}

function verificarEspecialista(req, res, next) {
    if (!req.session.user || req.session.user.rol !== 'especialista') {
        return res.redirect('/auth/login');
    }
    next();
}

const dias = [
    'domingo', 'lunes', 'martes', 'miercoles',
    'jueves', 'viernes', 'sabado'
];

function fechaHoraLocal() {
    const partes = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Tijuana',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23'
    }).formatToParts(new Date());

    const valores = {};
    partes.forEach(p => valores[p.type] = p.value);

    return `${valores.year}-${valores.month}-${valores.day} ${valores.hour}:${valores.minute}:${valores.second}`;
}

function fechaLocal() {
    return fechaHoraLocal().slice(0, 10);
}

function horaLocal() {
    return fechaHoraLocal().slice(11, 16);
}

function fechaValida(fecha) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha || '')) return false;

    const [anio, mes, dia] = fecha.split('-').map(Number);
    const fechaUTC = new Date(Date.UTC(anio, mes - 1, dia));

    return fechaUTC.getUTCFullYear() === anio &&
        fechaUTC.getUTCMonth() === mes - 1 &&
        fechaUTC.getUTCDate() === dia;
}

function obtenerDia(fecha) {
    return dias[new Date(`${fecha}T00:00:00Z`).getUTCDay()];
}

async function obtenerEspecialistaPsicologia(idUsuario, conexion = db.promise()) {
    const [especialistas] = await conexion.query(
        `SELECT e.id_especialista
         FROM especialistas e
         INNER JOIN usuarios u ON e.id_usuario = u.id_usuario
         WHERE e.id_usuario = ?
         AND e.especialidad = 'psicologia'
         AND u.activo = TRUE`,
        [idUsuario]
    );

    return especialistas[0] || null;
}

// Consultar horarios disponibles y citas del estudiante
router.get('/citas/psicologia', verificarEstudiante, async (req, res) => {
    try {
        const hoy = fechaLocal();
        const fecha = req.query.fecha || hoy;

        if (!fechaValida(fecha) || fecha < hoy) {
            return res.redirect('/citas/psicologia?fecha=' + hoy);
        }

        // Calcular las fechas que todavía tienen al menos un horario libre.
        const [horariosCalendario] = await db.promise().query(
            `SELECT h.id_especialista, h.dia_semana,
                    h.hora_inicio, h.hora_fin, h.duracion_minutos
             FROM horarios h
             INNER JOIN especialistas e
                ON h.id_especialista = e.id_especialista
             INNER JOIN usuarios u
                ON e.id_usuario = u.id_usuario
             WHERE e.especialidad = 'psicologia'
             AND u.activo = TRUE
             AND h.activo = TRUE`
        );

        const fechaLimiteDate = new Date(`${hoy}T00:00:00Z`);
        fechaLimiteDate.setUTCDate(fechaLimiteDate.getUTCDate() + 181);
        const fechaLimite = fechaLimiteDate.toISOString().slice(0, 10);

        const [citasCalendario] = await db.promise().query(
            `SELECT id_especialista,
                    DATE_FORMAT(fecha_hora, '%Y-%m-%d') AS fecha,
                    DATE_FORMAT(fecha_hora, '%H:%i') AS hora
             FROM citas
             WHERE fecha_hora >= ?
             AND fecha_hora < ?
             AND estado IN ('pendiente', 'aprobada')`,
            [`${hoy} 00:00:00`, `${fechaLimite} 00:00:00`]
        );

        const citasOcupadas = new Set(
            citasCalendario.map(c =>
                `${c.id_especialista}_${c.fecha}_${c.hora}`
            )
        );

        const fechasDisponibles = [];

        for (let desplazamiento = 0; desplazamiento <= 180; desplazamiento++) {
            const fechaDate = new Date(`${hoy}T00:00:00Z`);
            fechaDate.setUTCDate(fechaDate.getUTCDate() + desplazamiento);

            const fechaCalendario = fechaDate.toISOString().slice(0, 10);
            const diaCalendario = obtenerDia(fechaCalendario);

            let tieneHorarioLibre = false;

            for (const horario of horariosCalendario) {
                if (horario.dia_semana !== diaCalendario) continue;

                const [inicioH, inicioM] = String(horario.hora_inicio)
                    .slice(0, 5).split(':').map(Number);

                const [finH, finM] = String(horario.hora_fin)
                    .slice(0, 5).split(':').map(Number);

                const inicio = inicioH * 60 + inicioM;
                const fin = finH * 60 + finM;
                const duracion = Number(horario.duracion_minutos);

                if (!duracion || duracion <= 0) continue;

                for (let minuto = inicio; minuto + duracion <= fin; minuto += duracion) {
                    const hora = `${String(Math.floor(minuto / 60)).padStart(2, '0')}:${String(minuto % 60).padStart(2, '0')}`;

                    if (fechaCalendario === hoy && hora <= horaLocal()) continue;

                    const clave = `${horario.id_especialista}_${fechaCalendario}_${hora}`;

                    if (!citasOcupadas.has(clave)) {
                        tieneHorarioLibre = true;
                        break;
                    }
                }

                if (tieneHorarioLibre) break;
            }

            if (tieneHorarioLibre) {
                fechasDisponibles.push(fechaCalendario);
            }
        }

        const dia = obtenerDia(fecha);

        const [servicios] = await db.promise().query(
            `SELECT id_servicio
             FROM servicios
             WHERE nombre = 'Psicología'
             AND activo = TRUE`
        );

        if (servicios.length === 0) {
            return res.status(404).send('El servicio de Psicología no está registrado.');
        }

        const [especialistas] = await db.promise().query(
            `SELECT e.id_especialista, u.nombre, u.apellidos
             FROM especialistas e
             INNER JOIN usuarios u ON e.id_usuario = u.id_usuario
             WHERE e.especialidad = 'psicologia'
             AND u.activo = TRUE`
        );

        const disponibilidad = [];

        for (const especialista of especialistas) {
            const [horarios] = await db.promise().query(
                `SELECT hora_inicio, hora_fin, duracion_minutos
                 FROM horarios
                 WHERE id_especialista = ?
                 AND dia_semana = ?
                 AND activo = TRUE`,
                [especialista.id_especialista, dia]
            );

            const [ocupadas] = await db.promise().query(
                `SELECT DATE_FORMAT(fecha_hora, '%H:%i') AS hora
                 FROM citas
                 WHERE id_especialista = ?
                 AND DATE(fecha_hora) = ?
                 AND estado IN ('pendiente', 'aprobada')`,
                [especialista.id_especialista, fecha]
            );

            const horasOcupadas = ocupadas.map(c => c.hora);

            for (const horario of horarios) {
                const [inicioH, inicioM] = String(horario.hora_inicio)
                    .slice(0, 5).split(':').map(Number);

                const [finH, finM] = String(horario.hora_fin)
                    .slice(0, 5).split(':').map(Number);

                const inicio = inicioH * 60 + inicioM;
                const fin = finH * 60 + finM;
                const duracion = Number(horario.duracion_minutos);

                for (let minuto = inicio; minuto + duracion <= fin; minuto += duracion) {
                    const hora = `${String(Math.floor(minuto / 60)).padStart(2, '0')}:${String(minuto % 60).padStart(2, '0')}`;

                    if (fecha === hoy && hora <= horaLocal()) continue;
                    if (horasOcupadas.includes(hora)) continue;

                    disponibilidad.push({
                        id_especialista: especialista.id_especialista,
                        especialista: `${especialista.nombre} ${especialista.apellidos}`,
                        hora
                    });
                }
            }
        }

        const [misCitas] = await db.promise().query(
            `SELECT c.id_cita, c.fecha_hora, c.estado,
                    u.nombre AS especialista, u.apellidos
             FROM citas c
             INNER JOIN especialistas e ON c.id_especialista = e.id_especialista
             INNER JOIN usuarios u ON e.id_usuario = u.id_usuario
             WHERE c.id_usuario = ?
             ORDER BY c.fecha_hora DESC`,
            [req.session.user.id_usuario]
        );

        res.render('citas-psicologia', {
            fecha,
            disponibilidad,
            misCitas,
            fechasDisponibles,
            mensaje: req.query.mensaje || '',
            error: req.query.error || ''
        });

    } catch (error) {
        console.error(error);
        res.status(500).send('Error al consultar la disponibilidad.');
    }
});

// Solicitar una cita
router.post('/citas/solicitar', verificarEstudiante, async (req, res) => {
    let conexion;

    try {
        const { fecha, hora, id_especialista } = req.body;

        if (
            !fechaValida(fecha) ||
            !/^([01]\d|2[0-3]):[0-5]\d$/.test(hora || '') ||
            !/^\d+$/.test(id_especialista || '')
        ) {
            return res.redirect('/citas/psicologia?error=Los datos de la cita no son válidos.');
        }

        const ahora = fechaHoraLocal();
        const hoy = ahora.slice(0, 10);
        const horaActual = ahora.slice(11, 16);

        if (fecha < hoy || (fecha === hoy && hora <= horaActual)) {
            return res.redirect('/citas/psicologia?error=Selecciona una fecha y hora futura.');
        }

        const dia = obtenerDia(fecha);
        const fechaHora = `${fecha} ${hora}:00`;

        conexion = await db.promise().getConnection();
        await conexion.beginTransaction();

        // Serializa las solicitudes y los cambios de horarios del especialista.
        const [especialistas] = await conexion.query(
            `SELECT e.id_especialista
             FROM especialistas e
             INNER JOIN usuarios u ON e.id_usuario = u.id_usuario
             WHERE e.id_especialista = ?
             AND e.especialidad = 'psicologia'
             AND u.activo = TRUE
             FOR UPDATE`,
            [id_especialista]
        );

        if (especialistas.length === 0) {
            await conexion.rollback();
            return res.redirect('/citas/psicologia?error=Especialista no válido.');
        }

        const [horarios] = await conexion.query(
            `SELECT hora_inicio, hora_fin, duracion_minutos
             FROM horarios
             WHERE id_especialista = ?
             AND dia_semana = ?
             AND activo = TRUE
             FOR UPDATE`,
            [id_especialista, dia]
        );

        const minutosSolicitados =
            Number(hora.slice(0, 2)) * 60 +
            Number(hora.slice(3, 5));

        const horarioValido = horarios.some(h => {
            const [ih, im] = String(h.hora_inicio).slice(0, 5).split(':').map(Number);
            const [fh, fm] = String(h.hora_fin).slice(0, 5).split(':').map(Number);

            const inicio = ih * 60 + im;
            const fin = fh * 60 + fm;
            const duracion = Number(h.duracion_minutos);

            return minutosSolicitados >= inicio &&
                minutosSolicitados + duracion <= fin &&
                (minutosSolicitados - inicio) % duracion === 0;
        });

        if (!horarioValido) {
            await conexion.rollback();
            return res.redirect('/citas/psicologia?error=Ese horario no está disponible.');
        }

        const [servicios] = await conexion.query(
            `SELECT id_servicio
             FROM servicios
             WHERE nombre = 'Psicología'
             AND activo = TRUE`
        );

        if (servicios.length === 0) {
            await conexion.rollback();
            return res.redirect('/citas/psicologia?error=El servicio de Psicología no está disponible.');
        }

        // Evita que el estudiante tenga dos citas al mismo tiempo.
        const [citasEstudiante] = await conexion.query(
            `SELECT id_cita
             FROM citas
             WHERE id_usuario = ?
             AND fecha_hora = ?
             AND estado IN ('pendiente', 'aprobada')
             FOR UPDATE`,
            [req.session.user.id_usuario, fechaHora]
        );

        if (citasEstudiante.length > 0) {
            await conexion.rollback();
            return res.redirect('/citas/psicologia?error=Ya tienes una cita solicitada para esa fecha y hora.');
        }

        // Comprueba que el especialista siga teniendo libre el horario.
        const [ocupadas] = await conexion.query(
            `SELECT id_cita
             FROM citas
             WHERE id_especialista = ?
             AND fecha_hora = ?
             AND estado IN ('pendiente', 'aprobada')
             FOR UPDATE`,
            [id_especialista, fechaHora]
        );

        if (ocupadas.length > 0) {
            await conexion.rollback();
            return res.redirect('/citas/psicologia?error=Ese horario acaba de ser ocupado.');
        }

        await conexion.query(
            `INSERT INTO citas
             (id_usuario, id_especialista, id_servicio, fecha_hora, estado)
             VALUES (?, ?, ?, ?, 'pendiente')`,
            [
                req.session.user.id_usuario,
                id_especialista,
                servicios[0].id_servicio,
                fechaHora
            ]
        );

        await conexion.commit();

        res.redirect('/citas/psicologia?fecha=' + fecha + '&mensaje=Solicitud enviada correctamente.');

    } catch (error) {
        if (conexion) await conexion.rollback();
        console.error(error);
        res.redirect('/citas/psicologia?error=No se pudo enviar la solicitud.');
    } finally {
        if (conexion) conexion.release();
    }
});

// Cancelar una cita: mínimo 12 horas de anticipación
router.post('/citas/cancelar/:id', verificarEstudiante, async (req, res) => {
    try {
        if (!/^\d+$/.test(req.params.id || '')) {
            return res.redirect('/citas/psicologia?error=Cita no válida.');
        }

        const ahora = fechaHoraLocal();

        const [resultado] = await db.promise().query(
            `UPDATE citas
             SET estado = 'cancelada',
                 fecha_cancelacion = ?
             WHERE id_cita = ?
             AND id_usuario = ?
             AND estado IN ('pendiente', 'aprobada')
             AND fecha_hora >= DATE_ADD(?, INTERVAL 12 HOUR)`,
            [
                ahora,
                req.params.id,
                req.session.user.id_usuario,
                ahora
            ]
        );

        if (resultado.affectedRows === 0) {
            return res.redirect('/citas/psicologia?error=No puedes cancelar esta cita. Deben faltar al menos 12 horas.');
        }

        res.redirect('/citas/psicologia?mensaje=Cita cancelada correctamente.');

    } catch (error) {
        console.error(error);
        res.redirect('/citas/psicologia?error=No se pudo cancelar la cita.');
    }
});

// Consultar solicitudes del especialista
router.get('/solicitudes-citas', verificarEspecialista, async (req, res) => {
    try {
        const especialista = await obtenerEspecialistaPsicologia(
            req.session.user.id_usuario
        );

        if (!especialista) {
            return res.status(403).send('No tienes un perfil de Psicología activo.');
        }

        const [citas] = await db.promise().query(
            `SELECT c.id_cita, c.fecha_hora, c.estado,
                    u.nombre, u.apellidos, u.numero_control,
                    s.nombre AS servicio
             FROM citas c
             INNER JOIN usuarios u ON c.id_usuario = u.id_usuario
             INNER JOIN servicios s ON c.id_servicio = s.id_servicio
             WHERE c.id_especialista = ?
             ORDER BY c.fecha_hora DESC`,
            [especialista.id_especialista]
        );

        res.render('solicitudes-citas', {
            citas,
            mensaje: req.query.mensaje || '',
            error: req.query.error || ''
        });

    } catch (error) {
        console.error(error);
        res.status(500).send('Error al consultar las solicitudes.');
    }
});

// Aprobar o rechazar una cita
router.post('/citas/estado/:id', verificarEspecialista, async (req, res) => {
    try {
        if (!/^\d+$/.test(req.params.id || '')) {
            return res.redirect('/solicitudes-citas?error=Cita no válida.');
        }

        const estado = req.body.estado;

        if (!['aprobada', 'rechazada'].includes(estado)) {
            return res.redirect('/solicitudes-citas?error=Estado no válido.');
        }

        const especialista = await obtenerEspecialistaPsicologia(
            req.session.user.id_usuario
        );

        if (!especialista) {
            return res.status(403).send('No tienes un perfil de Psicología activo.');
        }

        const [resultado] = await db.promise().query(
            `UPDATE citas
             SET estado = ?
             WHERE id_cita = ?
             AND id_especialista = ?
             AND estado = 'pendiente'`,
            [
                estado,
                req.params.id,
                especialista.id_especialista
            ]
        );

        if (resultado.affectedRows === 0) {
            return res.redirect('/solicitudes-citas?error=La solicitud ya fue atendida o no existe.');
        }

        res.redirect('/solicitudes-citas?mensaje=Solicitud actualizada correctamente.');

    } catch (error) {
        console.error(error);
        res.redirect('/solicitudes-citas?error=No se pudo actualizar la solicitud.');
    }
});

module.exports = router;
