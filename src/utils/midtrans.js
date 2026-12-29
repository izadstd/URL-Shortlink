const crypto = require('crypto');

function getMidtransConfig() {
  const serverKey = (process.env.MIDTRANS_SERVER_KEY || '').trim();
  const clientKey = (process.env.MIDTRANS_CLIENT_KEY || '').trim();
  const isProduction = String(process.env.MIDTRANS_IS_PRODUCTION).toLowerCase() === 'true';
  const price = Number(process.env.SUBSCRIPTION_PRICE) || 25000;

  const isPlaceholder = (k) => !k || k.includes('xxxx');
  const configured = !isPlaceholder(serverKey) && !isPlaceholder(clientKey);

  return {
    serverKey,
    clientKey,
    isProduction,
    price,
    configured,
    snapJsUrl: isProduction
      ? 'https://app.midtrans.com/snap/snap.js'
      : 'https://app.sandbox.midtrans.com/snap/snap.js',
    snapApiUrl: isProduction
      ? 'https://app.midtrans.com/snap/v1/transactions'
      : 'https://app.sandbox.midtrans.com/snap/v1/transactions',
    coreApiUrl: isProduction
      ? 'https://api.midtrans.com/v2'
      : 'https://api.sandbox.midtrans.com/v2',
  };
}

function buildAuthHeader(serverKey) {
  const encoded = Buffer.from(`${serverKey}:`).toString('base64');
  return `Basic ${encoded}`;
}

async function createSnapTransaction({ orderId, grossAmount, user }, fetchImpl = fetch) {
  const cfg = getMidtransConfig();
  if (!cfg.configured) {
    const err = new Error(
      'Midtrans belum dikonfigurasi. Isi MIDTRANS_SERVER_KEY dan MIDTRANS_CLIENT_KEY di .env.'
    );
    err.statusCode = 503;
    err.code = 'MIDTRANS_NOT_CONFIGURED';
    throw err;
  }

  const payload = {
    transaction_details: {
      order_id: orderId,
      gross_amount: grossAmount,
    },
    item_details: [
      {
        id: 'SHORTLINK-LIFETIME',
        price: grossAmount,
        quantity: 1,
        name: 'ShortLink Lifetime Unlimited',
      },
    ],
    customer_details: {
      first_name: user.username,
      email: user.email,
    },
  };

  const response = await fetchImpl(cfg.snapApiUrl, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: buildAuthHeader(cfg.serverKey),
    },
    body: JSON.stringify(payload),
  });

  const data = await response.json();
  if (!response.ok) {
    const err = new Error(
      (data.error_messages && data.error_messages.join(', ')) ||
        'Gagal membuat transaksi Midtrans Snap.'
    );
    err.statusCode = 502;
    err.code = 'MIDTRANS_SNAP_ERROR';
    throw err;
  }

  return {
    token: data.token,
    redirect_url: data.redirect_url,
  };
}

async function fetchTransactionStatus(orderId, fetchImpl = fetch) {
  const cfg = getMidtransConfig();
  if (!cfg.configured) {
    const err = new Error('Midtrans belum dikonfigurasi.');
    err.statusCode = 503;
    err.code = 'MIDTRANS_NOT_CONFIGURED';
    throw err;
  }

  const response = await fetchImpl(
    `${cfg.coreApiUrl}/${encodeURIComponent(orderId)}/status`,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: buildAuthHeader(cfg.serverKey),
      },
    }
  );

  const data = await response.json();
  if (!response.ok) {
    const err = new Error(data.status_message || 'Gagal memeriksa status transaksi Midtrans.');
    err.statusCode = 502;
    err.code = 'MIDTRANS_STATUS_ERROR';
    throw err;
  }

  return data;
}

function verifyWebhookSignature({ order_id, status_code, gross_amount, signature_key }) {
  const cfg = getMidtransConfig();
  if (!cfg.serverKey || typeof signature_key !== 'string') return false;

  const raw = `${order_id}${status_code}${gross_amount}${cfg.serverKey}`;
  const expected = crypto.createHash('sha512').update(raw).digest('hex');

  const sigBuf = Buffer.from(signature_key);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

function isTransactionPaid(transactionStatus, fraudStatus) {
  if (transactionStatus === 'settlement') return true;
  if (transactionStatus === 'capture' && fraudStatus !== 'challenge') return true;
  return false;
}

module.exports = {
  getMidtransConfig,
  createSnapTransaction,
  fetchTransactionStatus,
  verifyWebhookSignature,
  isTransactionPaid,
};
