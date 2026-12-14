const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const PORT = 3000;
const ROOT = __dirname;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
};

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Expose-Headers', '*');
}

function handleProxy(req, res, targetUrl, redirectsLeft = 5) {
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    res.writeHead(400);
    res.end('Invalid target URL');
    return;
  }

  const client = parsed.protocol === 'https:' ? https : http;
  const forwardHeaders = {};
  if (req.headers.range) forwardHeaders.range = req.headers.range;
  if (req.headers['content-type']) forwardHeaders['content-type'] = req.headers['content-type'];
  if (req.headers.authorization) forwardHeaders.authorization = req.headers.authorization;

  const proxyReq = client.request(
    parsed,
    {
      method: req.method,
      headers: forwardHeaders,
    },
    (proxyRes) => {
      if (
        [301, 302, 303, 307, 308].includes(proxyRes.statusCode) &&
        proxyRes.headers.location &&
        redirectsLeft > 0
      ) {
        const nextUrl = new URL(proxyRes.headers.location, parsed).toString();
        proxyRes.resume();
        handleProxy(req, res, nextUrl, redirectsLeft - 1);
        return;
      }

      setCorsHeaders(res);
      const headers = { ...proxyRes.headers };
      delete headers['access-control-allow-origin'];
      res.writeHead(proxyRes.statusCode || 200, headers);
      proxyRes.pipe(res);
    }
  );

  proxyReq.on('error', (err) => {
    setCorsHeaders(res);
    res.writeHead(502);
    res.end(`Proxy error: ${err.message}`);
  });

  if (req.method === 'POST') {
    req.pipe(proxyReq);
  } else {
    proxyReq.end();
  }
}

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url || '/', `http://localhost:${PORT}`);

  if (reqUrl.pathname === '/proxy') {
    if (req.method === 'OPTIONS') {
      setCorsHeaders(res);
      res.writeHead(204);
      res.end();
      return;
    }
    const target = reqUrl.searchParams.get('url');
    if (!target) {
      res.writeHead(400);
      res.end('Missing url query parameter');
      return;
    }
    handleProxy(req, res, target);
    return;
  }

  const relPath = reqUrl.pathname === '/' ? 'index.html' : reqUrl.pathname.replace(/^\/+/, '');
  const filePath = path.resolve(ROOT, relPath);

  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(err.code === 'ENOENT' ? 404 : 500);
      res.end(err.code === 'ENOENT' ? 'Not Found' : 'Server Error');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`DubLk Player v0.0.1 running at http://localhost:${PORT}`);
});
