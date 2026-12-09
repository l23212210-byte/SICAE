const express = require('express');
const bcrypt = require('bcrypt');
const db = require('../config/db');

const router = express.Router();

// Mostrar inicio de sesión
router.get('/login', (req, res) => {
    res.render('login', { error: null });
});

// Iniciar sesión
router.post('/login', (req, res) => {
    const correo = String(req.body.correo || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    db.query(
        'SELECT * FROM usuarios WHERE correo = ? AND activo = TRUE',
        [correo],
        async (err, resultados) => {
            if (err) {
                console.error(err);
                return res.render('login', {
                    error: 'Ocurrió un error al iniciar sesión.'
                });
            }

            if (resultados.length === 0) {
                return res.render('login', {
                    error: 'Correo o contraseña incorrectos.'
                });
            }

            try {
                const usuario = resultados[0];
                const coincide = await bcrypt.compare(password, usuario.password);

                if (!coincide) {
                    return res.render('login', {
                        error: 'Correo o contraseña incorrectos.'
                    });
                }

                req.session.user = {
                    id_usuario: usuario.id_usuario,
                    nombre: usuario.nombre,
                    apellidos: usuario.apellidos,
                    rol: usuario.rol
                };

                if (usuario.rol === 'admin') return res.redirect('/admin');
                if (usuario.rol === 'especialista') return res.redirect('/especialista');
                return res.redirect('/estudiante');

            } catch (error) {
                console.error(error);
                return res.render('login', {
                    error: 'Ocurrió un error al iniciar sesión.'
                });
            }
        }
    );
});

// Mostrar registro de estudiantes
router.get('/registro', (req, res) => {
    res.render('registro', { error: null });
});

// Registrar estudiante
router.post('/registro', async (req, res) => {
    const nombre = String(req.body.nombre || '').trim();
    const apellidos = String(req.body.apellidos || '').trim();
    const correo = String(req.body.correo || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const numero_control = String(req.body.numero_control || '').trim();

    if (!nombre || !apellidos || !correo || !password || !numero_control) {
        return res.render('registro', { error: 'Completa todos los campos.' });
    }

    if (password.length < 8) {
        return res.render('registro', {
            error: 'La contraseña debe contener al menos 8 caracteres.'
        });
    }

    try {
        const passwordHash = await bcrypt.hash(password, 12);

        db.query(
            `INSERT INTO usuarios
            (nombre, apellidos, correo, password, rol, numero_control)
            VALUES (?, ?, ?, ?, 'estudiante', ?)`,
            [nombre, apellidos, correo, passwordHash, numero_control],
            (err) => {
                if (err) {
                    const mensaje = err.code === 'ER_DUP_ENTRY'
                        ? 'El correo o número de control ya está registrado.'
                        : 'No fue posible completar el registro.';
                    return res.render('registro', { error: mensaje });
                }

                return res.redirect('/auth/login');
            }
        );
    } catch (error) {
        console.error(error);
        res.render('registro', {
            error: 'Ocurrió un error al registrar la cuenta.'
        });
    }
});

// Mostrar registro de especialistas
router.get('/registro-especialista', (req, res) => {
    res.render('registro-especialista', { error: null });
});

// Registrar especialista con código privado de su área
router.post('/registro-especialista', async (req, res) => {
    const nombre = String(req.body.nombre || '').trim();
    const apellidos = String(req.body.apellidos || '').trim();
    const correo = String(req.body.correo || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const telefono = String(req.body.telefono || '').trim();
    const especialidad = String(req.body.especialidad || '').trim().toLowerCase();
    const codigo = String(req.body.codigo || '').trim();

    const codigosPermitidos = {
        psicologia: process.env.CODIGO_REGISTRO_PSICOLOGIA,
        enfermeria: process.env.CODIGO_REGISTRO_ENFERMERIA
    };

    if (!nombre || !apellidos || !correo || !password || !codigo ||
        !['psicologia', 'enfermeria'].includes(especialidad)) {
        return res.render('registro-especialista', {
            error: 'Completa todos los campos correctamente.'
        });
    }

    if (password.length < 8) {
        return res.render('registro-especialista', {
            error: 'La contraseña debe contener al menos 8 caracteres.'
        });
    }

    const codigoCorrecto = codigosPermitidos[especialidad];

    if (!codigoCorrecto) {
        return res.render('registro-especialista', {
            error: 'El registro de especialistas aún no está configurado. Contacta al administrador.'
        });
    }

    if (codigo !== codigoCorrecto) {
        return res.render('registro-especialista', {
            error: 'El código de registro no es válido para esa especialidad.'
        });
    }

    let conexion;

    try {
        const passwordHash = await bcrypt.hash(password, 12);
        conexion = await db.promise().getConnection();
        await conexion.beginTransaction();

        const [usuario] = await conexion.query(
            `INSERT INTO usuarios
             (nombre, apellidos, correo, password, rol)
             VALUES (?, ?, ?, ?, 'especialista')`,
            [nombre, apellidos, correo, passwordHash]
        );

        await conexion.query(
            `INSERT INTO especialistas
             (id_usuario, especialidad, telefono)
             VALUES (?, ?, ?)`,
            [usuario.insertId, especialidad, telefono || null]
        );

        await conexion.commit();
        return res.redirect('/auth/login');

    } catch (error) {
        if (conexion) await conexion.rollback();
        console.error(error);

        const mensaje = error.code === 'ER_DUP_ENTRY'
            ? 'Ese correo ya está registrado.'
            : 'No fue posible crear la cuenta. Verifica los datos e inténtalo de nuevo.';

        return res.render('registro-especialista', { error: mensaje });

    } finally {
        if (conexion) conexion.release();
    }
});

// Cerrar sesión
router.get('/logout', (req, res) => {
    req.session.destroy(() => {
        res.redirect('/auth/login');
    });
});

module.exports = router;
