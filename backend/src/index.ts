import http from 'node:http';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { BACKEND_ROOT, publicConfig, setBroadcaster, state, toSummary } from './state.js';
import { settingsRouter } from './routes/settings.js';
import { translateRouter } from './routes/translate.js';
import { terminateOcrWorkers } from './pipeline/ocr.js';
import type { WsEvent } from './types.js';

const PORT = Number(process.env.PORT ?? 3030);
const HOST = process.env.HOST ?? '127.0.0.1';

const app = express();

// The userscript calls from arbitrary manga sites via GM_xmlhttpRequest (no CORS needed),
// but allow any origin anyway so plain fetch() from the Web UI / dev tools also works.
app.use(cors({ origin: true }));
app.use(express.json({ limit: '80mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, provider: state.config.provider, pages: state.pages.size, time: Date.now() });
});
// Serve the userscript so Tampermonkey can install it with one click
app.get('/manga-translator.user.js', (_req, res) => {
  res.type('application/javascript').sendFile(path.join(BACKEND_ROOT, '..', 'userscript', 'manga-translator.user.js'));
});
app.use('/api/settings', settingsRouter);
app.use('/api', translateRouter);

app.use((err: Error & { type?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Image too large (limit 80MB)' });
  console.error('[server]', err);
  res.status(500).json({ error: err.message });
});

const server = http.createServer(app);

// ---------------- WebSocket: live sync with the React dashboard ----------------
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (socket) => {
  const hello: WsEvent = { type: 'HELLO', pages: [...state.pages.values()].map(toSummary) };
  socket.send(JSON.stringify(hello));
});

setBroadcaster((event) => {
  const payload = JSON.stringify(event);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) client.send(payload);
  }
});

// Keep-alive pings so idle connections are not dropped
setInterval(() => {
  for (const client of wss.clients) if (client.readyState === WebSocket.OPEN) client.ping();
}, 25_000).unref();

server.listen(PORT, HOST, () => {
  const cfg = publicConfig();
  console.log(`\n🈂️  Manga Translator backend running at http://${HOST}:${PORT}`);
  console.log(`   WebSocket: ws://${HOST}:${PORT}/ws`);
  console.log(`   Provider: ${cfg.provider} (${cfg.provider === 'groq' ? cfg.groqModel : cfg.ollamaModel})`);
  if (cfg.provider === 'groq' && !cfg.hasGroqKey) console.log('   ⚠️  No Groq API key yet – set it in the Web UI (http://localhost:5173)');
  console.log('');
});

const shutdown = async () => {
  console.log('\nShutting down…');
  await terminateOcrWorkers();
  server.close();
  process.exit(0);
};
process.on('unhandledRejection', (reason) => console.error('[server] Unhandled rejection:', reason));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
