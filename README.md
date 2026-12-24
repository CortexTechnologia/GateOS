# GateOS — Sistema de Controle de Acesso IoT

> **Plataforma de Controle de Acesso Multi-Condomínio (Pro) e Residencial (Home)**

O **GateOS** é uma solução *end-to-end* para acionamento, atualização OTA e auditoria de portões eletrônicos via nuvem, composta por hardware ESP8266/ESP-01S, API REST em Node.js 20, PostgreSQL (Prisma ORM), broker **Eclipse Mosquitto próprio com TLS 1.2+**, cobrança recorrente via Asaas, recuperação de senha via SMTP/Resend e interface Web PWA.

---

## Arquitetura e Funcionalidades

1. **Hardware IoT (`ControlePortao/` — Firmware `v2.3.0`):**
   * Módulo ESP8266 / ESP-01S ligado na entrada botoeira do motor (`BOT`/`GND`, contato seco) ou via **controle remoto RF soldado nos bornes `NA`/`COM` do relé** (`#define PINO_RELE 3`, preservado contra pulsos indevidos no boot).
   * **Portal Cativo próprio** (`ControlePortao/portal_html.h`, minificado/offline-first, com visualização de senha): rede `GateOS_Setup` (senha `12345678`), abre apenas em placa virgem ou após **Hard Reset** (4 ciclos rápidos de energia). Inclui seletor **Contato Seco / Controle RF** com botões **Aprender (7s)** e **Testar (1s)** sem sair da tela de configuração.
   * **Modo Condomínio (GateOS Pro):** conecta ao broker próprio `mqtt.gateos.com.br:8883` sobre **TLS 1.2+** validado por `BearSSL::X509List` (`ISRG Root X1` + sincronização NTP automática), usando `ClientID = MAC Address`, LWT (`ONLINE - v2.3.0` / `OFFLINE`) e payload autenticado `${securityCode}:ABRIR_PORTAO_AGORA`.
   * **Atualização OTA segura em `.bin.gz`:** recebe `${securityCode}:ATUALIZAR_FIRMWARE` via MQTT, desconecta a sessão TLS do MQTT para liberar RAM, baixa o binário compactado em `https://gateos.com.br/ota/firmware.bin.gz` validando TLS (`ISRG Root X1`, sem `setInsecure()`) com header `X-OTA-Token`, e o bootloader `eboot` descompacta no reboot (cabe em ESP-01S **1MB `FS:64KB`**).
   * **Modo Casa (GateOS Home):** integração direta com Alexa e Google Home via Sinric Pro (`GarageDoor`).

2. **Broker MQTT Próprio (`mosquitto/`):**
   * Container `eclipse-mosquitto:2` na mesma rede interna Docker do backend.
   * Listener interno `1883` acessível **somente** pelo container `gateos-app` (`mqtt://mosquitto:1883`, **não exposto no host nem no UFW**).
   * Listener externo `8883` com TLS 1.2+ (certificado Let's Encrypt renovado automaticamente via Certbot deploy hook).
   * `allow_anonymous false`, arquivo de senhas (`passwd` fora do Git) e ACL estrita ([mosquitto/config/acl.conf](mosquitto/config/acl.conf)):
     * `gateos_backend`: `topic readwrite gate/#`
     * Dispositivos IoT: `pattern read gate/%c/cmd` e `pattern write gate/%c/status` (isolamento por ClientID = MAC, bloqueando wildcard `gate/+/cmd` e spoofing de status cross-tenant).

3. **Backend Cloud (`src/`):**
   * API REST em Node.js 20 + Express 5 + Prisma ORM (PostgreSQL 16).
   * **Autenticação e Ciclo de Vida de Sessão:** JWT (`7d` usuários, `8h` SuperAdmin) com revogação imediata via `tokenVersion` no banco ao trocar/redefinir senha, fingerprint da `SUPER_ADMIN_PASS` para sessões Master, exigência de `currentPassword` na troca voluntária e lockout anti brute-force distribuído por conta (10 falhas → bloqueio de 15 min).
   * **Recuperação de senha (Nodemailer + Resend):** token JWT de uso único (15 min) enviado via fragmento `#resetToken=...` (não entra nos logs do Nginx), sem enumeração de contas, cooldown de 2 min por destinatário e limite diário (`DAILY_EMAIL_LIMIT`).
   * **OTA & Gestão Master (`/cortex-api`):** upload de `ControlePortao.ino.bin` direto no painel Cortex Master (`POST /cortex-api/ota/firmware`), com validação de magic byte ESP8266 (`0xE9`), compactação automática Gzip nível 9, trava de tamanho (`<= 920 KB` soma `.bin + .bin.gz` e `<= 450 KB` `.bin.gz`) e gravação atômica no volume persistente `ota_firmware`.
   * **Multi-Tenant & Cobrança (Asaas):** **R$ 10,00 / unidade/mês** (7 dias de trial), trava transacional (`SELECT ... FOR UPDATE`) no limite de moradores, webhook autenticado via `crypto.timingSafeEqual` (sem reativar condomínios `SUSPENSO` manualmente) e `GET /health` + *graceful shutdown*.

4. **Interface Web (PWA `gateos-v5` — `public/`):**
   * Telas: `/home.html`, `/registro-pro.html`, `/login.html`, `/manual.html`, `/termos.html` e console administrativo `/cortex-master.html`.
   * Botão de mostrar/ocultar senha (`bootstrap-icons`), **SRI (SHA-384)** em todos os recursos CDN, **CSP** ativa no Helmet e token Master em `sessionStorage`.

---

## Como Iniciar Localmente (Docker)

### Pré-requisitos
* Docker e Docker Compose v2 instalados
* Conta no Asaas (Sandbox ou Produção)
* Conta no Resend (ou servidor SMTP compatível) para recuperação de senha

### Passo a passo

1. Copie o arquivo de exemplo de ambiente e preencha suas credenciais:
   ```bash
   cp .env.example .env
   ```
   Principais variáveis no `.env`:
   * `APP_PORT=3005` e `POSTGRES_PORT=5433` (vinculadas apenas a `127.0.0.1` no host, sem conflitar com serviços em `3000` e `5432`)
   * `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` (obrigatório sem fallback inseguro)
   * `JWT_SECRET` (mínimo 32 caracteres)
   * `SUPER_ADMIN_EMAIL` e `SUPER_ADMIN_PASS` (painel `/cortex-master.html`)
   * `MQTT_URL="mqtt://mosquitto:1883"`, `MQTT_USER="gateos_backend"`, `MQTT_PASS`
   * `OTA_DOWNLOAD_TOKEN` (mesmo valor de `OTA_TOKEN` no `ControlePortao/secrets.h`)
   * `ASAAS_API_KEY` e `ASAAS_WEBHOOK_TOKEN`
   * `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` e `DAILY_EMAIL_LIMIT`

2. Gere o arquivo de senhas do Mosquitto (`mosquitto/config/passwd`, ignorado pelo Git):
   ```bash
   docker run --rm -v "$(pwd)/mosquitto/config:/mosquitto/config" eclipse-mosquitto:2 sh -c '
     touch /mosquitto/config/passwd &&
     mosquitto_passwd -b /mosquitto/config/passwd gateos_backend "SUA_SENHA_BACKEND" &&
     mosquitto_passwd -b /mosquitto/config/passwd gateos_device "SUA_SENHA_DEVICE" &&
     chown 1883:1883 /mosquitto/config/passwd && chmod 600 /mosquitto/config/passwd
   '
   ```
   *(Para subir localmente sem certificados TLS de produção, gere certs autoassinados em `mosquitto/certs/` ou comente temporariamente o listener `8883`.)*

3. Suba PostgreSQL, Mosquitto e aplicação:
   ```bash
   docker compose up -d --build --wait
   ```
   > O container `gateos-app` executa automaticamente `npx prisma migrate deploy && exec node src/server.js`, utiliza o volume persistente `ota_firmware:/app/firmware` e limita a heap via `NODE_OPTIONS="--max-old-space-size=256"`.

4. Valide o funcionamento:
   ```bash
   docker compose ps
   curl http://127.0.0.1:3005/health
   # Esperado: {"status":"ok","database":"connected","mqtt":"connected"}
   ```

5. Endpoints no navegador:
   * Site institucional: `http://localhost:3005/home.html`
   * Cadastro de condomínio: `http://localhost:3005/registro-pro.html`
   * Painel (síndico/morador): `http://localhost:3005/login.html`
   * Console Master (Cortex): `http://localhost:3005/cortex-master.html`

---

## Deploy em Servidor Ubuntu (22.04 / 24.04 LTS)

### 1. Firewall (UFW) e Pacotes Base

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y git curl ufw ca-certificates nginx certbot python3-certbot-nginx

# Liberar APENAS SSH, HTTP, HTTPS e MQTT TLS (NÃO abrir 1883, 3005 ou 5433!)
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 8883/tcp comment 'Mosquitto MQTT TLS'
sudo ufw --force enable
sudo ufw status
```

### 2. Instalar Docker Engine e Docker Compose v2

```bash
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc

echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu \
  $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker $USER
newgrp docker
```

### 3. Clonar o Projeto e Gerar Segredos

```bash
sudo mkdir -p /opt/gateos
sudo chown -R $USER:$USER /opt/gateos
git clone https://github.com/CortexTechnologia/GateOS.git /opt/gateos
cd /opt/gateos
cp .env.example .env
chmod 600 .env
```

Gere segredos fortes:
```bash
openssl rand -hex 32   # JWT_SECRET
openssl rand -hex 24   # ASAAS_WEBHOOK_TOKEN
openssl rand -hex 24   # OTA_DOWNLOAD_TOKEN
openssl rand -hex 20   # MQTT_PASS (gateos_backend e gateos_device)
openssl rand -hex 16   # POSTGRES_PASSWORD
```

### 4. Certificados Let's Encrypt para `gateos.com.br` e `mqtt.gateos.com.br`

1. Aponte os registros DNS `A` de `gateos.com.br`, `www.gateos.com.br` e `mqtt.gateos.com.br` para o IP da VPS.
2. Configure o Nginx para `gateos.com.br` (proxy para `127.0.0.1:3005`) garantindo:
   * Bloco dedicado `location ^~ /ota/` com `gzip off;`, `proxy_buffering off;` e `proxy_set_header Accept-Encoding "";` (impede dupla compressão/descompressão do `.bin.gz` entregue ao ESP8266).
   * Bloco `00-default-drop` (`listen 80 default_server` com `return 444;` e `listen 443 ssl default_server` com `ssl_reject_handshake on;`) para bloquear acessos por IP direto ou `Host` forjado.
   * `/etc/nginx/conf.d/security-hardening.conf` com `server_tokens off;`.
3. Para `mqtt.gateos.com.br`, crie o webroot ACME na porta 80, emita o certificado com `certbot certonly --webroot -w /var/www/html -d mqtt.gateos.com.br` e instale o renewal-hook em `/etc/letsencrypt/renewal-hooks/deploy/mosquitto-certs.sh` copiando `fullchain.pem` (`644`) e `privkey.pem` (`600`) para `/opt/gateos/mosquitto/certs/` (`chown 1883:1883`) seguido de `docker restart gateos-mosquitto`.

### 5. Subir o Stack e Validar

```bash
cd /opt/gateos
docker compose up -d --build --wait
curl -fsS http://127.0.0.1:3005/health
curl -I https://gateos.com.br/ota/firmware.bin.gz                       # Deve retornar 401
curl -I -H "X-OTA-Token: <TOKEN>" https://gateos.com.br/ota/firmware.bin.gz  # Deve retornar 200 (application/octet-stream, sem Content-Encoding)
```

### 6. Configurar E-mail (Resend) e Webhook (Asaas)

* **Resend:** adicione seu domínio, configure os 3 registros DNS (`TXT` DKIM `resend._domainkey`, `CNAME` `rsend` e `CNAME` `send`) no Registro.br e gere uma API key *Sending access* para `SMTP_PASS`.
* **Asaas:** em **Integrações → Webhooks**, cadastre `https://gateos.com.br/financeiro/webhook` com header `asaas-access-token` igual a `ASAAS_WEBHOOK_TOKEN` (eventos: `PAYMENT_RECEIVED`, `PAYMENT_CONFIRMED`, `PAYMENT_OVERDUE`).

### 7. Operação e Backup no Servidor

```bash
# Ver logs em tempo real
docker compose logs -f app
docker compose logs -f mosquitto

# Backup manual do PostgreSQL
docker exec gateos-postgres pg_dump -U gateos gateos > backup_$(date +%F).sql

# Restaurar backup
cat backup_2026-12-24.sql | docker exec -i gateos-postgres psql -U gateos -d gateos
```

---

## Hardware (ESP8266 / ESP-01S) e Fluxo de Atualização OTA

### 1. Gravação inicial via cabo (Arduino IDE)
1. Abra `ControlePortao/ControlePortao.ino` (mantenha `ControlePortao/portal_html.h` na mesma pasta).
2. Instale o core `ESP8266` (`3.1.2+`) e as bibliotecas `PubSubClient` e `SinricPro`.
3. Copie `ControlePortao/secrets-example.h` para `ControlePortao/secrets.h` (ignorado pelo Git) e preencha:
   * `MQTT_HOST = "mqtt.gateos.com.br"`, `MQTT_PORT = 8883`, `MQTT_USER = "gateos_device"`, `MQTT_PASS`
   * `OTA_TOKEN` (mesmo valor de `OTA_DOWNLOAD_TOKEN` do `.env` da VPS)
4. **Configurações recomendadas no menu Ferramentas do Arduino IDE:**
   * **Board:** `Generic ESP8266 Module`
   * **Flash Size:** `1MB (FS:64KB OTA:~470KB)` *(ou `2MB`/`4MB` se o módulo possuir mais flash)*
   * **SSL Support:** `All SSL ciphers (most compatible)` *(obrigatório para certificados ECDSA Let's Encrypt)*
   * **Debug Level:** `NoAssert-NDEBUG`
5. Grave o firmware na placa.

### 2. Instalação em campo (Portal Cativo)
* Na primeira energização (ou após **Hard Reset** de 4 ciclos rápidos na tomada), a placa cria a rede **`GateOS_Setup`** (senha: **`12345678`**).
* Acesse `http://192.168.4.1` caso o portal cativo não abra automaticamente.
* Escolha o tipo de acionamento (**Contato Seco** ou **Controle RF** — no modo RF, use **Aprender (7s)** com a central do portão em modo de cadastro e depois **Testar**).
* Escolha o modo (**Uso Pessoal** ou **Condomínio**), selecione a rede Wi-Fi 2.4 GHz, defina a **Senha de Pareamento** (4 a 16 caracteres) e clique em **SALVAR CONFIGURACAO**.
* Em quedas temporárias de energia ou reinício do roteador, a placa **não** reabre o Portal Cativo — ela reconecta automaticamente ao Wi-Fi salvo e resincroniza o relógio NTP.

### 3. Atualizações futuras via OTA (1 clique, sem terminal na VPS)
1. Aumente `#define FIRMWARE_VERSION` (ex.: `"2.2.1"`) em `ControlePortao/ControlePortao.ino`.
2. No Arduino IDE, clique em **Sketch → Exportar Binário Compilado** (`ControlePortao/build/esp8266.esp8266.generic/ControlePortao.ino.bin`).
   *(Opcionalmente, rode `npm run firmware:pack` localmente para validar os limites de tamanho.)*
3. Acesse `/cortex-master.html`, clique em **Firmware OTA**, selecione o `ControlePortao.ino.bin` e clique em **Publicar firmware**.
   * O backend valida o magic byte `0xE9`, compacta em **Gzip nível 9** e bloqueia automaticamente qualquer firmware acima de `920 KB` (`.bin + .bin.gz`) ou `450 KB` (`.bin.gz`).
4. Abra os detalhes do condomínio desejado no Cortex Master e clique em **OTA** ao lado de cada portão.

---

## Execução sem Docker (Desenvolvimento e Testes)

```bash
npm install
npx prisma generate
npm test              # Executa a suíte de 18 testes unitários de segurança e lógica
npm run firmware:pack # Compacta ControlePortao.ino.bin em .bin.gz com trava de 936 KB
npm run dev           # Inicia o servidor localmente sem rodar migrations no boot
```

---

## Resumo de Segurança e Rate Limiting

* **Zero vulnerabilidades** reportadas em `npm audit --omit=dev`.
* **Isolamento Multi-Tenant e Concorrência:** todas as rotas validam `condominioId`, `mustChangePassword` e `statusPagamento !== 'SUSPENSO'`; cadastros e alterações de plano usam transações com lock pessimista `FOR UPDATE`.
* **Revogação de Sessão e Anti Brute Force:**
  * `tokenVersion` no PostgreSQL revoga JWTs antigos imediatamente após troca/reset de senha.
  * Lockout de **15 min** por conta após **10 falhas** consecutivas em `login` e `superLogin` (bloqueia brute force distribuído).
  * `POST /auth/forgot-password`: **5 req/hora** por IP (`emailLimiter`), cooldown de **2 min** por e-mail e teto diário (`DAILY_EMAIL_LIMIT`).
  * `POST /auth/login`, `/register`, `/super-login`, `/reset-password`, `/change-password`: **20 req/15 min** por IP (`authLimiter`).
  * `GET/HEAD /ota/firmware.bin.gz`: **30 req/15 min** por IP (`otaLimiter`) + `X-OTA-Token` validado com `timingSafeEqual`.
  * `POST /devices/:sn/open`: **20 acionamentos/min** por usuário (`gateActionLimiter`).
  * `POST /financeiro/checkout`: **15 req/hora** por IP (`paymentLimiter`).
  * Demais endpoints de API: **300 req/15 min** por IP (`limiter`).
* **Hardening Web e Borda:** `Content-Security-Policy`, `HSTS`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, SRI SHA-384 nos CDNs, proteção contra Prototype Pollution (`__proto__`/`constructor`/`prototype` descartados em `sanitizeInput`), `sessionStorage` no Cortex Master e `default_server` + `ssl_reject_handshake on;` + `server_tokens off;` no Nginx.

---

## Licença

Este projeto é proprietário e desenvolvido pela **Cortex Technologia**.
