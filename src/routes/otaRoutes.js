const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const router = express.Router();

function isTokenValid(received, expected) {
    if (typeof received !== 'string' || typeof expected !== 'string') return false;
    if (!received.length || !expected.length) return false;
    const hashReceived = crypto.createHash('sha256').update(received, 'utf8').digest();
    const hashExpected = crypto.createHash('sha256').update(expected, 'utf8').digest();
    return crypto.timingSafeEqual(hashReceived, hashExpected);
}

async function handleFirmwareDownload(req, res) {
    const expectedToken = (process.env.OTA_DOWNLOAD_TOKEN || '').trim();
    if (!expectedToken) {
        return res.status(503).json({ error: 'OTA não configurado no servidor.' });
    }

    const receivedToken = (req.get('X-OTA-Token') || '').trim();
    if (!isTokenValid(receivedToken, expectedToken)) {
        return res.status(401).json({ error: 'Token OTA inválido ou ausente.' });
    }

    const firmwarePath = process.env.OTA_FIRMWARE_PATH
        ? path.resolve(process.env.OTA_FIRMWARE_PATH)
        : path.join(__dirname, '../../firmware/ControlePortao.ino.bin.gz');

    let stat;
    try {
        stat = await fs.promises.stat(firmwarePath);
        if (!stat.isFile()) {
            return res.status(404).json({ error: 'Firmware OTA não encontrado.' });
        }
    } catch {
        return res.status(404).json({ error: 'Firmware OTA não encontrado.' });
    }

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Content-Disposition', 'attachment; filename="ControlePortao.ino.bin.gz"');
    res.removeHeader('Content-Encoding');

    if (req.method === 'HEAD') {
        return res.status(200).end();
    }

    const stream = fs.createReadStream(firmwarePath);
    stream.on('error', (err) => {
        console.error('[OTA] Erro ao ler firmware:', err.message);
        if (!res.headersSent) {
            res.status(500).json({ error: 'Erro ao ler firmware OTA.' });
        } else {
            res.end();
        }
    });
    stream.pipe(res);
}

router.get('/firmware.bin.gz', handleFirmwareDownload);
router.head('/firmware.bin.gz', handleFirmwareDownload);

module.exports = router;
module.exports.handleFirmwareDownload = handleFirmwareDownload;
