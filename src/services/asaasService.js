const axios = require('axios');

const ASAAS_URL = process.env.NODE_ENV === 'production'
    ? 'https://api.asaas.com/v3'
    : 'https://sandbox.asaas.com/api/v3';

const asaasApi = axios.create({
    baseURL: ASAAS_URL,
    timeout: 15000,
    headers: {
        'access_token': process.env.ASAAS_API_KEY,
        'Content-Type': 'application/json'
    }
});

exports.criarCliente = async (nome, email, cpfCnpj) => {
    try {
        const response = await asaasApi.post('/customers', {
            name: nome,
            email: email,
            cpfCnpj: cpfCnpj || undefined
        });
        return response.data;
    } catch (error) {
        console.error('Erro ao criar cliente no Asaas:', error.response?.data || error.message);
        throw new Error('Falha na integração de cliente (Asaas)');
    }
};

exports.criarAssinatura = async (customerId, valorTotal, dataPrimeiroVencimento) => {
    try {
        const response = await asaasApi.post('/subscriptions', {
            customer: customerId,
            billingType: 'UNDEFINED',
            value: valorTotal,
            nextDueDate: dataPrimeiroVencimento,
            cycle: 'MONTHLY',
            description: 'Licença de Uso - GateOS',
            callback: {
                successUrl: `${process.env.FRONTEND_URL || 'http://localhost:3005'}/login.html?pagamento=sucesso`,
                autoRedirect: true
            }
        });

        const subscription = response.data;
        let invoiceUrl = subscription.invoiceUrl || null;

        if (!invoiceUrl && subscription.id) {
            const paymentsRes = await asaasApi.get(`/payments?subscription=${subscription.id}&limit=1`);
            if (paymentsRes.data?.data?.length > 0) {
                invoiceUrl = paymentsRes.data.data[0].invoiceUrl;
            }
        }

        return { ...subscription, invoiceUrl };
    } catch (error) {
        console.error('Erro ao criar assinatura no Asaas:', error.response?.data || error.message);
        throw new Error('Falha ao gerar cobrança recorrente (Asaas)');
    }
};

exports.atualizarValorAssinatura = async (customerId, novoValorTotal) => {
    try {
        const subRes = await asaasApi.get(`/subscriptions?customer=${customerId}&status=ACTIVE&limit=1`);
        const ativa = subRes.data?.data?.[0];
        if (!ativa) return null;

        const updated = await asaasApi.put(`/subscriptions/${ativa.id}`, {
            value: novoValorTotal,
            updatePendingPayments: true
        });
        return updated.data;
    } catch (error) {
        console.error('Erro ao atualizar assinatura no Asaas:', error.response?.data || error.message);
        throw new Error('Falha ao atualizar valor da assinatura no Asaas.');
    }
};

exports.obterFaturaPendente = async (customerId) => {
    try {
        const responseOverdue = await asaasApi.get(`/payments?customer=${customerId}&status=OVERDUE&limit=1`);
        if (responseOverdue.data?.data?.length > 0) {
            return responseOverdue.data.data[0].invoiceUrl;
        }

        const responsePending = await asaasApi.get(`/payments?customer=${customerId}&status=PENDING&limit=1`);
        if (responsePending.data?.data?.length > 0) {
            return responsePending.data.data[0].invoiceUrl;
        }

        return null;
    } catch (error) {
        console.error('Erro ao buscar fatura no Asaas:', error.response?.data || error.message);
        throw new Error('Falha ao consultar faturas.');
    }
};

exports.obterResumoFinanceiro = async (customerId) => {
    try {
        const [subRes, pendingRes, overdueRes, paidRes] = await Promise.all([
            asaasApi.get(`/subscriptions?customer=${customerId}&status=ACTIVE&limit=1`),
            asaasApi.get(`/payments?customer=${customerId}&status=PENDING&limit=1`),
            asaasApi.get(`/payments?customer=${customerId}&status=OVERDUE&limit=1`),
            asaasApi.get(`/payments?customer=${customerId}&status=RECEIVED&limit=1`)
        ]);

        let confirmedRes = paidRes;
        if (!confirmedRes.data?.data?.length) {
            confirmedRes = await asaasApi.get(`/payments?customer=${customerId}&status=CONFIRMED&limit=1`);
        }

        const hasOverdue = (overdueRes.data?.data?.length || 0) > 0;
        const hasConfirmedPayment = (confirmedRes.data?.data?.length || 0) > 0 && !hasOverdue;

        if (subRes.data?.data?.length > 0) {
            return {
                dueDate: subRes.data.data[0].nextDueDate,
                value: subRes.data.data[0].value,
                hasConfirmedPayment,
                hasOverdue
            };
        }

        if (pendingRes.data?.data?.length > 0) {
            return {
                dueDate: pendingRes.data.data[0].dueDate,
                value: pendingRes.data.data[0].value,
                hasConfirmedPayment,
                hasOverdue
            };
        }

        return {
            dueDate: null,
            value: null,
            hasConfirmedPayment,
            hasOverdue
        };
    } catch (error) {
        console.error('Erro ao buscar resumo:', error.message);
        return null;
    }
};
