const http = require('http');
const { execSync } = require('child_process');
const crypto = require('crypto');

const SECRET = process.env.WEBHOOK_SECRET || 'change-me-to-a-real-secret';
const PORT = 9000;

http.createServer((req, res) => {
  if (req.method !== 'POST' || req.url !== '/deploy') {
    res.writeHead(404);
    return res.end();
  }

  let body = '';
  req.on('data', chunk => body += chunk);
  req.on('end', () => {
    const sig = req.headers['x-hub-signature-256'];
    if (sig) {
      const expected = 'sha256=' + crypto.createHmac('sha256', SECRET).update(body).digest('hex');
      if (sig !== expected) {
        console.log('Invalid signature, ignoring');
        res.writeHead(403);
        return res.end('Forbidden');
      }
    }

    console.log(`[${new Date().toISOString()}] Deploy triggered!`);
    res.writeHead(200);
    res.end('OK');

    try {
      execSync('bash deploy.sh', {
        cwd: __dirname,
        stdio: 'inherit',
        timeout: 120_000
      });
    } catch (err) {
      console.error('Deploy failed:', err.message);
    }
  });
}).listen(PORT, () => {
  console.log(`Webhook listener on port ${PORT}`);
});
