/**
 * Minimal Local Dev Server for www/
 * Serves ES modules (.js/.mjs) and SQLite WebAssembly (.wasm) with exact MIME types.
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WWW_ROOT = path.resolve(__dirname, '..', 'www');
const DB_FILE = path.resolve(__dirname, '..', 'db', 'mytholohiya.sqlite');
const PORT = Number(process.env.PORT || 8080);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.sqlite': 'application/octet-stream',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/api/sprites') {
    const spritesDir = path.join(WWW_ROOT, 'assets', 'sprites');
    fs.readdir(spritesDir, (err, files) => {
      if (err || !Array.isArray(files)) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ sprites: [] }));
        return;
      }
      const pngs = files.filter((f) => /\.(png|svg|webp)$/i.test(f)).sort();
      const fileSet = new Set(pngs);
      const sprites = pngs
        .filter((f) => !f.toLowerCase().startsWith('glow_'))
        .map((f) => {
          const glowName = `glow_${f}`;
          const hasGlow = fileSet.has(glowName);
          return {
            filename: f,
            label: f.replace(/\.[a-z0-9]+$/i, ''),
            spritePath: `./assets/sprites/${f}`,
            hasGlow,
            glowPath: hasGlow ? `./assets/sprites/${glowName}` : null,
          };
        });
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      res.end(JSON.stringify({ sprites }));
    });
    return;
  }
  if (urlPath === '/api/sprite-defaults') {
    const defaultsPath = path.join(WWW_ROOT, 'assets', 'sprites', 'sprite_defaults.json');
    if (req.method === 'GET') {
      fs.readFile(defaultsPath, 'utf8', (err, data) => {
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-cache',
        });
        res.end(err ? '{}' : data);
      });
      return;
    }
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
        if (body.length > 1024 * 256) req.destroy();
      });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('Expected JSON object');
          }
          fs.mkdirSync(path.dirname(defaultsPath), { recursive: true });
          fs.writeFile(defaultsPath, JSON.stringify(parsed, null, 2) + '\n', 'utf8', (wErr) => {
            if (wErr) {
              res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ error: wErr.message }));
              return;
            }
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: true, defaults: parsed }));
          });
        } catch (parseErr) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: parseErr.message }));
        }
      });
      return;
    }
  }
  if (urlPath === '/api/graphics-calibration') {
    const calPath = path.join(WWW_ROOT, 'assets', 'graphics_calibration.json');
    if (req.method === 'GET') {
      fs.readFile(calPath, 'utf8', (err, data) => {
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-cache',
        });
        res.end(err ? '{}' : data);
      });
      return;
    }
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
        if (body.length > 1024 * 64) req.destroy();
      });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('Expected JSON object');
          }
          fs.mkdirSync(path.dirname(calPath), { recursive: true });
          fs.writeFile(calPath, JSON.stringify(parsed, null, 2) + '\n', 'utf8', (wErr) => {
            if (wErr) {
              res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ error: wErr.message }));
              return;
            }
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: true, calibration: parsed }));
          });
        } catch (parseErr) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: parseErr.message }));
        }
      });
      return;
    }
  }
  if (urlPath === '/db/mytholohiya.sqlite') {
    if (req.method === 'POST') {
      const chunks = [];
      let totalBytes = 0;
      const MAX_BYTES = 64 * 1024 * 1024;

      req.on('data', (chunk) => {
        totalBytes += chunk.length;
        if (totalBytes > MAX_BYTES) {
          res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'Payload too large' }));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });

      req.on('end', () => {
        const buf = Buffer.concat(chunks);
        if (buf.length < 16 || buf.subarray(0, 16).toString('utf8') !== 'SQLite format 3\0') {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'Invalid SQLite binary header' }));
          return;
        }

        const uniqueSuffix = `${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const tmpFile = `${DB_FILE}.${uniqueSuffix}.tmp`;
        fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
        fs.writeFile(tmpFile, buf, (writeErr) => {
          if (writeErr) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: writeErr.message }));
            return;
          }
          fs.rename(tmpFile, DB_FILE, (renameErr) => {
            if (renameErr) {
              res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: false, error: renameErr.message }));
              return;
            }
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: true, bytes: buf.length }));
          });
        });
      });
      return;
    }

    fs.stat(DB_FILE, (err, stats) => {
      if (err || !stats.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Database file not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      fs.createReadStream(DB_FILE).pipe(res);
    });
    return;
  }

  const relPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const fullPath = path.resolve(WWW_ROOT, relPath);

  if (!fullPath.startsWith(WWW_ROOT)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.stat(fullPath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(fullPath).pipe(res);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Mytholohiya dev server listening at http://localhost:${PORT}`);
});
