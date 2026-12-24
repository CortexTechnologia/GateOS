#ifndef PORTAL_HTML_H
#define PORTAL_HTML_H

#include <Arduino.h>

const char HTML_PORTAL[] PROGMEM = R"rawliteral(
<!DOCTYPE html>
<html lang="pt-BR">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
    <title>GateOS Setup</title>
    <style>
        :root { --bg: #0f172a; --card: #1e293b; --primary: #3b82f6; --text: #f1f5f9; --input-bg: #334155; }
        * { box-sizing: border-box; font-family: -apple-system, sans-serif; margin: 0; padding: 0; }
        body { background-color: var(--bg); color: var(--text); padding: 20px; display: flex; justify-content: center; }
        .container { background-color: var(--card); border-radius: 16px; padding: 30px; width: 100%; max-width: 400px; box-shadow: 0 10px 25px rgba(0,0,0,0.5); }
        h1 { text-align: center; color: var(--primary); font-size: 1.8rem; margin-bottom: 5px; }
        .subtitle { text-align: center; color: #94a3b8; font-size: 0.9rem; margin-bottom: 25px; }
        label { display: block; margin: 15px 0 5px; color: #cbd5e1; font-size: 0.9rem; font-weight: bold; }
        select, input[type="text"], input[type="password"] { width: 100%; padding: 12px; background: var(--input-bg); border: 1px solid #475569; color: white; border-radius: 8px; font-size: 1rem; outline: none; }
        select:focus, input:focus { border-color: var(--primary); }
        .step-title { color: var(--primary); border-bottom: 1px solid #334155; padding-bottom: 5px; margin-top: 25px; font-size: 1.1rem; }
        .btn-submit { margin-top: 30px; width: 100%; background: var(--primary); color: white; padding: 14px; border: none; border-radius: 8px; font-size: 1rem; font-weight: bold; cursor: pointer; }
        .helper-text { font-size: 0.8rem; color: #94a3b8; }
        .mac-box { background: #0f172a; padding: 10px; text-align: center; font-family: monospace; font-size: 1.2rem; color: #10b981; border-radius: 5px; margin: 10px 0; }
        .radio-group { display: flex; gap: 15px; margin-top: 10px; margin-bottom: 20px; }
        .pass-wrap { position: relative; }
        .pass-wrap input { padding-right: 44px; }
        .eye-btn { position: absolute; right: 10px; top: 50%; transform: translateY(-50%); background: transparent; border: none; color: #94a3b8; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; padding: 4px; }
        .eye-btn:hover { color: #f1f5f9; }
    </style>
</head>
<body>
    <div class="container">
        <h1>GateOS</h1>
        <p class="subtitle">Assistente de Configuracao</p>

        <form action="/save" method="POST">
            <div class="step-title">Qual a sua utilizacao?</div>
            <div class="radio-group">
                <label style="margin:0;"><input type="radio" name="modo_uso" value="casa" checked onchange="toggleModo()"> Uso Pessoal</label>
                <label style="margin:0;"><input type="radio" name="modo_uso" value="condo" onchange="toggleModo()"> Condominio</label>
            </div>

            <div class="step-title">Rede Wi-Fi Local</div>
            <label>Sua Rede (SSID)</label>
            <select name="ssid" required>%WIFI_OPTIONS%</select>
            <label>Senha do Wi-Fi</label>
            <div class="pass-wrap">
                <input type="password" name="pass" id="input_wifi_pass" required>
                <button type="button" class="eye-btn" onclick="togglePass('input_wifi_pass', this)" aria-label="Mostrar senha">
                    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" fill="currentColor" viewBox="0 0 16 16"><path d="M16 8s-3-5.5-8-5.5S0 8 0 8s3 5.5 8 5.5S16 8 16 8M1.173 8a13 13 0 0 1 1.66-2.043C4.12 4.668 5.88 3.5 8 3.5s3.879 1.168 5.168 2.457A13 13 0 0 1 14.828 8q-.086.13-.195.288c-.335.48-.83 1.12-1.465 1.755C11.879 11.332 10.119 12.5 8 12.5s-3.879-1.168-5.168-2.457A13 13 0 0 1 1.172 8z"/><path d="M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M4.5 8a3.5 3.5 0 1 1 7 0 3.5 3.5 0 0 1-7 0"/></svg>
                </button>
            </div>

            <div id="bloco-casa">
                <div class="step-title">Integracao Smart Home</div>
                <p class="helper-text">Cole os dados do painel Sinric Pro para utilizar com Alexa/Google.</p>
                <label>App Key</label>
                <input type="text" name="app_key" id="input_app_key" placeholder="Ex: 8a7b6c5d...">
                <label>App Secret</label>
                <input type="text" name="app_secret" id="input_app_secret" placeholder="Ex: 12345678-...">
                <label>Device ID</label>
                <input type="text" name="sinric_id" id="input_sinric_id" placeholder="Ex: 5f9e8d7c...">
            </div>

            <div id="bloco-condo" style="display: none; background: rgba(59, 130, 246, 0.1); padding: 15px; border-radius: 8px; margin-top: 20px;">
                <h4 style="color: #3b82f6; margin-bottom: 5px;">Integracao GateOS Pro</h4>
                <label style="color: #3b82f6; margin-top: 0;">Senha de Seguranca</label>
                <p class="helper-text" style="margin-bottom: 8px;">Crie uma senha de 4 a 16 caracteres para parear este portao no painel web do sindico.</p>
                <div class="pass-wrap">
                    <input type="password" name="device_code" id="input_device_code" minlength="4" maxlength="16" placeholder="Ex: P0rt@o2026">
                    <button type="button" class="eye-btn" onclick="togglePass('input_device_code', this)" aria-label="Mostrar senha">
                        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" fill="currentColor" viewBox="0 0 16 16"><path d="M16 8s-3-5.5-8-5.5S0 8 0 8s3 5.5 8 5.5S16 8 16 8M1.173 8a13 13 0 0 1 1.66-2.043C4.12 4.668 5.88 3.5 8 3.5s3.879 1.168 5.168 2.457A13 13 0 0 1 14.828 8q-.086.13-.195.288c-.335.48-.83 1.12-1.465 1.755C11.879 11.332 10.119 12.5 8 12.5s-3.879-1.168-5.168-2.457A13 13 0 0 1 1.172 8z"/><path d="M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M4.5 8a3.5 3.5 0 1 1 7 0 3.5 3.5 0 0 1-7 0"/></svg>
                    </button>
                </div>
                <label style="color: #3b82f6; margin-top: 15px;">Serial do Equipamento</label>
                <p class="helper-text" style="margin-bottom: 5px;">Copie o MAC abaixo e cadastre-o no painel.</p>
                <div class="mac-box">%MAC_ADDRESS%</div>
            </div>

            <button type="submit" class="btn-submit">SALVAR CONFIGURACAO</button>
        </form>
    </div>

    <script>
        var SVG_EYE = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" fill="currentColor" viewBox="0 0 16 16"><path d="M16 8s-3-5.5-8-5.5S0 8 0 8s3 5.5 8 5.5S16 8 16 8M1.173 8a13 13 0 0 1 1.66-2.043C4.12 4.668 5.88 3.5 8 3.5s3.879 1.168 5.168 2.457A13 13 0 0 1 14.828 8q-.086.13-.195.288c-.335.48-.83 1.12-1.465 1.755C11.879 11.332 10.119 12.5 8 12.5s-3.879-1.168-5.168-2.457A13 13 0 0 1 1.172 8z"/><path d="M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M4.5 8a3.5 3.5 0 1 1 7 0 3.5 3.5 0 0 1-7 0"/></svg>';
        var SVG_EYE_SLASH = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" fill="currentColor" viewBox="0 0 16 16"><path d="M13.359 11.238C15.06 9.72 16 8 16 8s-3-5.5-8-5.5a7 7 0 0 0-2.79.588l.77.771A6 6 0 0 1 8 3.5c2.12 0 3.879 1.168 5.168 2.457A13 13 0 0 1 14.828 8q-.086.13-.195.288c-.335.48-.83 1.12-1.465 1.755q-.247.248-.517.486z"/><path d="M11.297 9.176a3.5 3.5 0 0 0-4.474-4.474l.823.823a2.5 2.5 0 0 1 2.829 2.829zm-2.943 1.299.822.822a3.5 3.5 0 0 1-4.474-4.474l.823.823a2.5 2.5 0 0 0 2.829 2.829"/><path d="M3.35 5.47q-.27.24-.518.487A13 13 0 0 0 1.172 8l.195.288c.335.48.83 1.12 1.465 1.755C4.121 11.332 5.881 12.5 8 12.5c.716 0 1.39-.133 2.02-.36l.77.772A7 7 0 0 1 8 13.5C3 13.5 0 8 0 8s.939-1.721 2.641-3.238l.708.709zm10.296 8.884-12-12 .708-.708 12 12z"/></svg>';

        function togglePass(inputId, btn) {
            var input = document.getElementById(inputId);
            if (!input) return;
            var show = input.type === 'password';
            input.type = show ? 'text' : 'password';
            btn.innerHTML = show ? SVG_EYE_SLASH : SVG_EYE;
            btn.setAttribute('aria-label', show ? 'Ocultar senha' : 'Mostrar senha');
        }

        function toggleModo() {
            var isCasa = document.querySelector('input[name="modo_uso"]:checked').value === 'casa';
            var inputsCasa = [document.getElementById('input_app_key'), document.getElementById('input_app_secret'), document.getElementById('input_sinric_id')];
            var inputCondo = document.getElementById('input_device_code');

            if (isCasa) {
                document.getElementById('bloco-casa').style.display = 'block';
                document.getElementById('bloco-condo').style.display = 'none';
                inputsCasa.forEach(function(input) { input.setAttribute('required', 'true'); });
                inputCondo.removeAttribute('required');
                inputCondo.value = '';
            } else {
                document.getElementById('bloco-casa').style.display = 'none';
                document.getElementById('bloco-condo').style.display = 'block';
                inputsCasa.forEach(function(input) { input.removeAttribute('required'); input.value = ''; });
                inputCondo.setAttribute('required', 'true');
            }
        }
        window.onload = toggleModo;
    </script>
</body>
</html>
)rawliteral";

#endif
