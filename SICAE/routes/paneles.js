
const express = require('express');
const router = express.Router();
const db = require('../config/db');

// Verificar que exista una sesión
function verificarSesion(req, res, next) {
    if (!req.session.user) {
        return res.redirect('/auth/login');
    }
    next();
}

// Verificar el tipo de usuario
function verificarRol(rol) {
    return (req, res, next) => {
        if (!req.session.user || req.session.user.rol !== rol) {
            return res.redirect('/auth/login');
        }
        next();
    };
}

// Panel de administración
router.get(
    '/admin',
    verificarSesion,
    verificarRol('admin'),
    (req, res) => {
        res.render('admin', {
            usuario: req.session.user
        });
    }
);

// Panel de especialista
router.get(
    '/especialista',
    verificarSesion,
    verificarRol('especialista'),
    async (req, res) => {
        try {
            const [resultado] = await db.promise().query(
                `SELECT especialidad
                 FROM especialistas
                 WHERE id_usuario = ?`,
                [req.session.user.id_usuario]
            );

            const especialidad = resultado.length > 0
                ? resultado[0].especialidad
                : null;

            res.render('especialista', {
                usuario: req.session.user,
                especialidad
            });

        } catch (error) {
            console.error('Error al cargar panel:', error);
            res.status(500).send('Error al cargar el panel del especialista.');
        }
    }
);

// Panel de estudiante
router.get(
    '/estudiante',
    verificarSesion,
    verificarRol('estudiante'),
    (req, res) => {
        res.render('estudiante', {
            usuario: req.session.user
        });
    }
);

module.exports = router;
