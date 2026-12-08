require('dotenv').config();
const app = require('./app');
const prisma = require('./config/prisma');
const { initMqtt, mqttClient } = require('./config/mqtt');

const PORT = process.env.PORT || 3000;

initMqtt();

const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 GateOS rodando na porta ${PORT} com Prisma ORM!`);
});

function shutdown(signal) {
    console.log(`\nRecebido ${signal}. Encerrando GateOS com segurança...`);
    server.close(async () => {
        try {
            mqttClient.end(true);
            await prisma.$disconnect();
        } finally {
            process.exit(0);
        }
    });
    setTimeout(() => process.exit(1), 10000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
