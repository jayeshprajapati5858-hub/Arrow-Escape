import fs from 'node:fs';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

function buildLevelsDataModule() {
  const sources = [
    ['levels.json', 'originalLevels'],
    ['color-levels.json', 'colorLevels'],
    ['adventure-levels.json', 'adventureLevels'],
  ];
  const chunks = ['// Generated dynamically from levels.json, color-levels.json, and adventure-levels.json.'];
  for (const [file, exportName] of sources) {
    const raw = fs.readFileSync(path.join(__dirname, file), 'utf8');
    chunks.push(`export const ${exportName} = ${JSON.stringify(JSON.parse(raw))};`);
  }
  return chunks.join('\n') + '\n';
}

// Avoid serving server config files or package metadata as static assets.
const blockedPaths = new Set([
  '/server.js',
  '/package.json',
  '/package-lock.json',
]);

app.use((req, res, next) => {
  if (blockedPaths.has(req.path)) {
    return res.status(404).end();
  }
  next();
});

// Ensure /levels-data.js always loads even before `npm run build` has run.
app.get('/levels-data.js', (_req, res) => {
  const diskPath = path.join(__dirname, 'levels-data.js');
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  if (fs.existsSync(diskPath)) {
    return res.sendFile(diskPath);
  }
  try {
    return res.send(buildLevelsDataModule());
  } catch (err) {
    console.error('Failed to generate levels-data.js:', err);
    return res.status(500).end();
  }
});

app.use(
  express.static(__dirname, {
    dotfiles: 'ignore',
    index: 'index.html',
    setHeaders(res, filePath) {
      if (filePath.endsWith('.webmanifest')) {
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      }
      if (filePath.endsWith('.apk')) {
        res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      }
    },
  })
);

app.use((req, res) => {
  if (req.method === 'GET' && !path.extname(req.path)) {
    return res.sendFile(path.join(__dirname, 'index.html'));
  }
  return res.status(404).end();
});

app.listen(PORT, HOST, () => {
  console.log(`Arrow Escape server running at http://${HOST}:${PORT}`);
});
