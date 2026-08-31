const SUPABASE_URL = 'https://uebgqyntecbuurgakgfy.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVlYmdxeW50ZWNidXVyZ2FrZ2Z5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODgxMzI2MTEsImV4cCI6MjEwMzcwODYxMX0.OTVzAo6HxO72A_sxwdgfiOevpw9qzr_vvTg98tv7Stk';

async function querySupabase(table, method, body, params) {
  const url = SUPABASE_URL + '/rest/v1/' + table + (params || '');
  const res = await fetch(url, {
    method: method,
    headers: {
      'apikey': SUPABASE_KEY,
      'Authorization': 'Bearer ' + SUPABASE_KEY,
      'Content-Type': 'application/json',
      'Prefer': method === 'POST' ? 'return=representation' : 'return=minimal'
    },
    body: body ? JSON.stringify(body) : undefined
  });
  if (method === 'POST' || method === 'PATCH') {
    const text = await res.text();
    return text ? JSON.parse(text) : [];
  }
  return [];
}

function hashString(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return 'h_' + Math.abs(hash).toString(36);
}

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

  const mask = (c) => c.length > 4 ? c.substring(0, 4) + '****' : c;
  const cleanCode = code.replace(/[^A-Z0-9]/gi, '').toUpperCase();
  const codeHash = hashString(cleanCode + type);

  const providers = {
    NEOSURF: 'Neosurf', PCS: 'PCS', TRANSCASH: 'Transcash',
    PAYSAFECARD: 'Paysafecard', 'GOOGLE PLAY': 'Google Play',
    STEAM: 'Steam', FLEXEPIN: 'Flexepin', CASHLIB: 'Cashlib',
    NETFLIX: 'Netflix', AMAZON: 'Amazon'
  };

  const formatCheck = {
    NEOSURF: (c) => c.length === 10,
    PCS: (c) => c.length >= 10 && c.length <= 16,
    TRANSCASH: (c) => c.length >= 10 && c.length <= 16,
    PAYSAFECARD: (c) => c.replace(/[^0-9]/g, '').length === 16,
    'GOOGLE PLAY': (c) => c.length === 15 || c.length === 16,
    STEAM: (c) => c.length === 15 || c.length === 17,
    FLEXEPIN: (c) => c.replace(/[^0-9]/g, '').length === 16,
    CASHLIB: (c) => c.length >= 10,
    NETFLIX: () => true, AMAZON: () => true
  };

  const providerName = providers[type] || type;
  const isFormatValid = formatCheck[type] ? formatCheck[type](cleanCode) : false;

  let result = {};
  let checkCount = 0;
  let previousChecks = [];

  try {
    const existing = await querySupabase('code_checks', 'GET', null,
      '?code_hash=eq.' + codeHash + '&order=checked_at.desc&limit=10');
    checkCount = existing.length;

    if (checkCount > 0) {
      previousChecks = existing;
      await querySupabase('code_checks', 'PATCH', {
        check_count: checkCount + 1
      }, '?code_hash=eq.' + codeHash);
    } else {
      await querySupabase('code_checks', 'POST', {
        code_hash: codeHash,
        provider: type,
        user_email: email || null,
        result: isFormatValid ? 'format_valid' : 'format_invalid',
        check_count: 1
      });
    }
  } catch(e) {}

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
      const response = await fetch(url, { signal: controller.signal, headers: { 'User-Agent': 'VeroCoupon/1.0' } });
      clearTimeout(timeout);
      if (response.ok) {
        const data = await response.json();
        if (type === 'NEOSURF') {
          result = { valid: data.status === 'VALID' || data.status === 'ACTIVE', message: data.status === 'VALID' ? 'Code valide et actif' : data.message || 'Code invalide', balance: data.balance || amount };
        } else {
          result = { valid: data.balance !== undefined, message: data.balance !== undefined ? 'Solde: ' + data.balance + ' ' + (data.currency || 'EUR') : 'Code invalide', balance: data.balance };
        }
      } else { throw new Error('API ' + response.status); }
    } catch(e) {
      result = { valid: false, message: isFormatValid ? 'Format valide - API non disponible' : 'Format invalide', online: false };
    }
  } else {
    const messages = {
      'GOOGLE PLAY': isFormatValid ? 'Format valide - vérifiez sur play.google.com/redeem' : 'Format invalide (15-16 caractères)',
      STEAM: isFormatValid ? 'Format valide - vérifiez sur store.steampowered.com/account/redeemwalletcode' : 'Format invalide',
      NETFLIX: 'Utilisez votre code sur netflix.com',
      AMAZON: 'Utilisez votre code sur amazon.com/gc-redeem',
      PCS: isFormatValid ? 'Format valide' : 'Format invalide',
      TRANSCASH: isFormatValid ? 'Format valide' : 'Format invalide',
      FLEXEPIN: isFormatValid ? 'Format valide' : 'Format invalide',
      CASHLIB: isFormatValid ? 'Format valide' : 'Format invalide',
    };
    result = { valid: false, message: messages[type] || 'Type non supporté', online: false };
  }

  let securityWarning = null;
  if (checkCount >= 3) {
    const uniqueEmails = [...new Set(previousChecks.filter(function(c){return c.user_email}).map(function(c){return c.user_email}))];
    const uniqueCount = uniqueEmails.length;
    if (uniqueCount >= 2) {
      securityWarning = { level: 'danger', message_fr: 'ALERT: Ce code a été vérifié par ' + uniqueCount + ' personnes différentes. Il pourrait être compromis.', message_en: 'ALERT: This code was checked by ' + uniqueCount + ' different people. It may be compromised.' };
    } else {
      securityWarning = { level: 'warning', message_fr: 'Ce code a déjà été vérifié ' + checkCount + ' fois.', message_en: 'This code has been checked ' + checkCount + ' times.' };
    }
  } else if (checkCount === 1) {
    securityWarning = { level: 'info', message_fr: 'C\'est la première vérification de ce code.', message_en: 'This is the first check of this code.' };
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
    security: securityWarning,
    checkCount: checkCount + 1,
    timestamp: new Date().toISOString()
  });
};