// Layout rules for tests/visual/check.swift: a function the page runs in each state. It
// returns what is wrong, in sentences; nothing for a page that is right. Each rule is a
// bug that compiled and looked fine in code (the old session board's cards broke their
// first line into three).
function () {
  const bad = [], office = document.querySelector('#office').getBoundingClientRect();
  const shown = el => el && el.offsetParent !== null && getComputedStyle(el).visibility !== 'hidden' && +getComputedStyle(el).opacity > 0.01;
  const box = el => el.getBoundingClientRect();
  const name = el => el.id ? '#' + el.id : el.className ? '.' + String(el.className).split(' ')[0] : el.tagName.toLowerCase();
  const inside = (a, b, slack = 1) => a.left >= b.left - slack && a.top >= b.top - slack && a.right <= b.right + slack && a.bottom <= b.bottom + slack;
  const overlap = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;

  // What opens over the office stays inside it.
  for (const el of document.querySelectorAll('#board, #drawer.open, #panel.open, #fab.s-open #newtask, #confirm:not([hidden])'))
    if (shown(el) && !inside(box(el), office)) bad.push(`${name(el)} reaches outside the office`);

  // On the task board, the board, the chat and the desk tab sit side by side.
  if (document.querySelector('#office.board.pick')) {
    const panes = ['#bCols', '#drawer.open', '#panel.open'].map(q => document.querySelector(q)).filter(shown);
    for (let i = 0; i < panes.length; i++) for (let j = i + 1; j < panes.length; j++)
      if (overlap(box(panes[i]), box(panes[j]))) bad.push(`${name(panes[i])} and ${name(panes[j])} overlap`);
    const chat = document.querySelector('#drawer.open');
    if (chat && box(chat).width < 300) bad.push(`the chat beside the board is ${Math.round(box(chat).width)} px wide, under 300`);
  }

  // A card's first line (bot, status, time) is one line.
  for (const row of document.querySelectorAll('.bcard .bc1')) {
    if (!shown(row)) continue;
    const kids = [...row.children].filter(k => shown(k) && getComputedStyle(k).position !== 'absolute');
    const top = Math.min(...kids.map(k => box(k).top)), low = Math.max(...kids.map(k => box(k).top));
    if (low - top > 6) bad.push(`a card's first line wraps (${row.textContent.trim().slice(0, 40)})`);
  }

  // A row of controls keeps every control inside it.
  for (const bar of document.querySelectorAll('.cbar, .bhd, .dh, .wtbar, .ckacts, .dlg')) {
    if (!shown(bar)) continue;
    const r = box(bar);
    for (const k of bar.children) if (shown(k) && !inside(box(k), r, 2)) bad.push(`${name(k)} sticks out of ${name(bar)}`);
  }

  // The board's header is the HUD's row: its buttons as tall as the HUD's and on the same
  // middle, the HUD's gap before the HUD, and the HUD's inset from the left edge (or from
  // the window's buttons).
  const hud = [...document.querySelectorAll('.hud > *')].filter(shown).map(box);
  if (shown(document.querySelector('#board')) && hud.length) {
    const h = hud[0], gap = parseFloat(getComputedStyle(document.querySelector('.hud')).columnGap) || 0;
    const inset = office.right - hud[hud.length - 1].right, start = (window.__lights ? window.__lights.right : office.left) + inset;
    for (const q of ['#bBack', '#bNew']) {
      const r = box(document.querySelector(q));
      if (Math.abs(r.height - h.height) > 0.5) bad.push(`${q} is ${r.height} px tall, the HUD's buttons ${h.height}`);
      if (Math.abs((r.top + r.bottom) / 2 - (h.top + h.bottom) / 2) > 0.5) bad.push(`${q} isn't on the HUD's middle`);
    }
    const nw = box(document.querySelector('#bNew')), bk = box(document.querySelector('#bBack'));
    if (Math.abs(h.left - nw.right - gap) > 0.5) bad.push(`New task is ${Math.round(h.left - nw.right)} px from the HUD, not ${gap}`);
    if (Math.abs(bk.left - start) > 0.5) bad.push(`the board's back button starts at ${Math.round(bk.left)}, not ${start}`);
  }

  // In Hover's window, nothing is under the window's buttons.
  if (window.__lights) {
    const l = window.__lights, near = { left: l.left - 6, top: l.top - 6, right: l.right + 6, bottom: l.bottom + 6 };
    for (const el of document.querySelectorAll('button, input, textarea, .btt, .bcol h4, .dh, #nInfo'))
      if (shown(el) && overlap(box(el), near)) bad.push(`${name(el)} is under the window's buttons`);
  }

  // A button's words are whole, unless it is made to end in an ellipsis.
  for (const b of document.querySelectorAll('button')) {
    if (!shown(b) || !b.textContent.trim()) continue;
    const ell = el => getComputedStyle(el).textOverflow === 'ellipsis';
    if (ell(b) || [...b.querySelectorAll('*')].some(ell)) continue;
    if (b.scrollWidth > b.clientWidth + 2) bad.push(`the button "${b.textContent.trim().slice(0, 30)}" is cut off`);
  }
  return bad;
}
