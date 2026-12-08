# GateOS - Sistema de Controle de Acesso IoT

> **Plataforma de Controle de Acesso Multi-Condomínio (Pro) e Residencial (Home)**

O **GateOS** é uma solução *end-to-end* para acionamento e auditoria de portões eletrônicos via nuvem, composta por hardware ESP8266/ESP-01, API REST em Node.js, PostgreSQL (Prisma ORM), mensageria MQTT TLS, cobrança recorrente via Asaas e interface Web PWA.

---

## Arquitetura e Funcionalidades

1. **Hardware (IoT):** Módulo baseado em ESP8266 / ESP-01 ligado na entrada botoeira do motor (`BOT`/`GND`, acionamento via relé no pino `GPIO3`/RX). Possui Portal Cativo próprio (`ControlePortao/portal_html.h`, offline-first com visualização de senha) e dois modos de operação:
   * **Modo Condomínio (GateOS Pro):** Comunicação via MQTT TLS (HiveMQ Cloud) com verificação de certificado raiz (`ISRG Root X1` + NTP) e LWT (`ONLINE`/`OFFLINE`).
   * **Modo Casa (GateOS Home):** Integração direta com Alexa e Google Home via Sinric Pro (`GarageDoor`).
2. **Backend (Cloud):** API REST em Node.js 20 + Express 5 + Prisma ORM (PostgreSQL). Inclui:
   * Autenticação JWT com validação de usuário ativo no banco (`expiresIn: 7d` para usuários, `8h` para Master).
   * Recuperação de senha via **Nodemailer (SMTP / Resend)** com token de uso único (15 min), sem enumeração de contas, cooldown por e-mail e teto diário configurável (`DAILY_EMAIL_LIMIT`).
   * Isolamento multi-tenant, auditoria de acionamentos, cobrança recorrente por unidade (**R$ 10,00 / unidade/mês**, com 7 dias de trial) via Asaas e webhook autenticado.
   * Endpoint `GET /health` para monitoramento de banco e MQTT e *graceful shutdown* (`SIGINT`/`SIGTERM`).
3. **Interface Web (PWA `gateos-v3`):** Painel responsivo em HTML/CSS/JS Vanilla para moradores, síndicos (`/login.html`), cadastro de novos condomínios (`/registro-pro.html`) e console administrativo global (`/cortex-master.html`), com botão de mostrar/ocultar senha em todos os formulários.

---

## Como Iniciar Localmente (Docker)

### Pré-requisitos
* Docker e Docker Compose v2 instalados
* Conta no HiveMQ Cloud (Broker MQTT TLS)
* Conta no Asaas (Sandbox para testes ou Produção)
* Conta no Resend (ou servidor SMTP compatível) para recuperação de senha

### Passo a passo

1. Copie o arquivo de exemplo de ambiente e preencha suas credenciais:
   ```bash
   cp .env.example .env
   ```
   Edite o `.env` garantindo:
   * `APP_PORT=3005` e `POSTGRES_PORT=5433` (portas no host, evitando conflito com serviços já existentes na `3000` e `5432`)
   * `POSTGRES_PASSWORD`: senha forte do banco
   * `JWT_SECRET`: chave com pelo menos 32 caracteres
   * `SUPER_ADMIN_EMAIL` e `SUPER_ADMIN_PASS`: login do painel `/cortex-master.html`
   * `MQTT_HOST`, `MQTT_PORT`, `MQTT_USER`, `MQTT_PASS`: credenciais do HiveMQ Cloud
   * `ASAAS_API_KEY` e `ASAAS_WEBHOOK_TOKEN`: credenciais do Asaas
   * `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` e `DAILY_EMAIL_LIMIT`: credenciais SMTP (ex.: Resend) para recuperação de senha

2. Suba o PostgreSQL e a aplicação:
   ```bash
   docker compose up -d --build
   ```
   > Ao subir, o container `db` inicializa o PostgreSQL (escutando na rede interna do Docker em `db:5432` e exposto apenas em `127.0.0.1:5433`), e o container `app` aguarda o banco ficar saudável para executar `npx prisma migrate deploy && node src/server.js` (exposto apenas em `127.0.0.1:3005`, com `NODE_OPTIONS="--max-old-space-size=256"`).

3. Verifique se tudo subiu corretamente:
   ```bash
   docker compose ps
   docker compose logs -f app
   curl http://localhost:3005/health
   ```
   Resposta esperada do `/health`:
   ```json
   {"status":"ok","database":"connected","mqtt":"connected"}
   ```

4. Acesse no navegador:
   * Site institucional: `http://localhost:3005/home.html`
   * Cadastro de condomínio: `http://localhost:3005/registro-pro.html`
   * Painel (síndico/morador): `http://localhost:3005/login.html`
   * Painel Master (Cortex): `http://localhost:3005/cortex-master.html`

> **Banco externo (opcional):** Caso queira usar Neon ou Supabase em vez do PostgreSQL local do Docker, remova as duas linhas `DATABASE_URL` e `DIRECT_URL` de `environment:` no `docker-compose.yml` e suba apenas o serviço `app` (`docker compose up -d --build app`).

---

## Deploy em Servidor Ubuntu (22.04 / 24.04 LTS)

Siga os comandos abaixo em uma VPS Ubuntu limpa para colocar o GateOS no ar com Docker, firewall e HTTPS (obrigatório para PWA e webhooks em produção).

### 1. Atualizar o sistema e configurar Firewall (UFW)

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y git curl ufw ca-certificates

# Liberar apenas SSH, HTTP e HTTPS
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw --force enable
sudo ufw status
```

*(As portas `3005` da aplicação e `5433` do PostgreSQL ficam vinculadas apenas a `127.0.0.1` no host, sem conflitar com outros serviços nas portas `3000`/`5432` e sem exposição direta na internet: o proxy reverso acessará `127.0.0.1:3005` internamente.)*

### 2. Instalar Docker Engine e Docker Compose v2

```bash
# Instalar chave GPG e repositório oficial do Docker
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc

echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu \
  $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

# Permitir rodar docker sem sudo (reabra a sessão SSH após este comando)
sudo usermod -aG docker $USER
newgrp docker

# Verificar instalação
docker --version
docker compose version
```

### 3. Clonar o projeto e configurar o `.env` de produção

```bash
sudo mkdir -p /opt/gateos
sudo chown -R $USER:$USER /opt/gateos
git clone <URL_DO_SEU_REPOSITORIO> /opt/gateos
cd /opt/gateos

cp .env.example .env
```

Gere segredos fortes no terminal antes de editar o `.env`:
```bash
openssl rand -hex 32   # Use para JWT_SECRET
openssl rand -hex 24   # Use para ASAAS_WEBHOOK_TOKEN
openssl rand -hex 16   # Use para POSTGRES_PASSWORD
```

Edite o `.env` (`nano .env`) com atenção aos campos de produção:
```env
APP_PORT=3005
POSTGRES_PORT=5433
PORT=3000
NODE_ENV=production
FRONTEND_URL="https://seu-dominio.com.br"

POSTGRES_USER=gateos
POSTGRES_PASSWORD=<SENHA_FORTE_GERADA>
POSTGRES_DB=gateos

JWT_SECRET="<SEGREDO_32_BYTES_GERADO>"
SUPER_ADMIN_EMAIL="admin@seu-dominio.com.br"
SUPER_ADMIN_PASS="<SENHA_MASTER_FORTE>"

MQTT_HOST="<SEU_CLUSTER>.s1.eu.hivemq.cloud"
MQTT_PORT=8883
MQTT_USER="<USUARIO_MQTT>"
MQTT_PASS="<SENHA_MQTT>"

ASAAS_API_KEY="<CHAVE_PRODUCAO_ASAAS>"
ASAAS_WEBHOOK_TOKEN="<TOKEN_WEBHOOK_GERADO>"

SMTP_HOST="smtp.resend.com"
SMTP_PORT=465
SMTP_USER="resend"
SMTP_PASS="<API_KEY_RESEND>"
SMTP_FROM="GateOS <noreply@seu-dominio.com.br>"
DAILY_EMAIL_LIMIT=90
```

### 4. Subir os containers

```bash
cd /opt/gateos
docker compose up -d --build
```

Acompanhe o boot e valide o `/health`:
```bash
docker compose logs -f app
curl http://127.0.0.1:3005/health
```

### 5. Configurar HTTPS com Proxy Reverso (Caddy — recomendado pela simplicidade)

Aponte o registro DNS `A` do seu domínio (ex: `gateos.com.br`) para o IP público do servidor Ubuntu e instale o Caddy (que emite e renova o certificado SSL Let's Encrypt automaticamente):

```bash
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt install -y caddy
```

Configure `/etc/caddy/Caddyfile`:
```caddy
seu-dominio.com.br {
    reverse_proxy 127.0.0.1:3005
}
```

Recarregue o Caddy:
```bash
sudo systemctl reload caddy
sudo systemctl status caddy
```

Teste no navegador ou via terminal:
```bash
curl https://seu-dominio.com.br/health
```

### 6. Configurar E-mail (Resend) e Webhook (Asaas)

* **Resend (Recuperação de senha):**
  1. Em **Domains**, adicione seu domínio e configure os 3 registros DNS (`TXT` DKIM `resend._domainkey` e os 2 `CNAME` SPF `rsend` e `send`) no painel do provedor DNS (ex.: Registro.br).
  2. Em **API keys**, crie uma chave com permissão *Sending access* e preencha `SMTP_PASS` no `.env`.
* **Asaas (Cobrança recorrente — R$ 10,00 / unidade):**
  1. Em **Asaas → Integrações → Webhooks**, cadastre `https://seu-dominio.com.br/financeiro/webhook`.
  2. Informe no cabeçalho `asaas-access-token` o mesmo valor de `ASAAS_WEBHOOK_TOKEN` do `.env`.
  3. Eventos recomendados: `PAYMENT_RECEIVED`, `PAYMENT_CONFIRMED`, `PAYMENT_OVERDUE`.

### 7. Operação, Atualização e Backup no Servidor

```bash
# Atualizar código e reconstruir container sem perder o banco
cd /opt/gateos
git pull
docker compose up -d --build

# Ver logs em tempo real
docker compose logs -f app

# Reiniciar apenas a aplicação (ex: após editar .env)
docker compose up -d --force-recreate app

# Backup manual do PostgreSQL
docker exec gateos-postgres pg_dump -U gateos gateos > backup_$(date +%F).sql

# Restaurar backup (se necessário)
cat backup_2026-12-08.sql | docker exec -i gateos-postgres psql -U gateos -d gateos
```

---

## Execução sem Docker (Desenvolvimento)

1. Instale as dependências e gere o Prisma Client:
   ```bash
   npm install
   npx prisma generate
   ```
2. Configure o `.env` apontando `DATABASE_URL` e `DIRECT_URL` para um PostgreSQL acessível.
3. Aplique as migrations e inicie o servidor:
   ```bash
   npm start
   ```
   Para iniciar localmente sem rodar migrations no boot:
   ```bash
   npm run dev
   ```
4. Para rodar a suíte de testes unitários:
   ```bash
   npm test
   ```

---

## Hardware (ESP8266 / ESP-01)

1. Abra `ControlePortao/ControlePortao.ino` na Arduino IDE (mantenha `ControlePortao/portal_html.h` na mesma pasta).
2. Instale as bibliotecas necessárias: `PubSubClient` e `SinricPro` (além do core `ESP8266`).
3. Copie `ControlePortao/secrets-example.h` para `ControlePortao/secrets.h` e preencha suas credenciais do HiveMQ (`secrets.h` já está no `.gitignore` e contém o certificado raiz `ISRG Root X1`).
4. Faça o upload para o módulo.
5. **No local de instalação:**
   * Conecte-se à rede Wi-Fi **`GateOS_Setup`** (Senha: `12345678`).
   * Acesse `http://192.168.4.1` caso o portal cativo não abra automaticamente.
   * Escolha o modo (**Uso Pessoal** ou **Condomínio**), selecione a rede Wi-Fi local, configure a senha de pareamento / chaves Sinric Pro e clique em **SALVAR CONFIGURACAO**.

---

## Guia de Uso (Síndico / Administrador)

1. Acesse `/registro-pro.html` para cadastrar o condomínio (ou provisione via `/cortex-master.html`).
2. Entre no painel em `/login.html` e abra **Configurações** (ícone de engrenagem).
3. Cadastre os portões informando Nome, MAC Address (Serial) e a Senha de Pareamento configurada na placa.
4. Gere um **Código de Convite** (válido por 15 minutos) e compartilhe com os moradores para que criem suas contas vinculadas à respectiva unidade.
5. Caso algum usuário esqueça a senha, ele pode clicar em **Esqueci minha senha** na tela de login para receber o link de redefinição por e-mail.

---

## Segurança, Rate Limits e Uso de RAM

* **Isolamento Multi-Tenant:** Todas as consultas de dispositivos, moradores e histórico validam o `condominioId` do usuário autenticado no banco.
* **Rate Limiting por rota (aplicado apenas em rotas da API, poupando `/health` e estáticos):**
  * `POST /auth/forgot-password`: **5 req/hora** por IP (`emailLimiter`), cooldown de **2 min** por destinatário e teto global diário (`DAILY_EMAIL_LIMIT=90`) para proteger a cota do Resend.
  * `POST /auth/login`, `/register`, `/super-login`, `/reset-password`: **20 req/15 min** por IP (`authLimiter`).
  * `POST /devices/:sn/open`: **20 acionamentos/min** por usuário autenticado (`gateActionLimiter`).
  * `POST /financeiro/checkout`: **15 req/hora** por IP (`paymentLimiter`).
  * Demais endpoints de API: **300 req/15 min** por IP (`limiter`).
* **Proteção de Payload e Memória:** Corpo JSON limitado a `100kb`, sanitização XSS com trava de profundidade (`MAX_SANITIZE_DEPTH = 10`, preservando senhas), `Map` de cooldown limitado a `2000` entradas com limpeza automática, transporter SMTP singleton e heap limitado via `NODE_OPTIONS="--max-old-space-size=256"`.
* **Webhooks:** Verificação por token com comparação em tempo constante (`crypto.timingSafeEqual`).
* **Hardware TLS:** Broker MQTT validado via `BearSSL::X509List` (`ISRG Root X1`) com sincronização NTP prévia, e Portal Cativo protegido por senha WPA2.

---

## Licença

Este projeto é proprietário e desenvolvido pela **Cortex Technologia**.
