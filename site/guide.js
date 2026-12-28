/** site/guide.js — หน้าคู่มือสาธารณะ: กรองตามบทบาท ค้นหา และเปิดลิงก์ #ch4-3 (เนื้อหาอยู่ใน HTML แล้ว อ่านได้แม้ไม่มี JS) */
(function () {
  'use strict';
  const $ = (s) => [...document.querySelectorAll(s)];
  const view = document.getElementById('view');
  const find = document.getElementById('find');
  const found = document.getElementById('found');
  const toc = document.querySelector('.toc');
  document.querySelector('.gtools').hidden = false;
  if (matchMedia('(max-width: 899px)').matches) toc.open = false;

  function apply() {
    const chapters = view.selectedOptions[0].dataset.ch.split(',');
    const q = find.value.trim().toLowerCase();
    let hits = 0;
    $('.chap').forEach((c) => {
      const inView = chapters.includes(c.dataset.no);
      let any = false;
      c.querySelectorAll('.sec').forEach((s) => {
        const on = inView && (!q || s.textContent.toLowerCase().includes(q));
        s.hidden = !on;
        if (on) { any = true; hits += 1; }
        document.querySelector(`.toc a[href="#${s.id}"]`).hidden = !on;
      });
      const intro = c.querySelector('.cintro');
      if (intro) intro.hidden = Boolean(q);
      c.hidden = !any;
      document.querySelector(`.toc a[href="#${c.id}"]`).hidden = !any;
    });
    found.textContent = !q ? '' : hits ? `พบใน ${hits} หัวข้อ` : `ไม่พบ "${find.value.trim()}" ลองคำที่สั้นลง หรือเลือก "ทุกบท"`;
  }

  /** ลิงก์ตรงไปหัวข้อที่ถูกกรองออกอยู่ → แสดงทุกบทแล้วเลื่อนไปหา */
  function reveal() {
    const el = /^#ch[\d-]+$/.test(location.hash) && document.getElementById(location.hash.slice(1));
    if (!el) return;
    if (el.hidden || el.closest('[hidden]')) { view.value = 'all'; find.value = ''; apply(); }
    el.scrollIntoView({ behavior: 'instant' });
  }

  view.addEventListener('change', () => {
    apply();
    history.replaceState(history.state, '', view.value === 'all' ? location.pathname : `?view=${view.value}`);
  });
  find.addEventListener('input', apply);
  addEventListener('hashchange', reveal);
  toc.addEventListener('click', (e) => { if (e.target.closest('a') && matchMedia('(max-width: 899px)').matches) toc.open = false; });

  const want = new URLSearchParams(location.search).get('view');
  if ([...view.options].some((o) => o.value === want)) view.value = want;
  apply();
  reveal();
  if (document.fonts) document.fonts.ready.then(reveal); // ฟอนต์มาแล้วความสูงเปลี่ยน
})();
