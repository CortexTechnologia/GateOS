const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const prisma = require('../config/prisma');
const { authenticate, requirePasswordChanged, checkNotSuspended, isAdmin } = require('../middlewares/auth');
const asaasService = require('../services/asaasService');
const { VALOR_POR_UNIDADE } = require('../config/pricing');

const MAX_UNIDADES_PLANO = 5000;
const MAX_PASSWORD_LENGTH = 128;

router.use(authenticate, isAdmin, requirePasswordChanged, checkNotSuspended);

router.get('/info', async (req, res) => {
    try {
        const condominio = await prisma.condominio.findUnique({
            where: { id: req.user.condominioId },
            select: {
                id: true,
                nome: true,
                qtdUnidades: true,
                accessCode: true,
                codeExpiresAt: true,
                statusPagamento: true,
                trialEndsAt: true
            }
        });

        if (!condominio) {
            return res.status(404).json({ error: 'Condomínio não encontrado.' });
        }

        const totalMoradores = await prisma.user.count({
            where: { condominioId: condominio.id, role: 'morador' }
        });

        const codigoAtivo =
            condominio.accessCode &&
            condominio.codeExpiresAt &&
            new Date() <= new Date(condominio.codeExpiresAt);

        res.json({
            ...condominio,
            accessCode: codigoAtivo ? condominio.accessCode : null,
            codeExpiresAt: codigoAtivo ? condominio.codeExpiresAt : null,
            totalMoradores
        });
    } catch (e) {
        res.status(500).json({ error: 'Erro ao consultar dados do condomínio.' });
    }
});

router.post('/gerar-convite', async (req, res) => {
    try {
        const code = crypto.randomBytes(3).toString('hex').toUpperCase();
        const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

        await prisma.condominio.update({
            where: { id: req.user.condominioId },
            data: { accessCode: code, codeExpiresAt: expiresAt }
        });

        res.json({ code, expiresAt });
    } catch (e) {
        res.status(500).json({ error: 'Erro ao gerar token temporário' });
    }
});

router.put('/atualizar-unidades', async (req, res) => {
    const novaQuantidade = parseInt(req.body.novaQuantidade, 10);

    if (!Number.isInteger(novaQuantidade) || novaQuantidade < 1 || novaQuantidade > MAX_UNIDADES_PLANO) {
        return res.status(400).json({ error: `Quantidade inválida. Informe um número inteiro entre 1 e ${MAX_UNIDADES_PLANO}.` });
    }

    try {
        const condoCheck = await prisma.$transaction(async (tx) => {
            if (typeof tx.$executeRaw === 'function') {
                await tx.$executeRaw`SELECT id FROM "Condominio" WHERE id = ${req.user.condominioId} FOR UPDATE`;
            }

            const condominio = await tx.condominio.findUnique({ where: { id: req.user.condominioId } });
            if (!condominio) return { status: 404, error: 'Condomínio não encontrado.' };

            const moradoresAtuais = await tx.user.count({
                where: { condominioId: condominio.id, role: 'morador' }
            });

            if (novaQuantidade < moradoresAtuais) {
                return {
                    status: 400,
                    error: `Você já tem ${moradoresAtuais} moradores cadastrados. Remova acessos antigos antes de reduzir o plano.`
                };
            }

            if (condominio.asaasId) {
                const novoValorTotal = novaQuantidade * VALOR_POR_UNIDADE;
                await asaasService.atualizarValorAssinatura(condominio.asaasId, novoValorTotal);
            }

            await tx.condominio.update({
                where: { id: req.user.condominioId },
                data: { qtdUnidades: novaQuantidade }
            });

            return { status: 200 };
        });

        if (condoCheck.status !== 200) {
            return res.status(condoCheck.status).json({ error: condoCheck.error });
        }

        res.json({ message: 'Plano atualizado com sucesso!', unidades: novaQuantidade });
    } catch (e) {
        console.error('Erro ao atualizar unidades:', e);
        res.status(500).json({ error: 'Erro ao atualizar dados do condomínio.' });
    }
});

router.get('/moradores', async (req, res) => {
    try {
        const moradores = await prisma.user.findMany({
            where: { condominioId: req.user.condominioId, role: 'morador' },
            select: { id: true, email: true, unitType: true, unitNumber: true, unitBlock: true },
            orderBy: { createdAt: 'desc' }
        });
        res.json(moradores);
    } catch (e) {
        res.status(500).json({ error: 'Erro ao buscar moradores' });
    }
});

router.put('/moradores/:id/senha', async (req, res) => {
    const { novaSenha } = req.body;
    if (typeof novaSenha !== 'string' || novaSenha.length < 6 || novaSenha.length > MAX_PASSWORD_LENGTH) {
        return res.status(400).json({ error: 'A senha deve ter entre 6 e 128 caracteres.' });
    }

    try {
        const hash = await bcrypt.hash(novaSenha, 10);
        const result = await prisma.user.updateMany({
            where: { id: req.params.id, condominioId: req.user.condominioId, role: 'morador' },
            data: { password: hash, tokenVersion: { increment: 1 } }
        });
        if (result.count === 0) {
            return res.status(404).json({ error: 'Morador não encontrado.' });
        }
        res.json({ message: 'Senha atualizada com sucesso!' });
    } catch (e) {
        res.status(500).json({ error: 'Erro ao alterar senha do morador.' });
    }
});

router.delete('/moradores/:id', async (req, res) => {
    try {
        const result = await prisma.user.deleteMany({
            where: { id: req.params.id, condominioId: req.user.condominioId, role: 'morador' }
        });
        if (result.count === 0) {
            return res.status(404).json({ error: 'Morador não encontrado.' });
        }
        res.json({ message: 'Acesso do morador revogado!' });
    } catch (e) {
        res.status(500).json({ error: 'Erro ao remover morador.' });
    }
});

module.exports = router;
