import * as fs from 'fs';
import * as path from 'path';
import { docPlainText } from './docs.js';
import { t } from './i18n';

export interface Attachment {
  name: string;
  path: string;
  kind: 'text' | 'doc' | 'image' | 'other';
  size: number;
  text?: string;
  truncated?: boolean;
  data?: string;
  error?: string;
}

const DOC = new Set(['.pdf', '.docx', '.xlsx', '.xlsm', '.pptx', '.odt']);
const IMG: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp' };
const IMG_MAX = 25 << 20;
const FILE_MAX = 64 << 20;

function looksText(buf: Buffer): boolean {
  const n = Math.min(buf.length, 16384);
  let odd = 0;
  for (let i = 0; i < n; i++) {
    const b = buf[i];
    if (b === 0) return false;
    if (b < 9 || (b > 13 && b < 32 && b !== 27)) odd++;
  }
  return odd <= n / 100;
}

export function readAttachment(file: string): Attachment {
  const name = path.basename(file);
  let st: fs.Stats;
  try {
    st = fs.statSync(file);
  } catch {
    return { name, path: file, kind: 'other', size: 0, error: t("File not found") };
  }
  if (!st.isFile()) return { name, path: file, kind: 'other', size: 0, error: t("Folders cannot be attached") };
  const ext = path.extname(file).toLowerCase();
  const base = { name, path: file, size: st.size };
  if (IMG[ext]) {
    if (st.size > IMG_MAX) return { ...base, kind: 'image', error: t("Image is larger than 25 MB") };
    return { ...base, kind: 'image', data: `data:${IMG[ext]};base64,${fs.readFileSync(file).toString('base64')}` };
  }
  if (st.size > FILE_MAX) return { ...base, kind: 'other', error: t("Too large to read (over 64 MB)") };
  if (DOC.has(ext)) {
    const plain = docPlainText(file);
    if (!plain) return { ...base, kind: 'doc', error: t("No readable text found in this file") };
    return { ...base, kind: 'doc', text: plain };
  }
  const buf = fs.readFileSync(file);
  if (!looksText(buf)) return { ...base, kind: 'other' };
  let txt = buf.toString('utf8');
  if (txt.charCodeAt(0) === 0xfeff) txt = txt.slice(1);
  return { ...base, kind: 'text', text: txt.replace(/\r\n/g, '\n') };
}
