
const express = require('express');
const session = require('express-session');
const path = require('path');
require('dotenv').config();

const app = express();
const db = require('./config/db');

// Configuración de EJS
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Middlewares
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Verificar variables necesarias
if (!process.env.SESSION_SECRET) {
    console.error('ERROR: Falta configurar SESSION_SECRET en el archivo .env');
    process.exit(1);
}

// Configuración de sesiones
app.use(session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        maxAge: 1000 * 60 * 60
    }
}));

// Rutas de autenticación y paneles
app.use('/auth', require('./routes/auth'));
app.use('/', require('./routes/paneles'));

// Rutas principales
app.use('/', require('./routes/horarios'));
app.use('/', require('./routes/citas'));
app.use('/', require('./routes/atenciones'));
app.use('/', require('./routes/justificantes'));

// Rutas de administración
app.use('/admin', require('./routes/admin'));
app.use('/admin', require('./routes/reportes'));
app.use('/admin', require('./routes/archivos'));

// Página principal
app.get('/', (req, res) => {
    res.redirect('/auth/login');
});

// Página no encontrada
app.use((req, res) => {
    res.status(404).send('Página no encontrada.');
});

// Manejo de errores
app.use((err, req, res, next) => {
    console.error('Error en el servidor:', err);
    res.status(500).send('Ocurrió un error interno en SICAE.');
});

// Puerto
const PORT = process.env.PORT || 3000;

// Comprobar conexión e iniciar servidor
async function iniciarServidor() {
    try {
        const connection = await db.promise().getConnection();

        console.log('Conexión con MySQL exitosa.');

        connection.release();

        app.listen(PORT, () => {
            console.log(`SICAE funcionando en http://localhost:${PORT}`);
        });

    } catch (error) {
        console.error('No se pudo conectar con MySQL.');
        console.error('Detalle:', error.message);
        process.exit(1);
    }
}

iniciarServidor();
