const bcrypt = require('bcrypt');
const db = require('./config/db');

async function crearAdministrador() {
    const nombre = 'Administrador';
    const apellidos = 'SICAE';
    const correo = 'admin@sicae.com';

    
    const password = 'Fernanda!';

    try {
        const hash = await bcrypt.hash(password, 12);

        db.query(
            `INSERT INTO usuarios
            (nombre, apellidos, correo, password, rol)
            VALUES (?, ?, ?, ?, 'admin')`,
            [nombre, apellidos, correo, hash],
            (error) => {
                if (error) {
                    console.error('No se pudo crear el administrador:', error.message);
                } else {
                    console.log('Administrador creado correctamente.');
                    console.log('Correo:', correo);
                    console.log('Usa la contraseña que configuraste en el archivo.');
                }

                db.end();
            }
        );
    } catch (error) {
        console.error('Error:', error.message);
        db.end();
    }
}

crearAdministrador();