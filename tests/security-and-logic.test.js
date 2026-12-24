const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

// Lightweight dependency stubs so tests run reliably offline/without external DB
function loadWithMocks(targetPath, mocks) {
    const resolved = require.resolve(targetPath);
    delete require.cache[resolved];
    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (Object.prototype.hasOwnProperty.call(mocks, request)) {
            return mocks[request];
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        return require(resolved);
    } finally {
        Module._load = originalLoad;
    }
}

function createMockRes() {
    const res = {
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        },
        sendStatus(code) {
            this.statusCode = code;
            return this;
        }
    };
    return res;
}

test('auth middleware: getJwtSecret falha em produção sem JWT_SECRET forte', () => {
    const prevEnv = process.env.NODE_ENV;
    const prevSecret = process.env.JWT_SECRET;
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = 'short';

    const auth = loadWithMocks(path.resolve('src/middlewares/auth.js'), {
        dotenv: { config: () => ({}) },
        jsonwebtoken: { verify: () => ({}) },
        '../config/prisma': {}
    });

    assert.throws(() => auth.getJwtSecret(), /JWT_SECRET/);

    process.env.NODE_ENV = prevEnv;
    process.env.JWT_SECRET = prevSecret;
});

test('auth middleware: authenticate rejeita usuário removido do banco (revogação de acesso)', async () => {
    const auth = loadWithMocks(path.resolve('src/middlewares/auth.js'), {
        dotenv: { config: () => ({}) },
        jsonwebtoken: { verify: () => ({ id: 'user-removido', role: 'morador' }) },
        '../config/prisma': {
            user: { findUnique: async () => null }
        }
    });

    const req = { headers: { authorization: 'Bearer token_valido' } };
    const res = createMockRes();
    let nextCalled = false;

    await auth.authenticate(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 401);
});

test('auth middleware: checkSubscription expira TRIAL vencido e bloqueia SUSPENSO', async () => {
    let updatedTo = null;
    const auth = loadWithMocks(path.resolve('src/middlewares/auth.js'), {
        dotenv: { config: () => ({}) },
        jsonwebtoken: { verify: () => ({}) },
        '../config/prisma': {
            condominio: {
                findUnique: async ({ where }) => {
                    if (where.id === 'condo-expired') {
                        return { id: 'condo-expired', statusPagamento: 'TRIAL', trialEndsAt: new Date(Date.now() - 86400000) };
                    }
                    return { id: 'condo-suspenso', statusPagamento: 'SUSPENSO' };
                },
                update: async ({ data }) => { updatedTo = data.statusPagamento; }
            }
        }
    });

    const resExpired = createMockRes();
    await auth.checkSubscription({ user: { condominioId: 'condo-expired' } }, resExpired, () => {});
    assert.equal(resExpired.statusCode, 402);
    assert.equal(updatedTo, 'PENDENTE');

    const resSuspended = createMockRes();
    await auth.checkSubscription({ user: { condominioId: 'condo-suspenso' } }, resSuspended, () => {});
    assert.equal(resSuspended.statusCode, 402);
});

test('security middleware: sanitizeInput preserva senhas e limpa XSS em outros campos', () => {
    const security = loadWithMocks(path.resolve('src/middlewares/security.js'), {
        helmet: () => (req, res, next) => next(),
        'express-rate-limit': { rateLimit: () => (req, res, next) => next() },
        xss: (str) => str.replace(/</g, '&lt;').replace(/>/g, '&gt;')
    });

    const req = {
        body: {
            nome: '<script>alert(1)</script>',
            password: 'Minha<Senha>123',
            newPassword: 'Outra<Senha>456',
            nested: { note: '<b>teste</b>' }
        }
    };
    const res = createMockRes();

    security.sanitizeInput(req, res, () => {});
    assert.equal(req.body.nome, '&lt;script&gt;alert(1)&lt;/script&gt;');
    assert.equal(req.body.password, 'Minha<Senha>123');
    assert.equal(req.body.newPassword, 'Outra<Senha>456');
    assert.equal(req.body.nested.note, '&lt;b&gt;teste&lt;/b&gt;');
});

test('deviceController: cadastrarDispositivo bloqueia dispositivo de outro condomínio', async () => {
    const deviceController = loadWithMocks(path.resolve('src/controllers/deviceController.js'), {
        '../config/prisma': {
            device: {
                findUnique: async () => ({ serialNumber: 'AA:BB:CC', condominioId: 'condo-outro' })
            }
        },
        '../config/mqtt': { mqttClient: { connected: true, publish: () => {} } }
    });

    const res = createMockRes();
    await deviceController.cadastrarDispositivo(
        { body: { nomeAmigavel: 'Portão Principal', serialNumber: 'aa:bb:cc', securityCode: 'P0rt@o99' }, user: { condominioId: 'condo-1' } },
        res
    );
    assert.equal(res.statusCode, 403);
});

test('deviceController: abrirPortao retorna 503 se MQTT offline', async () => {
    const deviceController = loadWithMocks(path.resolve('src/controllers/deviceController.js'), {
        '../config/prisma': {
            device: { findFirst: async () => ({ serialNumber: 'SN1', securityCode: '1234' }) }
        },
        '../config/mqtt': { mqttClient: { connected: false } }
    });

    const res = createMockRes();
    await deviceController.abrirPortao({ params: { sn: 'SN1' }, user: { id: 'u1', condominioId: 'c1' } }, res);
    assert.equal(res.statusCode, 503);
});

test('paymentRoutes webhook: rejeita requisição sem token mesmo quando env não está definida', async () => {
    const prevToken = process.env.ASAAS_WEBHOOK_TOKEN;
    const prevAlias = process.env.ASAAS_WEBHOOK;
    delete process.env.ASAAS_WEBHOOK_TOKEN;
    delete process.env.ASAAS_WEBHOOK;

    const routes = {};
    const mockRouter = {
        post(route, ...handlers) { routes[`POST ${route}`] = handlers[handlers.length - 1]; },
        get(route, ...handlers) { routes[`GET ${route}`] = handlers[handlers.length - 1]; }
    };

    loadWithMocks(path.resolve('src/routes/paymentRoutes.js'), {
        express: { Router: () => mockRouter },
        '../config/prisma': {},
        '../middlewares/auth': {
            authenticate: () => {},
            isAdmin: () => {},
            requirePasswordChanged: () => {},
            checkNotSuspended: () => {}
        },
        '../middlewares/security': { paymentLimiter: () => {} },
        '../services/asaasService': {}
    });

    const res = createMockRes();
    await routes['POST /webhook']({ headers: {}, body: { event: 'PAYMENT_RECEIVED', payment: { customer: 'cus_1' } } }, res);
    assert.equal(res.statusCode, 401);

    if (prevToken !== undefined) process.env.ASAAS_WEBHOOK_TOKEN = prevToken;
    if (prevAlias !== undefined) process.env.ASAAS_WEBHOOK = prevAlias;
});

test('authController: forgotPassword não enumera usuário inexistente e envia link para existente', async () => {
    const crypto = require('node:crypto');
    let emailEnviado = null;

    const jwtStub = {
        sign: (payload, secret) => {
            const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
            const sig = crypto.createHmac('sha256', secret).update(data).digest('base64url');
            return `${data}.${sig}`;
        },
        decode: (tok) => JSON.parse(Buffer.from(tok.split('.')[0], 'base64url').toString('utf8')),
        verify: (tok, secret) => {
            const [data, sig] = tok.split('.');
            const expected = crypto.createHmac('sha256', secret).update(data).digest('base64url');
            if (sig !== expected) throw new Error('invalid signature');
            return JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
        }
    };

    const userFake = { id: 'u-1', email: 'morador@condo.com', nome: 'Carlos', password: '$2b$10$hashAntigo' };

    const authController = loadWithMocks(path.resolve('src/controllers/authController.js'), {
        bcryptjs: { hash: async (p) => `hashed:${p}`, compare: async () => true },
        jsonwebtoken: jwtStub,
        '../config/prisma': {
            user: {
                findUnique: async ({ where }) => {
                    if (where.email === userFake.email || where.id === userFake.id) return userFake;
                    return null;
                },
                update: async ({ data }) => {
                    userFake.password = data.password;
                    return userFake;
                }
            }
        },
        '../middlewares/auth': { getJwtSecret: () => 'segredo-teste-com-mais-de-16-chars' },
        '../services/emailService': {
            sendPasswordResetEmail: async (info) => { emailEnviado = info; }
        }
    });

    const resUnknown = createMockRes();
    await authController.forgotPassword(
        { body: { email: 'naoexiste@condo.com' }, protocol: 'https', get: () => 'gateos.com.br' },
        resUnknown
    );
    assert.equal(resUnknown.statusCode, 200);
    assert.equal(emailEnviado, null);

    const resKnown = createMockRes();
    await authController.forgotPassword(
        { body: { email: 'morador@condo.com' }, protocol: 'https', get: () => 'gateos.com.br' },
        resKnown
    );
    assert.equal(resKnown.statusCode, 200);
    assert.ok(emailEnviado && emailEnviado.resetUrl.includes('#resetToken='));
    assert.ok(!emailEnviado.resetUrl.includes('?resetToken='));

    const token = decodeURIComponent(emailEnviado.resetUrl.split('#resetToken=')[1]);
    const resReset = createMockRes();
    await authController.resetPassword({ body: { token, newPassword: 'novaSenha123' } }, resReset);
    assert.equal(resReset.statusCode, 200);
    assert.equal(userFake.password, 'hashed:novaSenha123');

    // Token de uso único: tentar reutilizar o mesmo token deve falhar com 400
    const resReuse = createMockRes();
    await authController.resetPassword({ body: { token, newPassword: 'outraSenha123' } }, resReuse);
    assert.equal(resReuse.statusCode, 400);
});

test('authController: forgotPassword aplica cooldown por e-mail e respeita DAILY_EMAIL_LIMIT', async () => {
    const prevLimit = process.env.DAILY_EMAIL_LIMIT;
    process.env.DAILY_EMAIL_LIMIT = '1';

    let emailsSent = 0;
    const users = {
        'a@condo.com': { id: 'u-a', email: 'a@condo.com', nome: 'A', password: 'h1' },
        'b@condo.com': { id: 'u-b', email: 'b@condo.com', nome: 'B', password: 'h2' }
    };

    const authController = loadWithMocks(path.resolve('src/controllers/authController.js'), {
        bcryptjs: { hash: async (p) => p, compare: async () => true },
        jsonwebtoken: { sign: () => 'tok' },
        '../config/prisma': {
            user: { findUnique: async ({ where }) => users[where.email] || null }
        },
        '../middlewares/auth': { getJwtSecret: () => 'segredo-teste-com-mais-de-16-chars' },
        '../services/emailService': {
            sendPasswordResetEmail: async () => { emailsSent += 1; }
        }
    });

    const resFirst = createMockRes();
    await authController.forgotPassword({ body: { email: 'a@condo.com' }, protocol: 'https', get: () => 'gateos.com.br' }, resFirst);
    assert.equal(resFirst.statusCode, 200);
    assert.equal(emailsSent, 1);

    // 2a tentativa para o mesmo e-mail: cai no limite diário (1) -> 429; vamos testar cooldown com limite maior
    process.env.DAILY_EMAIL_LIMIT = '10';
    const resCooldown = createMockRes();
    await authController.forgotPassword({ body: { email: 'a@condo.com' }, protocol: 'https', get: () => 'gateos.com.br' }, resCooldown);
    assert.equal(resCooldown.statusCode, 200);
    assert.equal(emailsSent, 1); // não enviou segundo e-mail!

    // Outro e-mail quando DAILY_EMAIL_LIMIT já foi atingido (1): bloqueia com 429
    process.env.DAILY_EMAIL_LIMIT = '1';
    const resDailyCap = createMockRes();
    await authController.forgotPassword({ body: { email: 'b@condo.com' }, protocol: 'https', get: () => 'gateos.com.br' }, resDailyCap);
    assert.equal(resDailyCap.statusCode, 429);
    assert.equal(emailsSent, 1);

    if (prevLimit === undefined) delete process.env.DAILY_EMAIL_LIMIT;
    else process.env.DAILY_EMAIL_LIMIT = prevLimit;
});

test('auth middleware: requirePasswordChanged e checkNotSuspended aplicam bloqueios no backend', async () => {
    const auth = loadWithMocks(path.resolve('src/middlewares/auth.js'), {
        dotenv: { config: () => ({}) },
        jsonwebtoken: { verify: () => ({}) },
        '../config/prisma': {
            condominio: {
                findUnique: async ({ where }) => ({
                    statusPagamento: where.id === 'condo-susp' ? 'SUSPENSO' : 'PENDENTE'
                })
            }
        }
    });

    const resMustChange = createMockRes();
    let next1 = false;
    auth.requirePasswordChanged({ user: { mustChangePassword: true } }, resMustChange, () => { next1 = true; });
    assert.equal(next1, false);
    assert.equal(resMustChange.statusCode, 403);

    const resSusp = createMockRes();
    let next2 = false;
    await auth.checkNotSuspended({ user: { condominioId: 'condo-susp' } }, resSusp, () => { next2 = true; });
    assert.equal(next2, false);
    assert.equal(resSusp.statusCode, 403);

    const resPend = createMockRes();
    let next3 = false;
    await auth.checkNotSuspended({ user: { condominioId: 'condo-pend' } }, resPend, () => { next3 = true; });
    assert.equal(next3, true);
});

test('deviceController: bloqueia MQTT topic injection no serial e mantém payload compatível', async () => {
    let published = null;
    const deviceController = loadWithMocks(path.resolve('src/controllers/deviceController.js'), {
        '../config/prisma': {
            device: {
                findFirst: async () => ({ serialNumber: 'AA:BB:CC:DD:EE:FF', securityCode: '1234' })
            },
            log: { create: async () => ({}) }
        },
        '../config/mqtt': {
            mqttClient: {
                connected: true,
                publish: (topic, msg) => { published = { topic, msg }; }
            }
        }
    });

    for (const badSn of ['AA:BB/cmd', 'SN+1', 'SN#', 'ab']) {
        const resBad = createMockRes();
        await deviceController.cadastrarDispositivo(
            { body: { nomeAmigavel: 'Portão', serialNumber: badSn }, user: { condominioId: 'c1' } },
            resBad
        );
        assert.equal(resBad.statusCode, 400);
    }

    const resOpen = createMockRes();
    await deviceController.abrirPortao(
        { params: { sn: 'aa:bb:cc:dd:ee:ff' }, user: { id: 'u1', condominioId: 'c1' } },
        resOpen
    );
    assert.equal(resOpen.statusCode, 200);
    assert.deepEqual(published, {
        topic: 'gate/AA:BB:CC:DD:EE:FF/cmd',
        msg: '1234:ABRIR_PORTAO_AGORA'
    });
});

test('authController: superLogin valida credenciais com timingSafeEqual', () => {
    const prevEmail = process.env.SUPER_ADMIN_EMAIL;
    const prevPass = process.env.SUPER_ADMIN_PASS;
    process.env.SUPER_ADMIN_EMAIL = 'master@gateos.com.br';
    process.env.SUPER_ADMIN_PASS = 'SenhaMasterForte!123';

    const authController = loadWithMocks(path.resolve('src/controllers/authController.js'), {
        bcryptjs: { hash: async (p) => p, compare: async () => true },
        jsonwebtoken: { sign: () => 'jwt-master' },
        '../config/prisma': {},
        '../middlewares/auth': {
            getJwtSecret: () => 'segredo-teste-com-mais-de-16-chars',
            getSuperAdminPassFingerprint: () => 'fp-master-123456'
        },
        '../services/emailService': {}
    });

    const resFail = createMockRes();
    authController.superLogin({ body: { email: 'master@gateos.com.br', password: 'errada' } }, resFail);
    assert.equal(resFail.statusCode, 401);

    const resOk = createMockRes();
    authController.superLogin({ body: { email: 'master@gateos.com.br', password: 'SenhaMasterForte!123' } }, resOk);
    assert.equal(resOk.statusCode, 200);
    assert.equal(resOk.body.token, 'jwt-master');

    if (prevEmail === undefined) delete process.env.SUPER_ADMIN_EMAIL;
    else process.env.SUPER_ADMIN_EMAIL = prevEmail;
    if (prevPass === undefined) delete process.env.SUPER_ADMIN_PASS;
    else process.env.SUPER_ADMIN_PASS = prevPass;
});

test('otaRoutes: bloqueia sem X-OTA-Token e serve .bin.gz bruto sem Content-Encoding', async () => {
    const fs = require('fs');
    const os = require('os');
    const zlib = require('zlib');
    const { handleFirmwareDownload } = require(path.resolve('src/routes/otaRoutes.js'));

    const prevToken = process.env.OTA_DOWNLOAD_TOKEN;
    const prevPath = process.env.OTA_FIRMWARE_PATH;
    const tmpGz = path.join(os.tmpdir(), `gateos-test-fw-${Date.now()}.bin.gz`);
    const sampleGz = zlib.gzipSync(Buffer.from('GATEOS_FAKE_FIRMWARE'), { level: 9 });
    fs.writeFileSync(tmpGz, sampleGz);

    process.env.OTA_DOWNLOAD_TOKEN = 'token-ota-teste-super-seguro';
    process.env.OTA_FIRMWARE_PATH = tmpGz;

    try {
        const makeRes = () => {
            const headers = {};
            return {
                statusCode: 200,
                headers,
                body: null,
                ended: false,
                setHeader(k, v) { headers[k.toLowerCase()] = v; },
                removeHeader(k) { delete headers[k.toLowerCase()]; },
                status(code) { this.statusCode = code; return this; },
                json(payload) { this.body = payload; return this; },
                end() { this.ended = true; return this; }
            };
        };

        // Sem token -> 401
        const resNoToken = makeRes();
        await handleFirmwareDownload({ method: 'HEAD', get: () => '' }, resNoToken);
        assert.equal(resNoToken.statusCode, 401);

        // Token errado -> 401
        const resBadToken = makeRes();
        await handleFirmwareDownload({ method: 'HEAD', get: () => 'token-errado' }, resBadToken);
        assert.equal(resBadToken.statusCode, 401);

        // Token válido (HEAD) -> 200, octet-stream e SEM Content-Encoding
        const resOk = makeRes();
        await handleFirmwareDownload(
            { method: 'HEAD', get: (h) => (h.toLowerCase() === 'x-ota-token' ? 'token-ota-teste-super-seguro' : '') },
            resOk
        );
        assert.equal(resOk.statusCode, 200);
        assert.equal(resOk.headers['content-type'], 'application/octet-stream');
        assert.equal(resOk.headers['content-length'], String(sampleGz.length));
        assert.equal(resOk.headers['content-encoding'], undefined);
        assert.equal(resOk.ended, true);
    } finally {
        fs.rmSync(tmpGz, { force: true });
        if (prevToken === undefined) delete process.env.OTA_DOWNLOAD_TOKEN;
        else process.env.OTA_DOWNLOAD_TOKEN = prevToken;
        if (prevPath === undefined) delete process.env.OTA_FIRMWARE_PATH;
        else process.env.OTA_FIRMWARE_PATH = prevPath;
    }
});

test('firmwareService: valida magic byte ESP8266, compacta em .bin.gz e aciona trava >920KB/>450KB', async () => {
    const fs = require('fs');
    const os = require('os');
    const crypto = require('crypto');
    const firmwareService = require(path.resolve('src/services/firmwareService.js'));

    const prevPath = process.env.OTA_FIRMWARE_PATH;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gateos-fw-svc-'));
    process.env.OTA_FIRMWARE_PATH = path.join(tmpDir, 'ControlePortao.ino.bin.gz');

    try {
        // Arquivo sem magic byte 0xE9 deve ser rejeitado
        const invalidRes = await firmwareService.saveFirmware(Buffer.from('TEXTO_INVALIDO_NAO_E_BINARIO'));
        assert.equal(invalidRes.ok, false);

        // .bin ESP8266 válido (começa com 0xE9) dentro do limite -> compacta e salva
        const validBin = Buffer.alloc(100 * 1024, 0x41);
        validBin[0] = 0xe9;
        const okRes = await firmwareService.saveFirmware(validBin, { version: '2.1.1', originalName: 'ControlePortao.ino.bin' });
        assert.equal(okRes.ok, true);
        assert.equal(okRes.metadata.version, '2.1.1');
        assert.equal(okRes.metadata.binBytes, 100 * 1024);
        assert.ok(okRes.metadata.gzBytes < 100 * 1024);

        const savedInfo = await firmwareService.getFirmwareInfo();
        assert.equal(savedInfo.version, '2.1.1');
        assert.equal(savedInfo.binBytes, 100 * 1024);

        // Binário aleatório (incompressível) de 460 KB -> excede trava de 450 KB no .bin.gz e 920 KB no total
        const hugeBin = crypto.randomBytes(460 * 1024);
        hugeBin[0] = 0xe9;
        const blockedRes = await firmwareService.saveFirmware(hugeBin);
        assert.equal(blockedRes.ok, false);
        assert.ok(Array.isArray(blockedRes.details) && blockedRes.details.length >= 1);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
        if (prevPath === undefined) delete process.env.OTA_FIRMWARE_PATH;
        else process.env.OTA_FIRMWARE_PATH = prevPath;
    }
});

test('SEC-01: webhook Asaas não reativa condomínio SUSPENSO e /checkout aplica checkNotSuspended', async () => {
    const prevToken = process.env.ASAAS_WEBHOOK_TOKEN;
    process.env.ASAAS_WEBHOOK_TOKEN = 'wh-token-seguro';

    let updated = false;
    const middlewaresByRoute = {};
    const routes = {};
    const mockRouter = {
        post(route, ...handlers) {
            middlewaresByRoute[`POST ${route}`] = handlers.slice(0, -1);
            routes[`POST ${route}`] = handlers[handlers.length - 1];
        },
        get(route, ...handlers) {
            middlewaresByRoute[`GET ${route}`] = handlers.slice(0, -1);
            routes[`GET ${route}`] = handlers[handlers.length - 1];
        }
    };

    const mwAuth = {
        authenticate: () => {},
        isAdmin: () => {},
        requirePasswordChanged: () => {},
        checkNotSuspended: () => {}
    };

    loadWithMocks(path.resolve('src/routes/paymentRoutes.js'), {
        express: { Router: () => mockRouter },
        '../config/prisma': {
            condominio: {
                findFirst: async () => ({ id: 'c-susp', statusPagamento: 'SUSPENSO' }),
                update: async () => { updated = true; }
            }
        },
        '../middlewares/auth': mwAuth,
        '../middlewares/security': { paymentLimiter: () => {} },
        '../services/asaasService': {}
    });

    assert.ok(middlewaresByRoute['POST /checkout'].includes(mwAuth.requirePasswordChanged));
    assert.ok(middlewaresByRoute['POST /checkout'].includes(mwAuth.checkNotSuspended));
    assert.ok(middlewaresByRoute['GET /resumo'].includes(mwAuth.requirePasswordChanged));

    const res = createMockRes();
    await routes['POST /webhook'](
        {
            headers: { 'asaas-access-token': 'wh-token-seguro' },
            body: { event: 'PAYMENT_RECEIVED', payment: { customer: 'cus_susp' } }
        },
        res
    );
    await new Promise((r) => setImmediate(r));
    assert.equal(res.statusCode, 200);
    assert.equal(updated, false);

    if (prevToken === undefined) delete process.env.ASAAS_WEBHOOK_TOKEN;
    else process.env.ASAAS_WEBHOOK_TOKEN = prevToken;
});

test('SEC-02: authenticate revoga JWT antigo após incremento de tokenVersion ou troca de SUPER_ADMIN_PASS', async () => {
    const prevMasterPass = process.env.SUPER_ADMIN_PASS;
    process.env.SUPER_ADMIN_PASS = 'SenhaMasterAtual!1';

    let decodedPayload = { id: 'u1', tv: 0 };
    const auth = loadWithMocks(path.resolve('src/middlewares/auth.js'), {
        dotenv: { config: () => ({}) },
        jsonwebtoken: { verify: () => decodedPayload },
        '../config/prisma': {
            user: {
                findUnique: async () => ({
                    id: 'u1',
                    email: 'u1@condo.com',
                    role: 'morador',
                    condominioId: 'c1',
                    mustChangePassword: false,
                    tokenVersion: 1
                })
            }
        }
    });

    // Token antigo (tv=0) com user.tokenVersion=1 -> 401
    const resRevoked = createMockRes();
    let nextCalled = false;
    await auth.authenticate({ headers: { authorization: 'Bearer tok-antigo' } }, resRevoked, () => { nextCalled = true; });
    assert.equal(nextCalled, false);
    assert.equal(resRevoked.statusCode, 401);

    // Token atualizado (tv=1) -> passa
    decodedPayload = { id: 'u1', tv: 1 };
    const resValid = createMockRes();
    await auth.authenticate({ headers: { authorization: 'Bearer tok-novo' } }, resValid, () => { nextCalled = true; });
    assert.equal(nextCalled, true);

    // SuperAdmin com fingerprint de senha antiga -> 401
    decodedPayload = { id: 'cortex-master', role: 'superadmin', pv: auth.getSuperAdminPassFingerprint('SenhaMasterAntiga!') };
    const resSuperOld = createMockRes();
    let superNext = false;
    await auth.authenticate({ headers: { authorization: 'Bearer tok-super-old' } }, resSuperOld, () => { superNext = true; });
    assert.equal(superNext, false);
    assert.equal(resSuperOld.statusCode, 401);

    if (prevMasterPass === undefined) delete process.env.SUPER_ADMIN_PASS;
    else process.env.SUPER_ADMIN_PASS = prevMasterPass;
});

test('SEC-05/07/08/11: trava de unidades/CNPJ, fail-closed FRONTEND_URL em prod e securityCode obrigatório', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevFront = process.env.FRONTEND_URL;

    const authController = loadWithMocks(path.resolve('src/controllers/authController.js'), {
        bcryptjs: { hash: async (p) => p, compare: async () => true },
        jsonwebtoken: { sign: () => 'tok' },
        '../config/prisma': {
            user: {
                findUnique: async ({ where }) => (where.email === 'ok@condo.com' ? { id: 'u1', email: 'ok@condo.com', password: 'h' } : null)
            },
            condominio: {
                findFirst: async ({ where }) => (where.cnpj === '12345678000199' ? { id: 'dup' } : null)
            }
        },
        '../middlewares/auth': {
            getJwtSecret: () => 'segredo-teste-com-mais-de-16-chars',
            getSuperAdminPassFingerprint: () => 'fp'
        },
        '../services/emailService': { sendPasswordResetEmail: async () => {} }
    });

    // qtdUnidades acima do teto (5000) -> 400
    const resTooMany = createMockRes();
    await authController.register({
        body: { tipo: 'novo_condominio', email: 'a@b.com', password: 'Password123', nomeCondominio: 'Teste', qtdUnidades: 99999 }
    }, resTooMany);
    assert.equal(resTooMany.statusCode, 400);

    // CNPJ duplicado -> 409
    const resDupCnpj = createMockRes();
    await authController.register({
        body: { tipo: 'novo_condominio', email: 'a@b.com', password: 'Password123', nomeCondominio: 'Teste', cnpj: '12.345.678/0001-99', qtdUnidades: 10 }
    }, resDupCnpj);
    assert.equal(resDupCnpj.statusCode, 409);

    // Produção sem FRONTEND_URL -> falha fechada (500) em vez de confiar no Host header
    process.env.NODE_ENV = 'production';
    delete process.env.FRONTEND_URL;
    const resNoFront = createMockRes();
    await authController.forgotPassword(
        { body: { email: 'ok@condo.com' }, protocol: 'https', get: () => 'atacante.evil' },
        resNoFront
    );
    assert.equal(resNoFront.statusCode, 500);

    // deviceController exige securityCode >= 4 chars (sem fallback '1234')
    const deviceController = loadWithMocks(path.resolve('src/controllers/deviceController.js'), {
        '../config/prisma': {},
        '../config/mqtt': { mqttClient: { connected: true } }
    });
    const resNoPin = createMockRes();
    await deviceController.cadastrarDispositivo(
        { body: { nomeAmigavel: 'Portão', serialNumber: 'AA:BB:CC:DD:EE:FF', securityCode: '' }, user: { condominioId: 'c1' } },
        resNoPin
    );
    assert.equal(resNoPin.statusCode, 400);

    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevFront === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = prevFront;
});

test('Hardening extra: lockout anti brute-force por conta, senha atual obrigatória e filtro prototype pollution', async () => {
    const security = require(path.resolve('src/middlewares/security.js'));

    // 1. Prototype pollution filtrado em sanitizeInput
    const rawJson = JSON.parse('{"nome":"Ok","__proto__":{"isAdmin":true},"constructor":{"polluted":1}}');
    const reqPoll = { body: rawJson };
    security.sanitizeInput(reqPoll, {}, () => {});
    assert.equal(Object.prototype.hasOwnProperty.call(reqPoll.body, '__proto__'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(reqPoll.body, 'constructor'), false);
    assert.equal(reqPoll.body.nome, 'Ok');

    // 2. Lockout por conta após 10 falhas em superLogin (brute-force distribuído)
    const prevEmail = process.env.SUPER_ADMIN_EMAIL;
    const prevPass = process.env.SUPER_ADMIN_PASS;
    process.env.SUPER_ADMIN_EMAIL = 'lock-test@gateos.com.br';
    process.env.SUPER_ADMIN_PASS = 'SenhaRealMaster!99';

    const authController = loadWithMocks(path.resolve('src/controllers/authController.js'), {
        bcryptjs: {
            hash: async (p) => `hashed:${p}`,
            compare: async (plain, hashed) => hashed === `hashed:${plain}`
        },
        jsonwebtoken: { sign: () => 'jwt-novo' },
        '../config/prisma': {
            user: {
                findUnique: async () => ({
                    id: 'u-chg',
                    email: 'u@condo.com',
                    role: 'morador',
                    condominioId: 'c1',
                    password: 'hashed:SenhaAtual123',
                    mustChangePassword: false,
                    tokenVersion: 0
                }),
                update: async () => ({ tokenVersion: 1 })
            }
        },
        '../middlewares/auth': {
            getJwtSecret: () => 'segredo-teste-com-mais-de-16-chars',
            getSuperAdminPassFingerprint: () => 'fp-master-123456'
        },
        '../services/emailService': {}
    });

    for (let i = 0; i < 10; i++) {
        const resFail = createMockRes();
        authController.superLogin({ body: { email: 'lock-test@gateos.com.br', password: 'errada' } }, resFail);
        assert.equal(resFail.statusCode, 401);
    }
    const resLocked = createMockRes();
    authController.superLogin({ body: { email: 'lock-test@gateos.com.br', password: 'SenhaRealMaster!99' } }, resLocked);
    assert.equal(resLocked.statusCode, 429);

    // 3. Troca voluntária de senha exige currentPassword válida
    const resNoCur = createMockRes();
    await authController.changeInitialPassword(
        { user: { id: 'u-chg' }, body: { newPassword: 'NovaSenha456' } },
        resNoCur
    );
    assert.equal(resNoCur.statusCode, 401);

    const resOkCur = createMockRes();
    await authController.changeInitialPassword(
        { user: { id: 'u-chg' }, body: { currentPassword: 'SenhaAtual123', newPassword: 'NovaSenha456' } },
        resOkCur
    );
    assert.equal(resOkCur.statusCode, 200);
    assert.equal(resOkCur.body.token, 'jwt-novo');

    if (prevEmail === undefined) delete process.env.SUPER_ADMIN_EMAIL;
    else process.env.SUPER_ADMIN_EMAIL = prevEmail;
    if (prevPass === undefined) delete process.env.SUPER_ADMIN_PASS;
    else process.env.SUPER_ADMIN_PASS = prevPass;
});
