import { Bench, DlState, HwReport, ModelRec, Plan, request } from './api.js';
import { clear, fmt, h, icon, logo, sleep, PC } from './dom.js';
import { downloadPanel, ownModels, variantsOf } from './downloads.js';
import { createImport } from './importer.js';
import { setupPin } from './lock.js';
import { imageKind, imageSize, startImageDownload } from './images.js';
import { setThemePref, effectiveTheme } from './theme.js';
import { bitsOf, demoHw, demoPlan, fromDrive, myTier, tiers } from './tiers.js';
import { NOBODY, meFace, nameInput, nameNote } from './me.js';
import * as store from './store.js';
import { t } from './i18n.js';

export interface OnboardResult {
  hw: HwReport;
  bench: Bench | null;
  plan: Plan;
  modelId: string | null;
}

type Step = 'welcome' | 'name' | 'scan' | 'pc' | 'theme' | 'models' | 'lock' | 'access' | 'ready';
const STEPS: Step[] = ['welcome', 'name', 'scan', 'pc', 'theme', 'models', 'lock', ...(PC === 'Mac' ? ['access' as Step] : []), 'ready'];

export function runOnboarding(root: HTMLElement, startAt: Step, onDone: (r: OnboardResult) => void): void {
  let hw: HwReport | null = null;
  let bench: Bench | null = null;
  let plan: Plan | null = null;
  let modelId: string | null = store.load<string | null>('model', null);

  const shell = h('div', { class: 'onb' });
  const dots = h('div', { class: 'onb-dots' });
  const body = h('div', { class: 'onb-body' });
  shell.append(dots, body);
  clear(root);
  root.append(shell);

  const show = (step: Step) => {
    clear(dots);
    STEPS.forEach((s, i) => dots.append(h('span', { class: `dot ${s === step ? 'on' : STEPS.indexOf(step) > i ? 'done' : ''}` })));
    clear(body);
    body.classList.remove('enter');
    void body.offsetWidth;
    body.classList.add('enter');
    ({ welcome, name, scan, pc, theme, models, lock, access, ready })[step]();
  };

  function welcome() {
    body.append(
      h('div', { class: 'hero' },
        h('div', { class: 'hero-logo' }, logo(64)),
        h('h1', { class: 'hero-title' }, t("Welcome to LocalMaxxer")),
        h('p', { class: 'lead' },
          mac ? t("Run large AI models privately on the Mac you already have. LocalMaxxer adapts to your chip and how much memory it has.") : t("Run large AI models privately on the PC you already have. LocalMaxxer is tuned for the most common setup — an 8GB graphics card and 16GB of RAM — and adapts to yours.")),
        h('div', { class: 'feature-row' },
          feature('gpu', mac ? t("Built for your Mac") : t("Built for 8GB GPUs"), t("Smart loading runs big models on everyday hardware.")),
          feature('gauge', t("Tuned to your hardware"), t("A quick speed test finds the best setup for you.")),
          feature('layers', t("Private & offline"), t("Models run on your {0}, and your chats stay there.", PC)),
        ),
        h('div', { class: 'actions' },
          h('button', { class: 'btn btn-primary btn-lg', onclick: () => show('name') }, t("Get started"), icon('arrowRight', 18)),
        ),
      ),
    );
  }

  function name() {
    const go = () => show('scan');
    const input = nameInput(go);
    body.append(
      h('div', { class: 'panel-head me-ask' }, meFace(72), h('h2', null, t("Choose a display name")), input,
        h('p', { class: 'sub me-default' }, h('span', { class: 'me-info', role: 'img', 'data-tip': nameNote, 'aria-label': nameNote }, icon('info', 16)), t("Default will say “{0}” if not selected", NOBODY))),
      h('div', { class: 'actions' },
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => show('welcome') }, t("Back")),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: go }, t("Continue"), icon('arrowRight', 16))),
    );
    input.focus();
  }

  const mac = window.lmx.platform === 'darwin';
  const afterLock: Step = mac ? 'access' : 'ready';

  function feature(ic: string, title: string, text: string) {
    return h('div', { class: 'feature' }, h('div', { class: 'feature-icon' }, icon(ic, 20)), h('div', null, h('div', { class: 'feature-title' }, title), h('div', { class: 'feature-text' }, text)));
  }

  function scan() {
    const rows: Record<string, { row: HTMLElement; value: HTMLElement }> = {};
    const list = h('div', { class: 'scan-list' });
    const addRow = (key: string, ic: string, label: string) => {
      const value = h('div', { class: 'scan-value' }, t("Waiting…"));
      const row = h('div', { class: 'scan-row pending' }, h('div', { class: 'scan-state' }, h('span', { class: 'spinner' }), icon('check', 16)), h('div', { class: 'scan-icon' }, icon(ic, 18)), h('div', { class: 'scan-label' }, label), value);
      rows[key] = { row, value };
      list.append(row);
    };
    addRow('cpu', 'cpu', t("Processor"));
    addRow('ram', 'ram', t("Memory"));
    addRow('gpu', 'gpu', mac ? t("Graphics") : t("Graphics card"));
    addRow('rambw', 'gauge', t("RAM read speed"));
    addRow('vrambw', 'layers', mac ? t("Graphics memory speed") : t("VRAM speed"));
    addRow('pcie', 'link', mac ? t("Copy speed to graphics") : t("GPU link (PCIe upload)"));
    const bar = h('div', { class: 'progress-fill' });
    const status = h('div', { class: 'scan-status' }, t("Reading your hardware…"));
    body.append(
      h('div', { class: 'panel-head' }, h('h2', null, t("Getting to know your {0}", PC)), h('p', { class: 'sub' }, t("A few seconds of quick measurements. Nothing leaves your computer."))),
      h('div', { class: 'card scan-card' }, list, h('div', { class: 'progress' }, bar), status),
    );

    const set = (key: string, text: string, ok = true) => {
      const r = rows[key];
      r.value.textContent = text;
      r.row.classList.remove('pending', 'active');
      r.row.classList.add(ok ? 'ok' : 'bad');
    };
    const active = (key: string) => rows[key].row.classList.add('active');
    const progress = (f: number) => bar.style.setProperty('width', `${Math.round(f * 100)}%`);

    (async () => {
      try {
        ['cpu', 'ram', 'gpu'].forEach(active);
        progress(0.08);
        const p = await request<{ hw: HwReport; plan: Plan }>({ type: 'probe' }, ['probe_result']);
        hw = demoHw(p.hw);
        plan = demoPlan(p.plan);
        const c = hw.cpu;
        await sleep(180);
        set('cpu', `${c.brand.replace(/\(R\)|\(TM\)|CPU|@.*$/g, '').replace(/\s+/g, ' ').trim()} · ${c.physical_cores} cores`);
        progress(0.18);
        await sleep(160);
        const r = hw.ram;
        set('ram', `${fmt(r.installed_gb ?? r.total_gb)} GB ${r.type !== 'unknown' ? r.type : ''}${r.speed_mts ? `-${r.speed_mts}` : ''}${r.sticks ? ` · ${r.sticks} stick${r.sticks > 1 ? 's' : ''}` : ''}`);
        progress(0.26);
        await sleep(160);
        const g = primaryGpu(hw);
        if (g) set('gpu', `${g.name} · ${fmt(g.vram_gb)} GB`);
        else set('gpu', hw.gpu_error ?? t("No GPU found — CPU mode"), false);
        progress(0.32);

        status.textContent = t("Measuring memory and GPU bandwidth…");
        ['rambw', 'vrambw', 'pcie'].forEach(active);
        const b = await request<{ bench: Bench; plan: Plan }>({ type: 'bench' }, ['bench_result'], (m) => {
          if (m.type === 'bench_progress') progress(0.32 + 0.6 * (m.progress ?? 0));
        }, 45_000).catch(() => null);
        bench = b?.bench ?? null;
        if (b) plan = demoPlan(b.plan);
        if (bench) set('rambw', `${fmt(bench.ram.read_gbs, 1)} GB/s`);
        else set('rambw', t("Skipped"), false);
        await sleep(140);
        if (bench?.gpu) {
          set('vrambw', `${fmt(bench.gpu.vram_bw_gbs)} GB/s`);
          await sleep(140);
          set('pcie', `${fmt(bench.gpu.h2d_gbs, 1)} GB/s`);
        } else {
          set('vrambw', t("Skipped"), false);
          set('pcie', t("Skipped"), false);
        }
        progress(1);
        status.textContent = t("Done.");
        store.save('hw', hw);
        store.save('bench', bench);
        store.save('plan', plan);
        await sleep(650);
        show('pc');
      } catch (e) {
        status.textContent = t("Scan failed: {0}", (e as Error).message);
        status.classList.add('error');
        body.append(h('div', { class: 'actions' }, h('button', { class: 'btn btn-ghost', onclick: () => show('scan') }, icon('refresh', 16), t("Try again"))));
      }
    })();
  }

  function pc() {
    if (!hw || !plan) return show('scan');
    const g = primaryGpu(hw);
    const tier = plan.tier;
    const blurb: Record<string, string> = {
      '8gb': t("This is exactly the kind of {0} LocalMaxxer is built for.", PC),
      '6gb': t("A smaller GPU works fine: the always-on part of the model lives on it, experts stream from RAM."),
      '4gb': t("A 4GB card still helps: LocalMaxxer keeps the core of the model on it and runs experts from RAM."),
      cpu: t("No supported GPU found — LocalMaxxer will run models on your CPU. Expect slower, but usable, speeds."),
      '12gb': t("Plenty of VRAM: more experts fit on the GPU, so you get extra speed and higher-quality packs."),
      '16gb+': t("Lots of VRAM: most of the model can live on the GPU. Expect top speeds."),
    };
    const b = plan.budget;
    body.append(
      h('div', { class: 'panel-head' },
        h('div', { class: `tier-badge ${tier.primary_target ? 'target' : ''}` }, icon(tier.gpu_class === 'cpu' ? 'cpu' : 'gpu', 16), tier.headline, tier.primary_target ? h('span', { class: 'tier-tag' }, t("Main target")) : null),
        h('h2', null, `Your ${PC}`),
        h('p', { class: 'sub' }, mac && g ? t("Your Mac shares its memory between the processor and the graphics, so LocalMaxxer keeps as much of the model as it can right on the GPU.") : blurb[tier.gpu_class] ?? ''),
      ),
      h('div', { class: 'hw-grid' },
        hwCard('cpu', t("Processor"), hw.cpu.brand.replace(/\(R\)|\(TM\)|CPU|@.*$/g, '').replace(/\s+/g, ' ').trim(), [
          [t("Cores"), `${hw.cpu.physical_cores}${hw.cpu.efficiency_cores ? ` (${hw.cpu.perf_cores}P + ${hw.cpu.efficiency_cores}E)` : ''}`],
          [t("Expert kernels"), kernelName(hw.cpu.kernel_path)],
          hw.cpu.l3_mb > 0 ? [t("L3 cache"), `${fmt(hw.cpu.l3_mb)} MB`] : [t("L2 cache"), `${fmt(hw.cpu.l2_mb)} MB`],
        ]),
        hwCard('ram', t("Memory"), `${fmt(hw.ram.installed_gb ?? hw.ram.total_gb)} GB ${hw.ram.type !== 'unknown' ? hw.ram.type : ''}`, [
          mac ? ['Type', t("Unified")] : [t("Speed"), hw.ram.speed_mts ? `${hw.ram.speed_mts} MT/s` : 'Unknown'],
          [t("Measured read"), bench ? `${fmt(bench.ram.read_gbs, 1)} GB/s` : '—'],
          [t("For models"), `≈ ${fmt(b.ram_budget_gb, 1)} GB`],
        ]),
        g
          ? hwCard('gpu', t("Graphics"), g.name, [
              mac ? [t("Graphics can use"), `${fmt(g.usable_vram_gb, 1)} GB`] : ['VRAM', `${fmt(g.vram_gb, 1)} GB (${fmt(g.usable_vram_gb, 1)} free)`],
              [mac ? t("Measured speed") : t("Measured VRAM"), bench?.gpu ? `${fmt(bench.gpu.vram_bw_gbs)} GB/s` : '—'],
              [mac ? t("Copy speed") : t("PCIe upload"), bench?.gpu ? `${fmt(bench.gpu.h2d_gbs, 1)} GB/s` : '—'],
            ])
          : hwCard('gpu', t("Graphics"), t("None detected"), [[t("Mode"), t("CPU only")]]),
      ),
      h('div', { class: 'card how' },
        h('div', { class: 'how-title' }, icon('gauge', 16), t("How LocalMaxxer will use it")),
        h('ul', null,
          g ? h('li', null, h('b', null, t("GPU: ")), `${g.backend} · ${gpuKernelName(g.kernel_path)}`) : h('li', null, h('b', null, t("GPU: ")), t("not used")),
          h('li', null, h('b', null, t("CPU: ")), `${kernelName(hw.cpu.kernel_path)} expert kernels on ${hw.cpu.perf_cores} performance cores`),
          g ? h('li', null, h('b', null, mac ? t("Graphics memory: ") : t("VRAM: ")), `always-on layers + a cache of the most-used experts, re-shaped for each conversation`) : null,
          h('li', null, h('b', null, t("RAM: ")), `the rest of the experts, computed in place by your CPU`),
        ),
      ),
      ...(plan.warnings.length
        ? [h('div', { class: 'tips' }, ...plan.warnings.map((w) => h('div', { class: `tip tip-${w.level}` }, icon(w.level === 'warn' ? 'alert' : 'info', 16), h('div', null, h('div', { class: 'tip-title' }, w.title), h('div', { class: 'tip-text' }, w.text)))))]
        : []),
      h('div', { class: 'actions' },
        h('button', { class: 'btn btn-ghost', onclick: () => show('scan') }, icon('refresh', 16), t("Re-scan")),
        h('button', { class: 'btn btn-primary', onclick: () => show('theme') }, t("Continue"), icon('arrowRight', 16)),
      ),
    );
  }

  function hwCard(ic: string, title: string, name: string, rows: [string, string][]) {
    return h('div', { class: 'card hw-card' },
      h('div', { class: 'hw-head' }, h('div', { class: 'hw-icon' }, icon(ic, 20)), h('div', null, h('div', { class: 'hw-kind' }, title), h('div', { class: 'hw-name' }, name))),
      h('dl', { class: 'hw-rows' }, ...rows.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])),
    );
  }

  function theme() {
    let pick = effectiveTheme();
    const card = (v: 'dark' | 'light', label: string) =>
      h('button', {
        class: `theme-card ${pick === v ? 'on' : ''}`,
        type: 'button',
        onclick: () => {
          pick = v;
          setThemePref(v);
          body.querySelectorAll('.theme-card').forEach((n) => n.classList.toggle('on', n.getAttribute('data-v') === v));
        },
        'data-v': v,
      },
        h('div', { class: `theme-prev ${v}` },
          h('div', { class: 'tp-side' }, h('div', { class: 'tp-btn' }), h('div', { class: 'tp-line' }), h('div', { class: 'tp-line' }), h('div', { class: 'tp-line short' })),
          h('div', { class: 'tp-main' }, h('div', { class: 'tp-bubble' }), h('div', { class: 'tp-text' }), h('div', { class: 'tp-text short' }), h('div', { class: 'tp-box' })),
        ),
        h('div', { class: 'theme-name' }, label, h('span', { class: 'theme-check' }, icon('check', 14))),
      );
    body.append(
      h('div', { class: 'panel-head' }, h('h2', null, t("Pick a look")), h('p', { class: 'sub' }, t("You can switch any time in Settings."))),
      h('div', { class: 'theme-grid' }, card('dark', t("Dark")), card('light', t("Light"))),
      h('div', { class: 'actions' }, h('button', { class: 'btn btn-ghost', onclick: () => show('pc') }, t("Back")), h('button', { class: 'btn btn-primary', onclick: () => show('models') }, t("Continue"), icon('arrowRight', 16))),
    );
  }

  function models() {
    if (!plan || !hw) return show('scan');
    const ram = hw.ram.installed_gb ?? hw.ram.total_gb;
    const mine = myTier(ram);
    const label = (id: string, vid: string | null) => {
      const m = plan!.models.find((x) => x.id === id);
      const v = variantsOf(id).find((x) => x.variant === vid);
      const pv = m?.variants?.find((x) => x.id === vid);
      return { name: m?.name ?? id, ver: bitsOf(vid) ? `${bitsOf(vid)}-bit` : '', gb: v ? v.total / 1e9 : pv?.download_gb ?? 0 };
    };
    let pick: [string, string | null] | null = null;
    const saved = store.load<string | null>('model', null);
    for (const t of tiers()) {
      if (t.ram !== mine) continue;
      pick = t.picks.find(([id]) => id === saved) ?? t.picks[0] ?? null;
    }
    const list = h('div', { class: 'onb-tiers' });
    let imgPick: string | null = null;
    const imageRow = (v: string) => {
      const info = imageKind(v)!;
      const on = imgPick === v;
      return h('button', { class: `onb-pick onb-img ${on ? 'on' : ''}`, type: 'button', onclick: () => { imgPick = on ? null : v; render(); } },
        h('span', { class: 'onb-pick-main' },
          h('span', { class: 'onb-pick-name' }, info.name, h('span', { class: 'tier-ver' }, info.bits)),
          h('span', { class: 'onb-pick-sub' }, `Optional · ${fmt(imageSize(v) / 1e9, 1)} GB download · makes pictures from your words`),
        ),
        h('span', { class: `onb-box ${on ? 'on' : ''}` }, on ? icon('check', 13) : null),
      );
    };
    const render = () => {
      list.replaceChildren(...tiers().map((tier) => {
        return h('div', { class: `onb-tier ${tier.ram === mine ? 'mine' : ''}` },
          h('div', { class: 'onb-tier-head' }, tier.title, tier.ram === mine ? h('span', { class: 'badge accent' }, `This ${PC}`) : null),
          ...tier.picks.filter(([, vid]) => vid).map(([id, vid]) => {
            const l = label(id, vid);
            const on = !!pick && pick[0] === id && pick[1] === vid;
            return h('button', {
              class: `onb-pick ${on ? 'on' : ''}`,
              type: 'button',
              onclick: () => {
                pick = [id, vid];
                render();
              },
            },
              h('span', { class: 'onb-pick-main' }, h('span', { class: 'onb-pick-name' }, l.name, h('span', { class: 'tier-ver' }, l.ver)), h('span', { class: 'onb-pick-sub' }, `${fmt(l.gb, 1)} GB download${fromDrive(id, vid, ram) ? t(" · partly from the SSD, slower") : ''}`)),
              on ? h('span', { class: 'om-check' }, icon('check', 15)) : null,
            );
          }),
          imageRow(tier.image),
        );
      }));
    };
    render();
    requestAnimationFrame(() => list.querySelector('.onb-tier.mine')?.scrollIntoView({ block: 'start' }));
    const impRow = (s: DlState): HTMLElement => {
      const i = s.info;
      return h('div', { class: 'card onb-imp-row' },
        h('span', null, i?.name ?? s.model),
        h('span', { class: 'tier-ver' }, bitsOf(s.variant) ? `${bitsOf(s.variant)}-bit` : s.label));
    };
    const importer = createImport({
      row: impRow,
      done: (model) => {
        modelId = model;
        pick = [model, null];
        store.save('model', model);
        show('lock');
      },
    });
    body.append(
      h('div', { class: 'panel-head' }, h('h2', null, t("Choose a model")), h('p', { class: 'sub' }, t("We picked the best fit for {0} GB of RAM. You can add or switch models any time in Settings.", fmt(ram)))),
      list,
      importer,
      h('div', { class: 'actions' },
        h('button', { class: 'btn btn-ghost', onclick: () => show('theme') }, t("Back")),
        h('button', { class: 'btn btn-primary', onclick: () => {
          if (pick) {
            modelId = pick[0];
            store.save('model', pick[0]);
            if (pick[1]) store.save(`variant.${pick[0]}`, pick[1]);
          }
          if (imgPick) startImageDownload(imgPick);
          show('lock');
        } }, t("Continue"), icon('arrowRight', 16)),
      ),
    );
  }

  function lock() {
    const on = store.vaultOn();
    const status = h('div', { class: 'lock-status' }, on ? `App lock is on. Your chats and bots are encrypted on this ${PC}.` : '');
    body.append(
      h('div', { class: 'panel-head' }, h('div', { class: 'lock-hero' }, icon('lock', 28)), h('h2', null, t("Lock it with a PIN")), h('p', { class: 'sub' }, `Optional. With a PIN, your chats and bots are encrypted on this ${PC} (AES-256), and LocalMaxxer asks for the PIN when it starts. Three wrong PINs erase everything.`)),
      h('div', { class: 'card lock-points' },
        h('div', null, icon('shield', 16), t("Encrypted chats and bots, decrypted only in memory")),
        h('div', null, icon('lock', 16), t("Lock instantly from the sidebar")),
        h('div', null, icon('alert', 16), t("Panic button in Settings erases everything")),
      ),
      status,
      h('div', { class: 'actions' },
        h('button', { class: 'btn btn-ghost', onclick: () => show(afterLock) }, on ? t("Continue") : t("Skip for now")),
        on ? null : h('button', { class: 'btn btn-primary', onclick: async () => {
          const ok = await setupPin(async (pin) => {
            const data = store.secureData();
            const done = await window.lmx.lockEnable(pin, data, store.plainSnapshot());
            if (done) store.useVault(data);
            return done;
          });
          if (ok) show(afterLock);
        } }, icon('lock', 16), t("Set a PIN")),
      ),
    );
  }

  function access() {
    const rows = h('div', { class: 'pcp-rows' });
    const go = h('button', { class: 'btn btn-primary', type: 'button', onclick: () => leave() }, t("Skip for now"));
    let left = false;
    const leave = () => {
      left = true;
      show('ready');
    };
    const row = (title: string, sub: string, ok: boolean, label: string, kind: 'accessibility' | 'microphone') =>
      h('div', { class: 'pcp-row' },
        h('span', { class: `pcp-dot ${ok ? 'ok' : ''}` }),
        h('div', { class: 'pcp-text' }, h('b', null, title), h('small', null, sub)),
        ok ? h('span', { class: 'pcp-ok' }, t("Allowed")) : h('button', { class: 'btn btn-sm', type: 'button', onclick: async () => { await window.lmx.pcPermissionAsk(kind); void check(); } }, label),
      );
    let last = '';
    const check = async () => {
      const st = await window.lmx.pcPermission();
      if (!st || left) return;
      const mic = st.microphone === 'granted';
      const now = `${st.accessibility}|${st.microphone}`;
      if (now === last) return;
      last = now;
      rows.replaceChildren(
        row(t("Accessibility"), t("For PC Maxxer: lets Qwen 4 read app windows, click and type when you ask it to. Also lets Esc stop it."), st.accessibility, t("Open Settings"), 'accessibility'),
        row(t("Microphone"), t("For voice typing and PC Maxxer (Voice). Your voice is turned into text on this Mac."), mic, st.microphone === 'denied' ? t("Open Settings") : t("Allow"), 'microphone'),
      );
      go.textContent = st.accessibility && mic ? t("Continue") : t("Skip for now");
    };
    const poll = async () => {
      while (!left && rows.isConnected) {
        await check();
        await sleep(1200);
      }
    };
    body.append(
      h('div', { class: 'panel-head' }, h('h2', null, t("Let LocalMaxxer help on your Mac")), h('p', { class: 'sub' }, t("Optional. Chat, code, images and videos work without this. macOS asks once, and you can change it any time in System Settings."))),
      h('div', { class: 'card onb-access' }, rows, h('p', { class: 'pcp-note' }, t("For Accessibility, switch LocalMaxxer on in the list that opens, then come back here."))),
      h('div', { class: 'actions' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { left = true; show('lock'); } }, t("Back")), go),
    );
    requestAnimationFrame(() => void poll());
  }

  function ready() {
    const st0 = modelId ? variantsOf(modelId)[0] : null;
    const m = plan?.models.find((x) => x.id === modelId)
      ?? ownModels().find((x) => x.id === modelId)
      ?? (st0 ? { id: modelId, name: st0.info?.name ?? modelId } as ModelRec : null);
    const vid = m ? store.load<string | null>(`variant.${m.id}`, null) : null;
    const st = m ? variantsOf(m.id).find((x) => x.variant === vid) ?? variantsOf(m.id)[0] : null;
    const have = st?.status === 'done';
    store.save('onboarded', true);
    body.append(
      h('div', { class: 'hero ready' },
        h('div', { class: 'hero-logo' }, logo(56)),
        h('h1', { class: 'hero-title' }, t("Welcome to LocalMaxxer")),
        h('p', { class: 'lead' }, !m ? t("Pick a model any time in Settings.") : have ? t("{0} is downloaded and ready. Say hi.", m.name) : t("Your model is {0}{1}. It downloads once, stays on this {2} and is checked for integrity before use.", m.name, st ? t(" ({0})", st.label) : '', PC)),
        m && st ? h('div', { class: 'card dl-card' }, downloadPanel(m.id, { variant: st.variant })) : null,
        m && !have ? h('p', { class: 'sub' }, t("You can open LocalMaxxer while it downloads. Chat starts as soon as it finishes.")) : null,
        h('div', { class: 'actions' }, h('button', { class: 'btn btn-primary btn-lg', onclick: () => hw && plan && onDone({ hw, bench, plan, modelId }) }, t("Open LocalMaxxer"), icon('arrowRight', 18))),
      ),
    );
  }
  show(startAt);
}

export function primaryGpu(hw: HwReport) {
  return hw.primary_gpu === null ? null : hw.gpus.find((g) => g.index === hw.primary_gpu) ?? null;
}

function kernelName(k: string): string {
  return ({ 'avx512-vnni': t("AVX-512 VNNI"), 'avx-vnni': t("AVX-VNNI"), avx2: 'AVX2', neon: 'NEON', scalar: t("Scalar") } as Record<string, string>)[k] ?? k;
}

function gpuKernelName(k: string): string {
  return ({ 'coopmat+int8dot': 'matrix cores + int8 dot product', int8dot: 'int8 dot-product kernels (no matrix cores)', 'fp16/fp32': t("FP16 kernels") } as Record<string, string>)[k] ?? k;
}

