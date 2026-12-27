'use strict';
// Локальный сервер только для этого компьютера. Отдаёт лишь перечисленные файлы игры.
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const PORT = 4322, TYPE = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
const FILES = new Set(['index.html', 'style.css', 'rally.css', 'radio.css', 'mp.css', ...['core', 'road', 'stage', 'car', 'shaders', 'snow-shaders', 'trees', 'world', 'tracks', 'snow', 'dust', 'facades', 'models', 'cabin-shaders', 'cabin', 'head', 'relief', 'render', 'audio', 'radio', 'radio-ui', 'rally', 'rally-ui', 'net', 'mp-ui', 'voice', 'input', 'game'].map(n => `js/${n}.js`)]);
http.createServer((req, res) => {
  const name = req.url.split('?')[0].slice(1) || 'index.html';
  if (!FILES.has(name)) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': TYPE[path.extname(name)] + '; charset=utf-8', 'Cache-Control': 'no-store' }); fs.createReadStream(path.join(__dirname, name)).on('error', () => res.destroy()).pipe(res);
}).listen(PORT, '127.0.0.1', () => console.log(`NEON DRIFT 3D: http://127.0.0.1:${PORT}`));
