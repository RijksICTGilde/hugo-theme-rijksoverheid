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
    bridgeLines(tip, rects, left + shift);
  }

  /* Een term over meer regels: de tooltip staat onder de laatste regel, maar
     recht omlaag vanaf de eerste regel komt de muis naast het laatste stuk van
     de term, buiten de wrapper, en dan sluit de tooltip (1.4.13). ::after
     overbrugt die strook: van de onderkant van de eerste regel tot de tooltip,
     rechts van het laatste stuk van de term. Over de term zelf ligt hij niet,
     dus een klik op de term blijft op de term. Coördinaten ten opzichte van de
     tooltip zonder transform; de rand van de tooltip telt mee. */
  function bridgeLines(tip, rects, tipLeft) {
    var props = ['--ref-brug-top', '--ref-brug-left', '--ref-brug-width', '--ref-brug-height'];
    var first = rects[0];
    var last = rects[rects.length - 1];
    var rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    var tipTop = last.bottom + 0.25 * rem;
    var right = Math.max(tipLeft + tip.offsetWidth, first.right);
    var border = tip.clientLeft || 0;
    if (rects.length < 2 || last.right >= right) {
      for (var i = 0; i < props.length; i++) tip.style.removeProperty(props[i]);
      return;
    }
    tip.style.setProperty(props[0], Math.round(first.bottom - tipTop - border) + 'px');
    tip.style.setProperty(props[1], Math.round(last.right - tipLeft - border) + 'px');
    tip.style.setProperty(props[2], Math.round(right - last.right) + 'px');
    tip.style.setProperty(props[3], Math.round(tipTop - first.bottom) + 'px');
  }
  function onShow(e) {
    var wrapper = e.target.closest && e.target.closest('.ref-wrapper');
    if (wrapper) placeTooltip(wrapper);
  }
  document.addEventListener('mouseover', onShow);
  document.addEventListener('focusin', onShow);
  // Een ander venster (ook zoomen of draaien) verplaatst de term onder een
  // open tooltip; de oude verschuiving gaf dan alsnog horizontale scroll.
  window.addEventListener('resize', function () {
    var open = document.querySelectorAll('.ref-wrapper:hover, .ref-wrapper:focus-within');
    for (var i = 0; i < open.length; i++) placeTooltip(open[i]);
  });

  /* Escape sluit de open tooltip zonder focus of muis te verplaatsen (1.4.13).
     Capture-fase: deze Escape komt voor die van base.js, die eerder in de
     bundel zit; preventDefault houdt de andere Escape-handlers af. */
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (document.querySelector('dialog[open]')) return;
    var open = document.querySelectorAll('.ref-wrapper:hover, .ref-wrapper:focus-within');
    var closed = false;
    for (var i = 0; i < open.length; i++) {
      if (open[i].classList.contains('is-dismissed')) continue;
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
