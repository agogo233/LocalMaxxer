import { h, icon, pcMark, PC } from './dom.js';
import { copyButton } from './markdown.js';
import { codePre, liveArgs, liveCode, repaint, stepLines } from './code.js';
import { t } from './i18n.js';

export type StepStatus = 'prep' | 'pending' | 'ask' | 'running' | 'done' | 'error' | 'denied' | 'question';

export interface Step {
  t: 'text' | 'tool';
  hush?: boolean;
  turn: number;
  text?: string;
  call?: string;
  name?: string;
  kind?: string;
  label?: string;
  args?: Record<string, string>;
  status?: StepStatus;
  preview?: string;
  title?: string;
  detail?: string;
  model?: string;
  path?: string;
  added?: number;
  removed?: number;
  made?: 'created' | 'edited';
  ms?: number;
  question?: string;
  answer?: string;
  chars?: number;
  live?: string;
  pct?: number;
  thumb?: string;
  vw?: number;
  vh?: number;
  vdur?: number;
}

export interface ToolHandlers {
  decide(step: Step, allow: boolean, always: boolean): void;
  answer(step: Step, text: string): void;
  showItem(path: string): void;
  showBrowser(): void;
  preview?(path: string): void;
  playVideo?(path: string): void;
  thumbUrl?(path: string): Promise<string | null>;
}

const KIND_ICON: Record<string, string> = { read: 'file', edit: 'edit', exec: 'terminal', web: 'globe', ask: 'info', video: 'film', other: 'agent' };
const kindIcon = (k: string): Element | null => (k === 'pc' ? pcMark(15) : k === 'skill' ? null : icon(KIND_ICON[k] ?? 'agent', 15));

function videoCard(s: Step, on: ToolHandlers): HTMLElement | null {
  if (s.kind !== 'video' || s.status !== 'done' || !s.path || !/\.(mp4|m4v|webm|mov)$/i.test(s.path) || !on.playVideo) return null;
  const img = h('img', { class: 'vid-thumb', alt: '' }) as HTMLImageElement;
  if (s.thumb && on.thumbUrl) void on.thumbUrl(s.thumb).then((u) => { if (u) img.src = u; else img.remove(); });
  else img.remove();
  const meta = [s.vdur ? `${s.vdur.toFixed(1)} s` : '', s.vw && s.vh ? `${s.vw}×${s.vh}` : ''].filter(Boolean).join(' · ');
  return h('button', { class: `vid-card ${s.vh && s.vw && s.vh > s.vw ? 'tall' : ''}`, type: 'button', title: t("Play this video"), onclick: () => on.playVideo!(s.path!) },
    h('span', { class: 'vid-frame' }, img, h('span', { class: 'vid-play' }, icon('play', 18))),
    h('span', { class: 'vid-text' }, h('span', { class: 'vid-name' }, fileOf(s.path)), meta ? h('span', { class: 'vid-meta' }, meta) : null),
  );
}

export function summary(s: Step): string {
  if (s.kind === 'skill') return `${s.status === 'running' ? t("Loading skill") : t("Loaded skill")} · ${s.label ?? t("Skill")}`;
  if (s.kind === 'video' && (s.status === 'running' || s.status === 'pending') && !s.title) {
    const what = fileOf(s.args?.path) || t("the video");
    return `${s.args?.action === 'play' ? t("Opening") : t("Rendering")} ${what}${s.pct !== undefined ? ` · ${Math.round(s.pct * 100)}%` : ''}`;
  }
  if (s.title) return s.title;
  const a = s.args ?? {};
  if (s.name === 'browser') {
    const verb: Record<string, string> = { search: t("Searching for"), open: t("Opening"), newtab: t("Opening"), read: t("Reading the page"), click: t("Clicking element"), type: t("Typing into element"), key: t("Pressing"), scroll: 'Scrolling', back: t("Going back"), tabs: t("Checking tabs"), tab: t("Switching to tab"), close: t("Closing tab") };
    const obj = a.query ?? a.url ?? (a.action === 'key' ? a.text : a.ref ?? a.index) ?? '';
    return `${verb[a.action ?? ''] ?? t("Browsing")}${obj ? ` ${obj}` : ''}`;
  }
  const pick = a.path ?? a.command ?? a.query ?? a.text ?? a.name ?? a.url ?? a.pattern ?? a.task ?? a.task_id ?? a.question ?? '';
  const short = pick.split('\n')[0];
  return `${s.label ?? s.name ?? t("Tool")}${short ? ` · ${short.length > 90 ? short.slice(0, 90) + '…' : short}` : ''}`;
}

const detailEl = (s: Step, text: string): HTMLElement => codePre(stepLines({ kind: s.kind, name: s.name, status: s.status, path: s.path ?? s.args?.path, command: s.args?.command }, text, s.kind === 'edit' && s.status !== 'error'), 'tool-pre');

const openRows = new WeakSet<Step>();
const rowStep = new WeakMap<HTMLElement, Step>();
const rowShape = new WeakMap<HTMLElement, string>();
const rowText = new WeakMap<HTMLElement, string>();

const PREP_VERB: Record<string, string> = { write: t("Writing"), edit: t("Editing"), read: t("Reading"), find: t("Searching"), shell: t("Preparing a command"), browser: t("Preparing a web step"), video: t("Preparing the render"), brief: t("Planning the film"), ask: t("Writing a question") };

function prepTitle(s: Step): string {
  const file = fileOf(liveArgs((s.live ?? '').slice(0, 2000)).path?.trim());
  const verb = PREP_VERB[s.name ?? ''] ?? (s.name ? `Preparing ${s.label ?? s.name}` : t("Preparing an action"));
  const what = file && (s.name === 'write' || s.name === 'edit' || s.name === 'read') ? ` ${file}` : s.name === 'write' || s.name === 'edit' ? t(" a file") : '';
  return `${verb}${what}…${s.chars ? ` ${Math.round(s.chars / 4)} tokens` : ''}`;
}

const titleOf = (s: Step): string => (s.status === 'prep' ? prepTitle(s) : s.status === 'question' ? t("Question") : summary(s));
const contentOf = (s: Step): string => (s.status === 'prep' ? liveCode(s.live ?? '').text : s.status === 'ask' ? s.preview ?? '' : s.detail ?? '');
const shapeOf = (s: Step): string => [s.status, s.kind, s.name, s.path ?? '', s.thumb ?? '', s.added ?? 0, s.removed ?? 0, s.ms ?? '', s.question ?? '', s.status === 'prep' ? '' : contentOf(s).length].join('|');

export function patchToolRow(row: HTMLElement, s: Step): boolean {
  if (rowStep.get(row) !== s || rowShape.get(row) !== shapeOf(s)) return false;
  const title = row.querySelector(':scope > .tool-head > .tool-title');
  const ttl = titleOf(s);
  if (title && title.textContent !== ttl) title.textContent = ttl;
  if (s.status === 'prep') {
    const { text, lines } = liveCode(s.live ?? '');
    rowText.set(row, text);
    const pre = row.querySelector<HTMLElement>(':scope > .tool-body > .tool-pre');
    if (pre) repaint(pre, lines);
    else if (text) {
      const note = row.querySelector(':scope > .tool-body > .tool-note');
      const p = codePre(lines, 'tool-pre live');
      if (note) note.replaceWith(p);
      if (row.classList.contains('open')) p.scrollTop = p.scrollHeight;
    }
  }
  return true;
}

export function toolRow(s: Step, on: ToolHandlers): HTMLElement {
  const busy = s.status === 'prep' || s.status === 'running' || s.status === 'pending';
  const stateIcon = busy ? h('span', { class: 'spinner-sm' }) : s.status === 'done' ? icon('check', 14) : s.status === 'ask' || s.status === 'question' ? icon('info', 14) : icon('close', 14);
  const isEdit = s.kind === 'edit';
  const delta = isEdit && (s.added || s.removed) ? h('span', { class: 'tool-delta' }, h('span', { class: 'plus' }, `+${s.added ?? 0}`), h('span', { class: 'minus' }, `−${s.removed ?? 0}`)) : null;
  const head = h('button', { class: 'tool-head', type: 'button' },
    h('span', { class: 'tool-icon' }, kindIcon(s.kind === 'skill' && s.args?.skill === 'pc' ? 'pc' : s.kind ?? 'other')),
    h('span', { class: 'tool-title' }, titleOf(s)),
    delta,
    s.ms !== undefined && s.status === 'done' && s.ms > 1500 ? h('span', { class: 'tool-ms' }, `${(s.ms / 1000).toFixed(1)}s`) : null,
    h('span', { class: `tool-state ${s.status}` }, stateIcon),
    h('span', { class: 'think-chev' }, icon('chevron', 13)),
  );
  const content = contentOf(s);
  let row: HTMLElement | null = null;
  const body = h('div', { class: 'tool-body' },
    content ? (s.status === 'prep' ? codePre(liveCode(s.live ?? '').lines, 'tool-pre live') : detailEl(s, content)) : s.status === 'denied' ? h('div', { class: 'tool-note' }, t("You declined this action.")) : h('div', { class: 'tool-note' }, s.status === 'done' ? t("No output.") : t("Working…")),
    h('div', { class: 'tool-foot' },
      content || s.status === 'prep' ? copyButton(() => (row ? rowText.get(row) ?? content : content)) : null,
      s.path && /\.html?$/i.test(s.path) && on.preview ? h('button', { class: 'copy-btn', type: 'button', onclick: () => on.preview!(s.path!) }, icon('globe', 14), h('span', null, t("Preview"))) : null,
      s.path ? h('button', { class: 'copy-btn', type: 'button', onclick: () => on.showItem(s.path!) }, icon('folder', 14), h('span', null, t("Show in folder"))) : null,
      s.kind === 'web' ? h('button', { class: 'copy-btn', type: 'button', onclick: () => on.showBrowser() }, icon('globe', 14), h('span', null, t("Show browser"))) : null,
    ),
  );
  const open = openRows.has(s) && s.status !== 'question' || s.status === 'ask' || (s.status === 'error' && !!s.detail);
  const el = h('div', { class: `tool-row k-${s.kind ?? 'other'} s-${s.status ?? 'pending'} ${open ? 'open' : ''}` }, head, videoCard(s, on), body);
  row = el;
  rowStep.set(el, s);
  rowShape.set(el, shapeOf(s));
  rowText.set(el, content);
  head.addEventListener('click', () => {
    const now = el.classList.toggle('open');
    if (now) openRows.add(s);
    else openRows.delete(s);
    const pre = body.querySelector<HTMLElement>('.tool-pre.live');
    if (now && pre) pre.scrollTop = pre.scrollHeight;
  });
  if (open && s.status === 'prep') {
    requestAnimationFrame(() => {
      const pre = body.querySelector('.tool-pre');
      if (pre) pre.scrollTop = pre.scrollHeight;
    });
  }
  return finishRow(el, s, on);
}

function finishRow(row: HTMLElement, s: Step, on: ToolHandlers): HTMLElement {
  if (s.status === 'ask') {
    const act = s.args?.action;
    const what = s.kind === 'exec' ? t("run this command") : s.kind === 'edit' ? (s.name === 'write' || s.name === 'write_file' ? t("write this file") : t("make this edit")) : s.kind === 'web' ? (act === 'type' ? t("type this into the page") : act === 'click' ? t("click this on the page") : t("press this key on the page")) : t("do this");
    row.append(
      h('div', { class: 'tool-ask' },
        h('span', { class: 'ask-text' }, t("Allow the AI to {0}?", what)),
        h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: () => on.decide(s, false, false) }, t("Deny")),
        h('button', { class: 'btn btn-sm btn-ghost', type: 'button', title: t("Allow this kind of action for the rest of this chat"), onclick: () => on.decide(s, true, true) }, t("Allow for this chat")),
        h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => on.decide(s, true, false) }, t("Allow")),
      ),
    );
  }
  if (s.status === 'question') {
    const input = h('input', { class: 'ask-input', type: 'text', placeholder: t("Type your answer…") }) as HTMLInputElement;
    const sendIt = () => {
      const v = input.value.trim();
      if (v) on.answer(s, v);
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') sendIt();
    });
    row.append(h('div', { class: 'tool-ask question' }, h('div', { class: 'ask-q' }, s.question ?? ''), h('div', { class: 'ask-line' }, input, h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: sendIt }, t("Send")))));
    setTimeout(() => input.focus(), 0);
  }
  return row;
}

const hostOf = (u?: string): string => {
  if (!u) return '';
  try {
    return new URL(/^https?:/i.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, '');
  } catch {
    return u;
  }
};
export const fileOf = (p?: string): string => (p ?? '').split(/[\\/]/).filter(Boolean).pop() ?? '';
const actionOf = (s: Step): string => s.args?.action ?? (s.name === 'web_search' ? 'search' : s.name === 'web_fetch' ? 'open' : '');

export function groupTitle(ss: Step[]): string {
  const parts: string[] = [];
  const vids = ss.filter((s) => s.kind === 'video' && s.status === 'done' && s.args?.action !== 'play');
  if (vids.length) parts.push(t("made {0}", fileOf(vids[vids.length - 1].path) || t("a video")));
  const web = ss.filter((s) => s.kind === 'web');
  if (web.length) {
    const searches = web.filter((s) => actionOf(s) === 'search').map((s) => s.args?.query ?? s.args?.text ?? '');
    const opens = web.filter((s) => ['open', 'newtab'].includes(actionOf(s)) && s.status !== 'error' && s.status !== 'denied').map((s) => s.args?.url ?? '');
    const isPage = (u: string): boolean => !/^https?:/i.test(u) && /\.html?$/i.test(u);
    const pages = [...new Set(opens.filter(isPage).map(fileOf))].filter(Boolean);
    const hosts = [...new Set(opens.filter((u) => !isPage(u)).map((u) => hostOf(u)).filter(Boolean))];
    if (searches.length) parts.push(t("searched the web for “{0}”{1}", searches[0], searches.length > 1 ? t(" and {0} more", searches.length - 1) : ''));
    if (hosts.length) parts.push(t("opened {0}{1} in browser", hosts[0], hosts.length > 1 ? t(" and {0} more site{1}", hosts.length - 1, hosts.length > 2 ? 's' : '') : ''));
    if (pages.length) parts.push(t("opened {0} in browser", pages.length === 1 ? pages[0] : t("{0} pages", pages.length)));
    if (!parts.length) parts.push(t("used the browser"));
  }
  const edits = ss.filter((s) => s.kind === 'edit');
  if (edits.length) {
    const files = [...new Set(edits.map((s) => fileOf(s.args?.path)))].filter(Boolean);
    const created = edits.every((s) => s.made ? s.made === 'created' : /^Created/.test(s.title ?? ''));
    parts.push(created ? t("created {0}", files.length === 1 ? files[0] : t("{0} files", files.length)) : t("edited {0}", files.length === 1 ? files[0] : t("{0} files", files.length)));
  }
  const reads = ss.filter((s) => s.kind === 'read');
  if (reads.length) {
    const files = [...new Set(reads.map((s) => fileOf(s.args?.path)))].filter(Boolean);
    parts.push(files.length === 1 && reads.length === 1 ? t("read {0}", files[0]) : reads.every((s) => s.name === 'find' || s.name === 'grep' || s.name === 'search_files') ? t("searched your files") : t("looked through {0} files", reads.length));
  }
  const exec = ss.filter((s) => s.kind === 'exec');
  if (exec.length) parts.push(exec.length === 1 ? t("ran a command") : t("ran {0} commands", exec.length));
  const pc = ss.filter((s) => s.kind === 'pc' && s.status === 'done');
  if (pc.length) {
    const opened = [...new Set(pc.filter((s) => s.args?.action === 'open').map((s) => s.args?.app ?? s.args?.text ?? '').filter(Boolean))];
    if (opened.length) parts.push(t("opened {0}", opened.slice(0, 2).join(t(" and "))));
    parts.push(t("took {0} action{1} on your {2}", pc.length, pc.length === 1 ? '' : 's', PC));
  }
  const skills = ss.filter((s) => s.kind === 'skill');
  if (skills.length) parts.push(skills.length === 1 ? t("loaded the skill {0}", skills[0].label ?? '') : t("loaded {0} skills", skills.length));
  const ask = ss.filter((s) => s.kind === 'ask');
  if (ask.length) parts.push(t("asked you a question"));
  const joined = parts.slice(0, 3).join(', ');
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

interface GroupLook {
  title: string;
  state: string;
  delta: string;
  main: string;
  needs: boolean;
  vid: string;
}

function groupLook(ss: Step[]): GroupLook {
  const busy = ss.some((s) => s.status === 'prep' || s.status === 'running' || s.status === 'pending');
  const needs = ss.some((s) => s.status === 'ask' || s.status === 'question');
  const bad = ss.some((s) => s.status === 'error' || s.status === 'denied');
  const last = ss[ss.length - 1];
  const kinds = ss.map((s) => s.kind ?? 'other');
  const main = ['video', 'pc', 'edit', 'exec', 'web', 'read', 'ask', 'skill'].find((k) => kinds.includes(k)) ?? 'other';
  const added = ss.reduce((n, s) => n + (s.kind === 'edit' ? s.added ?? 0 : 0), 0);
  const removed = ss.reduce((n, s) => n + (s.kind === 'edit' ? s.removed ?? 0 : 0), 0);
  const lastVid = [...ss].reverse().find((s) => s.kind === 'video' && s.status === 'done');
  return {
    title: busy ? `${titleOf(last).replace(/…(\s\d+ tokens)?$/, '')}…` : groupTitle(ss),
    state: busy ? 'running' : needs ? 'ask' : bad ? 'error' : 'done',
    delta: added + removed > 0 ? `${added}|${removed}` : '',
    main,
    needs,
    vid: lastVid?.path ?? '',
  };
}

const groupLooks = new WeakMap<HTMLElement, GroupLook>();

function stateEl(state: string): HTMLElement {
  return h('span', { class: `tool-state ${state}` }, state === 'running' ? h('span', { class: 'spinner-sm' }) : state === 'ask' ? icon('info', 14) : state === 'error' ? icon('alert', 14) : icon('check', 14));
}

function deltaEl(delta: string): HTMLElement | null {
  if (!delta) return null;
  const [a, r] = delta.split('|');
  return h('span', { class: 'tool-delta' }, h('span', { class: 'plus' }, `+${a}`), h('span', { class: 'minus' }, `−${r}`));
}

export function patchToolGroup(box: HTMLElement, ss: Step[], on: ToolHandlers): boolean {
  const prev = groupLooks.get(box);
  if (!prev) return false;
  const look = groupLook(ss);
  if (look.main !== prev.main || look.vid !== prev.vid || look.needs !== prev.needs) return false;
  const head = box.querySelector<HTMLElement>(':scope > .tg-head');
  const body = box.querySelector<HTMLElement>(':scope > .tg-body');
  if (!head || !body) return false;
  const title = head.querySelector('.tool-title');
  if (title && title.textContent !== look.title) title.textContent = look.title;
  if (look.delta !== prev.delta) {
    head.querySelector('.tool-delta')?.remove();
    const d = deltaEl(look.delta);
    if (d) head.querySelector('.tg-count')?.before(d);
  }
  const count = head.querySelector('.tg-count');
  if (count) count.textContent = `${ss.length} steps`;
  if (look.state !== prev.state) head.querySelector('.tool-state')?.replaceWith(stateEl(look.state));
  const rows = Array.from(body.children) as HTMLElement[];
  ss.forEach((s, i) => {
    const cur = rows[i];
    if (cur && patchToolRow(cur, s)) return;
    const fresh = toolRow(s, on);
    if (cur) cur.replaceWith(fresh);
    else body.append(fresh);
  });
  for (const extra of rows.slice(ss.length)) extra.remove();
  groupLooks.set(box, look);
  return true;
}

export function toolGroup(ss: Step[], on: ToolHandlers, openSet: Set<string>): HTMLElement {
  const key = ss[0].call ?? String(ss[0].turn);
  const look = groupLook(ss);
  const head = h('button', { class: 'tool-head tg-head', type: 'button' },
    h('span', { class: 'tool-icon' }, kindIcon(look.main)),
    h('span', { class: 'tool-title' }, look.title),
    deltaEl(look.delta),
    h('span', { class: 'tg-count' }, t("{0} steps", ss.length)),
    stateEl(look.state),
    h('span', { class: 'think-chev' }, icon('chevron', 13)),
  );
  const open = look.needs || openSet.has(key);
  const lastVid = [...ss].reverse().find((s) => s.kind === 'video' && s.status === 'done');
  const box = h('div', { class: `tool-group ${open ? 'open' : ''}` }, head, !open && lastVid ? videoCard(lastVid, on) : null, h('div', { class: 'tg-body' }, ...ss.map((s) => toolRow(s, on))));
  groupLooks.set(box, look);
  head.addEventListener('click', () => {
    const now = !box.classList.contains('open');
    box.classList.toggle('open', now);
    if (now) openSet.add(key);
    else openSet.delete(key);
  });
  return box;
}

export interface EngineMsg {
  role: string;
  content: string;
  reasoning?: string;
  tool_calls?: { name: string; args: Record<string, string> }[];
  images?: string[];
}

export interface TurnNote {
  turn: number;
  said: string;
  note: string;
}

export function agentHistory(steps: Step[], finalText: string, notes: TurnNote[] = []): EngineMsg[] {
  const out: EngineMsg[] = [];
  const turns = Array.from(new Set([...steps, ...notes].map((s) => s.turn))).sort((a, b) => a - b);
  for (const t of turns) {
    const told = notes.find((n) => n.turn === t);
    if (told) {
      out.push({ role: 'assistant', content: told.said }, { role: 'user', content: told.note });
      continue;
    }
    const ss = steps.filter((s) => s.turn === t);
    const text = ss.filter((s) => s.t === 'text').map((s) => s.text ?? '').join('').trim();
    const calls = ss.filter((s) => s.t === 'tool' && s.status !== 'prep' && s.name);
    out.push({ role: 'assistant', content: text, tool_calls: calls.length ? calls.map((c) => ({ name: c.name!, args: c.args ?? {} })) : undefined });
    for (const c of calls) out.push({ role: 'tool', content: c.model ?? c.title ?? '' });
  }
  if (!out.length) out.push({ role: 'assistant', content: finalText });
  return out;
}
