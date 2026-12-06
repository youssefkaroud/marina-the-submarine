/* Draggable, collapsible and resizable simulation panels. */

const THEMES = {
  abyss: { label: 'Abyss teal', accent: '#32e6e0', accent2: '#2aa8ff', panel: 'rgba(4,17,29,.94)', line: 'rgba(50,230,224,.26)', text: '#d9f3f6', muted: '#79a9bc' },
  graphite: { label: 'Graphite gold', accent: '#d7b46a', accent2: '#8eb8d8', panel: 'rgba(22,25,30,.95)', line: 'rgba(215,180,106,.26)', text: '#eee9df', muted: '#a6a39b' },
  violet: { label: 'Ion violet', accent: '#c59bff', accent2: '#6ee7f5', panel: 'rgba(20,15,35,.95)', line: 'rgba(197,155,255,.28)', text: '#eee7ff', muted: '#a99dc6' },
  coral: { label: 'Coral sunset', accent: '#ff9a76', accent2: '#ffd166', panel: 'rgba(35,16,24,.95)', line: 'rgba(255,154,118,.30)', text: '#ffe9df', muted: '#c99b94' },
  arctic: { label: 'Arctic ice', accent: '#76c7ff', accent2: '#b8f2ff', panel: 'rgba(10,27,43,.95)', line: 'rgba(184,242,255,.32)', text: '#edfaff', muted: '#8baec2' },
  emerald: { label: 'Emerald reef', accent: '#63e6a7', accent2: '#d4f56a', panel: 'rgba(7,28,24,.95)', line: 'rgba(99,230,167,.28)', text: '#e2fff1', muted: '#89b8a4' },
  phosphor: { label: 'Phosphor green', accent: '#9dff78', accent2: '#55d6be', panel: 'rgba(8,24,14,.96)', line: 'rgba(157,255,120,.28)', text: '#eaffdf', muted: '#8aab80' }
};
const FONTS = {
  system: '"Segoe UI",system-ui,Arial,sans-serif',
  mono: 'ui-monospace,"Cascadia Code","Courier New",monospace',
  humanist: '"Trebuchet MS","Segoe UI",sans-serif',
  serif: 'Georgia,"Times New Roman",serif'
};
const STORAGE_KEY = 'rov-panel-layout-v3';
const MIN_WIDTH = 190;
const MAX_WIDTH = 520;

export function createPanelManager({ panels, onChange = () => {} } = {}) {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'); } catch { /* ignore invalid layout */ }
  const state = {
    theme: THEMES[saved.theme] ? saved.theme : 'abyss',
    density: saved.density === 'compact' ? 'compact' : 'comfortable',
    columns: saved.columns === 1 ? 1 : 2,
    font: FONTS[saved.font] ? saved.font : 'system',
    decor: ['none', 'grid', 'glow'].includes(saved.decor) ? saved.decor : 'grid',
    positions: saved.positions && typeof saved.positions === 'object' ? saved.positions : {},
    collapsed: saved.collapsed && typeof saved.collapsed === 'object' ? saved.collapsed : {}
  };
  const host = document.createElement('div');
  host.id = 'panel-workspace';
  document.body.appendChild(host);

  const style = document.createElement('style');
  style.textContent = `
    #panel-workspace{position:fixed;right:12px;bottom:12px;z-index:25;display:grid;gap:8px;
      grid-template-columns:repeat(var(--panel-columns,2),minmax(0,auto));align-items:end;
      max-width:calc(100vw - 24px);overflow:visible}
    .panel-slot{position:relative;display:flex;min-width:0;width:248px;max-width:calc(100vw - 24px)}
    .panel-slot.density-compact{width:216px}
    .panel-slot .radar-panel,.panel-slot .map-panel{position:relative!important;inset:auto!important;
      width:100%!important;max-width:100%!important;min-width:0;color:var(--text);
      background:var(--panel)!important;border:1px solid var(--line)!important;border-radius:12px!important;
      box-shadow:0 10px 32px rgba(0,0,0,.4);user-select:none}
    .panel-slot .radar-panel canvas,.panel-slot .map-panel canvas{width:100%!important;max-width:100%;height:auto!important;border-radius:7px}
    .panel-slot .radar-panel.map-panel .map-note{display:none}
    .panel-slot .radar-head>.radar-title,.panel-slot .map-head>.map-title{display:none}
    .panel-slot .radar-head,.panel-slot .map-head{justify-content:flex-end;margin-bottom:3px}
    .panel-titlebar{display:flex;align-items:center;gap:5px;cursor:grab;touch-action:none;
      padding:2px 3px 5px;margin-bottom:4px;border-bottom:1px solid var(--line)}
    .panel-titlebar:active{cursor:grabbing}.panel-titlebar b{font-size:9px;letter-spacing:1.3px;
      text-transform:uppercase;color:var(--accent);flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .panel-titlebar button{flex:0 0 22px;border:1px solid var(--line);background:transparent;color:var(--muted);
      border-radius:4px;width:22px;height:20px;line-height:12px;cursor:pointer;font-size:12px;padding:0}
    .panel-titlebar button:hover,.panel-titlebar button:focus-visible{color:var(--accent);border-color:var(--accent);outline:none}
    .panel-slot>.resize-handle{position:absolute;right:1px;bottom:1px;width:18px;height:18px;
      cursor:nwse-resize;touch-action:none;z-index:30;opacity:.55}
    .panel-slot>.resize-handle:after{content:"";position:absolute;right:3px;bottom:3px;width:8px;height:8px;
      border-right:2px solid var(--accent);border-bottom:2px solid var(--accent)}
    .panel-slot .plie{width:100%!important}
    .panel-slot .plie canvas,.panel-slot .plie .radar-foot,.panel-slot .plie .map-foot,
    .panel-slot .plie .valid-rows,.panel-slot .plie .valid-foot,.panel-slot .plie .hist-legend,
    .panel-slot .plie .hist-foot{display:none!important}
    .panel-slot .plie .panel-titlebar{margin:0;border:0;padding:0}
    .panel-slot .plie .resize-handle{display:none}
    .panel-slot.floating{position:fixed;z-index:26;max-width:none}
    #env-sonar-bar:not(.warn):not(.alert)>span{background:linear-gradient(90deg,var(--accent2),var(--accent))!important}
    body{font-family:var(--ui-font,"Segoe UI",system-ui,Arial,sans-serif)}
    #hud,#advanced{font-family:var(--ui-font,"Segoe UI",system-ui,Arial,sans-serif)}
    #hud{border-color:var(--line)!important;box-shadow:0 12px 44px rgba(0,0,0,.62),0 0 24px var(--line)}
    #hud-header h2{color:var(--cyan)}
    body[data-panel-decor="grid"] #hud::before{content:"";position:absolute;inset:0;pointer-events:none;opacity:.16;
      background-image:linear-gradient(var(--line) 1px,transparent 1px),linear-gradient(90deg,var(--line) 1px,transparent 1px);background-size:22px 22px;mask-image:linear-gradient(to bottom,black,transparent 65%)}
    body[data-panel-decor="grid"] .panel-slot .radar-panel,body[data-panel-decor="grid"] .panel-slot .map-panel{background-image:linear-gradient(135deg,var(--line),transparent 42%)!important}
    body[data-panel-decor="glow"] .panel-slot .radar-panel,body[data-panel-decor="glow"] .panel-slot .map-panel{box-shadow:0 0 0 1px var(--line),0 0 26px var(--line),0 12px 34px rgba(0,0,0,.5)}
    body[data-panel-decor="glow"] #hud{box-shadow:0 0 0 1px var(--line),0 0 30px var(--line),0 12px 44px rgba(0,0,0,.62)}
    .panel-slot .radar-panel,.panel-slot .map-panel{font-family:var(--ui-font,"Segoe UI",system-ui,Arial,sans-serif)}
    @media(max-width:760px){#panel-workspace{grid-template-columns:1fr!important;max-height:42vh;overflow:auto}}
  `;
  document.head.appendChild(style);

  const entries = panels.map(({ root, title }, index) => ({ root, title: title || 'Panel', index, slot: null, bar: null, collapse: null, resetSize: null, restore: null, handle: null }));
  const clampWidth = w => Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, innerWidth - 24, Number(w) || 248));

  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* storage optional */ }
    onChange(state);
  }

  function place(entry) {
    const pos = state.positions[entry.title];
    const { slot } = entry;
    if (pos && pos.floating) {
      slot.classList.add('floating');
      if (slot.parentNode !== document.body) document.body.appendChild(slot);
      const width = clampWidth(pos.width);
      slot.style.width = width + 'px';
      slot.style.left = Math.max(4, Math.min(Number(pos.x) || 4, innerWidth - width - 4)) + 'px';
      slot.style.top = Math.max(4, Math.min(Number(pos.y) || 4, innerHeight - slot.offsetHeight - 4)) + 'px';
      pos.width = width;
      pos.x = parseFloat(slot.style.left); pos.y = parseFloat(slot.style.top);
    } else {
      slot.classList.remove('floating');
      if (slot.parentNode !== host) host.insertBefore(slot, host.children[entry.index] || null);
      slot.style.left = ''; slot.style.top = '';
      slot.style.width = clampWidth(pos && pos.width) + 'px';
    }
  }

  for (const entry of entries) {
    const { root, title } = entry;
    const slot = document.createElement('div'); slot.className = 'panel-slot';
    slot.dataset.panel = title;
    root.parentNode.insertBefore(slot, root); slot.appendChild(root); host.appendChild(slot);
    entry.slot = slot;

    const bar = document.createElement('div'); bar.className = 'panel-titlebar';
    const label = document.createElement('b'); label.textContent = title; bar.appendChild(label);
    const collapse = document.createElement('button'); collapse.type = 'button'; collapse.title = 'Collapse / expand panel'; collapse.textContent = '−'; collapse.setAttribute('aria-label', 'Collapse panel');
    const resetSize = document.createElement('button'); resetSize.type = 'button'; resetSize.title = 'Reset panel size'; resetSize.textContent = '↔'; resetSize.setAttribute('aria-label', 'Reset panel size');
    const restore = document.createElement('button'); restore.type = 'button'; restore.title = 'Reset panel position'; restore.textContent = '⌂'; restore.setAttribute('aria-label', 'Reset panel position');
    bar.append(collapse, resetSize, restore); root.prepend(bar);
    entry.bar = bar; entry.collapse = collapse; entry.resetSize = resetSize; entry.restore = restore;
    const handle = document.createElement('div'); handle.className = 'resize-handle'; handle.title = 'Drag to resize'; slot.appendChild(handle);
    entry.handle = handle;

    const toggle = () => {
      root.classList.toggle('plie');
      const folded = root.classList.contains('plie');
      collapse.textContent = folded ? '+' : '−';
      collapse.title = folded ? 'Expand panel' : 'Collapse panel';
      collapse.setAttribute('aria-label', collapse.title);
      state.collapsed[title] = folded;
      if (!folded) requestAnimationFrame(() => place(entry));
      save();
    };
    collapse.addEventListener('click', toggle);
    bar.addEventListener('click', e => { if (e.target === bar || e.target === label) toggle(); });
    resetSize.addEventListener('click', () => {
      const floating = !!(state.positions[title] && state.positions[title].floating);
      const previous = state.positions[title] || {};
      state.positions[title] = { ...previous, width: state.density === 'compact' ? 216 : 248, floating };
      place(entry); save();
    });
    restore.addEventListener('click', () => {
      delete state.positions[title];
      delete state.collapsed[title];
      root.classList.remove('plie');
      collapse.textContent = '−'; collapse.title = 'Collapse panel'; collapse.setAttribute('aria-label', collapse.title);
      place(entry); save();
    });

    bar.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.target.closest('button')) return;
      e.preventDefault();
      place(entry);
      const rect = slot.getBoundingClientRect();
      slot.classList.add('floating');
      state.positions[title] = { x: rect.left, y: rect.top, width: rect.width, floating: true };
      place(entry);
      const sx = e.clientX, sy = e.clientY, ox = rect.left, oy = rect.top;
      bar.setPointerCapture(e.pointerId);
      const move = ev => {
        state.positions[title].x = Math.max(4, Math.min(innerWidth - slot.offsetWidth - 4, ox + ev.clientX - sx));
        state.positions[title].y = Math.max(4, Math.min(innerHeight - slot.offsetHeight - 4, oy + ev.clientY - sy));
        place(entry);
      };
      const up = () => {
        bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', up); bar.removeEventListener('pointercancel', up);
        if (bar.hasPointerCapture(e.pointerId)) bar.releasePointerCapture(e.pointerId);
        save();
      };
      bar.addEventListener('pointermove', move); bar.addEventListener('pointerup', up); bar.addEventListener('pointercancel', up);
    });

    handle.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      const sx = e.clientX, start = slot.getBoundingClientRect().width;
      handle.setPointerCapture(e.pointerId);
      const move = ev => {
        const width = clampWidth(start + ev.clientX - sx);
        slot.style.width = width + 'px';
        const pos = state.positions[title] || (state.positions[title] = { floating: false });
        pos.width = width;
        if (pos.floating) place(entry);
      };
      const up = () => {
        handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up);
        if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
        place(entry); save();
      };
      handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up);
    });

    if (state.collapsed[title]) toggle();
    place(entry);
  }

  function apply() {
    const theme = THEMES[state.theme], s = host.style;
    s.setProperty('--accent', theme.accent); s.setProperty('--accent2', theme.accent2); s.setProperty('--panel', theme.panel); s.setProperty('--line', theme.line); s.setProperty('--text', theme.text); s.setProperty('--panel-columns', state.columns);
    s.setProperty('--muted', theme.muted); s.setProperty('--cyan', theme.accent); s.setProperty('--ok', theme.accent);
    const rootStyle = document.documentElement.style;
    for (const [key, value] of Object.entries({ '--bg': theme.panel, '--panel': theme.panel, '--line': theme.line, '--cyan': theme.accent, '--text': theme.text, '--muted': theme.muted, '--ok': theme.accent, '--warn': theme.accent2, '--ui-font': FONTS[state.font] })) rootStyle.setProperty(key, value);
    document.body.dataset.panelDecor = state.decor;
    host.classList.toggle('density-compact', state.density === 'compact');
    for (const entry of entries) {
      entry.slot.classList.toggle('density-compact', state.density === 'compact');
      for (const [key, value] of Object.entries({ '--accent': theme.accent, '--accent2': theme.accent2, '--panel': theme.panel, '--line': theme.line, '--text': theme.text, '--muted': theme.muted, '--cyan': theme.accent, '--ok': theme.accent })) entry.slot.style.setProperty(key, value);
      if (!state.positions[entry.title] || !state.positions[entry.title].width) place(entry);
    }
  }
  function update(partial) { Object.assign(state, partial); apply(); save(); }
  window.addEventListener('resize', () => { for (const entry of entries) place(entry); });
  apply();
  return { root: host, update, state, themes: Object.keys(THEMES), fonts: Object.keys(FONTS), dispose: () => { host.remove(); style.remove(); } };
}
