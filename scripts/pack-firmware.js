const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const FLASH_LIMIT_KB = 936;
const MAX_TOTAL_KB = 920;
const MAX_GZ_KB = 450;

const KB = 1024;
const FLASH_LIMIT_BYTES = FLASH_LIMIT_KB * KB;
const MAX_TOTAL_BYTES = MAX_TOTAL_KB * KB;
const MAX_GZ_BYTES = MAX_GZ_KB * KB;

const defaultInput = path.resolve(
    __dirname,
    '../ControlePortao/build/esp8266.esp8266.generic/ControlePortao.ino.bin'
);
const inputPath = process.argv[2] ? path.resolve(process.argv[2]) : defaultInput;
const outputDir = path.resolve(__dirname, '../firmware');
const outputPath = path.join(outputDir, 'ControlePortao.ino.bin.gz');

if (!fs.existsSync(inputPath)) {
    console.error(`[ERRO] Binário não encontrado em: ${inputPath}`);
    console.error('Execute "Sketch -> Exportar Binário Compilado" no Arduino IDE antes de rodar npm run firmware:pack.');
    process.exit(1);
}

const binBuffer = fs.readFileSync(inputPath);
const gzBuffer = zlib.gzipSync(binBuffer, { level: 9 });

fs.mkdirSync(outputDir, { recursive: true });
fs.writeFileSync(outputPath, gzBuffer);

const binBytes = binBuffer.length;
const gzBytes = gzBuffer.length;
const totalBytes = binBytes + gzBytes;
const marginBytes = FLASH_LIMIT_BYTES - totalBytes;

const fmtKb = (bytes) => `${(bytes / KB).toFixed(2)} KB (${bytes.toLocaleString('en-US')} bytes)`;
const ratio = ((1 - gzBytes / binBytes) * 100).toFixed(1);

console.log('============================================================');
console.log(' GateOS OTA Packager (.bin -> .bin.gz | Gzip nível 9)');
console.log('============================================================');
console.log(` Origem (.bin)     : ${inputPath}`);
console.log(` Destino (.bin.gz) : ${outputPath}`);
console.log('------------------------------------------------------------');
console.log(` Tamanho .bin      : ${fmtKb(binBytes)}`);
console.log(` Tamanho .bin.gz   : ${fmtKb(gzBytes)}  (-${ratio}%)`);
console.log(` Soma (.bin + .gz) : ${fmtKb(totalBytes)}`);
console.log(` Limite 1MB FS:64K : ${FLASH_LIMIT_KB}.00 KB (${FLASH_LIMIT_BYTES.toLocaleString('en-US')} bytes)`);
console.log(` Folga restante    : ${fmtKb(marginBytes)}`);
console.log('============================================================');

const failures = [];
if (totalBytes > MAX_TOTAL_BYTES) {
    failures.push(
        `Soma (.bin + .bin.gz) de ${(totalBytes / KB).toFixed(2)} KB excede a trava de segurança de ${MAX_TOTAL_KB} KB!`
    );
}
if (gzBytes > MAX_GZ_BYTES) {
    failures.push(
        `Arquivo .bin.gz de ${(gzBytes / KB).toFixed(2)} KB excede a trava de segurança de ${MAX_GZ_KB} KB!`
    );
}

if (failures.length > 0) {
    console.error('\n[TRAVA DE SEGURANÇA ACIONADA - NÃO SUBA ESTE FIRMWARE!]');
    for (const msg of failures) {
        console.error(` - ${msg}`);
    }
    console.error('Um firmware acima desse limite pode falhar no OTA em campo em placas ESP-01S de 1MB.');
    process.exit(1);
}

console.log('\n[OK] Firmware dentro dos limites seguros para OTA em ESP-01S 1MB (FS:64KB OTA:~470KB).');
