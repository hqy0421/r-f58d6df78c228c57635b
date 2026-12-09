import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promises as fs } from 'node:fs';
import { build, output } from './build.mjs';

const mime = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json' };

export async function serve(port = 0, directory = output) {
  const site = await build(directory);
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const key = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (!Object.hasOwn(site.files, key) || req.method !== 'GET') {
      res.writeHead(404).end();
      return;
    }
    try {
      const bytes = await fs.readFile(path.join(directory, key));
      res.writeHead(200, {
        'Content-Type': mime[path.extname(key)],
        'Content-Length': bytes.length,
        'Cache-Control': 'no-store'
      });
      requests.push({ path: '/' + key, bytes: bytes.length, at: Date.now() });
      res.end(bytes);
    } catch {
      res.writeHead(500).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    requests,
    close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); })
  };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const local = await serve(Number(process.env.PORT ?? 4173));
  console.log('WasmColdstart ' + local.url);
}
