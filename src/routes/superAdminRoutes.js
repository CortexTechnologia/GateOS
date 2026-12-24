const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const prisma = require('../config/prisma');
const { mqttClient } = require('../config/mqtt');
const { authenticate, isSuperAdmin } = require('../middlewares/auth');
const asaasService = require('../services/asaasService');
const firmwareService = require('../services/firmwareService');

const STATUS_VALIDOS = new Set(['TRIAL', 'EM_DIA', 'PENDENTE', 'SUSPENSO']);
const SERIAL_REGEX = /^[A-Z0-9:-]{3,32}$/;
const MAX_UNIDADES_PLANO = 5000;
const { VALOR_POR_UNIDADE } = require('../config/pricing');

router.use(authenticate, isSuperAdmin);

router.get('/condominios', async (req, res) => {
    try {
        const condominios = await prisma.condominio.findMany({
            include: {
                users: {
                    where: { role: 'admin' },
                    select: { nome: true, email: true }
                },
                devices: {
                    select: { serialNumber: true, statusUltimo: true }
                },
                _count: {
                    select: { users: true, devices: true }
                }
            },
            orderBy: { createdAt: 'desc' }
        });

        const formatados = condominios.map(c => ({
            ...c,
            Users: c.users
        }));
        res.json(formatados);
    } catch (e) {
        console.error('Erro ao listar condomínios:', e);
        res.status(500).json({ error: 'Erro interno ao buscar clientes.' });
    }
});

router.post('/condominios', async (req, res) => {
    const { nome, cnpj, qtdUnidades, nomeSindico, emailSindico, senhaProvisoria } = req.body;
    const emailNorm = typeof emailSindico === 'string' ? emailSindico.trim().toLowerCase() : '';
    const nomeLimpo = typeof nome === 'string' ? nome.trim() : '';
    const qtdParsed = parseInt(qtdUnidades, 10);

    if (!nomeLimpo || nomeLimpo.length > 120 || !emailNorm || emailNorm.length > 160 || typeof senhaProvisoria !== 'string' || senhaProvisoria.length < 6 || senhaProvisoria.length > 128) {
        return res.status(400).json({ error: 'Dados inválidos. Informe nome, e-mail e senha (6 a 128 caracteres).' });
    }
    if (!Number.isInteger(qtdParsed) || qtdParsed < 1 || qtdParsed > MAX_UNIDADES_PLANO) {
        return res.status(400).json({ error: `Quantidade de unidades deve estar entre 1 e ${MAX_UNIDADES_PLANO}.` });
    }

    try {
        const userExists = await prisma.user.findUnique({ where: { email: emailNorm } });
        if (userExists) return res.status(400).json({ error: 'Este e-mail já está em uso.' });

        const cnpjLimpo = typeof cnpj === 'string' ? cnpj.replace(/\D/g, '') : '';
        const clienteAsaas = await asaasService.criarCliente(nomeLimpo, emailNorm, cnpjLimpo);

        const dataFimTrial = new Date();
        dataFimTrial.setDate(dataFimTrial.getDate() + 7);
        const dataFormatadaAsaas = dataFimTrial.toISOString().split('T')[0];

        await asaasService.criarAssinatura(clienteAsaas.id, qtdParsed * VALOR_POR_UNIDADE, dataFormatadaAsaas);

        const code = crypto.randomBytes(4).toString('hex').toUpperCase();
        const codeExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
        const hash = await bcrypt.hash(senhaProvisoria, 10);

        await prisma.$transaction(async (tx) => {
            const novoCondominio = await tx.condominio.create({
                data: {
                    nome: nomeLimpo,
                    accessCode: code,
                    codeExpiresAt,
                    cnpj: cnpjLimpo || null,
                    qtdUnidades: qtdParsed,
                    asaasId: clienteAsaas.id,
                    trialEndsAt: dataFimTrial,
                    statusPagamento: 'TRIAL'
                }
            });

            await tx.user.create({
                data: {
                    nome: typeof nomeSindico === 'string' ? nomeSindico.trim() : null,
                    email: emailNorm,
                    password: hash,
                    role: 'admin',
                    condominioId: novoCondominio.id,
                    mustChangePassword: true
                }
            });
        });

        res.status(201).json({ message: 'Cliente provisionado!', accessCode: code });
    } catch (e) {
        console.error('Erro ao provisionar cliente:', e);
        res.status(400).json({ error: 'Erro ao provisionar cliente. Verifique os dados.' });
    }
});

router.put('/condominios/:id', async (req, res) => {
    const { nome, qtdUnidades, statusPagamento } = req.body;
    try {
        const condominio = await prisma.condominio.findUnique({ where: { id: req.params.id } });
        if (!condominio) return res.status(404).json({ error: 'Condomínio não encontrado.' });

        const dataUpdate = {};
        if (typeof nome === 'string' && nome.trim()) {
            if (nome.trim().length > 120) {
                return res.status(400).json({ error: 'Nome do condomínio deve ter no máximo 120 caracteres.' });
            }
            dataUpdate.nome = nome.trim();
        }

        if (qtdUnidades !== undefined) {
            const parsedQtd = parseInt(qtdUnidades, 10);
            if (!Number.isInteger(parsedQtd) || parsedQtd < 1 || parsedQtd > MAX_UNIDADES_PLANO) {
                return res.status(400).json({ error: `Quantidade de unidades inválida (1 a ${MAX_UNIDADES_PLANO}).` });
            }
            const moradoresAtuais = await prisma.user.count({
                where: { condominioId: condominio.id, role: 'morador' }
            });
            if (parsedQtd < moradoresAtuais) {
                return res.status(400).json({
                    error: `Condomínio já possui ${moradoresAtuais} moradores ativos.`
                });
            }
            dataUpdate.qtdUnidades = parsedQtd;
        }

        if (statusPagamento !== undefined) {
            if (!STATUS_VALIDOS.has(statusPagamento)) {
                return res.status(400).json({ error: 'Status de pagamento inválido.' });
            }
            dataUpdate.statusPagamento = statusPagamento;
        }

        if (dataUpdate.qtdUnidades && condominio.asaasId) {
            try {
                await asaasService.atualizarValorAssinatura(
                    condominio.asaasId,
                    dataUpdate.qtdUnidades * VALOR_POR_UNIDADE
                );
            } catch (asaasErr) {
                console.warn('Aviso: falha ao sincronizar novo valor com Asaas:', asaasErr.message);
            }
        }

        await prisma.condominio.update({
            where: { id: req.params.id },
            data: dataUpdate
        });

        res.json({ message: 'Dados atualizados com sucesso!' });
    } catch (e) {
        console.error('Erro ao atualizar condomínio:', e);
        res.status(500).json({ error: 'Erro interno ao salvar edição.' });
    }
});

router.get('/ota/firmware', async (req, res) => {
    try {
        const info = await firmwareService.getFirmwareInfo();
        res.json({ available: Boolean(info), firmware: info });
    } catch (e) {
        console.error('Erro ao consultar firmware OTA:', e);
        res.status(500).json({ error: 'Erro ao consultar firmware publicado.' });
    }
});

router.post(
    '/ota/firmware',
    express.raw({ type: 'application/octet-stream', limit: '2mb' }),
    async (req, res) => {
        try {
            const result = await firmwareService.saveFirmware(req.body, {
                version: req.get('X-Firmware-Version') || '',
                originalName: req.get('X-Firmware-Name') || ''
            });

            if (!result.ok) {
                return res.status(400).json({
                    error: result.error,
                    details: result.details || [],
                    metrics: result.metrics || null
                });
            }

            res.json({
                message: 'Firmware OTA validado, compactado e publicado com sucesso!',
                firmware: result.metadata
            });
        } catch (e) {
            console.error('Erro ao publicar firmware OTA:', e);
            res.status(500).json({ error: 'Erro interno ao salvar firmware OTA.' });
        }
    }
);

router.post('/devices/:sn/ota', async (req, res) => {
    const sn = typeof req.params.sn === 'string' ? req.params.sn.trim().toUpperCase() : '';
    if (!SERIAL_REGEX.test(sn)) {
        return res.status(400).json({ error: 'Serial inválido.' });
    }

    try {
        const device = await prisma.device.findUnique({ where: { serialNumber: sn } });
        if (!device) {
            return res.status(404).json({ error: 'Dispositivo não encontrado.' });
        }

        if (!mqttClient.connected) {
            return res.status(503).json({ error: 'Broker MQTT indisponível no momento.' });
        }

        const payload = `${device.securityCode}:ATUALIZAR_FIRMWARE`;
        mqttClient.publish(`gate/${sn}/cmd`, payload);

        res.json({ message: `Comando OTA enviado para ${sn}.` });
    } catch (e) {
        console.error('Erro ao enviar OTA:', e);
        res.status(500).json({ error: 'Erro interno ao disparar atualização OTA.' });
    }
});

module.exports = router;
