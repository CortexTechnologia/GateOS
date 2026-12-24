const mqtt = require('mqtt');
const prisma = require('./prisma');

function resolveMqttUrl() {
    if (process.env.MQTT_URL && process.env.MQTT_URL.trim()) {
        return process.env.MQTT_URL.trim();
    }
    if (process.env.MQTT_HOST) {
        const port = Number(process.env.MQTT_PORT) || 1883;
        const protocol = port === 8883 ? 'mqtts' : 'mqtt';
        return `${protocol}://${process.env.MQTT_HOST}:${port}`;
    }
    return 'mqtt://mosquitto:1883';
}

const mqttUrl = resolveMqttUrl();
const hasMqttConfig = Boolean(process.env.MQTT_URL || process.env.MQTT_HOST || (process.env.MQTT_USER && process.env.MQTT_PASS));

const mqttClient = hasMqttConfig
    ? mqtt.connect(mqttUrl, {
          username: process.env.MQTT_USER,
          password: process.env.MQTT_PASS,
          clientId: `gateos_server_${Math.random().toString(16).slice(3)}`,
          reconnectPeriod: 5000
      })
    : {
          connected: false,
          on: () => {},
          subscribe: () => {},
          publish: () => {},
          end: (force, opts, cb) => { if (typeof cb === 'function') cb(); }
      };

const initMqtt = () => {
    if (!hasMqttConfig) {
        console.warn('⚠️ Configuração MQTT não encontrada. Comunicação MQTT desativada.');
        return;
    }

    mqttClient.on('connect', () => {
        console.log(`📡 Conectado ao Broker MQTT (${mqttUrl})`);
        mqttClient.subscribe('gate/+/status');
    });

    mqttClient.on('error', (err) => {
        console.error('Erro na conexão MQTT:', err.message);
    });

    mqttClient.on('message', async (topic, message) => {
        const topicParts = topic.split('/');

        if (topicParts.length === 3 && topicParts[2] === 'status') {
            const serialNumber = topicParts[1].trim().toUpperCase();
            if (!/^[A-Z0-9:-]{3,32}$/.test(serialNumber)) return;
            const status = message.toString().slice(0, 120);

            try {
                await prisma.device.update({
                    where: { serialNumber },
                    data: { statusUltimo: status }
                });
            } catch (err) {
                // Dispositivo ainda não cadastrado no painel
            }
        }
    });
};

module.exports = { mqttClient, initMqtt };
