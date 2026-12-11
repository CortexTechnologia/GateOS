const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const prisma = require('../config/prisma');
const { getJwtSecret } = require('../middlewares/auth');
const emailService = require('../services/emailService');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_COOLDOWN_MS = 2 * 60 * 1000; // 2 min entre disparos para o mesmo e-mail
const MAX_COOLDOWN_ENTRIES = 2000;
const emailCooldownMap = new Map();

let dailyEmailCounter = { date: '', count: 0 };

function getDailyEmailLimit() {
    const parsed = parseInt(process.env.DAILY_EMAIL_LIMIT, 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : 90;
}

function checkAndTrackEmailQuota(email) {
    const now = Date.now();
    const today = new Date(now).toISOString().slice(0, 10);

    if (dailyEmailCounter.date !== today) {
        dailyEmailCounter = { date: today, count: 0 };
    }

    if (dailyEmailCounter.count >= getDailyEmailLimit()) {
        return { allowed: false, reason: 'daily_limit' };
    }

    const lastSent = emailCooldownMap.get(email);
    if (lastSent && now - lastSent < EMAIL_COOLDOWN_MS) {
        return { allowed: false, reason: 'cooldown' };
    }

    // Limpeza limitada em RAM para evitar crescimento infinito do Map
    if (emailCooldownMap.size >= MAX_COOLDOWN_ENTRIES) {
        for (const [key, ts] of emailCooldownMap.entries()) {
            if (now - ts >= EMAIL_COOLDOWN_MS) {
                emailCooldownMap.delete(key);
            }
        }
        if (emailCooldownMap.size >= MAX_COOLDOWN_ENTRIES) {
            const oldestKey = emailCooldownMap.keys().next().value;
            emailCooldownMap.delete(oldestKey);
        }
    }

    emailCooldownMap.set(email, now);
    return { allowed: true };
}

function recordEmailSent() {
    const today = new Date().toISOString().slice(0, 10);
    if (dailyEmailCounter.date !== today) {
        dailyEmailCounter = { date: today, count: 0 };
    }
    dailyEmailCounter.count += 1;
}

function normalizeEmail(email) {
    return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function safeEqualString(a, b) {
    const hashA = crypto.createHash('sha256').update(String(a)).digest();
    const hashB = crypto.createHash('sha256').update(String(b)).digest();
    return crypto.timingSafeEqual(hashA, hashB);
}

function getResetSecret(user) {
    return `${getJwtSecret()}:pwd-reset:${user.password}`;
}

exports.register = async (req, res) => {
    const {
        email: rawEmail,
        password,
        tipo,
        nomeCondominio,
        cnpj,
        qtdUnidades,
        codigoAcesso,
        unitType,
        unitNumber,
        unitBlock
    } = req.body;

    const email = normalizeEmail(rawEmail);

    if (!EMAIL_REGEX.test(email)) {
        return res.status(400).json({ error: 'Informe um e-mail válido.' });
    }
    if (typeof password !== 'string' || password.length < 6) {
        return res.status(400).json({ error: 'A senha deve ter pelo menos 6 caracteres.' });
    }

    try {
        const existingUser = await prisma.user.findUnique({ where: { email } });
        if (existingUser) {
            return res.status(409).json({ error: 'Este e-mail já está cadastrado.' });
        }

        const hash = await bcrypt.hash(password, 10);

        if (tipo === 'novo_condominio') {
            const nomeLimpo = typeof nomeCondominio === 'string' ? nomeCondominio.trim() : '';
            const unidadesParsed = parseInt(qtdUnidades, 10);
            const cnpjLimpo = typeof cnpj === 'string' ? cnpj.replace(/\D/g, '') : null;

            if (!nomeLimpo) {
                return res.status(400).json({ error: 'Informe o nome do condomínio.' });
            }
            if (!Number.isInteger(unidadesParsed) || unidadesParsed < 1) {
                return res.status(400).json({ error: 'Informe uma quantidade de unidades válida (mínimo 1).' });
            }
            if (cnpjLimpo && cnpjLimpo.length !== 14) {
                return res.status(400).json({ error: 'CNPJ inválido. Informe os 14 dígitos.' });
            }

            const code = crypto.randomBytes(3).toString('hex').toUpperCase();
            const codeExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
            const dataTrial = new Date();
            dataTrial.setDate(dataTrial.getDate() + 7);

            await prisma.$transaction(async (tx) => {
                const condominio = await tx.condominio.create({
                    data: {
                        nome: nomeLimpo,
                        cnpj: cnpjLimpo || null,
                        qtdUnidades: unidadesParsed,
                        accessCode: code,
                        codeExpiresAt,
                        trialEndsAt: dataTrial
                    }
                });

                await tx.user.create({
                    data: {
                        email,
                        password: hash,
                        role: 'admin',
                        condominioId: condominio.id,
                        unitType: unitType || null,
                        unitNumber: unitNumber || null,
                        unitBlock: unitBlock || null
                    }
                });
            });
        } else {
            const codigoNormalizado = typeof codigoAcesso === 'string' ? codigoAcesso.trim().toUpperCase() : '';
            const numeroLimpo = typeof unitNumber === 'string' ? unitNumber.trim() : '';

            if (!codigoNormalizado) {
                return res.status(400).json({ error: 'Informe o código de convite.' });
            }
            if (!numeroLimpo) {
                return res.status(400).json({ error: 'Informe o número da unidade.' });
            }

            const condominio = await prisma.condominio.findFirst({ where: { accessCode: codigoNormalizado } });
            if (!condominio) {
                return res.status(404).json({ error: 'Código inválido.' });
            }

            if (condominio.statusPagamento === 'SUSPENSO') {
                return res.status(403).json({ error: 'Este condomínio está suspenso no momento.' });
            }

            if (!condominio.codeExpiresAt || new Date() > condominio.codeExpiresAt) {
                return res.status(403).json({ error: 'Este código expirou. Peça ao síndico para gerar um novo.' });
            }

            const totalUsuariosAtuais = await prisma.user.count({
                where: { condominioId: condominio.id, role: 'morador' }
            });

            if (condominio.qtdUnidades && totalUsuariosAtuais >= condominio.qtdUnidades) {
                return res.status(403).json({
                    error: `Limite atingido. O plano atual suporta no máximo ${condominio.qtdUnidades} moradores.`
                });
            }

            await prisma.user.create({
                data: {
                    email,
                    password: hash,
                    role: 'morador',
                    condominioId: condominio.id,
                    unitType: unitType === 'casa' ? 'casa' : 'apto',
                    unitNumber: numeroLimpo,
                    unitBlock: typeof unitBlock === 'string' ? unitBlock.trim() : null
                }
            });
        }

        res.status(201).json({ message: 'Conta criada com sucesso!' });
    } catch (e) {
        console.error('Erro no registro:', e);
        res.status(400).json({ error: 'Erro ao criar conta. Verifique os dados.' });
    }
};

exports.login = async (req, res) => {
    try {
        const email = normalizeEmail(req.body.email);
        const password = req.body.password;

        if (!email || typeof password !== 'string') {
            return res.status(400).json({ error: 'E-mail e senha são obrigatórios.' });
        }

        const user = await prisma.user.findUnique({ where: { email } });

        if (!user || !(await bcrypt.compare(password, user.password))) {
            return res.status(400).json({ error: 'E-mail ou senha incorretos.' });
        }

        const token = jwt.sign(
            {
                id: user.id,
                email: user.email,
                role: user.role,
                condominioId: user.condominioId
            },
            getJwtSecret(),
            { expiresIn: '7d' }
        );

        let condominio = user.condominioId
            ? await prisma.condominio.findUnique({ where: { id: user.condominioId } })
            : null;

        let statusPagamento = condominio ? condominio.statusPagamento : 'TRIAL';
        if (condominio && statusPagamento === 'TRIAL' && condominio.trialEndsAt && new Date() > new Date(condominio.trialEndsAt)) {
            await prisma.condominio.update({
                where: { id: condominio.id },
                data: { statusPagamento: 'PENDENTE' }
            });
            statusPagamento = 'PENDENTE';
        }

        const codigoAtivo =
            user.role === 'admin' &&
            condominio &&
            condominio.accessCode &&
            condominio.codeExpiresAt &&
            new Date() <= new Date(condominio.codeExpiresAt)
                ? condominio.accessCode
                : null;

        res.json({
            token,
            email: user.email,
            role: user.role,
            condominioNome: condominio ? condominio.nome : 'Sem Condomínio',
            accessCode: codigoAtivo,
            codeExpiresAt: codigoAtivo ? condominio.codeExpiresAt : null,
            mustChangePassword: user.mustChangePassword,
            statusPagamento
        });
    } catch (e) {
        console.error('Erro crítico no login:', e);
        res.status(500).json({
            error: 'Estamos com instabilidade no momento. Tente novamente em alguns minutos.'
        });
    }
};

exports.superLogin = (req, res) => {
    const email = normalizeEmail(req.body.email);
    const password = req.body.password;

    const masterEmail = normalizeEmail(process.env.SUPER_ADMIN_EMAIL);
    const masterPass = process.env.SUPER_ADMIN_PASS;

    if (!masterEmail || !masterPass) {
        return res.status(503).json({ error: 'Acesso master não configurado no servidor.' });
    }

    if (email === masterEmail && typeof password === 'string' && safeEqualString(password, masterPass)) {
        const token = jwt.sign(
            { id: 'cortex-master', email, role: 'superadmin' },
            getJwtSecret(),
            { expiresIn: '8h' }
        );
        return res.json({ token, role: 'superadmin', nome: 'Cortex Technologia' });
    }

    return res.status(401).json({ error: 'Credenciais master inválidas.' });
};

exports.changeInitialPassword = async (req, res) => {
    const { newPassword } = req.body;
    if (typeof newPassword !== 'string' || newPassword.length < 6) {
        return res.status(400).json({ error: 'A nova senha deve ter pelo menos 6 caracteres.' });
    }

    try {
        const user = await prisma.user.findUnique({ where: { id: req.user.id } });
        if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });

        const hash = await bcrypt.hash(newPassword, 10);
        await prisma.user.update({
            where: { id: user.id },
            data: { password: hash, mustChangePassword: false }
        });

        res.json({ message: 'Senha atualizada com sucesso!' });
    } catch (e) {
        console.error('Erro ao alterar senha:', e);
        res.status(500).json({ error: 'Erro ao atualizar senha.' });
    }
};

exports.forgotPassword = async (req, res) => {
    const email = normalizeEmail(req.body.email);

    if (!EMAIL_REGEX.test(email)) {
        return res.status(400).json({ error: 'Informe um e-mail válido.' });
    }

    const mensagemGenerica = 'Se este e-mail estiver cadastrado, enviaremos um link de recuperação em instantes.';

    try {
        const user = await prisma.user.findUnique({ where: { email } });
        if (!user) {
            return res.json({ message: mensagemGenerica });
        }

        const quota = checkAndTrackEmailQuota(email);
        if (!quota.allowed) {
            if (quota.reason === 'daily_limit') {
                console.warn('[EMAIL] Limite diário de envios atingido (DAILY_EMAIL_LIMIT).');
                return res.status(429).json({ error: 'Limite diário de envios atingido. Tente novamente amanhã.' });
            }
            // Em cooldown por e-mail, retorna 200 genérico para evitar enumeração de contas
            return res.json({ message: mensagemGenerica });
        }

        const resetToken = jwt.sign(
            { id: user.id, purpose: 'password-reset' },
            getResetSecret(user),
            { expiresIn: '15m' }
        );

        const configuredUrl = process.env.FRONTEND_URL
            ? process.env.FRONTEND_URL.split(',')[0].trim()
            : '';
        const baseUrl = configuredUrl || `${req.protocol}://${req.get('host')}`;
        const resetUrl = `${baseUrl.replace(/\/$/, '')}/login.html?resetToken=${encodeURIComponent(resetToken)}`;

        await emailService.sendPasswordResetEmail({
            to: user.email,
            nome: user.nome,
            resetUrl
        });

        recordEmailSent();
        return res.json({ message: mensagemGenerica });
    } catch (e) {
        console.error('Erro ao processar recuperação de senha:', e);
        return res.status(500).json({ error: 'Não foi possível enviar o e-mail de recuperação no momento.' });
    }
};

exports.resetPassword = async (req, res) => {
    const { token, newPassword } = req.body;

    if (typeof token !== 'string' || !token.trim()) {
        return res.status(400).json({ error: 'Link de recuperação inválido.' });
    }
    if (typeof newPassword !== 'string' || newPassword.length < 6) {
        return res.status(400).json({ error: 'A nova senha deve ter pelo menos 6 caracteres.' });
    }

    try {
        const decoded = jwt.decode(token);
        if (!decoded || !decoded.id || decoded.purpose !== 'password-reset') {
            return res.status(400).json({ error: 'Link de recuperação inválido ou expirado.' });
        }

        const user = await prisma.user.findUnique({ where: { id: decoded.id } });
        if (!user) {
            return res.status(400).json({ error: 'Link de recuperação inválido ou expirado.' });
        }

        jwt.verify(token, getResetSecret(user));

        const hash = await bcrypt.hash(newPassword, 10);
        await prisma.user.update({
            where: { id: user.id },
            data: { password: hash, mustChangePassword: false }
        });

        return res.json({ message: 'Senha redefinida com sucesso! Você já pode entrar.' });
    } catch (e) {
        return res.status(400).json({ error: 'Link de recuperação inválido ou expirado. Solicite um novo.' });
    }
};
