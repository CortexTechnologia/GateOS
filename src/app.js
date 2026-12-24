const express = require('express');
const cors = require('cors');
const prisma = require('./config/prisma');
const { mqttClient } = require('./config/mqtt');
const { applyHelmet, limiter, otaLimiter, sanitizeInput } = require('./middlewares/security');

const authRoutes = require('./routes/authRoutes');
const deviceRoutes = require('./routes/deviceRoutes');
const superAdminRoutes = require('./routes/superAdminRoutes');
const condominioRoutes = require('./routes/condominioRoutes');
const paymentRoutes = require('./routes/paymentRoutes');
const otaRoutes = require('./routes/otaRoutes');

const app = express();
app.set('trust proxy', 1);

const allowedOrigins = process.env.FRONTEND_URL
    ? process.env.FRONTEND_URL.split(',').map(o => o.trim()).filter(Boolean)
    : [];

const corsOptions = {
    origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (process.env.NODE_ENV !== 'production' && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
            return callback(null, true);
        }
        if (allowedOrigins.length > 0) {
            return callback(null, allowedOrigins.includes(origin));
        }
        // Em produção sem FRONTEND_URL configurado, bloqueia origens cross-origin
        return callback(null, process.env.NODE_ENV !== 'production');
    }
};

// Segurança e Parsers
app.use(applyHelmet);
app.use(cors(corsOptions));
app.use(express.json({ limit: '100kb' }));
app.use(sanitizeInput);

// Healthcheck (fora do rate limiter para monitoramento do Docker)
app.get('/health', async (req, res) => {
    try {
        await prisma.$queryRaw`SELECT 1`;
        res.status(200).json({
            status: 'ok',
            database: 'connected',
            mqtt: mqttClient.connected ? 'connected' : 'disconnected'
        });
    } catch (err) {
        res.status(503).json({
            status: 'error',
            database: 'disconnected',
            mqtt: mqttClient.connected ? 'connected' : 'disconnected'
        });
    }
});

// Arquivos Estáticos (Frontend)
app.use(express.static('public'));

// Rotas da API (rate limit aplicado apenas nos endpoints da API, poupando RAM com estáticos)
app.use('/auth', limiter, authRoutes);
app.use('/devices', limiter, deviceRoutes);
app.use('/cortex-api', limiter, superAdminRoutes);
app.use('/condominio', limiter, condominioRoutes);
app.use('/financeiro', limiter, paymentRoutes);
app.use('/ota', otaLimiter, otaRoutes);

app.get('/', (req, res) => {
    res.redirect('/home.html');
});

// Middleware de Erro Global
app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(500).json({
        error: 'Ops! Ocorreu um problema inesperado no GateOS. Nossa equipe técnica já foi avisada.'
    });
});

module.exports = app;
