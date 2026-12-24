#ifndef PORTAL_HTML_H
#define PORTAL_HTML_H

#include <Arduino.h>

// HTML/CSS/JS minificado para maximizar a folga de Flash no OTA (ESP-01S 1MB)
const char HTML_PORTAL[] PROGMEM = R"rawliteral(<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"><title>GateOS Setup</title><style>
:root{--bg:#0f172a;--card:#1e293b;--pri:#3b82f6;--txt:#f1f5f9;--inp:#334155}
*{box-sizing:border-box;font-family:-apple-system,sans-serif;margin:0;padding:0}
body{background:var(--bg);color:var(--txt);padding:16px;display:flex;justify-content:center}
.c{background:var(--card);border-radius:14px;padding:22px;width:100%;max-width:400px;box-shadow:0 10px 25px rgba(0,0,0,.5)}
h1{text-align:center;color:var(--pri);font-size:1.6rem;margin-bottom:4px}
.sub{text-align:center;color:#94a3b8;font-size:.85rem;margin-bottom:18px}
label{display:block;margin:12px 0 4px;color:#cbd5e1;font-size:.85rem;font-weight:700}
select,input[type=text],input[type=password]{width:100%;padding:10px;background:var(--inp);border:1px solid #475569;color:#fff;border-radius:8px;font-size:.95rem;outline:none}
select:focus,input:focus{border-color:var(--pri)}
.st{color:var(--pri);border-bottom:1px solid #334155;padding-bottom:4px;margin-top:18px;font-size:1rem;font-weight:700}
.btn{margin-top:22px;width:100%;background:var(--pri);color:#fff;padding:13px;border:none;border-radius:8px;font-size:.95rem;font-weight:700;cursor:pointer}
.btn:disabled,.rbtn:disabled{opacity:.5;cursor:not-allowed}
.ht{font-size:.78rem;color:#94a3b8;margin-top:4px;line-height:1.4}
.mac{background:#0f172a;padding:9px;text-align:center;font-family:monospace;font-size:1.1rem;color:#10b981;border-radius:6px;margin:8px 0}
.rg{display:flex;gap:14px;margin-top:8px}
.rg label{margin:0;display:flex;align-items:center;gap:6px;font-weight:600;cursor:pointer}
.pw{position:relative}.pw input{padding-right:40px}
.eb{position:absolute;right:8px;top:50%;transform:translateY(-50%);background:none;border:none;color:#94a3b8;cursor:pointer;display:inline-flex;padding:4px}
.eb:hover{color:#fff}
.box{background:rgba(59,130,246,.1);border:1px solid rgba(59,130,246,.28);padding:12px;border-radius:8px;margin-top:12px}
.rfrow{display:flex;gap:8px;margin-top:10px}
.rbtn{flex:1;padding:10px;border:none;border-radius:8px;font-size:.88rem;font-weight:700;cursor:pointer;color:#fff}
.rlearn{background:#f59e0b;color:#0f172a}.rtest{background:#10b981;color:#0f172a}
.rfst{margin-top:8px;font-size:.8rem;color:#cbd5e1;min-height:18px}
</style></head><body><div class="c"><h1>GateOS</h1><p class="sub">Assistente de Configuracao</p>
<form action="/save" method="POST">
<div class="st">1. Tipo de Acionamento</div>
<div class="rg">
<label><input type="radio" name="tipo_acionamento" value="seco" checked onchange="tRf()"> Contato Seco</label>
<label><input type="radio" name="tipo_acionamento" value="rf" onchange="tRf()"> Controle RF</label>
</div>
<div id="b-rf" class="box" style="display:none">
<p class="ht" style="margin-top:0;color:#cbd5e1">Coloque a central do portao em modo de aprendizado e clique em <b>Aprender</b> (aciona o controle RF por 7s). Depois use <b>Testar</b>.</p>
<div class="rfrow">
<button type="button" id="bt-lrn" class="rbtn rlearn" onclick="acaoRf('/rf/aprender',7)">Aprender (7s)</button>
<button type="button" id="bt-tst" class="rbtn rtest" onclick="acaoRf('/rf/testar',1)">Testar</button>
</div>
<div id="rf-st" class="rfst"></div>
</div>
<div class="st">2. Modo de Operacao</div>
<div class="rg">
<label><input type="radio" name="modo_uso" value="casa" checked onchange="tModo()"> Uso Pessoal</label>
<label><input type="radio" name="modo_uso" value="condo" onchange="tModo()"> Condominio</label>
</div>
<div class="st">3. Rede Wi-Fi Local</div>
<label>Sua Rede (SSID)</label><select name="ssid" required>%WIFI_OPTIONS%</select>
<label>Senha do Wi-Fi</label>
<div class="pw"><input type="password" name="pass" id="i_wp" required><button type="button" class="eb" onclick="tPw('i_wp',this)" aria-label="Mostrar senha"></button></div>
<div id="b-casa">
<div class="st">4. Integracao Smart Home</div>
<p class="ht">Cole os dados do painel Sinric Pro (Alexa/Google).</p>
<label>App Key</label><input type="text" name="app_key" id="i_ak" placeholder="Ex: 8a7b6c5d...">
<label>App Secret</label><input type="text" name="app_secret" id="i_as" placeholder="Ex: 12345678-...">
<label>Device ID</label><input type="text" name="sinric_id" id="i_id" placeholder="Ex: 5f9e8d7c...">
</div>
<div id="b-condo" class="box" style="display:none">
<label style="color:#60a5fa;margin-top:0">4. GateOS Pro — Senha de Pareamento</label>
<p class="ht">Crie uma senha (4 a 16 caracteres) para vincular no painel do sindico.</p>
<div class="pw"><input type="password" name="device_code" id="i_dc" minlength="4" maxlength="16" placeholder="Ex: P0rt@o2026"><button type="button" class="eb" onclick="tPw('i_dc',this)" aria-label="Mostrar senha"></button></div>
<label style="color:#60a5fa">Serial do Equipamento (MAC)</label>
<div class="mac">%MAC_ADDRESS%</div>
</div>
<button type="submit" class="btn">SALVAR CONFIGURACAO</button>
</form></div>
<script>
var E1='<svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
var E2='<svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M17.94 17.94A10.9 10.9 0 0 1 12 20C5 20 1 12 1 12a21.8 21.8 0 0 1 5.06-5.94M9.9 4.24A10.9 10.9 0 0 1 12 4c7 0 11 8 11 8a21.8 21.8 0 0 1-2.16 3.19M1 1l22 22"/></svg>';
function tPw(id,b){var i=document.getElementById(id);if(!i)return;var s=i.type==='password';i.type=s?'text':'password';b.innerHTML=s?E2:E1}
function tRf(){var rf=document.querySelector('input[name="tipo_acionamento"]:checked').value==='rf';document.getElementById('b-rf').style.display=rf?'block':'none'}
function acaoRf(u,seg){
var bl=document.getElementById('bt-lrn'),bt=document.getElementById('bt-tst'),st=document.getElementById('rf-st');
bl.disabled=true;bt.disabled=true;
var r=seg,iv=null;
if(seg>1){st.style.color='#fbbf24';st.textContent='Acionando controle RF... '+r+'s';iv=setInterval(function(){r--;if(r>0)st.textContent='Acionando controle RF... '+r+'s'},1000)}
else{st.style.color='#38bdf8';st.textContent='Enviando pulso de teste...'}
fetch(u,{method:'POST'}).then(function(res){
if(iv)clearInterval(iv);
if(res.ok){st.style.color='#34d399';st.textContent=seg>1?'Aprendizado concluido! Clique em Testar.':'Pulso enviado! Verifique o portao.'}
else{st.style.color='#f87171';st.textContent='Rele ocupado. Aguarde e tente novamente.'}
}).catch(function(){if(iv)clearInterval(iv);st.style.color='#f87171';st.textContent='Erro de comunicacao com o modulo.'})
.finally(function(){bl.disabled=false;bt.disabled=false})}
function tModo(){
var c=document.querySelector('input[name="modo_uso"]:checked').value==='casa';
var ic=[document.getElementById('i_ak'),document.getElementById('i_as'),document.getElementById('i_id')];
var idc=document.getElementById('i_dc');
document.getElementById('b-casa').style.display=c?'block':'none';
document.getElementById('b-condo').style.display=c?'none':'block';
ic.forEach(function(x){if(c)x.setAttribute('required','true');else{x.removeAttribute('required');x.value=''}});
if(c){idc.removeAttribute('required');idc.value=''}else{idc.setAttribute('required','true')}}
window.onload=function(){document.querySelectorAll('.eb').forEach(function(b){b.innerHTML=E1});tRf();tModo()};
</script></body></html>)rawliteral";

#endif
