import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ZH } from './zh';

export type Lang = 'en' | 'zh';

function userDataDir(): string {
  if (process.env.LMX_PROFILE) return path.resolve(process.env.LMX_PROFILE);
  if (process.platform === 'win32') return path.join(process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), 'LocalMaxxer');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'LocalMaxxer');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'LocalMaxxer');
}

function initialLang(): Lang {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(userDataDir(), 'settings.json'), 'utf8')) as { lang?: unknown };
    return s.lang === 'en' ? 'en' : 'zh';
  } catch {
    return 'zh';
  }
}

let lang: Lang = initialLang();

export function setMainLang(l: Lang): void {
  lang = l;
}

export function getMainLang(): Lang {
  return lang;
}

export function t(en: string, ...subs: (string | number)[]): string {
  if (lang === 'en') return fill(en, subs);
  const z = ZH[en];
  return fill(z === undefined ? en : z, subs);
}

function fill(s: string, subs: (string | number)[]): string {
  if (!subs.length) return s;
  return s.replace(/\{(\d+)\}/g, (m, i) => {
    const v = subs[Number(i)];
    return v === undefined ? m : String(v);
  });
}
