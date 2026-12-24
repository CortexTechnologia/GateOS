// ==========================================
// CORTEX TECHNOLOGIA - CONSOLE MASTER
// ==========================================

const VALOR_POR_UNIDADE = 10.00;
localStorage.removeItem('cortex_master_token');
let masterToken = sessionStorage.getItem('cortex_master_token') || '';
let condosCache = [];
let activeStatusFilter = 'ALL';
let searchTerm = '';
let pendingStatusAction = null;

function escapeHTML(str) {
    if (str === null || str === undefined) return '';
    const div = document.createElement('div');
    div.textContent = String(str);
    return div.innerHTML;
}

function showToast(msg, type = 'success') {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const item = document.createElement('div');
    item.className = `toast-item ${type === 'error' ? 'error' : ''}`;
    item.textContent = msg;
    container.appendChild(item);
    setTimeout(() => item.remove(), 3500);
}

function formatCnpj(cnpj) {
    if (!cnpj) return 'CNPJ não informado';
    const digits = String(cnpj).replace(/\D/g, '');
    if (digits.length !== 14) return cnpj;
    return digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
}

function formatDateBr(dateVal) {
    if (!dateVal) return '--';
    return new Date(dateVal).toLocaleDateString('pt-BR');
}

function isDeviceOnline(statusUltimo) {
    return typeof statusUltimo === 'string' && statusUltimo.toUpperCase().includes('ONLINE');
}

function getStatusDotColor(status) {
    if (status === 'EM_DIA') return '#10b981';
    if (status === 'TRIAL') return '#d97706';
    return '#dc2626';
}

document.addEventListener('DOMContentLoaded', () => {
    const searchInput = document.getElementById('search-condos');
    if (searchInput) {
        searchInput.addEventListener('input', (e) => {
            searchTerm = e.target.value.trim().toLowerCase();
            renderizarTabela();
        });
    }

    const pillsContainer = document.getElementById('status-filter-pills');
    if (pillsContainer) {
        pillsContainer.querySelectorAll('.filter-pill').forEach(btn => {
            btn.addEventListener('click', () => {
                pillsContainer.querySelectorAll('.filter-pill').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                activeStatusFilter = btn.dataset.status || 'ALL';
                renderizarTabela();
            });
        });
    }

    const confirmBtn = document.getElementById('btn-confirm-status');
    if (confirmBtn) {
        confirmBtn.addEventListener('click', executarAlternarSuspensao);
    }

    if (masterToken) {
        document.getElementById('login-area').style.display = 'none';
        document.getElementById('dashboard-area').style.display = 'block';
        carregarClientes();
    }
});

async function logarMaster(e) {
    if (e) e.preventDefault();
    const email = document.getElementById('master-email').value.trim();
    const password = document.getElementById('master-pass').value;
    const errorBox = document.getElementById('master-auth-error');
    const btn = document.getElementById('btn-master-login');

    errorBox.style.display = 'none';
    btn.disabled = true;
    btn.textContent = 'Autenticando...';

    try {
        const res = await fetch('/auth/super-login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password })
        });

        const data = await res.json();
        if (res.ok) {
            masterToken = data.token;
            sessionStorage.setItem('cortex_master_token', masterToken);

            document.getElementById('login-area').style.display = 'none';
            document.getElementById('dashboard-area').style.display = 'block';
            carregarClientes();
        } else {
            errorBox.textContent = data.error || 'Credenciais inválidas.';
            errorBox.style.display = 'block';
        }
    } catch (err) {
        errorBox.textContent = 'Erro de conexão com o servidor.';
        errorBox.style.display = 'block';
    } finally {
        btn.disabled = false;
        btn.textContent = 'Entrar';
    }
}

function sairMaster() {
    sessionStorage.removeItem('cortex_master_token');
    localStorage.removeItem('cortex_master_token');
    masterToken = '';
    document.getElementById('login-area').style.display = 'grid';
    document.getElementById('dashboard-area').style.display = 'none';
}

async function carregarClientes() {
    const tbody = document.getElementById('tabela-clientes');
    tbody.innerHTML = '<tr><td colspan="6" class="text-center py-5" style="color: var(--text-muted);">Atualizando dados...</td></tr>';

    try {
        const res = await fetch('/cortex-api/condominios', {
            headers: { 'Authorization': `Bearer ${masterToken}` }
        });

        if (res.status === 401 || res.status === 403) {
            sairMaster();
            return;
        }
        if (!res.ok) throw new Error('Falha ao buscar dados');

        condosCache = await res.json();
        atualizarMetricas();
        renderizarTabela();

        const syncLabel = document.getElementById('last-sync-label');
        if (syncLabel) {
            syncLabel.textContent = `Atualizado ${new Date().toLocaleTimeString('pt-BR')}`;
        }
    } catch (err) {
        console.error('Erro na telemetria:', err);
        tbody.innerHTML = '<tr><td colspan="6" class="text-danger text-center py-5">Falha na comunicação com o servidor.</td></tr>';
    }
}

function atualizarMetricas() {
    let mrrEstimado = 0;
    let emDiaCount = 0;
    let trialCount = 0;
    let totalPortoes = 0;
    let portoesOnline = 0;
    let atencaoCount = 0;

    condosCache.forEach(condo => {
        const status = condo.statusPagamento || 'PENDENTE';
        const unidades = condo.qtdUnidades || 0;
        const devices = Array.isArray(condo.devices) ? condo.devices : [];
        const qtdPortoes = condo._count && typeof condo._count.devices === 'number'
            ? condo._count.devices
            : devices.length;

        totalPortoes += qtdPortoes;
        portoesOnline += devices.filter(d => isDeviceOnline(d.statusUltimo)).length;

        if (status === 'EM_DIA') {
            emDiaCount++;
            mrrEstimado += unidades * VALOR_POR_UNIDADE;
        } else if (status === 'TRIAL') {
            trialCount++;
        } else {
            atencaoCount++;
        }
    });

    document.getElementById('metric-mrr').textContent = `R$ ${mrrEstimado.toFixed(2).replace('.', ',')}`;
    document.getElementById('metric-mrr-sub').textContent = `${emDiaCount} condomínio(s) em dia`;

    document.getElementById('metric-clientes').textContent = condosCache.length;
    document.getElementById('metric-clientes-sub').textContent = `${trialCount} em período trial`;

    document.getElementById('metric-portoes').textContent = totalPortoes;
    document.getElementById('metric-portoes-sub').textContent = `${portoesOnline} online agora`;

    document.getElementById('metric-inadimplentes').textContent = atencaoCount;
    document.getElementById('metric-inadimplentes-sub').textContent = atencaoCount === 1 ? '1 requer atenção' : `${atencaoCount} requerem atenção`;
}

function renderizarTabela() {
    const tbody = document.getElementById('tabela-clientes');
    tbody.innerHTML = '';

    const filtrados = condosCache.filter(condo => {
        const status = condo.statusPagamento || 'PENDENTE';
        if (activeStatusFilter !== 'ALL' && status !== activeStatusFilter) {
            return false;
        }
        if (!searchTerm) return true;

        const sindico = condo.Users && condo.Users.length > 0 ? condo.Users[0] : null;
        const texto = [
            condo.nome,
            condo.cnpj,
            sindico ? sindico.nome : '',
            sindico ? sindico.email : ''
        ].filter(Boolean).join(' ').toLowerCase();

        return texto.includes(searchTerm);
    });

    if (filtrados.length === 0) {
        const msg = condosCache.length === 0
            ? 'Nenhuma instalação cadastrada.'
            : 'Nenhum resultado para os filtros aplicados.';
        tbody.innerHTML = `<tr><td colspan="6" class="text-center py-5" style="color: var(--text-muted);">${msg}</td></tr>`;
        return;
    }

    filtrados.forEach(condo => {
        const devices = Array.isArray(condo.devices) ? condo.devices : [];
        const qtdPortoes = condo._count && typeof condo._count.devices === 'number'
            ? condo._count.devices
            : devices.length;
        const onlinePortoes = devices.filter(d => isDeviceOnline(d.statusUltimo)).length;

        const statusVisual = condo.statusPagamento || 'PENDENTE';
        const unidades = condo.qtdUnidades || 0;
        const totalUsers = condo._count && typeof condo._count.users === 'number' ? condo._count.users : null;
        const sindico = condo.Users && condo.Users.length > 0 ? condo.Users[0] : null;

        const nomeSindicoStr = sindico && sindico.nome ? escapeHTML(sindico.nome) : 'Síndico';
        const emailSindicoStr = sindico
            ? escapeHTML(sindico.email)
            : '<span class="text-danger small">Sem síndico vinculado</span>';

        const trialSub = statusVisual === 'TRIAL' && condo.trialEndsAt
            ? `<div class="mt-1" style="font-size:0.72rem; color: var(--text-subtle);">até ${formatDateBr(condo.trialEndsAt)}</div>`
            : '';

        const portoesCell = qtdPortoes > 0
            ? `<span class="mono small">${onlinePortoes}/${qtdPortoes}</span><div style="font-size:0.7rem; color: var(--text-subtle);">online</div>`
            : '<span class="mono small" style="color: var(--text-subtle);">0</span>';

        const unidadesCell = totalUsers !== null
            ? `<span class="tnum fw-medium">${unidades || '--'}</span><div style="font-size:0.7rem; color: var(--text-subtle);">${totalUsers} usuário(s)</div>`
            : `<span class="tnum fw-medium">${unidades || '--'}</span>`;

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td class="py-3 px-3">
                <div class="fw-semibold text-white">${escapeHTML(condo.nome)}</div>
                <div class="small mono" style="color: var(--text-muted);">${escapeHTML(formatCnpj(condo.cnpj))}</div>
            </td>
            <td class="py-3">
                <div class="small text-light">${nomeSindicoStr}</div>
                <div class="small" style="color: var(--text-muted);">${emailSindicoStr}</div>
            </td>
            <td class="py-3 text-center">${unidadesCell}</td>
            <td class="py-3 text-center">${portoesCell}</td>
            <td class="py-3">
                <span class="status-pill">
                    <span class="status-dot" style="background:${getStatusDotColor(statusVisual)};"></span>
                    ${escapeHTML(statusVisual)}
                </span>
                ${trialSub}
            </td>
            <td class="py-3 text-end px-3"></td>
        `;

        const actionsTd = tr.lastElementChild;
        const btnGroup = document.createElement('div');
        btnGroup.className = 'd-inline-flex gap-1';

        const detailBtn = document.createElement('button');
        detailBtn.type = 'button';
        detailBtn.className = 'action-btn';
        detailBtn.title = 'Ver detalhes e portões';
        detailBtn.innerHTML = '<i class="bi bi-eye"></i>';
        detailBtn.addEventListener('click', () => abrirModalDetalhes(condo.id));

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'action-btn';
        editBtn.title = 'Editar instalação';
        editBtn.innerHTML = '<i class="bi bi-pencil"></i>';
        editBtn.addEventListener('click', () => abrirModalEditar(condo.id));

        const isSuspenso = statusVisual === 'SUSPENSO';
        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = `action-btn ${isSuspenso ? 'success' : 'danger'}`;
        toggleBtn.title = isSuspenso ? 'Reativar acesso' : 'Suspender acesso';
        toggleBtn.innerHTML = isSuspenso
            ? '<i class="bi bi-play-circle"></i>'
            : '<i class="bi bi-pause-circle"></i>';
        toggleBtn.addEventListener('click', () => solicitarAlternarSuspensao(condo));

        btnGroup.appendChild(detailBtn);
        btnGroup.appendChild(editBtn);
        btnGroup.appendChild(toggleBtn);
        actionsTd.appendChild(btnGroup);

        tbody.appendChild(tr);
    });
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

function abrirModalNovoCondo() {
    document.getElementById('novo-nome').value = '';
    document.getElementById('novo-cnpj').value = '';
    document.getElementById('novo-qtd').value = '';
    document.getElementById('novo-sindico-nome').value = '';
    document.getElementById('novo-sindico-email').value = '';
    document.getElementById('novo-sindico-senha').value = '';
    resetPasswordField('novo-sindico-senha');
    new bootstrap.Modal(document.getElementById('modalNovoCondo')).show();
}

async function criarCondominio(e) {
    e.preventDefault();
    const btn = document.getElementById('btn-criar-condo');
    btn.disabled = true;
    btn.textContent = 'Provisionando...';

    const payload = {
        nome: document.getElementById('novo-nome').value.trim(),
        cnpj: document.getElementById('novo-cnpj').value.replace(/\D/g, ''),
        qtdUnidades: document.getElementById('novo-qtd').value,
        nomeSindico: document.getElementById('novo-sindico-nome').value.trim(),
        emailSindico: document.getElementById('novo-sindico-email').value.trim(),
        senhaProvisoria: document.getElementById('novo-sindico-senha').value
    };

    try {
        const res = await fetch('/cortex-api/condominios', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${masterToken}`
            },
            body: JSON.stringify(payload)
        });
        if (res.status === 401 || res.status === 403) return sairMaster();

        const data = await res.json();
        if (res.ok) {
            bootstrap.Modal.getInstance(document.getElementById('modalNovoCondo')).hide();
            showToast('Condomínio provisionado com sucesso!');
            carregarClientes();
        } else {
            showToast(data.error || 'Erro ao provisionar condomínio.', 'error');
        }
    } catch (err) {
        showToast('Erro de comunicação com o servidor.', 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Provisionar';
    }
}

function abrirModalEditar(id) {
    const condo = condosCache.find(c => c.id === id);
    if (!condo) return;

    document.getElementById('edit-condo-id').value = condo.id;
    document.getElementById('edit-condo-nome').value = condo.nome;
    document.getElementById('edit-condo-qtd').value = condo.qtdUnidades || 1;
    document.getElementById('edit-condo-status').value = condo.statusPagamento || 'PENDENTE';
    new bootstrap.Modal(document.getElementById('modalEditarCondo')).show();
}

async function salvarEdicaoCondo(e) {
    e.preventDefault();
    const id = document.getElementById('edit-condo-id').value;
    const btn = document.getElementById('btn-salvar-edicao');
    btn.disabled = true;

    const payload = {
        nome: document.getElementById('edit-condo-nome').value.trim(),
        qtdUnidades: parseInt(document.getElementById('edit-condo-qtd').value, 10),
        statusPagamento: document.getElementById('edit-condo-status').value
    };

    try {
        const res = await fetch(`/cortex-api/condominios/${encodeURIComponent(id)}`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${masterToken}`
            },
            body: JSON.stringify(payload)
        });
        if (res.status === 401 || res.status === 403) return sairMaster();

        const data = await res.json();
        if (res.ok) {
            bootstrap.Modal.getInstance(document.getElementById('modalEditarCondo')).hide();
            showToast('Instalação atualizada!');
            carregarClientes();
        } else {
            showToast(data.error || 'Erro ao salvar alterações.', 'error');
        }
    } catch (err) {
        showToast('Erro de comunicação.', 'error');
    } finally {
        btn.disabled = false;
    }
}

function abrirModalDetalhes(id) {
    const condo = condosCache.find(c => c.id === id);
    if (!condo) return;

    const status = condo.statusPagamento || 'PENDENTE';
    const unidades = condo.qtdUnidades || 0;
    const totalUsers = condo._count && typeof condo._count.users === 'number' ? condo._count.users : '--';

    document.getElementById('detail-condo-title').textContent = condo.nome;
    document.getElementById('detail-condo-cnpj').textContent = formatCnpj(condo.cnpj);
    document.getElementById('detail-status').innerHTML = `<span class="status-pill"><span class="status-dot" style="background:${getStatusDotColor(status)};"></span>${escapeHTML(status)}</span>`;
    document.getElementById('detail-mrr').textContent = `R$ ${(unidades * VALOR_POR_UNIDADE).toFixed(2).replace('.', ',')}`;
    document.getElementById('detail-units').textContent = `${unidades} contratadas / ${totalUsers} usuário(s)`;
    document.getElementById('detail-asaas').textContent = condo.asaasId || 'Não gerado';
    document.getElementById('detail-trial').textContent = formatDateBr(condo.trialEndsAt);
    document.getElementById('detail-created').textContent = formatDateBr(condo.createdAt);

    const listEl = document.getElementById('detail-devices-list');
    listEl.innerHTML = '';
    const devices = Array.isArray(condo.devices) ? condo.devices : [];

    if (devices.length === 0) {
        listEl.innerHTML = '<div class="small" style="color: var(--text-subtle);">Nenhum portão vinculado a este condomínio.</div>';
    } else {
        devices.forEach(dev => {
            const online = isDeviceOnline(dev.statusUltimo);
            const item = document.createElement('div');
            item.className = 'gate-item';

            const left = document.createElement('div');
            left.className = 'mono small text-white';
            left.textContent = dev.serialNumber;

            const rightWrap = document.createElement('div');
            rightWrap.className = 'd-flex align-items-center gap-2';

            const right = document.createElement('span');
            right.className = 'status-pill';
            right.innerHTML = `<span class="status-dot" style="background:${online ? '#10b981' : '#dc2626'};"></span>${escapeHTML(dev.statusUltimo || 'OFFLINE')}`;

            const otaBtn = document.createElement('button');
            otaBtn.type = 'button';
            otaBtn.className = 'action-btn';
            otaBtn.title = 'Atualizar firmware (OTA)';
            otaBtn.innerHTML = '<i class="bi bi-cloud-arrow-down me-1"></i>OTA';
            otaBtn.addEventListener('click', () => dispararOtaDispositivo(dev.serialNumber, otaBtn));

            rightWrap.appendChild(right);
            rightWrap.appendChild(otaBtn);

            item.appendChild(left);
            item.appendChild(rightWrap);
            listEl.appendChild(item);
        });
    }

    new bootstrap.Modal(document.getElementById('modalDetalhesCondo')).show();
}

function solicitarAlternarSuspensao(condo) {
    const estavaSuspenso = (condo.statusPagamento || 'PENDENTE') === 'SUSPENSO';
    pendingStatusAction = {
        id: condo.id,
        novoStatus: estavaSuspenso ? 'PENDENTE' : 'SUSPENSO'
    };

    document.getElementById('confirm-status-title').textContent = estavaSuspenso ? 'Reativar acesso' : 'Suspender acesso';
    document.getElementById('confirm-status-msg').textContent = estavaSuspenso
        ? `Reativar "${condo.nome}" para o status PENDENTE?`
        : `Suspender "${condo.nome}"? Moradores e síndico ficarão impedidos de acionar os portões.`;

    const btn = document.getElementById('btn-confirm-status');
    btn.className = estavaSuspenso ? 'btn btn-sm btn-success fw-semibold' : 'btn btn-sm btn-danger fw-semibold';
    btn.textContent = estavaSuspenso ? 'Reativar' : 'Suspender';

    new bootstrap.Modal(document.getElementById('modalConfirmarStatus')).show();
}

async function executarAlternarSuspensao() {
    if (!pendingStatusAction) return;
    const { id, novoStatus } = pendingStatusAction;
    const btn = document.getElementById('btn-confirm-status');
    btn.disabled = true;

    try {
        const res = await fetch(`/cortex-api/condominios/${encodeURIComponent(id)}`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${masterToken}`
            },
            body: JSON.stringify({ statusPagamento: novoStatus })
        });
        if (res.status === 401 || res.status === 403) return sairMaster();

        const modalInst = bootstrap.Modal.getInstance(document.getElementById('modalConfirmarStatus'));
        if (modalInst) modalInst.hide();

        if (res.ok) {
            showToast(novoStatus === 'SUSPENSO' ? 'Acesso suspenso.' : 'Condomínio reativado.');
            carregarClientes();
        } else {
            const data = await res.json().catch(() => ({}));
            showToast(data.error || 'Erro ao atualizar status.', 'error');
        }
    } catch (err) {
        showToast('Erro de comunicação.', 'error');
    } finally {
        btn.disabled = false;
        pendingStatusAction = null;
    }
}

async function dispararOtaDispositivo(serialNumber, btn) {
    if (!confirm(`Enviar comando de atualização OTA para o dispositivo ${serialNumber}?\nO portão ficará indisponível por alguns segundos enquanto baixa o firmware do servidor GateOS.`)) {
        return;
    }

    const originalHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<i class="bi bi-arrow-repeat"></i>';

    try {
        const res = await fetch(`/cortex-api/devices/${encodeURIComponent(serialNumber)}/ota`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${masterToken}` }
        });
        if (res.status === 401 || res.status === 403) return sairMaster();

        const data = await res.json().catch(() => ({}));
        if (res.ok) {
            showToast(data.message || `Comando OTA enviado para ${serialNumber}.`);
            setTimeout(() => carregarClientes(), 4000);
        } else {
            showToast(data.error || 'Erro ao enviar comando OTA.', 'error');
        }
    } catch (err) {
        showToast('Erro de comunicação ao disparar OTA.', 'error');
    } finally {
        btn.disabled = false;
        btn.innerHTML = originalHtml;
    }
}

function formatDateTimeBr(dateVal) {
    if (!dateVal) return '--';
    return new Date(dateVal).toLocaleString('pt-BR');
}

function renderizarInfoFirmwareOta(data) {
    const box = document.getElementById('ota-current-info');
    if (!box) return;

    if (!data || !data.available || !data.firmware) {
        box.innerHTML = '<div style="color: var(--text-subtle);">Nenhum firmware OTA publicado no servidor ainda.</div>';
        return;
    }

    const fw = data.firmware;
    const versionStr = fw.version ? `v${escapeHTML(fw.version)}` : 'Não informada';
    const binStr = fw.binKb !== null && fw.binKb !== undefined ? `${fw.binKb} KB` : '--';
    const gzStr = fw.gzKb !== null && fw.gzKb !== undefined ? `${fw.gzKb} KB` : '--';
    const totalStr = fw.totalKb !== null && fw.totalKb !== undefined ? `${fw.totalKb} KB / 936 KB` : '--';
    const marginStr = fw.marginKb !== null && fw.marginKb !== undefined ? `${fw.marginKb} KB` : '--';
    const hashStr = fw.sha256 ? escapeHTML(fw.sha256.slice(0, 12)) : '--';

    box.innerHTML = `
        <div class="detail-kv"><span style="color: var(--text-muted);">Versão</span><span class="mono text-white">${versionStr}</span></div>
        <div class="detail-kv"><span style="color: var(--text-muted);">Publicado em</span><span class="tnum text-light">${escapeHTML(formatDateTimeBr(fw.uploadedAt || fw.updatedAt))}</span></div>
        <div class="detail-kv"><span style="color: var(--text-muted);">Tamanho .bin / .bin.gz</span><span class="mono text-light">${escapeHTML(binStr)} → ${escapeHTML(gzStr)}</span></div>
        <div class="detail-kv"><span style="color: var(--text-muted);">Soma / Folga (1MB FS:64K)</span><span class="mono text-light">${escapeHTML(totalStr)} (folga ${escapeHTML(marginStr)})</span></div>
        <div class="detail-kv"><span style="color: var(--text-muted);">SHA-256 (.bin.gz)</span><span class="mono" style="color: var(--text-subtle);">${hashStr}</span></div>
    `;
}

async function carregarInfoFirmwareOta() {
    const box = document.getElementById('ota-current-info');
    if (box) box.textContent = 'Consultando servidor...';

    try {
        const res = await fetch('/cortex-api/ota/firmware', {
            headers: { 'Authorization': `Bearer ${masterToken}` }
        });
        if (res.status === 401 || res.status === 403) return sairMaster();
        const data = await res.json();
        renderizarInfoFirmwareOta(data);
    } catch {
        if (box) box.innerHTML = '<div class="text-danger">Falha ao consultar firmware atual.</div>';
    }
}

function abrirModalFirmwareOta() {
    const fileInput = document.getElementById('ota-firmware-file');
    const versionInput = document.getElementById('ota-firmware-version');
    const feedback = document.getElementById('ota-upload-feedback');
    if (fileInput) fileInput.value = '';
    if (versionInput) versionInput.value = '';
    if (feedback) {
        feedback.style.display = 'none';
        feedback.innerHTML = '';
    }
    carregarInfoFirmwareOta();
    new bootstrap.Modal(document.getElementById('modalFirmwareOta')).show();
}

async function enviarFirmwareOta(e) {
    e.preventDefault();
    const fileInput = document.getElementById('ota-firmware-file');
    const versionInput = document.getElementById('ota-firmware-version');
    const feedback = document.getElementById('ota-upload-feedback');
    const btn = document.getElementById('btn-upload-ota');

    const file = fileInput && fileInput.files ? fileInput.files[0] : null;
    if (!file) {
        showToast('Selecione um arquivo .bin ou .bin.gz.', 'error');
        return;
    }

    const originalHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<i class="bi bi-arrow-repeat me-1"></i> Validando e enviando...';
    if (feedback) feedback.style.display = 'none';

    try {
        const headers = {
            'Authorization': `Bearer ${masterToken}`,
            'Content-Type': 'application/octet-stream',
            'X-Firmware-Name': file.name
        };
        const version = versionInput ? versionInput.value.trim() : '';
        if (version) headers['X-Firmware-Version'] = version;

        const res = await fetch('/cortex-api/ota/firmware', {
            method: 'POST',
            headers,
            body: file
        });
        if (res.status === 401 || res.status === 403) return sairMaster();

        const data = await res.json().catch(() => ({}));
        if (res.ok) {
            fileInput.value = '';
            renderizarInfoFirmwareOta({ available: true, firmware: data.firmware });
            if (feedback) {
                feedback.style.display = 'block';
                feedback.innerHTML = `
                    <div class="p-2 rounded-2 small" style="background: rgba(16,185,129,0.1); border: 1px solid rgba(16,185,129,0.4); color: #6ee7b7;">
                        ${escapeHTML(data.message || 'Firmware publicado!')} (${escapeHTML(String(data.firmware.gzKb))} KB · folga ${escapeHTML(String(data.firmware.marginKb))} KB)
                    </div>
                `;
            }
            showToast('Firmware OTA publicado com sucesso!');
        } else {
            const detailsHtml = Array.isArray(data.details) && data.details.length
                ? `<ul class="mb-0 mt-1 ps-3">${data.details.map(d => `<li>${escapeHTML(d)}</li>`).join('')}</ul>`
                : '';
            if (feedback) {
                feedback.style.display = 'block';
                feedback.innerHTML = `
                    <div class="p-2 rounded-2 small" style="background: rgba(220,38,38,0.1); border: 1px solid rgba(220,38,38,0.45); color: #fca5a5;">
                        <strong>${escapeHTML(data.error || 'Erro ao publicar firmware.')}</strong>${detailsHtml}
                    </div>
                `;
            }
            showToast(data.error || 'Falha na validação do firmware.', 'error');
        }
    } catch (err) {
        showToast('Erro de comunicação ao enviar firmware.', 'error');
    } finally {
        btn.disabled = false;
        btn.innerHTML = originalHtml;
    }
}
