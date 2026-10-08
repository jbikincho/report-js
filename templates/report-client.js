(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  function setOpen(li, open) {
    var row = $('.test-row', li);
    var detail = $('.test-detail', li);
    if (!detail) return;
    li.classList.toggle('open', open);
    detail.hidden = !open;
    row.setAttribute('aria-expanded', String(open));
  }

  // expand / collapse a single test
  $$('button.test-row').forEach(function (row) {
    row.addEventListener('click', function () {
      var li = row.closest('.test');
      setOpen(li, !li.classList.contains('open'));
    });
  });

  // expand all / collapse all (only the tests currently visible)
  var toggleAll = $('#toggle-all');
  toggleAll.addEventListener('click', function () {
    var expand = toggleAll.textContent === 'Expand all';
    $$('.test').forEach(function (li) { if (!li.hidden) setOpen(li, expand); });
    toggleAll.textContent = expand ? 'Collapse all' : 'Expand all';
  });

  // filtering by status + text search
  var filter = 'all';
  var query = '';
  function apply() {
    var shown = 0;
    $$('.test').forEach(function (li) {
      var ok = (filter === 'all' || li.dataset.status === filter) &&
        (!query || li.dataset.search.indexOf(query) !== -1);
      li.hidden = !ok;
      if (ok) shown++;
    });
    $$('.cls').forEach(function (sec) {
      sec.hidden = $$('.test', sec).every(function (li) { return li.hidden; });
    });
    $$('.cell').forEach(function (c) {
      var target = document.getElementById(c.dataset.target);
      c.style.opacity = target && target.hidden ? '0.18' : '';
    });
    $('.empty').hidden = shown !== 0;
  }
  $$('.filter').forEach(function (btn) {
    btn.addEventListener('click', function () {
      filter = btn.dataset.filter;
      $$('.filter').forEach(function (b) { b.setAttribute('aria-pressed', String(b === btn)); });
      apply();
    });
  });
  var q = $('#q');
  q.addEventListener('input', function () { query = q.value.trim().toLowerCase(); apply(); });

  // run strip: jump to a test and open it
  $$('.cell').forEach(function (cell) {
    cell.addEventListener('click', function (e) {
      var li = document.getElementById(cell.dataset.target);
      if (!li) return;
      e.preventDefault();
      if (li.hidden) { filter = 'all'; query = ''; q.value = ''; $$('.filter').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.filter === 'all')); }); apply(); }
      setOpen(li, true);
      var smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      li.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
      var row = $('.test-row', li);
      if (row) row.focus({ preventScroll: true });
      history.replaceState(null, '', '#' + li.id);
    });
  });

  // long stack traces
  $$('.unclamp').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var pre = btn.previousElementSibling;
      pre.classList.remove('clamped');
      btn.remove();
    });
  });

  // screenshot lightbox
  var dlg = $('#lightbox');
  $$('.shot').forEach(function (shot) {
    shot.addEventListener('click', function () {
      var img = $('img', dlg);
      img.src = $('img', shot).src;
      img.alt = $('img', shot).alt;
      $('.lb-caption', dlg).textContent = shot.dataset.caption;
      if (dlg.showModal) dlg.showModal(); else window.open(img.src);
    });
  });
  dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });

  // open a test linked by #hash
  if (location.hash) {
    var li = document.getElementById(location.hash.slice(1));
    if (li && li.classList.contains('test')) setOpen(li, true);
  }
})();
