
const express = require('express');
const router = express.Router();
const db = require('../config/db');
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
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

async function obtenerDatos() {
    const [resumen] = await db.promise().query(`
        SELECT
            (SELECT COUNT(*) FROM usuarios WHERE rol = 'estudiante') AS estudiantes,
            (SELECT COUNT(*) FROM especialistas) AS especialistas,
            (SELECT COUNT(*) FROM usuarios WHERE activo = 1) AS usuarios_activos,
            (SELECT COUNT(*) FROM citas) AS total_citas,
            (SELECT COUNT(*) FROM atenciones) AS total_atenciones,
            (SELECT COUNT(*) FROM justificantes WHERE estado = 'pendiente') AS justificantes_pendientes
    `);

    const [citasEstado] = await db.promise().query(`
        SELECT estado, COUNT(*) AS total
        FROM citas
        GROUP BY estado
    `);

    const [atencionesServicio] = await db.promise().query(`
        SELECT s.nombre AS servicio, COUNT(a.id_atencion) AS total
        FROM servicios s
        LEFT JOIN atenciones a ON s.id_servicio = a.id_servicio
        GROUP BY s.id_servicio, s.nombre
    `);

    const [atencionesEspecialista] = await db.promise().query(`
        SELECT
            CONCAT(u.nombre, ' ', u.apellidos) AS especialista,
            e.especialidad,
            COUNT(a.id_atencion) AS total
        FROM especialistas e
        INNER JOIN usuarios u ON e.id_usuario = u.id_usuario
        LEFT JOIN atenciones a ON e.id_especialista = a.id_especialista
        GROUP BY e.id_especialista, u.nombre, u.apellidos, e.especialidad
    `);

    const [justificantesEstado] = await db.promise().query(`
        SELECT estado, COUNT(*) AS total
        FROM justificantes
        GROUP BY estado
    `);

    const [atencionesMes] = await db.promise().query(`
        SELECT DATE_FORMAT(fecha_atencion, '%Y-%m') AS mes,
               COUNT(*) AS total
        FROM atenciones
        GROUP BY DATE_FORMAT(fecha_atencion, '%Y-%m')
        ORDER BY mes DESC
        LIMIT 12
    `);

    return {
        resumen: resumen[0],
        citasEstado,
        atencionesServicio,
        atencionesEspecialista,
        justificantesEstado,
        atencionesMes
    };
}

async function registrarArchivo(req, nombre, tipo, ruta) {
    await db.promise().query(
        `INSERT INTO archivos (id_usuario, nombre, tipo, ruta)
         VALUES (?, ?, ?, ?)`,
        [req.session.user.id_usuario, nombre, tipo, ruta]
    );
}

router.get('/reportes', verificarAdmin, async (req, res) => {
    try {
        const datos = await obtenerDatos();

        res.render('admin-reportes', {
            ...datos,
            mensaje: req.query.mensaje || ''
        });
    } catch (error) {
        console.error(error);
        res.status(500).send('Error al generar los reportes.');
    }
});

// Exportar reporte a Excel
router.get('/reportes/exportar/excel', verificarAdmin, async (req, res) => {
    try {
        const datos = await obtenerDatos();
        const libro = new ExcelJS.Workbook();

        libro.creator = 'SICAE';
        libro.created = new Date();

        const hojaResumen = libro.addWorksheet('Resumen');
        hojaResumen.addRow(['Indicador', 'Cantidad']);
        hojaResumen.addRows([
            ['Estudiantes', datos.resumen.estudiantes],
            ['Especialistas', datos.resumen.especialistas],
            ['Usuarios activos', datos.resumen.usuarios_activos],
            ['Total de citas', datos.resumen.total_citas],
            ['Total de atenciones', datos.resumen.total_atenciones],
            ['Justificantes pendientes', datos.resumen.justificantes_pendientes]
        ]);

        function agregarHoja(nombre, encabezados, filas) {
            const hoja = libro.addWorksheet(nombre);
            hoja.addRow(encabezados);
            filas.forEach(fila => hoja.addRow(fila));

            hoja.columns.forEach(columna => {
                columna.width = 25;
            });

            hoja.getRow(1).font = { bold: true };
        }

        hojaResumen.getRow(1).font = { bold: true };
        hojaResumen.columns = [
            { width: 30 },
            { width: 18 }
        ];

        agregarHoja(
            'Citas por estado',
            ['Estado', 'Total'],
            datos.citasEstado.map(x => [x.estado, x.total])
        );

        agregarHoja(
            'Atenciones por servicio',
            ['Servicio', 'Total'],
            datos.atencionesServicio.map(x => [x.servicio, x.total])
        );

        agregarHoja(
            'Atenciones por especialista',
            ['Especialista', 'Especialidad', 'Total'],
            datos.atencionesEspecialista.map(x => [
                x.especialista,
                x.especialidad,
                x.total
            ])
        );

        agregarHoja(
            'Justificantes',
            ['Estado', 'Total'],
            datos.justificantesEstado.map(x => [x.estado, x.total])
        );

        agregarHoja(
            'Atenciones por mes',
            ['Mes', 'Total'],
            datos.atencionesMes.map(x => [x.mes, x.total])
        );

        const nombre = `Reporte_SICAE_${Date.now()}.xlsx`;
        const ruta = path.join(carpetaUploads, nombre);

        await libro.xlsx.writeFile(ruta);
        await registrarArchivo(req, nombre, 'EXCEL', ruta);

        res.redirect('/admin/archivos?mensaje=' +
            encodeURIComponent('Reporte Excel generado y guardado correctamente.'));
    } catch (error) {
        console.error(error);
        res.status(500).send('No se pudo generar el reporte Excel.');
    }
});

// Exportar reporte a PDF
router.get('/reportes/exportar/pdf', verificarAdmin, async (req, res) => {
    try {
        const datos = await obtenerDatos();
        const nombre = `Reporte_SICAE_${Date.now()}.pdf`;
        const ruta = path.join(carpetaUploads, nombre);

        const documento = new PDFDocument({ margin: 50 });

        await new Promise((resolve, reject) => {
            const salida = fs.createWriteStream(ruta);

            salida.on('finish', resolve);
            salida.on('error', reject);
            documento.on('error', reject);

            documento.pipe(salida);

            documento.fontSize(20).text('SICAE', { align: 'center' });
            documento.moveDown(0.5);
            documento.fontSize(14).text('Reporte general del sistema', { align: 'center' });
            documento.moveDown();
            documento.fontSize(10).text(
                `Fecha de generación: ${new Date().toLocaleString('es-MX')}`
            );

            documento.moveDown();
            documento.fontSize(14).text('Resumen general');
            documento.moveDown(0.5);
            documento.fontSize(11);

            const indicadores = [
                ['Estudiantes', datos.resumen.estudiantes],
                ['Especialistas', datos.resumen.especialistas],
                ['Usuarios activos', datos.resumen.usuarios_activos],
                ['Total de citas', datos.resumen.total_citas],
                ['Total de atenciones', datos.resumen.total_atenciones],
                ['Justificantes pendientes', datos.resumen.justificantes_pendientes]
            ];

            indicadores.forEach(item => {
                documento.text(`${item[0]}: ${item[1]}`);
            });

            documento.moveDown();
            documento.fontSize(14).text('Citas por estado');
            documento.moveDown(0.5);
            documento.fontSize(11);

            datos.citasEstado.forEach(item => {
                documento.text(`${item.estado}: ${item.total}`);
            });

            documento.moveDown();
            documento.fontSize(14).text('Atenciones por servicio');
            documento.moveDown(0.5);
            documento.fontSize(11);

            datos.atencionesServicio.forEach(item => {
                documento.text(`${item.servicio}: ${item.total}`);
            });

            documento.moveDown();
            documento.fontSize(14).text('Atenciones por especialista');
            documento.moveDown(0.5);
            documento.fontSize(11);

            datos.atencionesEspecialista.forEach(item => {
                documento.text(
                    `${item.especialista} (${item.especialidad}): ${item.total}`
                );
            });

            documento.moveDown();
            documento.fontSize(14).text('Justificantes por estado');
            documento.moveDown(0.5);
            documento.fontSize(11);

            datos.justificantesEstado.forEach(item => {
                documento.text(`${item.estado}: ${item.total}`);
            });

            documento.moveDown();
            documento.fontSize(14).text('Atenciones por mes');
            documento.moveDown(0.5);
            documento.fontSize(11);

            datos.atencionesMes.forEach(item => {
                documento.text(`${item.mes}: ${item.total}`);
            });

            documento.end();
        });

        await registrarArchivo(req, nombre, 'PDF', ruta);

        res.redirect('/admin/archivos?mensaje=' +
            encodeURIComponent('Reporte PDF generado y guardado correctamente.'));
    } catch (error) {
        console.error(error);
        res.status(500).send('No se pudo generar el reporte PDF.');
    }
});

module.exports = router;
