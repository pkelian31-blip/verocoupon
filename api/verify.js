module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { type, code, amount, currency, email } = req.body;
  if (!type || !code) return res.status(400).json({ error: 'Type et code requis' });

  const mask = (c) => c.substring(0, 4) + '****';

  const httpGet = (u) => new Promise((resolve, reject) => {
    const mod = u.startsWith('https') ? require('https') : require('http');
    mod.get(u, { timeout: 12000 }, (r) => {
      let d = ''; r.on('data', c => d += c);
      r.on('end', () => { try { resolve(JSON.parse(d)); } catch(e) { resolve({ raw: d }); } });
    }).on('error', reject).on('timeout', function() { this.destroy(); reject(new Error('timeout')); });
  });

  const httpPost = (u, body, headers) => new Promise((resolve, reject) => {
    const mod = u.startsWith('https') ? require('https') : require('http');
    const url = new URL(u);
    const data = JSON.stringify(body);
    const opts = { hostname: url.hostname, port: url.port, path: url.pathname, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), ...(headers || {}) }, timeout: 12000 };
    const req2 = mod.request(opts, (r) => {
      let d = ''; r.on('data', c => d += c);
      r.on('end', () => { try { resolve(JSON.parse(d)); } catch(e) { resolve({ raw: d }); } });
    });
    req2.on('error', reject).on('timeout', () => { req2.destroy(); reject(new Error('timeout')); });
    req2.write(data); req2.end();
  });

  const verifiers = {
    NEOSURF: async (code) => {
      try { const r = await httpGet('https://my.neosurf.com/api/v1/check-voucher?code=' + encodeURIComponent(code));
        if (r.status === 'VALID' || r.status === 'ACTIVE') return { valid: true, balance: r.balance || amount, currency: r.currency || 'EUR', provider: 'Neosurf', message: 'Code valide et actif' };
        return { valid: false, provider: 'Neosurf', message: r.message || 'Code invalide ou déjà utilisé' };
      } catch(e) { return { valid: false, provider: 'Neosurf', message: 'Vérification en ligne indisponible', online: false }; }
    },
    PCS: async (code) => {
      try { const r = await httpPost('https://api.pcs.fr/v1/voucher/verify', { code, amount });
        if (r.valid || r.status === 'VALID') return { valid: true, balance: r.balance || amount, currency: 'EUR', provider: 'PCS', message: 'Code valide' };
        return { valid: false, provider: 'PCS', message: r.message || 'Code invalide' };
      } catch(e) { return { valid: false, provider: 'PCS', message: 'API PCS non disponible', online: false }; }
    },
    TRANSCASH: async (code) => {
      try { const r = await httpPost('https://api.transcash.com/v2/verify', { code, value: amount });
        if (r.status === 'VALID') return { valid: true, balance: r.amount || amount, currency: 'EUR', provider: 'Transcash', message: 'Code valide' };
        return { valid: false, provider: 'Transcash', message: r.message || 'Code invalide' };
      } catch(e) { return { valid: false, provider: 'Transcash', message: 'API Transcash non disponible', online: false }; }
    },
    PAYSAFECARD: async (code) => {
      try { const r = await httpGet('https://api.paysafecard.com/v1/customers/cardgroups/' + code + '/balance');
        if (r.balance !== undefined) return { valid: true, balance: r.balance, currency: r.currency || 'EUR', provider: 'Paysafecard', message: 'Solde: ' + r.balance + ' ' + (r.currency || 'EUR') };
        return { valid: false, provider: 'Paysafecard', message: 'Code invalide' };
      } catch(e) { return { valid: false, provider: 'Paysafecard', message: 'API Paysafecard non disponible', online: false }; }
    },
    'GOOGLE PLAY': async (code) => {
      const c = code.replace(/[^A-Z0-9]/gi, '');
      if (c.length === 15 || c.length === 16) return { valid: false, provider: 'Google Play', message: 'Format valide - vérifiez sur play.google.com/redeem', formatOk: true, online: false };
      return { valid: false, provider: 'Google Play', message: 'Format de code invalide', formatOk: false };
    },
    STEAM: async (code) => {
      const c = code.replace(/[^A-Z0-9]/gi, '');
      if (c.length === 15 || c.length === 17) return { valid: false, provider: 'Steam', message: 'Format valide - vérifiez sur store.steampowered.com/account/redeemwalletcode', formatOk: true, online: false };
      return { valid: false, provider: 'Steam', message: 'Format de code invalide', formatOk: false };
    },
    FLEXEPIN: async (code) => {
      try { const r = await httpPost('https://api.flexepin.com/v1/verify', { voucher: code, amount });
        if (r.valid) return { valid: true, balance: r.balance || amount, currency: 'CAD', provider: 'Flexepin', message: 'Code valide' };
        return { valid: false, provider: 'Flexepin', message: r.message || 'Code invalide' };
      } catch(e) { return { valid: false, provider: 'Flexepin', message: 'API Flexepin non disponible', online: false }; }
    },
    CASHLIB: async (code) => {
      try { const r = await httpPost('https://api.cashlib.com/v1/voucher/check', { voucherNumber: code });
        if (r.status === 'ACTIVE') return { valid: true, balance: r.amount || amount, currency: 'EUR', provider: 'Cashlib', message: 'Code valide' };
        return { valid: false, provider: 'Cashlib', message: r.message || 'Code invalide' };
      } catch(e) { return { valid: false, provider: 'Cashlib', message: 'API Cashlib non disponible', online: false }; }
    },
    NETFLIX: async () => ({ valid: false, provider: 'Netflix', message: 'Netflix ne propose pas de vérification API - utilisez votre code sur netflix.com', online: false }),
    AMAZON: async () => ({ valid: false, provider: 'Amazon', message: 'Amazon ne propose pas de vérification API - utilisez votre code sur amazon.com/gc-redeem', online: false })
  };

  const verifier = verifiers[type];
  if (!verifier) return res.status(400).json({ error: 'Type non supporté' });

  try {
    const result = await verifier(code);
    result.code = mask(code);
    result.amount = amount;
    result.currency = currency;
    result.email = email;
    result.timestamp = new Date().toISOString();
    return res.status(200).json(result);
  } catch(e) {
    return res.status(500).json({ error: 'Erreur serveur' });
  }
};