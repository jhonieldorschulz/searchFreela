import * as fs from 'node:fs';
import * as path from 'node:path';

/** Pasta config/ na raiz do projeto (searchFreela/config). */
export const CONFIG_DIR = process.env.CONFIG_DIR ?? path.resolve(__dirname, '..', '..', '..', 'config');

export function readConfig<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(path.join(CONFIG_DIR, file), 'utf-8')) as T;
  } catch {
    return fallback;
  }
}

export function env(name: string, fallback = ''): string {
  return process.env[name] ?? fallback;
}

/** Carrega backend/.env (formato KEY=valor) sem dependência extra. */
export function loadDotEnv(file = path.resolve(__dirname, '..', '..', '.env')) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf-8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
