const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const xss = require('xss');

const SENSITIVE_KEYS = new Set(['password', 'currentPassword', 'newPassword', 'novaSenha', 'senhaProvisoria', 'securityCode', 'token']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_SANITIZE_DEPTH = 10;

const applyHelmet = helmet({
    contentSecurityPolicy: {
        useDefaults: false,
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net'],
            scriptSrcAttr: ["'unsafe-inline'"],
            styleSrc: ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net', 'https://fonts.googleapis.com'],
            fontSrc: ["'self'", 'https://cdn.jsdelivr.net', 'https://fonts.gstatic.com'],
            imgSrc: ["'self'", 'data:'],
            connectSrc: ["'self'", 'https://brasilapi.com.br'],
            objectSrc: ["'none'"],
            baseUri: ["'self'"],
            frameAncestors: ["'none'"],
            formAction: ["'self'"]
        }
    },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: false
});

const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Muitas requisições. Tente novamente em alguns minutos.' }
});

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Muitas tentativas de autenticação. Tente novamente em 15 minutos.' }
});

// Limite rígido para evitar spam de e-mails e estouro da cota mensal do Resend
const emailLimiter = rateLimit({
    windowMs: 60 * 60 * 1000, // 1 hora
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Muitas solicitações de recuperação de senha. Aguarde 1 hora.' }
});

// Limite por usuário autenticado para acionamento do portão via MQTT
const gateActionLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minuto
    max: 20,
    keyGenerator: (req) => (req.user && req.user.id ? `user:${req.user.id}` : 'anonymous'),
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Muitos acionamentos seguidos. Aguarde alguns segundos.' }
});

const paymentLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 15,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Muitas requisições de pagamento. Tente mais tarde.' }
});

const otaLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Muitas requisições de firmware OTA. Aguarde alguns minutos.' }
});

function sanitizeValue(value, key, depth = 0) {
    if (SENSITIVE_KEYS.has(key)) return value;
    if (depth > MAX_SANITIZE_DEPTH) return value;
    if (typeof value === 'string') return xss(value);
    if (Array.isArray(value)) return value.slice(0, 200).map(item => sanitizeValue(item, '', depth + 1));
    if (value && typeof value === 'object') {
        const sanitized = {};
        for (const k of Object.keys(value)) {
            if (FORBIDDEN_KEYS.has(k)) continue;
            sanitized[k] = sanitizeValue(value[k], k, depth + 1);
        }
        return sanitized;
    }
    return value;
}

const sanitizeInput = (req, res, next) => {
    if (req.body && typeof req.body === 'object') {
        req.body = sanitizeValue(req.body, '', 0);
    }
    next();
};

module.exports = {
    applyHelmet,
    limiter,
    authLimiter,
    emailLimiter,
    gateActionLimiter,
    paymentLimiter,
    otaLimiter,
    sanitizeInput
};
