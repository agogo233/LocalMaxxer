import { request } from './api.js';
import { fmt, h, icon } from './dom.js';
import * as store from './store.js';
import { t } from './i18n.js';

export interface Wanted {
  id: string;
  name: string;
  variant: string | null;
  context: number;
}

interface Answer {
  place: 'gpu' | 'both' | 'ram' | 'disk';
  vram_gb: number;
  ram_gb: number;
  free_vram_gb: number;
  free_ram_gb: number;
  tok_s: number;
}

export async function askRoom(w: Wanted, others: string[]): Promise<'both' | 'switch' | 'stop'> {
  const ask = (beside: boolean): Promise<Answer | null> => request<Answer>({ type: 'forecast', model: w.id, variant: w.variant ?? undefined, context: w.context, beside }, ['forecast_result'], undefined, 15_000).catch(() => null);
  const a = await ask(true);
  const alone = a && a.place !== 'disk' ? await ask(false) : null;
  const slow = !!a && !!alone && a.tok_s < 0.8 * alone.tok_s;
  if (a && a.place !== 'disk' && !slow) return 'both';
  if (store.load<boolean>('alwaysSwitch', false) || document.querySelector('.room-back')) return 'switch';
  return new Promise((resolve) => {
    const again = h('input', { type: 'checkbox' }) as HTMLInputElement;
    const end = (r: 'both' | 'switch' | 'stop') => {
      if (again.checked && r === 'switch') store.save('alwaysSwitch', true);
      document.removeEventListener('keydown', key, true);
      back.remove();
      resolve(r);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      end('stop');
    };
    const need = slow ? alone!.vram_gb : a ? a.vram_gb + a.ram_gb : 0;
    const free = slow ? a!.free_vram_gb : a ? a.free_vram_gb + a.free_ram_gb : 0;
    const row = (label: string, gb: number, max: number, cls: string) =>
      h('div', { class: 'room-row' }, h('span', null, label), h('span', { class: 'room-bar' }, h('span', { class: `room-fill ${cls}`, style: { width: `${Math.min(100, (100 * gb) / Math.max(max, 0.1)).toFixed(1)}%` } })), h('b', null, `${fmt(gb, 1)} GB`));
    const loaded = others.length > 1 ? t("{0} models", others.length) : others[0] ?? t("the other model");
    const back = h('div', { class: 'modal-back room-back' }, h('div', { class: 'modal room', role: 'alertdialog', 'aria-label': t("Not enough memory for both") },
      h('button', { class: 'modal-x', type: 'button', 'aria-label': t("Close"), onclick: () => end('stop') }, icon('close', 15)),
      h('h3', null, slow ? t("Not enough graphics memory for both") : t("{0} does not fit next to {1}", w.name, loaded)),
      a ? h('div', { class: 'room-rows' }, row(t("Needs"), need, Math.max(need, free), 'need'), row(t("Free"), free, Math.max(need, free), 'free')) : null,
      h('p', null, slow ? t("Next to {0} it runs at about {1} tok/s, alone at about {2}.", loaded, fmt(a!.tok_s, 0), fmt(alone!.tok_s, 0)) : others.length > 1 ? t("With all of them loaded, parts are read from the drive, so they get slow.") : t("With both loaded, parts are read from the drive, so both get slow.")),
      h('div', { class: 'room-acts' },
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => end('both') }, others.length > 1 ? t("Load it anyway") : t("Load both anyway")),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: () => end('switch') }, t("Switch to {0}", w.name)),
      ),
      h('label', { class: 'room-again' }, again, h('span', null, t("Always switch, do not ask again"))),
    ));
    document.addEventListener('keydown', key, true);
    document.body.append(back);
    (back.querySelector('.btn-primary') as HTMLButtonElement).focus();
  });
}
