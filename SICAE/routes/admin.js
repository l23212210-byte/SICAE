
const express = require('express');
const router = express.Router();
const db = require('../config/db');
const bcrypt = require('bcrypt');

function verificarAdmin(req, res, next) {
    if (!req.session.user || req.session.user.rol !== 'admin') {
        return res.redirect('/auth/login');
    }
    next();
}

// =====================================
// GESTIÓN DE USUARIOS
// =====================================

router.get('/usuarios', verificarAdmin, async (req, res) => {
    try {
        const busqueda = (req.query.buscar || '').trim();

        const [usuarios] = await db.promise().query(
            `SELECT id_usuario, nombre, apellidos, correo,
                    rol, numero_control, activo
             FROM usuarios
             WHERE rol IN ('estudiante', 'especialista')
             AND (
                nombre LIKE ? OR apellidos LIKE ?
                OR correo LIKE ? OR numero_control LIKE ?
             )
             ORDER BY rol, apellidos, nombre`,
            [
                `%${busqueda}%`,
                `%${busqueda}%`,
                `%${busqueda}%`,
                `%${busqueda}%`
            ]
        );

        res.render('admin-usuarios', {
            usuarios,
            busqueda,
            mensaje: req.query.mensaje || '',
            error: req.query.error || ''
        });
    } catch (error) {
        console.error(error);
        res.status(500).send('Error al consultar los usuarios.');
    }
});

router.post('/usuarios/actualizar/:id', verificarAdmin, async (req, res) => {
    try {
        const { nombre, apellidos, correo, numero_control } = req.body;

        if (!nombre?.trim() || !apellidos?.trim() || !correo?.trim()) {
            return res.redirect('/admin/usuarios?error=Completa los campos obligatorios');
        }

        await db.promise().query(
            `UPDATE usuarios
             SET nombre = ?, apellidos = ?, correo = ?, numero_control = ?
             WHERE id_usuario = ?
             AND rol IN ('estudiante', 'especialista')`,
            [
                nombre.trim(),
                apellidos.trim(),
                correo.trim(),
                numero_control?.trim() || null,
                req.params.id
            ]
        );

        res.redirect('/admin/usuarios?mensaje=Usuario actualizado correctamente');
    } catch (error) {
        console.error(error);
        const mensaje = error.code === 'ER_DUP_ENTRY'
            ? 'El correo o número de control ya existe'
            : 'No se pudo actualizar el usuario';

        res.redirect('/admin/usuarios?error=' + encodeURIComponent(mensaje));
    }
});

router.post('/usuarios/estado/:id', verificarAdmin, async (req, res) => {
    try {
        await db.promise().query(
            `UPDATE usuarios
             SET activo = IF(activo = 1, 0, 1)
             WHERE id_usuario = ?
             AND rol IN ('estudiante', 'especialista')`,
            [req.params.id]
        );

        res.redirect('/admin/usuarios?mensaje=Estado actualizado correctamente');
    } catch (error) {
        console.error(error);
        res.redirect('/admin/usuarios?error=No se pudo cambiar el estado');
    }
});

// =====================================
// GESTIÓN DE ESPECIALISTAS
// =====================================

router.get('/especialistas', verificarAdmin, async (req, res) => {
    try {
        const [especialistas] = await db.promise().query(
            `SELECT u.id_usuario, u.nombre, u.apellidos, u.correo,
                    u.activo, e.id_especialista, e.especialidad, e.telefono
             FROM usuarios u
             INNER JOIN especialistas e
                ON u.id_usuario = e.id_usuario
             ORDER BY e.especialidad, u.apellidos, u.nombre`
        );

        res.render('admin-especialistas', {
            especialistas,
            mensaje: req.query.mensaje || '',
            error: req.query.error || ''
        });
    } catch (error) {
        console.error(error);
        res.status(500).send('Error al consultar especialistas.');
    }
});

// Registrar especialista
router.post('/especialistas/crear', verificarAdmin, async (req, res) => {
    const { nombre, apellidos, correo, password, especialidad, telefono } = req.body;

    if (!nombre?.trim() || !apellidos?.trim() || !correo?.trim() ||
        !password || !['psicologia', 'enfermeria'].includes(especialidad)) {
        return res.redirect('/admin/especialistas?error=Completa todos los campos obligatorios');
    }

    if (password.length < 8) {
        return res.redirect('/admin/especialistas?error=La contraseña debe tener al menos 8 caracteres');
    }

    let conexion;

    try {
        conexion = await db.promise().getConnection();
        await conexion.beginTransaction();

        const hash = await bcrypt.hash(password, 10);

        const [usuario] = await conexion.query(
            `INSERT INTO usuarios
             (nombre, apellidos, correo, password, rol, activo)
             VALUES (?, ?, ?, ?, 'especialista', TRUE)`,
            [nombre.trim(), apellidos.trim(), correo.trim(), hash]
        );

        await conexion.query(
            `INSERT INTO especialistas
             (id_usuario, especialidad, telefono)
             VALUES (?, ?, ?)`,
            [usuario.insertId, especialidad, telefono?.trim() || null]
        );

        await conexion.commit();

        res.redirect('/admin/especialistas?mensaje=Especialista registrado correctamente');
    } catch (error) {
        if (conexion) await conexion.rollback();
        console.error(error);

        const mensaje = error.code === 'ER_DUP_ENTRY'
            ? 'Ese correo ya está registrado'
            : 'No se pudo registrar al especialista';

        res.redirect('/admin/especialistas?error=' + encodeURIComponent(mensaje));
    } finally {
        if (conexion) conexion.release();
    }
});

// Actualizar datos del especialista
router.post('/especialistas/actualizar/:id', verificarAdmin, async (req, res) => {
    try {
        const { nombre, apellidos, correo, especialidad, telefono } = req.body;

        if (!nombre?.trim() || !apellidos?.trim() || !correo?.trim() ||
            !['psicologia', 'enfermeria'].includes(especialidad)) {
            return res.redirect('/admin/especialistas?error=Revisa los datos del especialista');
        }

        const conexion = await db.promise().getConnection();

        try {
            await conexion.beginTransaction();

            const [resultado] = await conexion.query(
                `SELECT id_usuario FROM especialistas WHERE id_especialista = ?`,
                [req.params.id]
            );

            if (resultado.length === 0) {
                await conexion.rollback();
                return res.redirect('/admin/especialistas?error=Especialista no encontrado');
            }

            const idUsuario = resultado[0].id_usuario;

            await conexion.query(
                `UPDATE usuarios
                 SET nombre = ?, apellidos = ?, correo = ?
                 WHERE id_usuario = ? AND rol = 'especialista'`,
                [nombre.trim(), apellidos.trim(), correo.trim(), idUsuario]
            );

            await conexion.query(
                `UPDATE especialistas
                 SET especialidad = ?, telefono = ?
                 WHERE id_especialista = ?`,
                [especialidad, telefono?.trim() || null, req.params.id]
            );

            await conexion.commit();
            res.redirect('/admin/especialistas?mensaje=Especialista actualizado correctamente');
        } catch (error) {
            await conexion.rollback();
            throw error;
        } finally {
            conexion.release();
        }
    } catch (error) {
        console.error(error);
        const mensaje = error.code === 'ER_DUP_ENTRY'
            ? 'Ese correo ya está registrado'
            : 'No se pudo actualizar al especialista';

        res.redirect('/admin/especialistas?error=' + encodeURIComponent(mensaje));
    }
});

// Activar o desactivar especialista
router.post('/especialistas/estado/:id', verificarAdmin, async (req, res) => {
    try {
        await db.promise().query(
            `UPDATE usuarios u
             INNER JOIN especialistas e ON u.id_usuario = e.id_usuario
             SET u.activo = IF(u.activo = 1, 0, 1)
             WHERE e.id_especialista = ?`,
            [req.params.id]
        );

        res.redirect('/admin/especialistas?mensaje=Estado actualizado correctamente');
    } catch (error) {
        console.error(error);
        res.redirect('/admin/especialistas?error=No se pudo cambiar el estado');
    }
});

// =====================================
// GESTIÓN DE SERVICIOS
// =====================================

router.get('/servicios', verificarAdmin, async (req, res) => {
    try {
        const [servicios] = await db.promise().query(
            `SELECT id_servicio, nombre, descripcion, activo
             FROM servicios
             ORDER BY nombre`
        );

        res.render('admin-servicios', {
            servicios,
            mensaje: req.query.mensaje || '',
            error: req.query.error || ''
        });
    } catch (error) {
        console.error(error);
        res.status(500).send('Error al consultar servicios.');
    }
});

// Registrar servicio
router.post('/servicios/crear', verificarAdmin, async (req, res) => {
    try {
        const { nombre, descripcion } = req.body;

        if (!nombre?.trim()) {
            return res.redirect('/admin/servicios?error=El nombre es obligatorio');
        }

        await db.promise().query(
            `INSERT INTO servicios (nombre, descripcion, activo)
             VALUES (?, ?, TRUE)`,
            [nombre.trim(), descripcion?.trim() || null]
        );

        res.redirect('/admin/servicios?mensaje=Servicio registrado correctamente');
    } catch (error) {
        console.error(error);
        res.redirect('/admin/servicios?error=No se pudo registrar el servicio');
    }
});

// Actualizar servicio
router.post('/servicios/actualizar/:id', verificarAdmin, async (req, res) => {
    try {
        const { nombre, descripcion } = req.body;

        if (!nombre?.trim()) {
            return res.redirect('/admin/servicios?error=El nombre es obligatorio');
        }

        await db.promise().query(
            `UPDATE servicios
             SET nombre = ?, descripcion = ?
             WHERE id_servicio = ?`,
            [nombre.trim(), descripcion?.trim() || null, req.params.id]
        );

        res.redirect('/admin/servicios?mensaje=Servicio actualizado correctamente');
    } catch (error) {
        console.error(error);
        res.redirect('/admin/servicios?error=No se pudo actualizar el servicio');
    }
});

// Activar o desactivar servicio
router.post('/servicios/estado/:id', verificarAdmin, async (req, res) => {
    try {
        await db.promise().query(
            `UPDATE servicios
             SET activo = IF(activo = 1, 0, 1)
             WHERE id_servicio = ?`,
            [req.params.id]
        );

        res.redirect('/admin/servicios?mensaje=Estado actualizado correctamente');
    } catch (error) {
        console.error(error);
        res.redirect('/admin/servicios?error=No se pudo cambiar el estado');
    }
});

module.exports = router;
