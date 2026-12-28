/** site/site.js — ภาพเคลื่อนไหวตัวอย่างในหน้าแรก: เล่นครบหนึ่งรอบแล้วหยุด หรือหยุดทันทีเมื่อผู้ใช้เลือกเอง */
(function () {
  'use strict';
  const buttons = [...document.querySelectorAll('[data-scene]')];
  const scenes = [...document.querySelectorAll('.scene')];
  const name = document.getElementById('sceneName');
  const HOLD_MS = 5600;
  let timer = null;

  function show(i) {
    buttons.forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
    scenes.forEach((s, k) => s.classList.toggle('on', k === i));
    name.textContent = buttons[i].querySelector('b').textContent;
  }
  function auto(i) {
    timer = setTimeout(() => {
      const next = (i + 1) % scenes.length;
      show(next);
      if (next !== 0) auto(next);
    }, HOLD_MS);
  }
  buttons.forEach((b, i) => b.addEventListener('click', () => { clearTimeout(timer); show(i); }));
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) auto(0);
})();
