/*
  Referenties: accordeon uitklappen bij een referentie-link, en de inline
  bron-tooltips (.ref-wrapper/.ref-tooltip) binnen beeld en sluitbaar houden.
*/
(function () {
  function openDetailsFor(hash) {
    if (!hash || hash.charAt(0) !== '#') return;
    var id = hash.slice(1);
    // location.hash is percent-gecodeerd; een los procentteken is een URIError.
    try { id = decodeURIComponent(id); } catch (e) {}
    var el = document.getElementById(id);
    if (!el) return;
    var d = el.closest('details');
    if (d && !d.open) {
      d.open = true;
      requestAnimationFrame(function () {
        el.scrollIntoView({ block: 'center' });
      });
    }
  }
  window.addEventListener('hashchange', function () {
    openDetailsFor(window.location.hash);
  });
  if (window.location.hash) {
    openDetailsFor(window.location.hash);
  }

  /* Open tooltip binnen de viewport schuiven via --ref-offset-x. De tooltip
     staat links uitgelijnd op de term; rechts in de regel steekt hij anders
     buiten beeld en geeft hij horizontale scroll (1.4.10). Meten zonder
     transform: offsetWidth plus het eerste regelfragment van de wrapper. */
  var MARGIN = 16;
  function placeTooltip(wrapper) {
    var tip = wrapper.querySelector('.ref-tooltip');
    var rects = wrapper.getClientRects();
    if (!tip || !rects.length || !tip.offsetWidth) return;
    var vw = document.documentElement.clientWidth;
    var left = rects[0].left;
    // Alleen naar links schuiven, en nooit voorbij de linkermarge.
    var shift = Math.min(0, vw - MARGIN - (left + tip.offsetWidth));
    shift = Math.max(shift, Math.min(0, MARGIN - left));
    tip.style.setProperty('--ref-offset-x', Math.round(shift) + 'px');
  }

  /* Een term over meer regels: de tooltip staat onder de laatste regel. Recht
     omlaag vanaf een eerdere regel komt de muis naast het laatste stuk van de
     term of tussen twee regels, buiten de wrapper, en dan sloot de tooltip
     (1.4.13). Zolang de muis op de regels van de term blijft, of op de tooltip
     en de ruimte erboven, houdt is-held hem open; daarbuiten gaat de class
     eraf, en ook zodra een andere term opengaat. Er ligt niets over de tekst,
     dus wat naast de term staat, blijft aan te klikken. Een term op één regel
     (ook de knop van het theme) houdt de ::before-brug en wordt niet
     vastgehouden. Alleen voor een muis, niet bij aanraken. */
  var held = null;
  function inHoldArea(wrapper, e) {
    var tip = wrapper.querySelector('.ref-tooltip');
    var rects = wrapper.getClientRects();
    if (!tip || rects.length < 2) return false;
    var x = e.clientX;
    var y = e.clientY;
    var first = rects[0];
    var last = rects[rects.length - 1];
    var left = first.left;
    var right = first.right;
    for (var i = 1; i < rects.length; i++) {
      left = Math.min(left, rects[i].left);
      right = Math.max(right, rects[i].right);
    }
    // De regels van de term, van de bovenkant van de eerste tot de onderkant van de laatste.
    if (x >= left && x <= right && y >= first.top && y <= last.bottom) return true;
    // De tooltip, doorgetrokken tot de onderkant van de laatste regel.
    var t = tip.getBoundingClientRect();
    return x >= t.left && x <= t.right && y >= last.bottom && y <= t.bottom;
  }
  function release() {
    if (!held) return;
    held.classList.remove('is-held');
    held = null;
    document.removeEventListener('pointermove', onHoldMove);
  }
  function onHoldMove(e) {
    if (held && !held.matches(':hover') && !inHoldArea(held, e)) release();
  }
  // Alleen voor een muis: een tik op een touchscreen geeft geen pointermove
  // meer, en een tooltip die dan vastgehouden bleef, ging niet meer dicht.
  document.addEventListener('pointerout', function (e) {
    if (e.pointerType !== 'mouse') return;
    var wrapper = e.target.closest && e.target.closest('.ref-wrapper');
    if (!wrapper || (e.relatedTarget && wrapper.contains(e.relatedTarget))) return;
    if (held && held !== wrapper) release();
    // Zonder relatedTarget ging de muis het venster uit.
    if (!e.relatedTarget || wrapper.classList.contains('is-dismissed')) return release();
    // Eerst vasthouden, dan pas iets meten. Meten zonder is-held rekent de
    // tooltip als display: none; dan speelt het infaden opnieuw en knippert
    // hij, en meet hij nul.
    held = wrapper;
    wrapper.classList.add('is-held');
    document.addEventListener('pointermove', onHoldMove);
    if (!inHoldArea(wrapper, e)) release();
  });
  // Scrollen verschuift de pagina onder de muis, zonder pointermove. In de
  // capture-fase, zodat ook een scrollende tabel of codeblok meetelt.
  document.addEventListener('scroll', function () {
    if (held && !held.matches(':hover')) release();
  }, { capture: true, passive: true });

  function onShow(e) {
    var wrapper = e.target.closest && e.target.closest('.ref-wrapper');
    if (!wrapper) return;
    // Eén tooltip tegelijk: een andere term laat de vastgehouden los.
    if (held && held !== wrapper) release();
    placeTooltip(wrapper);
  }
  document.addEventListener('mouseover', onShow);
  document.addEventListener('focusin', onShow);
  // Een ander venster (ook zoomen of draaien) verplaatst de term onder een
  // open tooltip; de oude verschuiving gaf dan alsnog horizontale scroll.
  window.addEventListener('resize', function () {
    var open = document.querySelectorAll('.ref-wrapper:hover, .ref-wrapper:focus-within, .ref-wrapper.is-held');
    for (var i = 0; i < open.length; i++) placeTooltip(open[i]);
  });

  /* Escape sluit de open tooltip zonder focus of muis te verplaatsen (1.4.13).
     Capture-fase: deze Escape komt voor die van base.js, die eerder in de
     bundel zit; preventDefault houdt de andere Escape-handlers af. */
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (document.querySelector('dialog[open]')) return;
    var open = document.querySelectorAll('.ref-wrapper:hover, .ref-wrapper:focus-within, .ref-wrapper.is-held');
    var closed = false;
    for (var i = 0; i < open.length; i++) {
      if (open[i].classList.contains('is-dismissed')) continue;
      // Escape laat een vastgehouden tooltip altijd los: anders kwam hij terug
      // zodra is-dismissed eraf ging (Tab verder). Alleen vastgehouden, met muis
      // en focus erbuiten: dan is loslaten sluiten, en blijft is-dismissed weg,
      // want die bleef staan tot de muis de term opnieuw verliet.
      if (open[i] === held) {
        var heldOnly = !open[i].matches(':hover, :focus-within');
        release();
        if (heldOnly) {
          closed = true;
          continue;
        }
      }
      // Focus op een link in de tooltip verdwijnt anders met de tooltip, en
      // ligt dan nergens meer (2.4.7). Daarom eerst naar de term.
      var tip = open[i].querySelector('.ref-tooltip');
      var term = open[i].querySelector('.ref-term');
      if (tip && term && tip.contains(document.activeElement)) term.focus();
      open[i].classList.add('is-dismissed');
      closed = true;
    }
    if (closed) e.preventDefault();
  }, true);

  /* Pas weer tonen na een nieuwe hover of focus: de class gaat eraf zodra
     zowel de muis als de focus buiten de wrapper is. */
  function onLeave(e) {
    var wrapper = e.target.closest && e.target.closest('.ref-wrapper.is-dismissed');
    if (!wrapper || (e.relatedTarget && wrapper.contains(e.relatedTarget))) return;
    var stillHovered = e.type === 'focusout' && wrapper.matches(':hover');
    var stillFocused = e.type === 'mouseout' && wrapper.contains(document.activeElement);
    if (!stillHovered && !stillFocused) wrapper.classList.remove('is-dismissed');
  }
  document.addEventListener('mouseout', onLeave);
  document.addEventListener('focusout', onLeave);
})();
