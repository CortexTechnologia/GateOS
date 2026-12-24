/*
  ARQUIVO: ControlePortao.ino
  PROJETO: GateOS Home & Pro
  DESCRIÇÃO: Firmware Híbrido com Portal Cativo Aberto (Lógica estilo Captive Portal nativo)
*/

#include <ESP8266WiFi.h>
#include <ESP8266WebServer.h>
#include <DNSServer.h>
#include <LittleFS.h>
#include <EEPROM.h>
#include <SinricPro.h>
#include <SinricProGarageDoor.h>
#include <PubSubClient.h>
#include <WiFiClientSecure.h>
#include <ESP8266HTTPClient.h>
#include <ESP8266httpUpdate.h>
#include <time.h>

// IMPORTAÇÃO DAS CREDENCIAIS SEGURAS E PORTAL HTML
#include "secrets.h"
#include "portal_html.h"

// --- CONFIGURAÇÕES DE HARDWARE E OTA ---
#define PINO_RELE 3        
#define BAUD_RATE 115200
#define FIRMWARE_VERSION "2.3.0"
#define URL_FIRMWARE "https://gateos.com.br/ota/firmware.bin.gz"

// --- VARIÁVEIS GLOBAIS DE MEMÓRIA ---
String ssid_str = "";
String pass_str = "";
String modo_uso_str = ""; 
String app_key_str = "";
String app_secret_str = "";
String sinric_id_str = "";
String device_code_str = "";
String URL_SITE = "https://gateos.com.br";

bool emModoConfig = false;
bool otaPendente = false;
bool releOcupado = false;
String erroOtaPendente = "";
String macAddress = "";
String mqtt_topic_abrir = "";
String mqtt_topic_status = "";
String opcoesWifi = "";

// --- OBJETOS DE REDE ---
ESP8266WebServer server(80);
DNSServer dnsServer;
const byte DNS_PORT = 53;

WiFiClientSecure espClient;
BearSSL::X509List* mqttRootCert = nullptr;
PubSubClient mqttClient(espClient);

// ==========================================
// 1. SISTEMA DE HARD RESET CORRIGIDO
// ==========================================
void verificarHardReset() {
  EEPROM.begin(512);
  int resetCount = EEPROM.read(0);
  if (resetCount == 255) resetCount = 0;
  
  if (resetCount >= 2) {
    Serial.println("\n[RESET] Formatacao de Fabrica Solicitada!");
    EEPROM.write(0, 0); 
    EEPROM.commit();
    LittleFS.begin();
    LittleFS.format();
    WiFi.disconnect(true);
    delay(1000); 
    ESP.restart(); 
  }
  
  EEPROM.write(0, resetCount + 1);
  EEPROM.commit();
  Serial.println("[RESET] Janela de 3 segundos para puxar da tomada...");
  delay(3000); 
  EEPROM.write(0, 0);
  EEPROM.commit();
  Serial.println("[RESET] Inicializacao normal. Sistema operante.");
}

// ==========================================
// 2. GESTÃO DO RELÉ
// ==========================================
void acionarRelePorMs(unsigned long duracaoMs) {
  releOcupado = true;
  digitalWrite(PINO_RELE, LOW);
  unsigned long inicio = millis();
  while (millis() - inicio < duracaoMs) {
    delay(50);
    yield();
  }
  digitalWrite(PINO_RELE, HIGH);
  releOcupado = false;
}

void pulsarPortao() {
  Serial.println(F("[RELE] Atracando o portao..."));
  acionarRelePorMs(1000);
}

// ==========================================
// 3. MODO CASA (SINRIC PRO - PORTÃO DE GARAGEM)
// ==========================================
bool onDoorState(const String &deviceId, bool &doorState) {
  Serial.printf("[SINRIC] Comando de voz recebido! Estado: %s\n", doorState ? "Fechar" : "Abrir");
  pulsarPortao();
  return true;
}

void iniciarModoCasa() {
  Serial.println("[MODO] Sinric Pro (Casa - GarageDoor)");
  SinricProGarageDoor& myGarageDoor = SinricPro[sinric_id_str.c_str()];
  myGarageDoor.onDoorState(onDoorState);

  SinricPro.onConnected([](){ Serial.println("[SINRIC] Conectado à nuvem!"); });
  SinricPro.onDisconnected([](){ Serial.println("[SINRIC] Desconectado da nuvem."); });

  SinricPro.begin(app_key_str.c_str(), app_secret_str.c_str());
}

// ==========================================
// 4. MODO CONDOMÍNIO (MQTT + OTA)
// ==========================================
void realizarUpdateFirmware() {
  Serial.println("\n[OTA] Iniciando atualização de firmware...");
  if (mqttClient.connected() && mqtt_topic_status.length() > 0) {
    mqttClient.publish(mqtt_topic_status.c_str(), "ATUALIZANDO_FIRMWARE", true);
    mqttClient.loop();
    delay(250);
  }

  // Libera RAM da sessão TLS do MQTT antes de abrir a conexão HTTPS do OTA
  mqttClient.disconnect();
  espClient.stop();
  delay(200);

  WiFiClientSecure clientOTA;
  if (!mqttRootCert) {
    mqttRootCert = new BearSSL::X509List(HIVEMQ_CERT_CA);
  }
  clientOTA.setTrustAnchors(mqttRootCert);
  clientOTA.setBufferSizes(1024, 512);

  HTTPClient httpOTA;
  httpOTA.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
  if (!httpOTA.begin(clientOTA, URL_FIRMWARE)) {
    Serial.println("[OTA] Falha ao iniciar cliente HTTPS.");
    erroOtaPendente = "ERRO_OTA: Falha ao iniciar HTTPS";
    return;
  }
  httpOTA.addHeader("X-OTA-Token", OTA_TOKEN);

  t_httpUpdate_return ret = ESPhttpUpdate.update(httpOTA, FIRMWARE_VERSION);
  httpOTA.end();

  switch (ret) {
    case HTTP_UPDATE_FAILED: {
      String errMsg = ESPhttpUpdate.getLastErrorString();
      Serial.printf("[OTA] Falha (%d): %s\n", ESPhttpUpdate.getLastError(), errMsg.c_str());
      erroOtaPendente = "ERRO_OTA: " + errMsg;
      if (erroOtaPendente.length() > 110) {
        erroOtaPendente = erroOtaPendente.substring(0, 110);
      }
      break;
    }
    case HTTP_UPDATE_NO_UPDATES:
      Serial.println("[OTA] Nenhuma atualização disponível.");
      erroOtaPendente = "ONLINE - v" FIRMWARE_VERSION " (sem update)";
      break;
    case HTTP_UPDATE_OK:
      Serial.println("[OTA] Atualização concluída! Reiniciando...");
      break;
  }
}

void mqttCallback(char* topic, byte* payload, unsigned int length) {
  String msg;
  for (unsigned int i = 0; i < length; i++) msg += (char)payload[i];
  String comandoAbrir = device_code_str + ":ABRIR_PORTAO_AGORA";
  String comandoOta = device_code_str + ":ATUALIZAR_FIRMWARE";
  
  if (msg == comandoAbrir) {
    Serial.println("[MQTT] Comando AUTORIZADO pelo painel! ABRINDO PORTÃO.");
    pulsarPortao();
  } else if (msg == comandoOta) {
    Serial.println("[MQTT] Comando OTA AUTORIZADO! Agendando atualização...");
    otaPendente = true;
  } else {
    Serial.println("[MQTT] ALERTA: Tentativa de acesso bloqueada. Payload: " + msg);
  }
}

void sincronizarRelogioNTP() {
  configTime(0, 0, "pool.ntp.org", "time.nist.gov", "a.st1.ntp.br");
  Serial.print("[NTP] Sincronizando horario para validar TLS");
  time_t now = time(nullptr);
  unsigned long inicio = millis();
  while (now < 1700000000L && (millis() - inicio) < 15000) {
    delay(250);
    Serial.print(".");
    now = time(nullptr);
  }
  Serial.println();
}

void iniciarModoCondominio() {
  Serial.println("[MODO] GateOS MQTT (Condominio) - v" FIRMWARE_VERSION);
  if (WiFi.status() == WL_CONNECTED) {
    sincronizarRelogioNTP();
  }
  if (!mqttRootCert) {
    mqttRootCert = new BearSSL::X509List(HIVEMQ_CERT_CA);
  }
  espClient.setTrustAnchors(mqttRootCert);
  mqttClient.setServer(MQTT_HOST, MQTT_PORT);
  mqttClient.setCallback(mqttCallback);
  mqtt_topic_abrir = "gate/" + macAddress + "/cmd";
  mqtt_topic_status = "gate/" + macAddress + "/status";
}

unsigned long lastMqttAttempt = 0;
unsigned long lastWifiCheck = 0;

void gerenciarMQTT() {
  if (WiFi.status() != WL_CONNECTED) {
    unsigned long agora = millis();
    if (agora - lastWifiCheck >= 10000) {
      lastWifiCheck = agora;
      Serial.println("[WIFI] Conexao perdida. Tentando reconectar...");
      WiFi.reconnect();
    }
    return;
  }

  if (time(nullptr) < 1700000000L) {
    sincronizarRelogioNTP();
  }

  if (!mqttClient.connected()) {
    unsigned long agora = millis();
    if (agora - lastMqttAttempt >= 3000) {
      lastMqttAttempt = agora;
      Serial.print("[MQTT] Conectando ao Broker GateOS... ");
      // ClientID = MAC Address para atender ACL estrita (pattern gate/%c/cmd e gate/%c/status)
      String clientId = macAddress;
      if (mqttClient.connect(clientId.c_str(), MQTT_USER, MQTT_PASS, mqtt_topic_status.c_str(), 0, true, "OFFLINE")) {
        Serial.println("Conectado!");
        mqttClient.subscribe(mqtt_topic_abrir.c_str());
        if (erroOtaPendente.length() > 0) {
          mqttClient.publish(mqtt_topic_status.c_str(), erroOtaPendente.c_str(), true);
          erroOtaPendente = "";
        } else {
          mqttClient.publish(mqtt_topic_status.c_str(), "ONLINE - v" FIRMWARE_VERSION, true);
        }
      } else {
        Serial.print("Falha, rc=");
        Serial.print(mqttClient.state());
        Serial.println(". Nova tentativa em 3s.");
      }
    }
  }
  mqttClient.loop();
}

// ==========================================
// 5. MEMÓRIA FLASH (LITTLEFS)
// ==========================================
void carregarConfiguracoes() {
  if (LittleFS.begin()) {
    if (LittleFS.exists("/config.txt")) {
      File f = LittleFS.open("/config.txt", "r");
      if (f) {
        ssid_str = f.readStringUntil('\n'); ssid_str.trim();
        pass_str = f.readStringUntil('\n'); pass_str.trim();
        modo_uso_str = f.readStringUntil('\n'); modo_uso_str.trim();
        app_key_str = f.readStringUntil('\n'); app_key_str.trim();
        app_secret_str = f.readStringUntil('\n'); app_secret_str.trim();
        sinric_id_str = f.readStringUntil('\n'); sinric_id_str.trim();
        device_code_str = f.readStringUntil('\n'); device_code_str.trim();
        f.close();
      }
    }
  }
}

void guardarConfiguracoes(String q_ssid, String q_pass, String q_modo, String q_app_key, String q_app_secret, String q_id, String q_code) {
  if (!LittleFS.begin()) {
    LittleFS.format();
    LittleFS.begin();
  }
  File f = LittleFS.open("/config.txt", "w");
  if (f) {
    f.println(q_ssid); f.println(q_pass); f.println(q_modo);
    f.println(q_app_key); f.println(q_app_secret); f.println(q_id);
    f.println(q_code);
    f.close();
  }
}

String escaparHtml(String texto) {
  texto.replace("&", "&amp;");
  texto.replace("<", "&lt;");
  texto.replace(">", "&gt;");
  texto.replace("'", "&#39;");
  texto.replace("\"", "&quot;");
  return texto;
}

// ==========================================
// 6. PORTAL CATIVO (HTML em portal_html.h)
// ==========================================

void handleRoot() {
  String html = FPSTR(HTML_PORTAL);
  html.replace("%WIFI_OPTIONS%", opcoesWifi);
  html.replace("%MAC_ADDRESS%", macAddress);
  server.sendHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  server.sendHeader("Connection", "close");
  server.send(200, "text/html; charset=utf-8", html);
}

void handleRedirect() {
  server.sendHeader("Location", "http://192.168.4.1/", true);
  server.sendHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  server.sendHeader("Connection", "close");
  server.send(302, "text/plain", "");
}

void setupPortalCativo() {
  emModoConfig = true;

  // Escaneia as redes Wi-Fi disponíveis antes de iniciar o AP
  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
  delay(100);
  int n = WiFi.scanNetworks();
  opcoesWifi = (n <= 0) ? "<option value=''>Nenhuma rede encontrada</option>" : "";
  for (int i = 0; i < n; ++i) {
    String ssidSafe = escaparHtml(WiFi.SSID(i));
    opcoesWifi += "<option value='" + ssidSafe + "'>" + ssidSafe + " (" + String(WiFi.RSSI(i)) + "dBm)</option>";
  }
  WiFi.scanDelete();

  // Sobe o AP de configuração inicial usando o IP padrão 192.168.4.1
  // (Abre apenas em placa sem configuração ou após Hard Reset de 4 ciclos)
  WiFi.mode(WIFI_AP);
  WiFi.softAP("GateOS_Setup", "12345678");
  delay(100);

  // DNS redireciona qualquer domínio para o IP do SoftAP
  dnsServer.start(DNS_PORT, "*", WiFi.softAPIP());

  // Rotas do Portal Cativo + Modo RF (Aprender 7s / Testar 1s)
  server.on("/", handleRoot);
  server.on("/rf/aprender", HTTP_POST, []() {
    if (releOcupado) {
      server.send(409, "text/plain", "OCUPADO");
      return;
    }
    Serial.println(F("[RF] Acionando controle remoto por 7s para aprendizado..."));
    acionarRelePorMs(7000);
    server.send(200, "text/plain", "OK");
  });
  server.on("/rf/testar", HTTP_POST, []() {
    if (releOcupado) {
      server.send(409, "text/plain", "OCUPADO");
      return;
    }
    Serial.println(F("[RF] Enviando pulso de teste (1s)..."));
    pulsarPortao();
    server.send(200, "text/plain", "OK");
  });
  server.on("/save", HTTP_POST, []() {
    if (server.arg("ssid").length() > 0 && server.arg("modo_uso").length() > 0) {
      guardarConfiguracoes(
        server.arg("ssid"), server.arg("pass"), server.arg("modo_uso"), 
        server.arg("app_key"), server.arg("app_secret"), server.arg("sinric_id"),
        server.arg("device_code")
      );
      
      const char* htmlSucesso = "<html><head><meta charset='UTF-8'><meta name='viewport' content='width=device-width,initial-scale=1'><style>body{background:#0f172a;color:#fff;font-family:sans-serif;display:flex;justify-content:center;align-items:center;height:100vh;margin:0;text-align:center}.c{background:#1e293b;padding:28px 36px;border-radius:14px}.b{display:inline-block;margin-top:18px;padding:12px 22px;background:#3b82f6;color:#fff;text-decoration:none;border-radius:8px;font-weight:600}</style></head><body><div class='c'><h1 style='color:#10b981;margin:0 0 8px'>Salvo!</h1><p style='color:#94a3b8'>Placa reiniciando...</p><a href='https://gateos.com.br/login.html' class='b'>Acessar Sistema</a></div></body></html>";

      server.send(200, "text/html; charset=utf-8", htmlSucesso);
      delay(2000);
      ESP.restart();
    } else {
      server.send(400, "text/plain", "Faltam dados essenciais.");
    }
  });

  // Qualquer URL de verificação (Android/iOS/Windows) cai no redirecionamento dinâmico
  server.onNotFound(handleRedirect);

  server.begin();
  Serial.print("[WIFI] Portal Cativo Protegido em: ");
  Serial.println(WiFi.softAPIP());
}

// ==========================================
// 7. ARRANQUE (SETUP) - BLINDAGEM MÁXIMA
// ==========================================
void setup() {
  pinMode(PINO_RELE, INPUT);
  Serial.begin(BAUD_RATE);
  delay(1000); 

  macAddress = WiFi.macAddress();
  verificarHardReset();
  carregarConfiguracoes();

  digitalWrite(PINO_RELE, HIGH);
  pinMode(PINO_RELE, OUTPUT);

  Serial.println("[SETUP] Sistema inicializado com sucesso.");

  if (ssid_str == "" || modo_uso_str == "") {
    setupPortalCativo();
  } else {
    emModoConfig = false;
    WiFi.mode(WIFI_STA);
    WiFi.begin(ssid_str.c_str(), pass_str.c_str());

    Serial.print("[WIFI] Conectando");
    int tentativas = 0;
    while (WiFi.status() != WL_CONNECTED && tentativas < 30) {
      delay(500); Serial.print("."); tentativas++;
    }

    if (WiFi.status() == WL_CONNECTED) {
      Serial.println("\n[WIFI] Conectado!");
    } else {
      // Nao abre o Portal Cativo em queda temporaria de roteador/energia (evita sequestro Wi-Fi)
      // Para reconfigurar uma placa ja configurada, use o Hard Reset (4 ciclos de energia).
      Serial.println("\n[WIFI] Roteador ainda indisponivel. Mantendo reconexao automatica em background...");
      WiFi.setAutoReconnect(true);
    }

    if (modo_uso_str == "casa") iniciarModoCasa();
    else if (modo_uso_str == "condo") iniciarModoCondominio();
  }
}

// ==========================================
// 8. LOOP INFINITO
// ==========================================
void loop() {
  if (emModoConfig) {
    dnsServer.processNextRequest();
    server.handleClient();
  } else {
    if (modo_uso_str == "casa") {
      SinricPro.handle();
    } else if (modo_uso_str == "condo") {
      if (otaPendente) {
        otaPendente = false;
        realizarUpdateFirmware();
      }
      gerenciarMQTT();
    }
  }
}