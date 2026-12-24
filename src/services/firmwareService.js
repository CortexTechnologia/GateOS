const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const KB = 1024;
const FLASH_LIMIT_KB = 936;
const MAX_TOTAL_KB = 920;
const MAX_GZ_KB = 450;

const FLASH_LIMIT_BYTES = FLASH_LIMIT_KB * KB;
const MAX_TOTAL_BYTES = MAX_TOTAL_KB * KB;
const MAX_GZ_BYTES = MAX_GZ_KB * KB;
const MAX_UNCOMPRESSED_BYTES = 2 * 1024 * 1024;

function getFirmwarePath() {
    return process.env.OTA_FIRMWARE_PATH
        ? path.resolve(process.env.OTA_FIRMWARE_PATH)
        : path.join(__dirname, '../../firmware/ControlePortao.ino.bin.gz');
}

function getMetadataPath() {
    return path.join(path.dirname(getFirmwarePath()), 'metadata.json');
}

function prepareFirmwareBuffer(rawBuffer) {
    if (!Buffer.isBuffer(rawBuffer) || rawBuffer.length < 16) {
        return {
            ok: false,
            error: 'Arquivo vazio ou inválido. Envie o ControlePortao.ino.bin gerado pelo Arduino IDE.'
        };
    }

    let binBuffer;
    let gzBuffer;

    const isGzip = rawBuffer[0] === 0x1f && rawBuffer[1] === 0x8b;
    const isEsp8266Bin = rawBuffer[0] === 0xe9;

    if (isGzip) {
        try {
            binBuffer = zlib.gunzipSync(rawBuffer, { maxOutputLength: MAX_UNCOMPRESSED_BYTES });
        } catch {
            return {
                ok: false,
                error: 'Arquivo .bin.gz corrompido ou grande demais para descompressão.'
            };
        }
        if (!binBuffer.length || binBuffer[0] !== 0xe9) {
            return {
                ok: false,
                error: 'O conteúdo dentro do .bin.gz não é um firmware ESP8266 válido (magic byte 0xE9 ausente).'
            };
        }
        gzBuffer = rawBuffer;
    } else if (isEsp8266Bin) {
        binBuffer = rawBuffer;
        gzBuffer = zlib.gzipSync(binBuffer, { level: 9 });
    } else {
        return {
            ok: false,
            error: 'Arquivo inválido. Selecione o ControlePortao.ino.bin (ESP8266) gerado em "Exportar Binário Compilado".'
        };
    }

    const binBytes = binBuffer.length;
    const gzBytes = gzBuffer.length;
    const totalBytes = binBytes + gzBytes;
    const marginBytes = FLASH_LIMIT_BYTES - totalBytes;
    const sha256 = crypto.createHash('sha256').update(gzBuffer).digest('hex');

    const metrics = {
        binBytes,
        gzBytes,
        totalBytes,
        flashLimitBytes: FLASH_LIMIT_BYTES,
        marginBytes,
        binKb: Number((binBytes / KB).toFixed(2)),
        gzKb: Number((gzBytes / KB).toFixed(2)),
        totalKb: Number((totalBytes / KB).toFixed(2)),
        marginKb: Number((marginBytes / KB).toFixed(2)),
        compressionRatioPct: Number(((1 - gzBytes / binBytes) * 100).toFixed(1)),
        sha256
    };

    const errors = [];
    if (totalBytes > MAX_TOTAL_BYTES) {
        errors.push(
            `Soma (.bin + .bin.gz) de ${metrics.totalKb} KB excede a trava de segurança de ${MAX_TOTAL_KB} KB.`
        );
    }
    if (gzBytes > MAX_GZ_BYTES) {
        errors.push(
            `Arquivo .bin.gz de ${metrics.gzKb} KB excede a trava de segurança de ${MAX_GZ_KB} KB.`
        );
    }

    if (errors.length > 0) {
        return {
            ok: false,
            error: 'Trava de segurança acionada: firmware excede o limite seguro para OTA em ESP-01S 1MB.',
            details: errors,
            metrics
        };
    }

    return { ok: true, gzBuffer, metrics };
}

async function saveFirmware(rawBuffer, options = {}) {
    const prepared = prepareFirmwareBuffer(rawBuffer);
    if (!prepared.ok) {
        return prepared;
    }

    const firmwarePath = getFirmwarePath();
    const firmwareDir = path.dirname(firmwarePath);
    const metadataPath = getMetadataPath();

    await fs.promises.mkdir(firmwareDir, { recursive: true });

    const tmpFirmwarePath = `${firmwarePath}.tmp-${process.pid}-${Date.now()}`;
    await fs.promises.writeFile(tmpFirmwarePath, prepared.gzBuffer);
    await fs.promises.rename(tmpFirmwarePath, firmwarePath);

    const rawVersion = typeof options.version === 'string' ? options.version.trim() : '';
    const version = /^[a-zA-Z0-9._-]{1,32}$/.test(rawVersion) ? rawVersion : null;
    const rawName = typeof options.originalName === 'string' ? path.basename(options.originalName.trim()) : '';
    const originalName = rawName ? rawName.slice(0, 80) : 'ControlePortao.ino.bin';

    const metadata = {
        version,
        originalName,
        uploadedAt: new Date().toISOString(),
        ...prepared.metrics
    };

    const tmpMetaPath = `${metadataPath}.tmp-${process.pid}-${Date.now()}`;
    await fs.promises.writeFile(tmpMetaPath, JSON.stringify(metadata, null, 2), 'utf8');
    await fs.promises.rename(tmpMetaPath, metadataPath);

    return { ok: true, metadata };
}

async function getFirmwareInfo() {
    const firmwarePath = getFirmwarePath();
    const metadataPath = getMetadataPath();

    let stat;
    try {
        stat = await fs.promises.stat(firmwarePath);
        if (!stat.isFile()) return null;
    } catch {
        return null;
    }

    let meta = null;
    try {
        const content = await fs.promises.readFile(metadataPath, 'utf8');
        meta = JSON.parse(content);
    } catch {
        // Metadados opcionais (ex.: arquivo enviado antes do upload via painel)
    }

    if (meta && typeof meta === 'object') {
        return {
            ...meta,
            gzBytes: stat.size,
            gzKb: Number((stat.size / KB).toFixed(2)),
            updatedAt: meta.uploadedAt || stat.mtime.toISOString()
        };
    }

    return {
        version: null,
        originalName: path.basename(firmwarePath),
        uploadedAt: stat.mtime.toISOString(),
        gzBytes: stat.size,
        gzKb: Number((stat.size / KB).toFixed(2)),
        binBytes: null,
        binKb: null,
        totalBytes: null,
        totalKb: null,
        marginKb: null,
        flashLimitBytes: FLASH_LIMIT_BYTES,
        sha256: null
    };
}

module.exports = {
    FLASH_LIMIT_KB,
    MAX_TOTAL_KB,
    MAX_GZ_KB,
    FLASH_LIMIT_BYTES,
    MAX_TOTAL_BYTES,
    MAX_GZ_BYTES,
    getFirmwarePath,
    getMetadataPath,
    prepareFirmwareBuffer,
    saveFirmware,
    getFirmwareInfo
};
