const express = require('express');
const router = express.Router();
const db = require('../config/db');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

function verificarAdmin(req, res, next) {
    if (!req.session.user || req.session.user.rol !== 'admin') {
        return res.redirect('/auth/login');
    }
    next();
}

const carpetaUploads = path.join(__dirname, '..', 'uploads');
fs.mkdirSync(carpetaUploads, { recursive: true });

const almacenamiento = multer.diskStorage({
    destination: (req, file, cb) => cb(null, carpetaUploads),
    filename: (req, file, cb) => {
        const extension = path.extname(file.originalname).toLowerCase();
        const nombre = `archivo_${Date.now()}_${Math.round(Math.random() * 1e9)}${extension}`;
        cb(null, nombre);
    }
});

const subir = multer({
    storage: almacenamiento,
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const extension = path.extname(file.originalname).toLowerCase();
        const permitidas = ['.pdf', '.xlsx', '.xls'];

        if (!permitidas.includes(extension)) {
            return cb(new Error('Solo se permiten archivos PDF o Excel.'));
        }

        cb(null, true);
    }
});

router.get('/archivos', verificarAdmin, async (req, res) => {
    try {
        const [archivos] = await db.promise().query(`
            SELECT a.*, CONCAT(u.nombre, ' ', u.apellidos) AS usuario
            FROM archivos a
            INNER JOIN usuarios u ON a.id_usuario = u.id_usuario
            ORDER BY a.fecha_subida DESC
        `);

        res.render('admin-archivos', {
            archivos,
            mensaje: req.query.mensaje || ''
        });
    } catch (error) {
        console.error(error);
        res.status(500).send('Error al consultar los archivos.');
    }
});

router.post('/archivos/subir', verificarAdmin, (req, res) => {
    subir.single('archivo')(req, res, async (error) => {
        if (error) {
            const mensaje = error.code === 'LIMIT_FILE_SIZE'
                ? 'El archivo supera el límite de 10 MB.'
                : error.message;

            return res.redirect('/admin/archivos?mensaje=' + encodeURIComponent(mensaje));
        }

        if (!req.file) {
            return res.redirect('/admin/archivos?mensaje=' + encodeURIComponent('Selecciona un archivo.'));
        }

        try {
            const extension = path.extname(req.file.originalname).toLowerCase();
            const tipo = extension === '.pdf' ? 'PDF' : 'EXCEL';

            await db.promise().query(
                `INSERT INTO archivos (id_usuario, nombre, tipo, ruta)
                 VALUES (?, ?, ?, ?)`,
                [
                    req.session.user.id_usuario,
                    req.file.originalname,
                    tipo,
                    req.file.path
                ]
            );

            res.redirect('/admin/archivos?mensaje=' + encodeURIComponent('Archivo subido correctamente.'));
        } catch (err) {
            console.error(err);
            fs.unlink(req.file.path, () => {});
            res.redirect('/admin/archivos?mensaje=' + encodeURIComponent('No se pudo guardar el archivo.'));
        }
    });
});

router.get('/archivos/descargar/:id', verificarAdmin, async (req, res) => {
    try {
        const [resultado] = await db.promise().query(
            'SELECT nombre, ruta FROM archivos WHERE id_archivo = ?',
            [req.params.id]
        );

        if (!resultado.length || !fs.existsSync(resultado[0].ruta)) {
            return res.status(404).send('El archivo no existe.');
        }

        res.download(resultado[0].ruta, resultado[0].nombre);
    } catch (error) {
        console.error(error);
        res.status(500).send('No se pudo descargar el archivo.');
    }
});

router.post('/archivos/eliminar/:id', verificarAdmin, async (req, res) => {
    try {
        const [resultado] = await db.promise().query(
            'SELECT ruta FROM archivos WHERE id_archivo = ?',
            [req.params.id]
        );

        if (!resultado.length) {
            return res.redirect('/admin/archivos?mensaje=' + encodeURIComponent('Archivo no encontrado.'));
        }

        const ruta = resultado[0].ruta;

        await db.promise().query(
            'DELETE FROM archivos WHERE id_archivo = ?',
            [req.params.id]
        );

        if (fs.existsSync(ruta)) {
            fs.unlink(ruta, () => {});
        }

        res.redirect('/admin/archivos?mensaje=' + encodeURIComponent('Archivo eliminado correctamente.'));
    } catch (error) {
        console.error(error);
        res.redirect('/admin/archivos?mensaje=' + encodeURIComponent('No se pudo eliminar el archivo.'));
    }
});

module.exports = router;