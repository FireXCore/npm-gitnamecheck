#!/usr/bin/env node
import fs from 'fs/promises';
import { createWriteStream } from 'fs';
import path from 'path';
import os from 'os';

const argv = process.argv.slice(2);
if (argv.length === 0) {
  console.error('Usage: node index.js wordlist.txt [--concurrency N] [--retries N] [--github-token TOKEN] [--proxy PROXY] [--out dir]');
  process.exit(1);
}

const opts = {
  file: argv[0],
  concurrency: 10,
  retries: 3,
  githubToken: null,
  proxy: null,
  outDir: process.cwd()
};

for (let i = 1; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--concurrency' && argv[i+1]) { opts.concurrency = Math.max(1, Number(argv[++i]) || 1); continue; }
  if (a === '--retries' && argv[i+1]) { opts.retries = Math.max(0, Number(argv[++i]) || 0); continue; }
  if (a === '--github-token' && argv[i+1]) { opts.githubToken = argv[++i]; continue; }
  if (a === '--proxy' && argv[i+1]) { opts.proxy = argv[++i]; continue; }
  if (a === '--out' && argv[i+1]) { opts.outDir = argv[++i]; continue; }
}

async function readWords(file) {
  const txt = await fs.readFile(file, 'utf8');
  return txt.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function jitter(min, max) { return min + Math.random() * (max - min); }

function makeFetchOptions() {
  const headers = { 'User-Agent': 'name-checker/1.0 (+https://example.invalid)' };
  if (opts.githubToken) headers.Authorization = `token ${opts.githubToken}`;
  return { headers };
}

async function fetchWithTimeout(url, init = {}, timeout = 8000) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeout);
  const res = await fetch(url, { signal: controller.signal, ...init });
  clearTimeout(id);
  return res;
}

async function dnsSafeName(name) {
  return /^[a-z0-9\-_]+$/.test(name);
}

async function checkNpm(name, attempt = 0) {
  const url = `https://registry.npmjs.org/${encodeURIComponent(name)}`;
  try {
    const res = await fetchWithTimeout(url, makeFetchOptions(), 9000);
    if (res.status === 404) return { service: 'npm', status: 'free', code: 404 };
    if (res.ok) return { service: 'npm', status: 'taken', code: res.status };
    return { service: 'npm', status: 'unknown', code: res.status };
  } catch (e) {
    if (attempt < opts.retries) {
      await sleep(Math.round(jitter(200 * 2 ** attempt, 600 * 2 ** attempt)));
      return checkNpm(name, attempt + 1);
    }
    return { service: 'npm', status: 'error', error: String(e) };
  }
}

async function checkGitHubUser(name, attempt = 0) {
  const url = `https://api.github.com/users/${encodeURIComponent(name)}`;
  try {
    const res = await fetchWithTimeout(url, makeFetchOptions(), 9000);
    if (res.status === 404) return { service: 'github:user', status: 'free', code: 404 };
    if (res.ok) return { service: 'github:user', status: 'taken', code: res.status };
    return { service: 'github:user', status: 'unknown', code: res.status };
  } catch (e) {
    if (attempt < opts.retries) {
      await sleep(Math.round(jitter(300 * 2 ** attempt, 800 * 2 ** attempt)));
      return checkGitHubUser(name, attempt + 1);
    }
    return { service: 'github:user', status: 'error', error: String(e) };
  }
}

async function checkGitHubRepo(name, attempt = 0) {
  const url = `https://api.github.com/repos/${encodeURIComponent(name)}/${encodeURIComponent(name)}`;
  try {
    const res = await fetchWithTimeout(url, makeFetchOptions(), 9000);
    if (res.status === 404) return { service: 'github:repo', status: 'free', code: 404 };
    if (res.ok) return { service: 'github:repo', status: 'taken', code: res.status };
    return { service: 'github:repo', status: 'unknown', code: res.status };
  } catch (e) {
    if (attempt < opts.retries) {
      await sleep(Math.round(jitter(300 * 2 ** attempt, 800 * 2 ** attempt)));
      return checkGitHubRepo(name, attempt + 1);
    }
    return { service: 'github:repo', status: 'error', error: String(e) };
  }
}

async function checkGitHubWebName(name, attempt = 0) {
  const url = `https://github.com/${encodeURIComponent(name)}`;
  try {
    const res = await fetchWithTimeout(url, makeFetchOptions(), 9000);
    if (res.status === 404) return { service: 'github:web', status: 'free', code: 404 };
    if (res.ok) return { service: 'github:web', status: 'taken', code: res.status };
    return { service: 'github:web', status: 'unknown', code: res.status };
  } catch (e) {
    if (attempt < opts.retries) {
      await sleep(Math.round(jitter(300 * 2 ** attempt, 800 * 2 ** attempt)));
      return checkGitHubWebName(name, attempt + 1);
    }
    return { service: 'github:web', status: 'error', error: String(e) };
  }
}

async function checkName(name) {
  const start = new Date().toISOString();
  if (!name) return { name, start, end: new Date().toISOString(), ok: false, error: 'empty' };
  const normalized = name.toLowerCase().trim();
  const safe = await dnsSafeName(normalized);
  const results = [];
  if (!safe) {
    results.push({ service: 'validation', status: 'invalid', reason: 'contains uppercase or forbidden characters' });
    return { name: normalized, start, end: new Date().toISOString(), ok: false, results };
  }
  const checks = [checkNpm(normalized), checkGitHubUser(normalized), checkGitHubRepo(normalized), checkGitHubWebName(normalized)];
  const resolved = await Promise.all(checks);
  resolved.forEach(r => results.push(r));
  const npmFree = results.find(r => r.service === 'npm')?.status === 'free';
  const ghUserFree = results.find(r => r.service === 'github:user')?.status === 'free';
  const ghRepoFree = results.find(r => r.service === 'github:repo')?.status === 'free';
  const ghWebFree = results.find(r => r.service === 'github:web')?.status === 'free';
  const fullyFree = npmFree && ghUserFree && ghRepoFree && ghWebFree;
  return { name: normalized, start, end: new Date().toISOString(), ok: fullyFree, results };
}

async function workerPool(items, workerFn, concurrency) {
  const results = [];
  let idx = 0;
  // eslint-disable-next-line no-constant-condition
  const running = new Array(concurrency).fill(null).map(async () => {
    while (true) {
      const i = idx++;
      if (i >= items.length) break;
      const item = items[i];
      try {
        const res = await workerFn(item, i);
        results[i] = res;
      } catch (e) {
        results[i] = { name: item, error: String(e) };
      }
      await sleep(jitter(150, 350));
    }
  });
  await Promise.all(running);
  return results;
}

function ensureDir(dir) { return fs.mkdir(dir, { recursive: true }); }

function toCSV(rows) {
  const header = ['name','ok','start','end','services','raw_results'];
  const lines = [header.join(',')];
  for (const r of rows) {
    const services = (r.results || []).map(x => x.service + ':' + (x.status || x.code || x.error || 'unknown')).join('|');
    const raw = JSON.stringify(r.results || []);
    const safeRaw = `"${raw.replace(/"/g, '""')}"`;
    lines.push([r.name, r.ok ? 'true' : 'false', r.start || '', r.end || '', `"${services}"`, safeRaw].join(','));
  }
  return lines.join(os.EOL);
}

(async () => {
  const words = await readWords(opts.file);
  await ensureDir(opts.outDir);
  console.log(`Checking ${words.length} names with concurrency=${opts.concurrency} retries=${opts.retries}`);
  const startAll = Date.now();
  const results = await workerPool(words, async (w, i) => {
    await sleep(Math.round(jitter(100, 600)));
    const res = await checkName(w);
    const status = res.ok ? '✅ fully free' : '❌';
    console.log(`${String(i+1).padStart(4)}/${words.length} ${status} ${res.name}`);
    return res;
  }, opts.concurrency);

  const duration = ((Date.now() - startAll) / 1000).toFixed(1);
  const outJson = path.join(opts.outDir, 'free-names.json');
  const outTxt = path.join(opts.outDir, 'free-names.txt');
  const outCsv = path.join(opts.outDir, 'names-report.csv');
  const freeOnes = results.filter(r => r && r.ok).map(r => ({ name: r.name, when: r.end }));
  await fs.writeFile(outJson, JSON.stringify(freeOnes, null, 2), 'utf8');
  await fs.writeFile(outTxt, freeOnes.map(r => r.name).join('\n'), 'utf8');
  await fs.writeFile(outCsv, toCSV(results), 'utf8');
  console.log(`Done in ${duration}s. Free: ${freeOnes.length}. Files: ${outTxt}, ${outJson}, ${outCsv}`);
})();
