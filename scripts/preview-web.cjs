const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { createReadStream } = require("node:fs");
const { mkdtemp, readdir, readFile, rm, stat } = require("node:fs/promises");
const { createServer } = require("node:http");
const { tmpdir } = require("node:os");
const { extname, join, relative, resolve, sep } = require("node:path");

const project = resolve(__dirname, "..");
const port = Number(process.argv[2] ?? 8092);
const host = "127.0.0.1";
const excluded = new Set(["node_modules", "ios", "android", "supabase", "dist", "web-build"]);
const contentTypes = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json",
  ".webmanifest": "application/manifest+json", ".css": "text/css", ".png": "image/png", ".ico": "image/x-icon",
  ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".woff2": "font/woff2",
};
const reloadScript = `<script>(() => {
  const rendered = document.documentElement.dataset.previewVersion;
  async function check() {
    try {
      const response = await fetch('/__preview_version', { cache: 'no-store' });
      if (response.ok && (await response.text()) !== rendered) location.reload();
    } catch { /* Wait for the local server to return. */ }
  }
  setInterval(check, 1200);
})()</script>`;

async function sourceStamp(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const stamps = await Promise.all(entries.map(async (entry) => {
    if (excluded.has(entry.name) || (entry.name.startsWith(".") && !entry.name.startsWith(".env"))) return "";
    const file = join(directory, entry.name);
    try {
      if (entry.isDirectory()) return sourceStamp(file);
      if (!entry.isFile()) return "";
      const details = await stat(file);
      return `${relative(project, file)}:${details.mtimeMs}:${details.size}`;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      return "";
    }
  }));
  return stamps.join("\n");
}

function exportApp(directory) {
  return new Promise((done, reject) => {
    const child = spawn(process.execPath, ["node_modules/expo/bin/cli", "export", "--platform", "web",
      "--max-workers", "1", "--output-dir", directory], {
      cwd: project, env: { ...process.env, CI: "1", EXPO_OFFLINE: "1", EXPO_NO_TELEMETRY: "1" }, stdio: "inherit",
    });
    child.once("error", reject);
    child.once("exit", (code) => done(code === 0));
  });
}

async function start() {
  const output = await mkdtemp(join(tmpdir(), "training-log-preview-"));
  const session = randomUUID();
  let version = 0;
  let current;
  let previous;
  let lastAttempt;
  let working = false;

  async function rebuild() {
    if (working) return;
    working = true;
    try {
      const stamp = await sourceStamp(project);
      if (stamp === lastAttempt) return;
      lastAttempt = stamp;
      const next = join(output, String(version + 1));
      if (await exportApp(next)) {
        const obsolete = previous;
        previous = current;
        current = next;
        version += 1;
        if (obsolete) await rm(obsolete, { recursive: true, force: true });
        console.log(`Training Log: http://${host}:${port}/`);
      } else {
        await rm(next, { recursive: true, force: true });
        console.error("Bygningen mislykkedes. Forhåndsvisningen prøver igen ved næste filændring.");
      }
    } catch (error) {
      console.error(error.message);
    } finally { working = false; }
  }

  const server = createServer(async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    try {
      const requested = decodeURIComponent(new URL(request.url, `http://${host}:${port}`).pathname);
      if (requested === "/__preview_version") return response.end(`${session}:${version}`);
      if (!current) {
        response.setHeader("Content-Type", contentTypes[".html"]);
        return response.end(`<html lang="da" data-preview-version="${session}:0"><meta charset="utf-8"><p>Bygger Training Log …</p>${reloadScript}</html>`);
      }
      const target = requested === "/" ? "/index.html" : requested;
      const renderedVersion = `${session}:${version}`;
      const roots = [current, previous].filter(Boolean);
      for (const root of roots) {
        const file = resolve(root, `.${target}`);
        if (!file.startsWith(`${root}${sep}`) || !(await stat(file).catch(() => null))?.isFile()) continue;
        response.setHeader("Content-Type", contentTypes[extname(file)] ?? "application/octet-stream");
        if (target === "/index.html") {
          const rendered = await readFile(file, "utf8");
          return response.end(rendered.replace("<html ", `<html data-preview-version="${renderedVersion}" `).replace("</body>", `${reloadScript}</body>`));
        }
        const stream = createReadStream(file);
        stream.on("error", () => response.destroy());
        stream.pipe(response);
        return;
      }
      response.writeHead(404).end();
    } catch { response.writeHead(400).end(); }
  });

  server.once("error", (error) => { console.error(error.message); process.exitCode = 1; });
  server.listen(port, host, () => { void rebuild(); setInterval(rebuild, 1200).unref(); });
}

start().catch((error) => { console.error(error.message); process.exitCode = 1; });
