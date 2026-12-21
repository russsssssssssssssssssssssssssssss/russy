const API = 'https://api.mercadopago.com';

const httpsOnly = (value) => (typeof value === 'string' && value.startsWith('https://') ? value : null);

function brasiliaTime(ms) {
  const shifted = new Date(ms - 3 * 3_600_000);
  return `${shifted.toISOString().slice(0, 23)}-03:00`;
}

function normalize(data) {
  const transaction = data?.point_of_interaction?.transaction_data || {};
  const expires = Date.parse(data?.date_of_expiration || '');
  return {
    id: data?.id === undefined || data?.id === null ? null : String(data.id),
    status: String(data?.status || ''),
    statusDetail: String(data?.status_detail || ''),
    amountCents: Number.isFinite(Number(data?.transaction_amount)) ? Math.round(Number(data.transaction_amount) * 100) : null,
    currency: data?.currency_id ? String(data.currency_id) : null,
    reference: data?.external_reference ? String(data.external_reference) : null,
    pixCode: typeof transaction.qr_code === 'string' ? transaction.qr_code : null,
    qrBase64: typeof transaction.qr_code_base64 === 'string' ? transaction.qr_code_base64 : null,
    ticketUrl: httpsOnly(transaction.ticket_url),
    expiresAt: Number.isFinite(expires) ? expires : null,
  };
}

function createMercadoPago(config, http) {
  const token = config.shop.accessToken;
  const headers = (extra = {}) => ({ Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', ...extra });

  return {
    enabled: Boolean(token),
    async createPix({ cents, description, email, reference, expiresAt }) {
      const body = {
        transaction_amount: Number((cents / 100).toFixed(2)),
        description: String(description).slice(0, 200),
        payment_method_id: 'pix',
        external_reference: reference,
        payer: { email },
      };
      if (expiresAt) body.date_of_expiration = brasiliaTime(expiresAt);
      const data = await http.request('Mercado Pago', `${API}/v1/payments`, {
        method: 'POST', retry: false, headers: headers({ 'X-Idempotency-Key': reference }), body: JSON.stringify(body),
      });
      return normalize(data);
    },
    async getPayment(id) {
      const data = await http.request('Mercado Pago', `${API}/v1/payments/${encodeURIComponent(id)}`, { headers: headers() });
      return normalize(data);
    },
    async cancelPayment(id) {
      const data = await http.request('Mercado Pago', `${API}/v1/payments/${encodeURIComponent(id)}`, {
        method: 'PUT', retry: false, headers: headers(), body: JSON.stringify({ status: 'cancelled' }),
      });
      return normalize(data);
    },
  };
}

module.exports = { createMercadoPago, brasiliaTime };
