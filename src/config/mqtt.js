const mqtt = require('mqtt');
const prisma = require('./prisma');

const hasMqttConfig = Boolean(process.env.MQTT_HOST && process.env.MQTT_PORT);

const mqttClient = hasMqttConfig
    ? mqtt.connect(`mqtts://${process.env.MQTT_HOST}:${process.env.MQTT_PORT}`, {
          username: process.env.MQTT_USER,
          password: process.env.MQTT_PASS,
          clientId: `gateos_server_${Math.random().toString(16).slice(3)}`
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
        console.warn('⚠️ MQTT_HOST/MQTT_PORT não configurados. Comunicação MQTT desativada.');
        return;
    }

    mqttClient.on('connect', () => {
        console.log('📡 Conectado ao Broker MQTT (HiveMQ)');
        mqttClient.subscribe('gate/+/status');
    });

    mqttClient.on('error', (err) => {
        console.error('Erro na conexão MQTT:', err.message);
    });

    mqttClient.on('message', async (topic, message) => {
        const topicParts = topic.split('/');

        if (topicParts.length === 3 && topicParts[2] === 'status') {
            const serialNumber = topicParts[1].trim().toUpperCase();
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
