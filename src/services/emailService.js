const nodemailer = require('nodemailer');

let cachedTransporter = null;
let cachedConfigKey = '';

function getTransporter() {
    const host = process.env.SMTP_HOST;
    const port = Number(process.env.SMTP_PORT) || 587;
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;

    if (!host || !user || !pass) {
        throw new Error('Serviço SMTP não configurado (SMTP_HOST, SMTP_USER, SMTP_PASS).');
    }

    const configKey = `${host}:${port}:${user}:${pass}`;
    if (!cachedTransporter || cachedConfigKey !== configKey) {
        cachedTransporter = nodemailer.createTransport({
            host,
            port,
            secure: port === 465,
            connectionTimeout: 10000,
            greetingTimeout: 10000,
            socketTimeout: 10000,
            auth: { user, pass }
        });
        cachedConfigKey = configKey;
    }

    return cachedTransporter;
}

function escapeHtml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

exports.sendPasswordResetEmail = async ({ to, nome, resetUrl }) => {
    const transporter = getTransporter();
    const from = process.env.SMTP_FROM || `GateOS <${process.env.SMTP_USER}>`;
    const saudacaoTexto = nome ? `Olá, ${nome}` : 'Olá';
    const saudacaoHtml = nome ? `Olá, ${escapeHtml(nome)}` : 'Olá';
    const safeUrl = escapeHtml(resetUrl);

    const text = [
        `${saudacaoTexto},`,
        '',
        'Recebemos uma solicitação para redefinir a senha da sua conta GateOS.',
        'Acesse o link abaixo para criar uma nova senha (válido por 15 minutos):',
        resetUrl,
        '',
        'Se você não solicitou esta alteração, ignore este e-mail com segurança.'
    ].join('\n');

    const html = `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background:#0b0d10; color:#edf0f5; padding:32px 16px;">
            <div style="max-width:480px; margin:0 auto; background:#12151b; border:1px solid #242934; border-radius:10px; padding:28px;">
                <h2 style="margin:0 0 12px; font-size:18px; color:#edf0f5;">GateOS · Recuperação de senha</h2>
                <p style="margin:0 0 14px; font-size:14px; color:#8b93a5; line-height:1.6;">
                    ${saudacaoHtml}, recebemos uma solicitação para redefinir a senha da sua conta.
                </p>
                <p style="margin:0 0 22px; font-size:14px; color:#8b93a5; line-height:1.6;">
                    Clique no botão abaixo para definir uma nova senha. Este link expira em <strong>15 minutos</strong> e só pode ser usado uma vez.
                </p>
                <a href="${safeUrl}" style="display:inline-block; background:#edf0f5; color:#0b0d10; text-decoration:none; font-weight:600; font-size:14px; padding:11px 20px; border-radius:6px;">
                    Redefinir senha
                </a>
                <p style="margin:22px 0 0; font-size:12px; color:#5d6575; line-height:1.5;">
                    Se o botão não funcionar, copie e cole este endereço no navegador:<br>
                    <span style="color:#8b93a5; word-break:break-all;">${safeUrl}</span>
                </p>
                <hr style="border:none; border-top:1px solid #242934; margin:22px 0;">
                <p style="margin:0; font-size:12px; color:#5d6575;">
                    Caso não tenha solicitado a redefinição, nenhuma ação é necessária.
                </p>
            </div>
        </div>
    `;

    await transporter.sendMail({
        from,
        to,
        subject: 'GateOS — Redefinição de senha',
        text,
        html
    });
};
