const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const prisma = require('../config/prisma');
const { authenticate, isAdmin, requirePasswordChanged, checkNotSuspended } = require('../middlewares/auth');
const { paymentLimiter } = require('../middlewares/security');
const asaasService = require('../services/asaasService');
const { VALOR_POR_UNIDADE } = require('../config/pricing');

router.post('/checkout', authenticate, isAdmin, requirePasswordChanged, checkNotSuspended, paymentLimiter, async (req, res) => {
    try {
        const condominio = await prisma.condominio.findUnique({ where: { id: req.user.condominioId } });
        if (!condominio) return res.status(404).json({ error: 'Condomínio não encontrado.' });

        const unidades = condominio.qtdUnidades || 1;
        const valorTotal = unidades * VALOR_POR_UNIDADE;
        let customerId = condominio.asaasId;

        if (!customerId) {
            const clienteAsaas = await asaasService.criarCliente(condominio.nome, req.user.email, condominio.cnpj);
            customerId = clienteAsaas.id;

            await prisma.condominio.update({
                where: { id: condominio.id },
                data: { asaasId: customerId }
            });
        }

        let linkPagamento = await asaasService.obterFaturaPendente(customerId);

        if (!linkPagamento) {
            const hoje = new Date().toISOString().split('T')[0];
            const assinatura = await asaasService.criarAssinatura(customerId, valorTotal, hoje);
            linkPagamento = assinatura.invoiceUrl || (await asaasService.obterFaturaPendente(customerId));
        }

        if (linkPagamento) {
            return res.json({ linkPagamento });
        }

        return res.status(404).json({ error: 'Você não tem faturas em aberto no momento!' });
    } catch (err) {
        console.error('Erro no checkout:', err);
        res.status(500).json({ error: 'Erro ao conectar com a operadora financeira.' });
    }
});

router.post('/webhook', async (req, res) => {
    const expectedToken = process.env.ASAAS_WEBHOOK_TOKEN || process.env.ASAAS_WEBHOOK;
    const webhookToken = req.headers['asaas-access-token'];

    if (!expectedToken || typeof webhookToken !== 'string') {
        return res.status(401).json({ error: 'Acesso negado.' });
    }

    const expectedBuf = Buffer.from(expectedToken);
    const providedBuf = Buffer.from(webhookToken);
    if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
        return res.status(401).json({ error: 'Acesso negado.' });
    }

    const { event, payment } = req.body;
    if (!event || !payment || !payment.customer) {
        return res.status(400).json({ error: 'Estrutura inválida.' });
    }

    res.sendStatus(200);

    setImmediate(async () => {
        try {
            const condominio = await prisma.condominio.findFirst({ where: { asaasId: payment.customer } });
            if (!condominio) return;

            if (condominio.statusPagamento === 'SUSPENSO') {
                console.warn(`[WEBHOOK] Evento ${event} ignorado para condomínio SUSPENSO (${condominio.id}).`);
                return;
            }

            switch (event) {
                case 'PAYMENT_RECEIVED':
                case 'PAYMENT_CONFIRMED':
                    await prisma.condominio.update({
                        where: { id: condominio.id },
                        data: { statusPagamento: 'EM_DIA' }
                    });
                    break;
                case 'PAYMENT_OVERDUE':
                    await prisma.condominio.update({
                        where: { id: condominio.id },
                        data: { statusPagamento: 'PENDENTE' }
                    });
                    break;
                default:
                    break;
            }
        } catch (err) {
            console.error('Erro webhook:', err);
        }
    });
});

router.get('/resumo', authenticate, isAdmin, requirePasswordChanged, async (req, res) => {
    try {
        const condominio = await prisma.condominio.findUnique({ where: { id: req.user.condominioId } });

        if (!condominio) {
            return res.json({ statusPagamento: 'DESCONHECIDO', resumo: null });
        }

        let resumo = null;
        let statusOficial = condominio.statusPagamento;

        if (statusOficial === 'TRIAL' && condominio.trialEndsAt && new Date() > new Date(condominio.trialEndsAt)) {
            await prisma.condominio.update({
                where: { id: condominio.id },
                data: { statusPagamento: 'PENDENTE' }
            });
            statusOficial = 'PENDENTE';
        }

        if (condominio.asaasId) {
            resumo = await asaasService.obterResumoFinanceiro(condominio.asaasId);

            if (resumo && statusOficial !== 'SUSPENSO') {
                if (resumo.hasOverdue && statusOficial !== 'PENDENTE') {
                    await prisma.condominio.update({
                        where: { id: condominio.id },
                        data: { statusPagamento: 'PENDENTE' }
                    });
                    statusOficial = 'PENDENTE';
                } else if (resumo.hasConfirmedPayment && statusOficial !== 'EM_DIA') {
                    await prisma.condominio.update({
                        where: { id: condominio.id },
                        data: { statusPagamento: 'EM_DIA' }
                    });
                    statusOficial = 'EM_DIA';
                }
            }
        }

        res.json({
            statusPagamento: statusOficial,
            resumo,
            trialEndsAt: condominio.trialEndsAt
        });
    } catch (err) {
        console.error('Erro resumo financeiro:', err);
        res.status(500).json({ error: 'Erro ao buscar resumo financeiro.' });
    }
});

module.exports = router;
