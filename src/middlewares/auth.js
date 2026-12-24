const jwt = require('jsonwebtoken');
const crypto = require('crypto');
require('dotenv').config();
const prisma = require('../config/prisma');

const DEV_FALLBACK_SECRET = 'gateos_dev_only_secret_change_in_prod';

function getSuperAdminPassFingerprint(pass) {
    return crypto.createHash('sha256').update(`super:${String(pass)}`, 'utf8').digest('hex').slice(0, 16);
}

function safeEqualHex(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || !a.length) return false;
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function getJwtSecret() {
    if (process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16) {
        return process.env.JWT_SECRET;
    }
    if (process.env.NODE_ENV === 'production') {
        throw new Error('FATAL: JWT_SECRET não definido ou muito curto em produção.');
    }
    return process.env.JWT_SECRET || DEV_FALLBACK_SECRET;
}

const authenticate = async (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;
    if (!token) return res.status(401).json({ error: 'Token de autenticação ausente.' });

    try {
        const decoded = jwt.verify(token, getJwtSecret());

        if (decoded.role === 'superadmin' && decoded.id === 'cortex-master') {
            const masterPass = process.env.SUPER_ADMIN_PASS;
            if (!masterPass || !safeEqualHex(decoded.pv, getSuperAdminPassFingerprint(masterPass))) {
                return res.status(401).json({ error: 'Sessão master revogada ou inválida.' });
            }
            req.user = decoded;
            return next();
        }

        const user = await prisma.user.findUnique({
            where: { id: decoded.id },
            select: {
                id: true,
                email: true,
                role: true,
                condominioId: true,
                mustChangePassword: true,
                tokenVersion: true
            }
        });

        if (!user) {
            return res.status(401).json({ error: 'Sessão inválida ou usuário removido.' });
        }

        const tokenVersion = typeof decoded.tv === 'number' ? decoded.tv : 0;
        const currentVersion = typeof user.tokenVersion === 'number' ? user.tokenVersion : 0;
        if (tokenVersion !== currentVersion) {
            return res.status(401).json({ error: 'Sessão revogada após alteração de senha. Faça login novamente.' });
        }

        req.user = user;
        next();
    } catch (err) {
        return res.status(401).json({ error: 'Sessão expirada ou token inválido.' });
    }
};

const requirePasswordChanged = (req, res, next) => {
    if (req.user && req.user.mustChangePassword) {
        return res.status(403).json({ error: 'Altere sua senha provisória antes de acessar o sistema.' });
    }
    next();
};

const checkNotSuspended = async (req, res, next) => {
    try {
        if (!req.user || !req.user.condominioId) {
            return res.status(403).json({ error: 'Usuário não vinculado a um condomínio.' });
        }

        const condo = await prisma.condominio.findUnique({
            where: { id: req.user.condominioId },
            select: { statusPagamento: true }
        });

        if (!condo) return res.status(403).json({ error: 'Condomínio inválido.' });
        if (condo.statusPagamento === 'SUSPENSO') {
            return res.status(403).json({ error: 'Acesso suspenso pela administração.' });
        }
        next();
    } catch (err) {
        return res.status(500).json({ error: 'Erro ao verificar status do condomínio.' });
    }
};

const isAdmin = (req, res, next) => {
    if (!req.user || req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas síndicos podem fazer isso.' });
    }
    next();
};

const isSuperAdmin = (req, res, next) => {
    if (!req.user || req.user.role !== 'superadmin') {
        return res.status(403).json({ error: 'Acesso negado. Nível de permissão insuficiente.' });
    }
    next();
};

const checkSubscription = async (req, res, next) => {
    try {
        if (!req.user.condominioId) {
            return res.status(403).json({ error: 'Usuário não vinculado a um condomínio.' });
        }

        const condo = await prisma.condominio.findUnique({ where: { id: req.user.condominioId } });
        if (!condo) return res.status(403).json({ error: 'Condomínio inválido.' });

        if (condo.statusPagamento === 'EM_DIA') {
            return next();
        }

        if (condo.statusPagamento === 'TRIAL') {
            if (condo.trialEndsAt && new Date() > new Date(condo.trialEndsAt)) {
                await prisma.condominio.update({
                    where: { id: condo.id },
                    data: { statusPagamento: 'PENDENTE' }
                });
                return res.status(402).json({ error: 'Período de teste encerrado. Fatura pendente.' });
            }
            return next();
        }

        if (condo.statusPagamento === 'SUSPENSO') {
            return res.status(402).json({ error: 'Acesso suspenso pela administração.' });
        }

        return res.status(402).json({ error: 'Acesso bloqueado. Assinatura pendente.' });
    } catch (err) {
        return res.status(500).json({ error: 'Erro ao verificar status da assinatura.' });
    }
};

module.exports = {
    authenticate,
    requirePasswordChanged,
    checkNotSuspended,
    isAdmin,
    isSuperAdmin,
    getJwtSecret,
    getSuperAdminPassFingerprint,
    checkSubscription
};
