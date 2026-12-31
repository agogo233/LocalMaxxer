import { ZH } from './zh.js';

export type Lang = 'en' | 'zh';

let lang: Lang = 'zh';
try {
  const raw = localStorage.getItem('lmx.lang');
  if (raw !== null) {
    const v: unknown = JSON.parse(raw);
    if (v === 'en' || v === 'zh') lang = v;
  }
} catch {}

export function getLang(): Lang {
  return lang;
}

setLang(lang);

export function setLang(l: Lang): void {
  lang = l;
  try {
    localStorage.setItem('lmx.lang', JSON.stringify(l));
  } catch {}
  document.documentElement.lang = l === 'zh' ? 'zh-CN' : 'en';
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
