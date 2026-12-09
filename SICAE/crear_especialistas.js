const bcrypt = require('bcrypt');
const db = require('./config/db');

const especialistas = [
    {
        nombre: 'Psicologo',
        apellidos: 'Prueba',
        correo: 'psicologia@sicae.com',
        password: 'Psicologia_2026!',
        especialidad: 'psicologia',
        telefono: '6641234567'
    },
    {
        nombre: 'Enfermera',
        apellidos: 'Prueba',
        correo: 'enfermeria@sicae.com',
        password: 'Enfermeria_2026!',
        especialidad: 'enfermeria',
        telefono: '6647654321'
    }
];

async function crearEspecialistas() {
    try {
        for (const especialista of especialistas) {
            const hash = await bcrypt.hash(especialista.password, 12);

            const resultado = await db.promise().query(
                `INSERT INTO usuarios
                (nombre, apellidos, correo, password, rol)
                VALUES (?, ?, ?, ?, 'especialista')`,
                [
                    especialista.nombre,
                    especialista.apellidos,
                    especialista.correo,
                    hash
                ]
            );

            const idUsuario = resultado[0].insertId;

            await db.promise().query(
                `INSERT INTO especialistas
                (id_usuario, especialidad, telefono)
                VALUES (?, ?, ?)`,
                [
                    idUsuario,
                    especialista.especialidad,
                    especialista.telefono
                ]
            );

            console.log(`Especialista creado: ${especialista.correo}`);
        }
    } catch (error) {
        console.error('Error:', error.message);
    } finally {
        db.end();
    }
}

crearEspecialistas();