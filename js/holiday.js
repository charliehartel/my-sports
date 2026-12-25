/* ---------- Holiday themes ----------
   On a holiday (by the viewer's own date) the app dresses up. On December 25: a pine-green header hung with a string
   of lights, a tree for the logo, a scene under the header with a decorated tree, "Merry Christmas" and a pile of gifts,
   and light snow. As the page loads the tree grows in, its star drops, the lights come on one by one and the gifts
   drop into place. The scene can be hidden for the day (✕); the rest stays. The theme turns itself on and off at the
   viewer's midnight, even with the app left open. ?holiday=christmas previews it on any day; ?holiday=off hides it.
   Add a holiday to HOLIDAYS and give it styles under [data-holiday="…"] in css/app.css. */
const HOLIDAYS = [
  { key:'christmas', month:12, day:25, greeting:'Merry Christmas', scene:() => christmasScene() },
];
function holidayFor(now = new Date(), query = location.search){
  const asked = new URLSearchParams(query).get('holiday');
  if (asked === 'off') return null;
  if (asked) return HOLIDAYS.find(h => h.key === asked) || null;
  return HOLIDAYS.find(h => now.getMonth() + 1 === h.month && now.getDate() === h.day) || null;
}
const holidayDismissKey = (h, now = new Date()) => `${h.key}-${now.getFullYear()}`;

function applyHoliday(){
  const now = new Date(), h = holidayFor(now), root = document.documentElement;
  if ((h?.key || null) !== (root.dataset.holiday || null)) {
    document.querySelectorAll('.holiday-layer,.holiday-scene,.xmas-lights').forEach(el => el.remove());
    if (h) { root.dataset.holiday = h.key; dressForHoliday(h, now); }
    else delete root.dataset.holiday;
  }
  // look again just after the viewer's next midnight
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
  clearTimeout(applyHoliday.timer);
  applyHoliday.timer = setTimeout(applyHoliday, Math.max(1000, next - now));
}

const XMAS_BULBS = ['#ff3b3b', '#ffd23f', '#3ddc6e', '#4fa3ff', '#ff7ad9'];
function dressForHoliday(h, now){
  // a string of lights along the bottom of the header, coming on one by one as the page loads
  const bulbs = Array.from({ length:64 }, (_, i) =>
    `<i style="--c:${XMAS_BULBS[i % XMAS_BULBS.length]};--i:${i};left:${i * 34 + 17}px"></i>`).join('');
  $('header.top').insertAdjacentHTML('beforeend', `<div class="xmas-lights" aria-hidden="true">${bulbs}</div>`);
  // snow: a fixed layer of flakes that drift down behind the header; hidden for reduced motion (css)
  const flakes = Array.from({ length:28 }, (_, i) => {
    const x = (i * 37) % 100, size = 3 + (i * 7) % 5, dur = 9 + (i * 5) % 9, delay = -((i * 13) % 17), drift = ((i * 11) % 9) - 4;
    return `<i class="flake" style="--x:${x}%;--s:${size}px;--d:${dur}s;--delay:${delay}s;--drift:${drift * 6}px"></i>`;
  }).join('');
  document.body.insertAdjacentHTML('afterbegin', `<div class="holiday-layer" aria-hidden="true">${flakes}</div>`);
  if (store.get('holidayHidden', null) === holidayDismissKey(h, now)) return;
  $('header.top').insertAdjacentHTML('afterend', `<section class="holiday-scene" role="note" aria-label="${esc(h.greeting)}">
    ${h.scene()}
    <button class="holiday-hide" aria-label="Hide the Christmas scene for today">✕</button></section>`);
  $('.holiday-hide').onclick = () => { store.set('holidayHidden', holidayDismissKey(h, now)); $('.holiday-scene')?.remove(); };
}

function christmasScene(){
  // the tree: three tiers, a gold garland, ornaments, twinkling lights and a star
  const lights = [[50,40],[42,52],[58,50],[36,68],[50,64],[64,70],[30,86],[44,84],[58,88],[70,84],[26,102],[40,104],[54,100],[68,104],[76,100]]
    .map(([x, y], i) => `<circle class="tl" cx="${x}" cy="${y}" r="2.6" fill="${XMAS_BULBS[i % XMAS_BULBS.length]}" style="--i:${i}"/>`).join('');
  const ornaments = [[45,58,'#d62828'],[60,78,'#f2b705'],[36,94,'#2f6fdb'],[64,96,'#d62828'],[50,110,'#f2b705']]
    .map(([x, y, c], i) => `<g class="orn" style="--i:${i}"><circle cx="${x}" cy="${y}" r="4.2" fill="${c}"/><circle cx="${x - 1.4}" cy="${y - 1.4}" r="1.2" fill="#fff" opacity=".7"/></g>`).join('');
  const tree = `<svg class="xmas-tree" viewBox="0 0 100 132" aria-hidden="true">
    <rect x="44" y="112" width="12" height="16" rx="2" fill="#7a4a24"/>
    <g class="tiers">
      <polygon points="50,28 70,60 30,60" fill="#1f8a45"/>
      <polygon points="50,44 78,86 22,86" fill="#197a3c"/>
      <polygon points="50,66 86,116 14,116" fill="#156b34"/>
      <path d="M38 56 Q52 64 64 54 M30 80 Q52 92 72 78 M22 108 Q50 122 80 104" fill="none" stroke="#f2c84b" stroke-width="2" stroke-linecap="round" opacity=".9"/>
      ${ornaments}${lights}
    </g>
    <polygon class="star" points="50,10 54,21 66,21 56,28 60,40 50,32 40,40 44,28 34,21 46,21" fill="#ffd23f" stroke="#f2a900" stroke-width="1"/>
  </svg>`;
  // the gifts: wrapped boxes with ribbons and bows
  const gift = (cls, x, y, w, h, box, ribbon) => `<g class="gift ${cls}">
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2" fill="${box}"/>
    <rect x="${x}" y="${y}" width="${w}" height="${Math.max(5, h * .18)}" rx="2" fill="#000" opacity=".12"/>
    <rect x="${x + w / 2 - 3}" y="${y}" width="6" height="${h}" fill="${ribbon}"/>
    <rect x="${x}" y="${y + h * .18}" width="${w}" height="5" fill="${ribbon}"/>
    <ellipse cx="${x + w / 2 - 6}" cy="${y - 3}" rx="6" ry="4" fill="${ribbon}" transform="rotate(-20 ${x + w / 2 - 6} ${y - 3})"/>
    <ellipse cx="${x + w / 2 + 6}" cy="${y - 3}" rx="6" ry="4" fill="${ribbon}" transform="rotate(20 ${x + w / 2 + 6} ${y - 3})"/>
    <circle cx="${x + w / 2}" cy="${y - 2}" r="3" fill="${ribbon}"/></g>`;
  const gifts = `<svg class="xmas-gifts" viewBox="0 0 132 96" aria-hidden="true">
    ${gift('g1', 6, 46, 50, 48, '#d62828', '#ffd23f')}${gift('g2', 60, 56, 40, 38, '#2f6fdb', '#f4f4f4')}
    ${gift('g3', 102, 66, 26, 28, '#f2b705', '#c8102e')}${gift('g4', 22, 14, 30, 30, '#1f8a45', '#f4f4f4')}
  </svg>`;
  return `${tree}<div class="xmas-words"><b>Merry Christmas</b><span>from My Sports</span></div>${gifts}`;
}
applyHoliday();
