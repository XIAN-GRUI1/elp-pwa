const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");

function listScriptFiles(dir, recursive = false) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (recursive && !["node_modules", ".git", "vendor", "playwright-report", "test-results", "__pycache__"].includes(entry.name)) {
        results.push(...listScriptFiles(full, true));
      }
      continue;
    }
    if (/\.(m?js|cjs)$/.test(entry.name)) results.push(full);
  }
  return results;
}

function checkSyntax() {
  const files = [
    ...listScriptFiles(root, false),
    ...listScriptFiles(path.join(root, "src"), true),
    ...listScriptFiles(path.join(root, "tools"), false),
    ...listScriptFiles(path.join(root, "tests"), true)
  ];
  for (const file of files) {
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
  }
  return files.length;
}

function parseAppShell() {
  const swSource = fs.readFileSync(path.join(root, "service-worker.js"), "utf8");
  const match = swSource.match(/const APP_SHELL = \[([\s\S]*?)\];/);
  if (!match) throw new Error("APP_SHELL not found in service-worker.js");
  return new Set([...match[1].matchAll(/"([^"]+)"/g)].map(item => item[1]));
}

function collectRuntimeModules() {
  const htmlEntries = ["index.html", "star-map.html", "three-preview.html"];
  const queue = [];
  const visited = new Set();

  for (const html of htmlEntries) {
    const source = fs.readFileSync(path.join(root, html), "utf8");
    for (const match of source.matchAll(/<script[^>]+src="([^"]+)"/g)) {
      const target = match[1].replace(/^\.\//, "");
      if (!target.startsWith("http") && !visited.has(target)) queue.push(target);
    }
  }

  while (queue.length) {
    const rel = queue.shift();
    if (visited.has(rel)) continue;
    visited.add(rel);
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) throw new Error(`Missing referenced module: ${rel}`);
    const code = fs.readFileSync(abs, "utf8");
    const patterns = [
      /from\s+["']\.\/([^"']+\.(?:mjs|js))["']/g,
      /import\(\s*["']\.\/([^"']+\.(?:mjs|js))["']\s*\)/g,
      /new URL\(\s*["']\.\/([^"']+\.(?:mjs|js))["']\s*,\s*import\.meta\.url\s*\)/g
    ];
    for (const pattern of patterns) {
      for (const match of code.matchAll(pattern)) {
        const next = path.posix.normalize(path.posix.join(path.posix.dirname(rel), match[1]));
        if (!visited.has(next)) queue.push(next);
      }
    }
  }
  return [...visited].sort();
}

function checkServiceWorkerShell() {
  const shell = parseAppShell();
  for (const entry of shell) {
    if (entry === "./") continue;
    const rel = entry.replace(/^\.\//, "");
    if (!fs.existsSync(path.join(root, rel))) {
      throw new Error(`APP_SHELL entry missing on disk: ${entry}`);
    }
  }
  const modules = collectRuntimeModules();
  const missing = modules.filter(mod => !shell.has(`./${mod}`));
  if (missing.length) {
    throw new Error(`Runtime modules missing from service-worker.js APP_SHELL: ${missing.join(", ")}`);
  }
  return { shellCount: shell.size, moduleCount: modules.length };
}

function extractStringArray(source, pattern, label) {
  const match = source.match(pattern);
  if (!match) throw new Error(`Could not find ${label}`);
  return [...match[1].matchAll(/"([^"]+)"/g)].map(item => item[1]);
}

function checkStorageKeyParity() {
  const appSource = fs.readFileSync(path.join(root, "src", "app.js"), "utf8");
  const restoreSource = fs.readFileSync(path.join(root, "src", "unified-restore.mjs"), "utf8");
  const constMap = new Map([...appSource.matchAll(/const ([A-Z0-9_]+_KEY) = "([^"]+)";/g)].map(m => [m[1], m[2]]));

  const resolveList = (pattern, label) => {
    const match = appSource.match(pattern);
    if (!match) throw new Error(`Could not find ${label}`);
    return match[1].split(",").map(s => s.trim()).filter(Boolean).map(name => {
      if (!constMap.has(name)) throw new Error(`Unknown key constant ${name} in ${label}`);
      return constMap.get(name);
    });
  };

  const allowedApp = new Set(resolveList(/const allowedKeys = \[([^\]]+)\];/, "app.js allowedKeys"));
  const backupKeys = new Set(resolveList(/const backupStorageKeys = \[([^\]]+)\];/, "app.js backupStorageKeys"));
  const allowedRestore = new Set(extractStringArray(restoreSource, /const ALLOWED_KEYS = new Set\(\[([^\]]+)\]\);/, "unified-restore.mjs ALLOWED_KEYS"));

  for (const key of backupKeys) {
    if (!allowedApp.has(key)) throw new Error(`backupStorageKeys entry missing from app.js allowedKeys: ${key}`);
    if (!allowedRestore.has(key)) throw new Error(`backupStorageKeys entry missing from unified-restore.mjs ALLOWED_KEYS: ${key}`);
  }
  for (const key of allowedRestore) {
    if (!allowedApp.has(key)) throw new Error(`unified-restore.mjs key missing from app.js allowedKeys: ${key}`);
  }
  return backupKeys.size;
}

const syntaxCount = checkSyntax();
const swStats = checkServiceWorkerShell();
const keyCount = checkStorageKeyParity();
console.log(`Project check passed: ${syntaxCount} scripts syntax-checked, ${swStats.moduleCount} runtime modules verified in APP_SHELL (${swStats.shellCount} total), ${keyCount} backup storage keys synchronized.`);
