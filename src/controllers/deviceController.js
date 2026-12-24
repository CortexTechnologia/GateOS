const prisma = require('../config/prisma');
const { mqttClient } = require('../config/mqtt');

const SERIAL_REGEX = /^[A-Z0-9:-]{3,32}$/;

exports.listarDispositivos = async (req, res) => {
    try {
        if (!req.user.condominioId) {
            return res.status(403).json({ error: 'Usuário sem condomínio vinculado.' });
        }
        const devices = await prisma.device.findMany({
            where: { condominioId: req.user.condominioId },
            select: {
                serialNumber: true,
                nomeAmigavel: true,
                statusUltimo: true,
                createdAt: true,
                updatedAt: true
            }
        });
        res.json(devices);
    } catch (e) {
        res.status(500).json({ error: 'Erro ao buscar dispositivos' });
    }
};

exports.cadastrarDispositivo = async (req, res) => {
    const serialNumber = typeof req.body.serialNumber === 'string' ? req.body.serialNumber.trim().toUpperCase() : '';
    const nomeAmigavel = typeof req.body.nomeAmigavel === 'string' ? req.body.nomeAmigavel.trim() : '';
    const securityCode = typeof req.body.securityCode === 'string' ? req.body.securityCode.trim() : '';

    if (!serialNumber || !nomeAmigavel) {
        return res.status(400).json({ error: 'Informe o nome e o serial do dispositivo.' });
    }
    if (nomeAmigavel.length > 80) {
        return res.status(400).json({ error: 'O nome do dispositivo deve ter no máximo 80 caracteres.' });
    }
    if (!SERIAL_REGEX.test(serialNumber)) {
        return res.status(400).json({ error: 'Serial inválido. Use apenas letras, números, ":" ou "-".' });
    }
    if (securityCode.length < 4 || securityCode.length > 32) {
        return res.status(400).json({ error: 'Informe a senha de pareamento (entre 4 e 32 caracteres).' });
    }

    try {
        const existingDevice = await prisma.device.findUnique({ where: { serialNumber } });

        if (existingDevice && existingDevice.condominioId !== null && existingDevice.condominioId !== req.user.condominioId) {
            return res.status(403).json({ error: 'Este dispositivo já está vinculado a outro condomínio.' });
        }

        await prisma.device.upsert({
            where: { serialNumber },
            update: {
                nomeAmigavel,
                securityCode,
                condominioId: req.user.condominioId
            },
            create: {
                serialNumber,
                nomeAmigavel,
                securityCode,
                condominioId: req.user.condominioId
            }
        });

        res.sendStatus(201);
    } catch (e) {
        console.error(e);
        res.status(400).json({ error: 'Erro ao cadastrar dispositivo.' });
    }
};

exports.abrirPortao = async (req, res) => {
    const sn = typeof req.params.sn === 'string' ? req.params.sn.trim().toUpperCase() : '';
    if (!SERIAL_REGEX.test(sn)) {
        return res.status(400).json({ error: 'Serial inválido.' });
    }
    try {
        const device = await prisma.device.findFirst({
            where: { serialNumber: sn, condominioId: req.user.condominioId }
        });
        if (!device) return res.status(403).json({ error: 'Sem permissão para este dispositivo.' });

        if (!mqttClient.connected) {
            return res.status(503).json({ error: 'Comunicação MQTT indisponível no momento. Tente novamente.' });
        }

        const payload = `${device.securityCode}:ABRIR_PORTAO_AGORA`;
        mqttClient.publish(`gate/${sn}/cmd`, payload);

        await prisma.log.create({
            data: { userId: req.user.id, deviceSerialNumber: sn, acao: 'ACIONOU_ABERTURA' }
        });
        res.sendStatus(200);
    } catch (e) {
        console.error('Erro ao abrir portão:', e);
        res.status(500).json({ error: 'Erro no comando de abertura.' });
    }
};

exports.verLogs = async (req, res) => {
    const sn = typeof req.params.sn === 'string' ? req.params.sn.trim().toUpperCase() : '';
    if (!SERIAL_REGEX.test(sn)) {
        return res.status(400).json({ error: 'Serial inválido.' });
    }
    try {
        const device = await prisma.device.findFirst({
            where: { serialNumber: sn, condominioId: req.user.condominioId }
        });
        if (!device) return res.status(403).json({ error: 'Sem permissão' });

        const logs = await prisma.log.findMany({
            where: { deviceSerialNumber: sn },
            include: {
                user: {
                    select: { email: true, unitType: true, unitNumber: true, unitBlock: true }
                }
            },
            orderBy: { dataHora: 'desc' },
            take: 50
        });
        res.json(logs);
    } catch (e) {
        res.status(500).json({ error: 'Erro ao buscar logs' });
    }
};
