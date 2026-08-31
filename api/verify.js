module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let body = {};
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    body = JSON.parse(Buffer.concat(chunks).toString());
  } catch(e) {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }

  const { type, code, amount, currency, email } = body;
  if (!type || !code) return res.status(400).json({ error: 'Type et code requis' });

  const mask = (c) => c.substring(0, 4) + '****';

  const providers = {
    NEOSURF: 'Neosurf',
    PCS: 'PCS',
    TRANSCASH: 'Transcash',
    PAYSAFECARD: 'Paysafecard',
    'GOOGLE PLAY': 'Google Play',
    STEAM: 'Steam',
    FLEXEPIN: 'Flexepin',
    CASHLIB: 'Cashlib',
    NETFLIX: 'Netflix',
    AMAZON: 'Amazon'
  };

  // Format validation per provider
  const formatCheck = {
    NEOSURF: (c) => c.replace(/[^A-Z0-9]/gi, '').length === 10,
    PCS: (c) => { const cl = c.replace(/[^A-Z0-9]/gi, ''); return cl.length >= 10 && cl.length <= 16; },
    TRANSCASH: (c) => { const cl = c.replace(/[^A-Z0-9]/gi, ''); return cl.length >= 10 && cl.length <= 16; },
    PAYSAFECARD: (c) => c.replace(/[^0-9]/g, '').length === 16,
    'GOOGLE PLAY': (c) => { const cl = c.replace(/[^A-Z0-9]/gi, ''); return cl.length === 15 || cl.length === 16; },
    STEAM: (c) => { const cl = c.replace(/[^A-Z0-9]/gi, ''); return cl.length === 15 || cl.length === 17; },
    FLEXEPIN: (c) => c.replace(/[^0-9]/g, '').length === 16,
    CASHLIB: (c) => c.replace(/[^A-Z0-9]/gi, '').length >= 10,
    NETFLIX: () => true,
    AMAZON: () => true
  };

  const providerName = providers[type] || type;
  const isFormatValid = formatCheck[type] ? formatCheck[type](code) : false;
  const cleanCode = code.replace(/[^A-Z0-9]/gi, '');

  let result = {};

  // Try real API verification for providers that support it
  if (type === 'NEOSURF' || type === 'PAYSAFECARD') {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);

      let url;
      if (type === 'NEOSURF') {
        url = 'https://my.neosurf.com/api/v1/check-voucher?code=' + encodeURIComponent(cleanCode);
      } else {
        url = 'https://api.paysafecard.com/v1/customers/cardgroups/' + cleanCode + '/balance';
      }

      const response = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'VeroCoupon/1.0' }
      });
      clearTimeout(timeout);

      if (response.ok) {
        const data = await response.json();
        if (type === 'NEOSURF') {
          result = {
            valid: data.status === 'VALID' || data.status === 'ACTIVE',
            message: data.status === 'VALID' ? 'Code valide et actif' : data.message || 'Code invalide ou déjà utilisé',
            balance: data.balance || amount,
          };
        } else {
          result = {
            valid: data.balance !== undefined,
            message: data.balance !== undefined ? 'Solde disponible: ' + data.balance + ' ' + (data.currency || 'EUR') : 'Code invalide',
            balance: data.balance,
          };
        }
      } else {
        throw new Error('API returned ' + response.status);
      }
    } catch(e) {
      // Fallback to format check
      result = {
        valid: false,
        message: isFormatValid
          ? 'Format valide - vérification API temporairement indisponible'
          : 'Format de code invalide',
        online: false
      };
    }
  } else {
    // Format check only for other providers
    const messages = {
      'GOOGLE PLAY': isFormatValid ? 'Format valide - vérifiez sur play.google.com/redeem' : 'Format invalide (15-16 caractères requis)',
      STEAM: isFormatValid ? 'Format valide - vérifiez sur store.steampowered.com/account/redeemwalletcode' : 'Format invalide',
      NETFLIX: 'Utilisez votre code directement sur netflix.com',
      AMAZON: 'Utilisez votre code directement sur amazon.com/gc-redeem',
      PCS: isFormatValid ? 'Format valide - vérification API non disponible' : 'Format invalide',
      TRANSCASH: isFormatValid ? 'Format valide - vérification API non disponible' : 'Format invalide',
      FLEXEPIN: isFormatValid ? 'Format valide - vérification API non disponible' : 'Format invalide',
      CASHLIB: isFormatValid ? 'Format valide - vérification API non disponible' : 'Format invalide',
    };
    result = {
      valid: false,
      message: messages[type] || 'Type de coupon non supporté',
      online: false
    };
  }

  return res.status(200).json({
    valid: result.valid || false,
    code: mask(code),
    provider: providerName,
    message: result.message || 'Vérification effectuée',
    balance: result.balance || null,
    amount: amount,
    currency: currency,
    email: email,
    formatValid: isFormatValid,
    timestamp: new Date().toISOString()
  });
};