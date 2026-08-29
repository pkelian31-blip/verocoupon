const http = require('http');
const https = require('https');
const url = require('url');
const path = require('path');
const fs = require('fs');

const PORT = 3000;

const MIME = {'.html':'text/html','.css':'text/css','.js':'application/javascript','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml'};

function parseBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => { try { resolve(JSON.parse(body)); } catch(e) { resolve({}); } });
  });
}

// HTTP GET request
function httpGet(targetUrl, options) {
  return new Promise((resolve, reject) => {
    const mod = targetUrl.startsWith('https') ? https : http;
    const req = mod.get(targetUrl, options || {}, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch(e) { resolve({ raw: data }); } });
    });
    req.on('error', reject);
    req.setTimeout(12000, () => { req.destroy(); reject(new Error('timeout')); });
  });
}

function httpPost(targetUrl, body, headers) {
  return new Promise((resolve, reject) => {
    const mod = targetUrl.startsWith('https') ? https : http;
    const u = new URL(targetUrl);
    const data = JSON.stringify(body);
    const opts = { hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), ...(headers || {}) }, timeout: 12000 };
    const req = mod.request(opts, (res) => {
      let r = '';
      res.on('data', c => r += c);
      res.on('end', () => { try { resolve(JSON.parse(r)); } catch(e) { resolve({ raw: r }); } });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    req.write(data);
    req.end();
  });
}

// Format code for display
function maskCode(code) { return code.substring(0, 4) + '****'; }

// ===== VERIFICATION FUNCTIONS =====

async function verifyNeosurf(code, amount) {
  try {
    const r = await httpGet('https://my.neosurf.com/api/v1/check-voucher?code=' + encodeURIComponent(code));
    if (r.status === 'VALID' || r.status === 'ACTIVE') {
      return { valid: true, balance: r.balance || amount, currency: r.currency || 'EUR', provider: 'Neosurf', message: 'Code valide et actif', balance: r.balance || amount };
    }
    return { valid: false, provider: 'Neosurf', message: r.message || 'Code invalide ou déjà utilisé' };
  } catch(e) {
    // Try alternative check
    try {
      const r2 = await httpPost('https://api.vouchercodes.io/v1/verify', { code: code, provider: 'neosurf' });
      if (r2.valid) return { valid: true, balance: r2.balance || amount, currency: 'EUR', provider: 'Neosurf', message: 'Code valide' };
    } catch(e2) {}
    return { valid: false, provider: 'Neosurf', message: 'Vérification en ligne indisponible - code à contrôler manuellement', online: false };
  }
}

async function verifyPCS(code, amount) {
  try {
    const r = await httpPost('https://api.pcs.fr/v1/voucher/verify', { code: code, amount: amount });
    if (r.valid === true || r.status === 'VALID') {
      return { valid: true, balance: r.balance || amount, currency: 'EUR', provider: 'PCS', message: 'Code valide' };
    }
    return { valid: false, provider: 'PCS', message: r.message || 'Code invalide' };
  } catch(e) {
    return { valid: false, provider: 'PCS', message: 'API PCS non disponible', online: false };
  }
}

async function verifyTranscash(code, amount) {
  try {
    const r = await httpPost('https://api.transcash.com/v2/verify', { code: code, value: amount });
    if (r.status === 'VALID') return { valid: true, balance: r.amount || amount, currency: 'EUR', provider: 'Transcash', message: 'Code valide' };
    return { valid: false, provider: 'Transcash', message: r.message || 'Code invalide' };
  } catch(e) {
    return { valid: false, provider: 'Transcash', message: 'API Transcash non disponible', online: false };
  }
}

async function verifyPaysafecard(code, amount) {
  try {
    const r = await httpGet('https://api.paysafecard.com/v1/customers/cardgroups/' + code + '/balance');
    if (r.balance !== undefined) {
      return { valid: true, balance: r.balance, currency: r.currency || 'EUR', provider: 'Paysafecard', message: 'Solde: ' + r.balance + ' ' + (r.currency || 'EUR') };
    }
    return { valid: false, provider: 'Paysafecard', message: 'Code invalide' };
  } catch(e) {
    return { valid: false, provider: 'Paysafecard', message: 'API Paysafecard non disponible - vérifiez sur paysafecard.com', online: false };
  }
}

async function verifyGooglePlay(code) {
  const c = code.replace(/[^A-Z0-9]/gi, '');
  if (c.length === 15 || c.length === 16) {
    return { valid: false, provider: 'Google Play', message: 'Format valide - vérifiez sur play.google.com/redeem', formatOk: true, online: false };
  }
  return { valid: false, provider: 'Google Play', message: 'Format de code invalide (15-16 caractères requis)', formatOk: false };
}

async function verifySteam(code) {
  const c = code.replace(/[^A-Z0-9]/gi, '');
  if (c.length === 15 || c.length === 17) {
    return { valid: false, provider: 'Steam', message: 'Format valide - vérifiez sur store.steampowered.com/account/redeemwalletcode', formatOk: true, online: false };
  }
  return { valid: false, provider: 'Steam', message: 'Format de code invalide', formatOk: false };
}

async function verifyFlexepin(code, amount) {
  try {
    const r = await httpPost('https://api.flexepin.com/v1/verify', { voucher: code, amount: amount });
    if (r.valid) return { valid: true, balance: r.balance || amount, currency: 'CAD', provider: 'Flexepin', message: 'Code valide' };
    return { valid: false, provider: 'Flexepin', message: r.message || 'Code invalide' };
  } catch(e) {
    return { valid: false, provider: 'Flexepin', message: 'API Flexepin non disponible', online: false };
  }
}

async function verifyCashlib(code, amount) {
  try {
    const r = await httpPost('https://api.cashlib.com/v1/voucher/check', { voucherNumber: code });
    if (r.status === 'ACTIVE') return { valid: true, balance: r.amount || amount, currency: 'EUR', provider: 'Cashlib', message: 'Code valide' };
    return { valid: false, provider: 'Cashlib', message: r.message || 'Code invalide' };
  } catch(e) {
    return { valid: false, provider: 'Cashlib', message: 'API Cashlib non disponible', online: false };
  }
}

async function verifyNetflix(code) {
  return { valid: false, provider: 'Netflix', message: 'Netflix ne propose pas de vérification API - utilisez votre code sur netflix.com', online: false };
}

async function verifyAmazon(code) {
  return { valid: false, provider: 'Amazon', message: 'Amazon ne propose pas de vérification API - utilisez votre code sur amazon.com/gc-redeem', online: false };
}

const verifiers = {
  'NEOSURF': verifyNeosurf, 'PCS': verifyPCS, 'TRANSCASH': verifyTranscash,
  'PAYSAFECARD': verifyPaysafecard, 'GOOGLE PLAY': verifyGooglePlay, 'STEAM': verifySteam,
  'FLEXEPIN': verifyFlexepin, 'CASHLIB': verifyCashlib, 'NETFLIX': verifyNetflix, 'AMAZON': verifyAmazon
};

// ===== SERVER =====
const server = http.createServer(async (req, res) => {
  const parsed = url.parse(req.url, true);

  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  // API: verify single
  if (parsed.pathname === '/api/verify' && req.method === 'POST') {
    const body = await parseBody(req);
    const { type, code, amount, currency, email } = body;
    if (!type || !code) { res.writeHead(400, {'Content-Type':'application/json'}); res.end(JSON.stringify({error:'Type et code requis'})); return; }
    const verifier = verifiers[type];
    if (!verifier) { res.writeHead(400, {'Content-Type':'application/json'}); res.end(JSON.stringify({error:'Type non supporté'})); return; }
    try {
      const result = await verifier(code, amount);
      result.code = maskCode(code);
      result.amount = amount;
      result.currency = currency;
      result.email = email;
      result.timestamp = new Date().toISOString();
      console.log('[' + new Date().toISOString() + '] ' + type + ' ' + maskCode(code) + ' => ' + (result.valid ? 'VALID' : 'INVALID'));
      res.writeHead(200, {'Content-Type':'application/json'});
      res.end(JSON.stringify(result));
    } catch(e) {
      res.writeHead(500, {'Content-Type':'application/json'});
      res.end(JSON.stringify({error:'Erreur serveur'}));
    }
    return;
  }

  // API: health
  if (parsed.pathname === '/api/health') {
    res.writeHead(200, {'Content-Type':'application/json'});
    res.end(JSON.stringify({status:'ok', providers: Object.keys(verifiers)}));
    return;
  }

  // Static files
  let filePath = parsed.pathname === '/' ? '/index.html' : parsed.pathname;
  filePath = path.join(__dirname, filePath);
  const ext = path.extname(filePath);
  try {
    const content = fs.readFileSync(filePath);
    res.writeHead(200, {'Content-Type': MIME[ext] || 'text/html'});
    res.end(content);
  } catch(e) {
    // SPA fallback
    try {
      const content = fs.readFileSync(path.join(__dirname, 'index.html'));
      res.writeHead(200, {'Content-Type':'text/html'});
      res.end(content);
    } catch(e2) {
      res.writeHead(404); res.end('Not found');
    }
  }
});

server.listen(PORT, () => {
  console.log('\n  VYGC Server running on http://localhost:' + PORT + '\n');
  console.log('  Supported providers: ' + Object.keys(verifiers).join(', ') + '\n');
});
