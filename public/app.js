/* ARQUIVO: app.js */
const API_URL = '';
let currentMode = 'login';
let token = localStorage.getItem('gateos_token');
let pendingResetToken = '';
let userData = {};
let countdownInterval;
let devicesRefreshInterval;

function escapeHTML(str) {
    if (str === null || str === undefined) return '';
    const div = document.createElement('div');
    div.textContent = String(str);
    return div.innerHTML;
}

function handleUnauthorized() {
    localStorage.clear();
    token = null;
    clearInterval(devicesRefreshInterval);
    clearInterval(countdownInterval);
    mostrarAuth();
    showToast('Sessão expirada. Faça login novamente.', 'error');
}

document.addEventListener('DOMContentLoaded', () => {
    const urlParams = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash ? window.location.hash.slice(1) : '');

    const resetTokenParam = hashParams.get('resetToken') || urlParams.get('resetToken');
    if (resetTokenParam) {
        pendingResetToken = resetTokenParam;
        window.history.replaceState({}, document.title, window.location.pathname);
        if (token) {
            localStorage.clear();
            token = null;
        }
        mostrarAuth();
        abrirModalResetSenha();
        return;
    }

    if (urlParams.get('pagamento') === 'sucesso') {
        showToast('Retorno de pagamento recebido. Conferindo status...', 'success');
        window.history.replaceState({}, document.title, window.location.pathname);
    }

    if (token) {
        userData = {
            role: localStorage.getItem('gateos_role'),
            condoName: localStorage.getItem('gateos_condo'),
            accessCode: localStorage.getItem('gateos_code'),
            statusPagamento: localStorage.getItem('gateos_status')
        };
        mostrarApp();
    } else {
        mostrarAuth();
    }
});

function switchTab(mode) {
    currentMode = mode;

    const tabs = document.querySelectorAll('.tab-btn');
    tabs.forEach(b => b.classList.remove('active'));
    tabs[mode === 'login' ? 0 : 1].classList.add('active');

    const regFields = document.getElementById('register-fields');
    const forgotRow = document.getElementById('forgot-row');
    const btn = document.getElementById('btn-auth');
    const passInput = document.getElementById('password');

    if (mode === 'login') {
        regFields.style.display = 'none';
        if (forgotRow) forgotRow.style.display = 'flex';
        btn.innerText = 'Entrar';
        passInput.setAttribute('autocomplete', 'current-password');
    } else {
        regFields.style.display = 'block';
        if (forgotRow) forgotRow.style.display = 'none';
        btn.innerText = 'Criar conta';
        passInput.setAttribute('autocomplete', 'new-password');
    }
}

async function handleAuth(e) {
    e.preventDefault();
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;

    const alertBox = document.getElementById('auth-alert');
    const alertText = document.getElementById('auth-alert-text');
    const alertHelp = document.getElementById('auth-alert-help');

    if (alertBox) alertBox.style.display = 'none';

    const body = { email, password };

    if (currentMode === 'register') {
        body.tipo = 'entrar_condominio';
        body.codigoAcesso = document.getElementById('accessCode').value.trim();
        body.unitType = document.querySelector('input[name="unitType"]:checked').value;
        body.unitNumber = document.getElementById('unitNumber').value.trim();
        body.unitBlock = document.getElementById('unitBlock').value.trim();
        if (!body.unitNumber) return showToast('Informe o número da unidade.', 'error');
    }

    try {
        const endpoint = currentMode === 'login' ? '/auth/login' : '/auth/register';
        const res = await fetch(`${API_URL}${endpoint}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });

        const data = await res.json();

        if (res.ok) {
            if (currentMode === 'register') {
                showToast('Conta criada com sucesso! Faça login.', 'success');
                switchTab('login');
            } else {
                token = data.token;
                userData = {
                    role: data.role,
                    condoName: data.condominioNome,
                    accessCode: data.accessCode,
                    codeExpiresAt: data.codeExpiresAt,
                    statusPagamento: data.statusPagamento
                };

                localStorage.setItem('gateos_token', token);
                localStorage.setItem('gateos_role', data.role);
                localStorage.setItem('gateos_condo', data.condominioNome);
                localStorage.setItem('gateos_status', data.statusPagamento);
                if (data.accessCode) {
                    localStorage.setItem('gateos_code', data.accessCode);
                } else {
                    localStorage.removeItem('gateos_code');
                }

                mostrarApp();

                if (data.mustChangePassword) {
                    const cancelBtn = document.getElementById('cancel-pass-btn');
                    const curGroup = document.getElementById('current-pass-group');
                    if (cancelBtn) cancelBtn.style.display = 'none';
                    if (curGroup) curGroup.style.display = 'none';
                    document.getElementById('modal-force-pass').classList.add('active');
                }
            }
        } else {
            if (alertBox) {
                alertBox.style.display = 'block';
                alertText.innerText = data.error || 'Erro na autenticação. Verifique seus dados.';

                if (data.error && data.error.includes('Limite atingido')) {
                    alertHelp.style.display = 'block';
                    alertHelp.innerText = 'O plano contratado pelo condomínio atingiu o limite de moradores. Solicite ao síndico a ampliação das unidades.';
                } else if (data.error && data.error.includes('expirou')) {
                    alertHelp.style.display = 'block';
                    alertHelp.innerText = 'Os códigos de convite expiram em 15 minutos. Solicite um novo código ao síndico.';
                } else {
                    alertHelp.style.display = 'none';
                }
            } else {
                showToast(data.error || 'Erro na autenticação', 'error');
            }
        }
    } catch (err) {
        console.error('Erro no auth:', err);
        showToast('Erro de conexão com o servidor.', 'error');
    }
}

function mostrarApp() {
    document.getElementById('auth-screen').classList.remove('active');
    document.getElementById('app-screen').classList.add('active');
    document.getElementById('condo-name-display').textContent = userData.condoName || 'Condomínio';

    const btnEngrenagem = document.getElementById('btn-engrenagem');

    if (userData.role === 'admin') {
        if (btnEngrenagem) btnEngrenagem.style.display = 'inline-flex';
        carregarAdminInfo();
        carregarResumoFinanceiro();
        carregarMoradores();
    } else {
        if (btnEngrenagem) btnEngrenagem.style.display = 'none';
    }

    carregarDevices();

    clearInterval(devicesRefreshInterval);
    devicesRefreshInterval = setInterval(() => {
        if (token && !document.hidden) {
            carregarDevices();
        }
    }, 15000);
}

function mostrarAuth() {
    document.getElementById('app-screen').classList.remove('active');
    document.getElementById('auth-screen').classList.add('active');
}

function logout() {
    localStorage.clear();
    token = null;
    clearInterval(devicesRefreshInterval);
    clearInterval(countdownInterval);
    mostrarAuth();
}

async function carregarAdminInfo() {
    try {
        const res = await fetch(`${API_URL}/condominio/info`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.status === 401) return handleUnauthorized();
        if (!res.ok) return;

        const info = await res.json();
        const shareCode = document.getElementById('share-code');
        const usageEl = document.getElementById('units-usage');
        const inputQtd = document.getElementById('input-qtd-unidades');

        if (shareCode) {
            shareCode.textContent = info.accessCode || '------';
        }
        if (info.codeExpiresAt) {
            iniciarCronometro(info.codeExpiresAt);
        }
        if (usageEl) {
            usageEl.textContent = `Ocupação: ${info.totalMoradores} de ${info.qtdUnidades || '--'} unidades`;
        }
        if (inputQtd && info.qtdUnidades) {
            inputQtd.value = info.qtdUnidades;
        }
    } catch (e) {
        console.error(e);
    }
}

async function carregarResumoFinanceiro() {
    const statusSpan = document.getElementById('payment-status');
    if (!statusSpan) return;

    try {
        const res = await fetch(`${API_URL}/financeiro/resumo`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.status === 401) return handleUnauthorized();
        if (!res.ok) return;

        const data = await res.json();
        if (data.statusPagamento) {
            userData.statusPagamento = data.statusPagamento;
            localStorage.setItem('gateos_status', data.statusPagamento);
            statusSpan.textContent = data.statusPagamento;

            if (data.statusPagamento === 'EM_DIA') {
                statusSpan.style.color = '#10b981';
            } else if (data.statusPagamento === 'TRIAL') {
                statusSpan.style.color = '#d97706';
            } else {
                statusSpan.style.color = '#ef4444';
            }
        }

        const dataBase = (data.resumo && data.resumo.dueDate) ? data.resumo.dueDate : data.trialEndsAt;
        if (dataBase) {
            const dataFormatada = String(dataBase).includes('T')
                ? new Date(dataBase).toLocaleDateString('pt-BR')
                : String(dataBase).split('-').reverse().join('/');
            const textoPrefixo = data.statusPagamento === 'TRIAL' ? 'Expira em' : 'Vencimento';

            const subLine = document.createElement('span');
            subLine.style.cssText = 'display:block; font-size:0.78rem; color:var(--text-muted); font-weight:400; margin-top:2px;';
            subLine.textContent = `${textoPrefixo}: ${dataFormatada}`;
            statusSpan.appendChild(subLine);
        }
    } catch (err) {
        console.error(err);
    }
}

async function carregarDevices() {
    try {
        const res = await fetch(`${API_URL}/devices`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.status === 401) return handleUnauthorized();
        if (!res.ok) return;

        const devices = await res.json();
        const grid = document.getElementById('devicesList');
        grid.innerHTML = '';

        if (!Array.isArray(devices) || devices.length === 0) {
            grid.innerHTML = '<p style="color: var(--text-subtle); font-size: 0.9rem;">Nenhum portão cadastrado neste condomínio.</p>';
            return;
        }

        devices.forEach(d => {
            const card = document.createElement('div');
            card.className = 'device-card';

            const top = document.createElement('div');
            top.className = 'device-card-top';

            const info = document.createElement('div');
            const title = document.createElement('div');
            title.className = 'device-title';
            title.textContent = d.nomeAmigavel;

            const serial = document.createElement('div');
            serial.className = 'device-serial mono';
            serial.textContent = d.serialNumber;

            info.appendChild(title);
            info.appendChild(serial);
            top.appendChild(info);

            if (userData.role === 'admin') {
                const logsBtn = document.createElement('button');
                logsBtn.type = 'button';
                logsBtn.className = 'row-icon-btn';
                logsBtn.title = 'Histórico de acessos';
                logsBtn.innerHTML = '<span class="material-icons-round" style="font-size:1.05rem;">history</span>';
                logsBtn.addEventListener('click', () => verLogs(d.serialNumber));
                top.appendChild(logsBtn);
            }

            const statusBadge = document.createElement('div');
            statusBadge.className = `status-badge ${getStatusClass(d.statusUltimo)}`;
            const dot = document.createElement('span');
            dot.className = 'status-dot';
            const statusText = document.createElement('span');
            statusText.textContent = d.statusUltimo || 'OFFLINE';
            statusBadge.appendChild(dot);
            statusBadge.appendChild(statusText);

            const actionBtn = document.createElement('button');
            actionBtn.type = 'button';
            actionBtn.className = 'control-btn';
            actionBtn.innerHTML = '<span class="material-icons-round" style="font-size:1.1rem;">power_settings_new</span> Acionar portão';
            actionBtn.addEventListener('click', () => abrirPortao(d.serialNumber, actionBtn));

            card.appendChild(top);
            card.appendChild(statusBadge);
            card.appendChild(actionBtn);
            grid.appendChild(card);
        });
    } catch (e) {
        console.error(e);
    }
}

function getStatusClass(status) {
    if (!status) return 'offline';
    const s = status.toUpperCase();
    if (s.includes('OFFLINE')) return 'offline';
    if (s.includes('ABERTO')) return 'aberto';
    if (s.includes('FECHADO')) return 'fechado';
    if (s.includes('ONLINE')) return 'online';
    return 'offline';
}

async function adicionarDevice() {
    const nome = document.getElementById('devName').value.trim();
    const serialNumber = document.getElementById('devSN').value.trim();
    const securityCode = document.getElementById('devCode').value.trim();

    if (!nome || !serialNumber) {
        return showToast('Informe o nome e o serial do dispositivo.', 'error');
    }
    if (securityCode.length < 4 || securityCode.length > 32) {
        return showToast('Informe a senha de pareamento (entre 4 e 32 caracteres).', 'error');
    }

    try {
        const res = await fetch(`${API_URL}/devices`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ nomeAmigavel: nome, serialNumber, securityCode })
        });

        if (res.status === 401) return handleUnauthorized();

        if (res.ok) {
            document.getElementById('devName').value = '';
            document.getElementById('devSN').value = '';
            document.getElementById('devCode').value = '';
            carregarDevices();
            showToast('Portão salvo!');
        } else {
            const data = await res.json();
            showToast(data.error || 'Erro ao adicionar', 'error');
        }
    } catch (e) {
        showToast('Erro de conexão.', 'error');
    }
}

async function abrirPortao(sn, btnElement) {
    if (navigator.vibrate) navigator.vibrate(50);

    const originalContent = btnElement.innerHTML;
    btnElement.disabled = true;
    btnElement.innerHTML = '<span class="material-icons-round spin" style="font-size:1.1rem;">sync</span> Enviando...';

    try {
        const res = await fetch(`${API_URL}/devices/${encodeURIComponent(sn)}/open`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (res.status === 401) return handleUnauthorized();
        if (res.status === 402) throw new Error('BLOCKED');

        if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.error || 'GENERIC');
        }

        showToast('Comando enviado ao portão!', 'success');
        setTimeout(() => carregarDevices(), 1500);
    } catch (e) {
        if (e.message === 'BLOCKED') {
            if (userData.role === 'admin') {
                showToast('Assinatura pendente ou período de teste expirado.', 'error');
            } else {
                showToast('Sistema temporariamente indisponível. Contate o síndico.', 'error');
            }
        } else if (e.message !== 'GENERIC') {
            showToast(e.message, 'error');
        } else {
            showToast('Erro ao comunicar com o portão.', 'error');
        }
    } finally {
        btnElement.disabled = false;
        btnElement.innerHTML = originalContent;
    }
}

function toggleLogs(show) {
    const modal = document.getElementById('logs-modal');
    show ? modal.classList.add('active') : modal.classList.remove('active');
}

async function verLogs(sn) {
    toggleLogs(true);
    const container = document.getElementById('logs-list');
    container.innerHTML = '<p style="text-align:center; color: var(--text-muted); font-size:0.85rem;">Carregando...</p>';

    try {
        const res = await fetch(`${API_URL}/devices/${encodeURIComponent(sn)}/logs`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.status === 401) return handleUnauthorized();
        if (!res.ok) {
            container.innerHTML = '<p style="color:#f87171;">Erro ao carregar histórico.</p>';
            return;
        }

        const logs = await res.json();
        if (!logs.length) {
            container.innerHTML = '<p style="text-align:center; color: var(--text-subtle); font-size:0.85rem;">Sem registros de acionamento.</p>';
            return;
        }

        let html = '<table class="logs-table"><thead><tr><th>Usuário</th><th>Ação</th><th>Horário</th></tr></thead><tbody>';
        logs.forEach(l => {
            const safeUser = escapeHTML(l.user ? l.user.email.split('@')[0] : 'Usuário removido');
            const safeAction = escapeHTML(l.acao);
            let unidadeInfo = '';
            if (l.user && l.user.unitNumber) {
                const tipo = l.user.unitType === 'casa' ? 'Casa' : 'Apto';
                const bloco = l.user.unitBlock ? ` Bl. ${escapeHTML(l.user.unitBlock)}` : '';
                unidadeInfo = ` <span style="color:var(--text-subtle); font-size:0.75rem;">(${tipo} ${escapeHTML(l.user.unitNumber)}${bloco})</span>`;
            }

            html += `<tr>
                <td class="user-col">${safeUser}${unidadeInfo}</td>
                <td>${safeAction}</td>
                <td class="mono">${new Date(l.dataHora).toLocaleString('pt-BR')}</td>
            </tr>`;
        });
        html += '</tbody></table>';
        container.innerHTML = html;
    } catch (e) {
        container.innerHTML = '<p style="color:#f87171;">Erro de comunicação.</p>';
    }
}

function showToast(msg, type = 'success') {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = msg;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3500);
}

function toggleUnitFields() {
    const isSingle = document.getElementById('isSingleHouse').checked;
    const detailsDiv = document.getElementById('unit-details');

    if (isSingle) {
        detailsDiv.style.opacity = '0.35';
        detailsDiv.style.pointerEvents = 'none';
        document.getElementById('unitNumber').value = '1';
        document.getElementById('unitBlock').value = 'Único';
    } else {
        detailsDiv.style.opacity = '1';
        detailsDiv.style.pointerEvents = 'auto';
        document.getElementById('unitNumber').value = '';
        document.getElementById('unitBlock').value = '';
    }
}

async function gerarNovoConvite() {
    try {
        const res = await fetch(`${API_URL}/condominio/gerar-convite`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.status === 401) return handleUnauthorized();
        if (!res.ok) throw new Error('Falha ao gerar código');

        const data = await res.json();
        document.getElementById('share-code').textContent = data.code;
        iniciarCronometro(data.expiresAt);
        showToast('Código gerado com sucesso!', 'success');
    } catch (err) {
        showToast('Erro ao gerar novo código.', 'error');
    }
}

function iniciarCronometro(dataExpiracaoStr) {
    clearInterval(countdownInterval);
    const expireDate = new Date(dataExpiracaoStr).getTime();
    const timerDisplay = document.getElementById('code-timer');
    if (!timerDisplay) return;

    const updateTimer = () => {
        const distance = expireDate - Date.now();
        if (distance <= 0) {
            clearInterval(countdownInterval);
            timerDisplay.textContent = 'Código expirado';
            timerDisplay.style.color = '#ef4444';
            document.getElementById('share-code').textContent = '------';
            return;
        }

        const minutes = Math.floor((distance % (1000 * 60 * 60)) / (1000 * 60));
        const seconds = Math.floor((distance % (1000 * 60)) / 1000);

        timerDisplay.textContent = `Expira em ${minutes}m ${seconds}s`;
        timerDisplay.style.color = '#10b981';
    };

    updateTimer();
    countdownInterval = setInterval(updateTimer, 1000);
}

async function atualizarUnidades() {
    const novaQuantidade = parseInt(document.getElementById('input-qtd-unidades').value, 10);
    if (!novaQuantidade || novaQuantidade < 1) {
        return showToast('Informe uma quantidade válida.', 'error');
    }

    try {
        const res = await fetch(`${API_URL}/condominio/atualizar-unidades`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ novaQuantidade })
        });
        if (res.status === 401) return handleUnauthorized();

        const data = await res.json();
        if (res.ok) {
            showToast('Quantidade de unidades atualizada!', 'success');
            carregarAdminInfo();
        } else {
            showToast(data.error || 'Erro ao atualizar plano.', 'error');
        }
    } catch (e) {
        showToast('Erro de conexão.', 'error');
    }
}

async function salvarNovaSenha() {
    const curGroup = document.getElementById('current-pass-group');
    const requireCurrent = curGroup && curGroup.style.display !== 'none';
    const currentPassword = document.getElementById('current-safe-pass') ? document.getElementById('current-safe-pass').value : '';
    const newPassword = document.getElementById('new-safe-pass').value;
    if (requireCurrent && !currentPassword) {
        return showToast('Informe sua senha atual.', 'error');
    }
    if (newPassword.length < 6) {
        return showToast('A senha deve ter pelo menos 6 caracteres.', 'error');
    }

    try {
        const payload = requireCurrent ? { currentPassword, newPassword } : { newPassword };
        const res = await fetch(`${API_URL}/auth/change-password`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify(payload)
        });
        if (res.status === 401) return handleUnauthorized();

        if (res.ok) {
            const data = await res.json().catch(() => ({}));
            if (data.token) {
                token = data.token;
                localStorage.setItem('gateos_token', token);
            }
            const cancelBtn = document.getElementById('cancel-pass-btn');
            if (cancelBtn) cancelBtn.style.display = 'inline-flex';
            document.getElementById('modal-force-pass').classList.remove('active');
            showToast('Senha atualizada com sucesso!', 'success');
            mostrarApp();
        } else {
            const data = await res.json().catch(() => ({}));
            showToast(data.error || 'Erro ao atualizar a senha.', 'error');
        }
    } catch (err) {
        showToast('Erro de conexão.', 'error');
    }
}

async function gerarPagamento() {
    const btn = document.getElementById('btn-pagar-fatura');
    if (!btn) return;

    const textoOriginal = btn.innerHTML;
    btn.innerHTML = '<span class="material-icons-round spin" style="font-size:1rem;">sync</span> Processando...';
    btn.disabled = true;

    try {
        const res = await fetch(`${API_URL}/financeiro/checkout`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.status === 401) return handleUnauthorized();

        const data = await res.json();
        if (res.ok && data.linkPagamento) {
            window.open(data.linkPagamento, '_blank', 'noopener');
        } else {
            showToast(data.error || 'Erro ao localizar fatura.', 'error');
        }
    } catch (err) {
        showToast('Erro de comunicação com o servidor.', 'error');
    } finally {
        btn.innerHTML = textoOriginal;
        btn.disabled = false;
    }
}

function togglePasswordVisibility(btn) {
    const field = btn.closest('.password-field');
    const input = field ? field.querySelector('input') : null;
    if (!input) return;

    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.setAttribute('aria-pressed', String(show));
    btn.setAttribute('aria-label', show ? 'Ocultar senha' : 'Mostrar senha');

    const icon = btn.querySelector('i');
    if (icon) {
        icon.className = show ? 'bi bi-eye-slash' : 'bi bi-eye';
    }
}

function resetPasswordField(inputId) {
    const input = document.getElementById(inputId);
    if (!input) return;
    input.type = 'password';
    const field = input.closest('.password-field');
    const btn = field ? field.querySelector('.toggle-password-btn') : null;
    if (btn) {
        btn.setAttribute('aria-pressed', 'false');
        btn.setAttribute('aria-label', 'Mostrar senha');
        const icon = btn.querySelector('i');
        if (icon) icon.className = 'bi bi-eye';
    }
}

function abrirModalMinhaSenha() {
    const cancelBtn = document.getElementById('cancel-pass-btn');
    const curGroup = document.getElementById('current-pass-group');
    const curInput = document.getElementById('current-safe-pass');
    if (cancelBtn) cancelBtn.style.display = 'inline-flex';
    if (curGroup) curGroup.style.display = 'block';
    if (curInput) {
        curInput.value = '';
        resetPasswordField('current-safe-pass');
    }
    document.getElementById('new-safe-pass').value = '';
    resetPasswordField('new-safe-pass');
    document.getElementById('modal-force-pass').classList.add('active');
}

async function carregarMoradores() {
    try {
        const res = await fetch(`${API_URL}/condominio/moradores`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.status === 401) return handleUnauthorized();
        if (!res.ok) return;

        const moradores = await res.json();
        const container = document.getElementById('moradores-list');
        container.innerHTML = '';

        if (moradores.length === 0) {
            container.innerHTML = '<p style="color:var(--text-subtle); font-size:0.84rem;">Nenhum morador cadastrado.</p>';
            return;
        }

        moradores.forEach(m => {
            const row = document.createElement('div');
            row.className = 'morador-row';

            const info = document.createElement('div');
            const nameStrong = document.createElement('strong');
            nameStrong.style.color = 'var(--text)';
            nameStrong.textContent = m.email.split('@')[0];

            const tipo = m.unitType === 'casa' ? 'Casa' : 'Apto';
            const bloco = m.unitBlock ? ` Bl. ${m.unitBlock}` : '';
            const unitSpan = document.createElement('span');
            unitSpan.style.color = 'var(--text-muted)';
            unitSpan.textContent = ` (${tipo} ${m.unitNumber || '-'}${bloco})`;

            info.appendChild(nameStrong);
            info.appendChild(unitSpan);

            const actions = document.createElement('div');
            actions.className = 'morador-actions';

            const passBtn = document.createElement('button');
            passBtn.type = 'button';
            passBtn.className = 'row-icon-btn';
            passBtn.title = 'Alterar senha do morador';
            passBtn.innerHTML = '<span class="material-icons-round" style="font-size:1rem;">password</span>';
            passBtn.addEventListener('click', () => abrirModalSenhaAdmin(m.id, m.email));

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'row-icon-btn danger';
            delBtn.title = 'Revogar acesso';
            delBtn.innerHTML = '<span class="material-icons-round" style="font-size:1rem;">delete_forever</span>';
            delBtn.addEventListener('click', () => removerMorador(m.id));

            actions.appendChild(passBtn);
            actions.appendChild(delBtn);
            row.appendChild(info);
            row.appendChild(actions);
            container.appendChild(row);
        });
    } catch (e) {
        console.error(e);
    }
}

function abrirModalSenhaAdmin(id, email) {
    document.getElementById('morador-id-modal').value = id;
    document.getElementById('morador-nome-modal').textContent = `Definindo nova senha para: ${email}`;
    document.getElementById('nova-senha-morador').value = '';
    resetPasswordField('nova-senha-morador');
    document.getElementById('modal-morador-senha').classList.add('active');
}

function fecharModalMorador() {
    document.getElementById('modal-morador-senha').classList.remove('active');
}

async function salvarSenhaMoradorAdmin() {
    const id = document.getElementById('morador-id-modal').value;
    const novaSenha = document.getElementById('nova-senha-morador').value;

    if (novaSenha.length < 6) return showToast('A senha deve ter no mínimo 6 caracteres.', 'error');

    try {
        const res = await fetch(`${API_URL}/condominio/moradores/${encodeURIComponent(id)}/senha`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ novaSenha })
        });
        if (res.status === 401) return handleUnauthorized();
        if (res.ok) {
            showToast('Senha do morador alterada!', 'success');
            fecharModalMorador();
        } else {
            const data = await res.json().catch(() => ({}));
            showToast(data.error || 'Erro ao alterar senha', 'error');
        }
    } catch (e) {
        showToast('Erro de conexão', 'error');
    }
}

async function removerMorador(id) {
    if (!confirm('Deseja revogar permanentemente o acesso deste morador?')) return;
    try {
        const res = await fetch(`${API_URL}/condominio/moradores/${encodeURIComponent(id)}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.status === 401) return handleUnauthorized();
        if (res.ok) {
            showToast('Acesso do morador revogado!', 'success');
            carregarMoradores();
            carregarAdminInfo();
        }
    } catch (e) {
        showToast('Erro ao excluir morador', 'error');
    }
}

function abrirConfiguracoes() {
    document.getElementById('modal-configuracoes').classList.add('active');
    carregarAdminInfo();
    carregarResumoFinanceiro();
    carregarMoradores();
}

function fecharConfiguracoes() {
    document.getElementById('modal-configuracoes').classList.remove('active');
}

function abrirModalEsqueciSenha() {
    const emailAtual = document.getElementById('email').value.trim();
    document.getElementById('forgot-email').value = emailAtual;
    document.getElementById('modal-forgot-pass').classList.add('active');
}

function fecharModalEsqueciSenha() {
    document.getElementById('modal-forgot-pass').classList.remove('active');
}

async function solicitarRecuperacaoSenha(e) {
    e.preventDefault();
    const email = document.getElementById('forgot-email').value.trim();
    const btn = document.getElementById('btn-forgot-submit');
    btn.disabled = true;
    btn.textContent = 'Enviando...';

    try {
        const res = await fetch(`${API_URL}/auth/forgot-password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email })
        });
        const data = await res.json();
        if (res.ok) {
            fecharModalEsqueciSenha();
            showToast(data.message || 'Solicitação enviada! Verifique seu e-mail.', 'success');
        } else {
            showToast(data.error || 'Erro ao solicitar recuperação.', 'error');
        }
    } catch (err) {
        showToast('Erro de conexão com o servidor.', 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Enviar link';
    }
}

function abrirModalResetSenha() {
    document.getElementById('reset-new-pass').value = '';
    document.getElementById('reset-confirm-pass').value = '';
    resetPasswordField('reset-new-pass');
    resetPasswordField('reset-confirm-pass');
    document.getElementById('modal-reset-pass').classList.add('active');
}

function fecharModalResetSenha() {
    pendingResetToken = '';
    document.getElementById('modal-reset-pass').classList.remove('active');
}

async function confirmarResetSenha(e) {
    e.preventDefault();
    const newPassword = document.getElementById('reset-new-pass').value;
    const confirmPassword = document.getElementById('reset-confirm-pass').value;

    if (newPassword.length < 6) {
        return showToast('A senha deve ter pelo menos 6 caracteres.', 'error');
    }
    if (newPassword !== confirmPassword) {
        return showToast('As senhas não coincidem.', 'error');
    }
    if (!pendingResetToken) {
        return showToast('Token de recuperação ausente ou expirado.', 'error');
    }

    const btn = document.getElementById('btn-reset-submit');
    btn.disabled = true;
    btn.textContent = 'Salvando...';

    try {
        const res = await fetch(`${API_URL}/auth/reset-password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: pendingResetToken, newPassword })
        });
        const data = await res.json();
        if (res.ok) {
            fecharModalResetSenha();
            switchTab('login');
            showToast(data.message || 'Senha redefinida com sucesso!', 'success');
        } else {
            showToast(data.error || 'Link inválido ou expirado.', 'error');
        }
    } catch (err) {
        showToast('Erro de conexão com o servidor.', 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Salvar nova senha';
    }
}

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('/service-worker.js')
            .then((reg) => reg.update())
            .catch(() => {});
    });
}
