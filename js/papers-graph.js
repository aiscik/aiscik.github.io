/* Papers page: an interactive map of the accepted papers.

   Data comes from window.AISCIK_PAPERS (/papers/data.js), which
   reviewing/fetch_accepted_papers.py generates from OpenReview. Each edge in
   that file joins two papers by their keywords and carries
     w     its strength,
     kw    keywords the two papers share (exact matches), if any,
     pk    pairs of related keywords that share a distinctive word, if any,
     text  distinctive words shared by title and abstract: the fallback that
           joins a paper no keyword links to anything.

   Drawn with D3's force layout in SVG, with curved links. */
(function () {
  'use strict';

  var D = window.AISCIK_PAPERS;
  var stage = document.getElementById('pg-stage');
  if (!stage) return;
  if (!D || !D.papers || !D.papers.length || !window.d3) {
    stage.classList.add('pg-failed');
    stage.innerHTML = '<p class="pg-error">The paper map could not be loaded. The accepted papers are listed on ' +
      '<a href="https://openreview.net/group?id=NeurIPS.cc/2026/Workshop/AISciK">OpenReview</a>.</p>';
    return;
  }

  /* ------------------------------------------------------------ setup */

  var rootStyle = getComputedStyle(document.documentElement);
  var cssVar = function (name) { return rootStyle.getPropertyValue(name).trim(); };
  var TRACK_COLOR = {
    research: cssVar('--rubric'),
    datasets: cssVar('--indigo'),
    perspectives: cssVar('--pop-orange')
  };
  var TRACK_LABEL = {};
  D.tracks.forEach(function (t) { TRACK_LABEL[t.key] = t.label; });
  var LABEL_ZOOM = 1.8;       // above this zoom every short label shows, faded or not
  var RELATED_SHOWN = 8;      // related papers listed before "Show all"
  var SHORT_LABEL = 30;       // characters of title drawn beside each dot
  var CARD_LINE = 38;         // characters per line in the hover card
  var CARD_LINES = 3;
  var LABEL_SIZE = 11;        // short-label font size, screen px
  var LABEL_H = 14;           // short-label box height, screen px
  var LABEL_GAP = 5;          // dot to label, screen px
  var LABEL_PAD = 3;          // clear space kept around each label, screen px
  var forumUrl = function (id) { return 'https://openreview.net/forum?id=' + encodeURIComponent(id); };
  var kwLabel = function (k) { return (D.keywordLabels && D.keywordLabels[k]) || k; };
  var wide = function () { return window.matchMedia('(min-width: 48rem)').matches; };

  var papers = D.papers.map(function (p, i) { return Object.assign({ i: i, r: 6 }, p); });
  var byId = new Map(papers.map(function (p) { return [p.id, p]; }));
  var edges = D.edges.map(function (e) {
    return {
      a: e.s, b: e.t, w: e.w || 0,
      kw: e.kw || [], pk: e.pk || [], text: e.text || null,
      kind: e.kw ? 'exact' : e.pk ? 'partial' : 'text'
    };
  });
  var maxW = d3.max(edges, function (e) { return e.w; }) || 1;

  // Every paper's links, strongest first.
  var byNode = new Map();
  edges.forEach(function (e) {
    [e.a, e.b].forEach(function (n) {
      if (!byNode.has(n)) byNode.set(n, []);
      byNode.get(n).push(e);
    });
  });
  byNode.forEach(function (list) { list.sort(function (x, y) { return y.w - x.w; }); });
  var other = function (e, p) { return papers[e.a === p.i ? e.b : e.a]; };

  // How many papers carry each keyword (for the chip counts).
  var kwCount = new Map();
  papers.forEach(function (p) {
    p.keywords.forEach(function (k) { kwCount.set(k, (kwCount.get(k) || 0) + 1); });
  });

  var state = {
    topK: 3,
    tracksHi: new Set(),    // tracks picked out in the legend
    selected: null,
    hover: null,
    tag: null,              // a keyword picked from the panel
    query: '',
    zoomK: 1,
    showAllRelated: false
  };

  /* small DOM helper: h('p', {class: 'x', text: 'y', onclick: fn}, child, ...) */
  function h(tag, attrs) {
    var el = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    });
    for (var c = 2; c < arguments.length; c++) {
      [].concat(arguments[c]).forEach(function (kid) { if (kid != null) el.append(kid); });
    }
    return el;
  }
  var dot = function (track) { return h('span', { class: 'pg-dot pg-track-' + track, 'aria-hidden': 'true' }); };

  function cutAt(t, n) {
    if (t.length <= n) return t;
    var cut = t.slice(0, n);
    var sp = cut.lastIndexOf(' ');
    return cut.slice(0, sp > n * 0.55 ? sp : n).replace(/[\s,:;–—-]+$/, '') + '…';
  }
  var shortTitle = function (t) { return cutAt(t, SHORT_LABEL); };

  // Wrap a title into a few short lines for the hover card.
  function wrapTitle(t) {
    var lines = [], line = '';
    t.split(/\s+/).forEach(function (w) {
      if ((line + ' ' + w).trim().length > CARD_LINE && line) { lines.push(line); line = w; }
      else line = (line + ' ' + w).trim();
    });
    if (line) lines.push(line);
    if (lines.length > CARD_LINES) {
      lines = lines.slice(0, CARD_LINES);
      lines[CARD_LINES - 1] = cutAt(lines[CARD_LINES - 1] + ' …', CARD_LINE);
    }
    return lines;
  }

  /* --------------------------------------------- which links are shown */

  var V = null;   // current view: the links drawn when nothing is picked out

  function computeView() {
    var shown = edges;
    if (state.topK > 0) {
      var keep = new Set();
      byNode.forEach(function (list) { list.slice(0, state.topK).forEach(function (e) { keep.add(e); }); });
      shown = edges.filter(function (e) { return keep.has(e); });
    }
    return { shown: shown, shownSet: new Set(shown) };
  }

  /* -------------------------------------------------------------- SVG */

  var svgEl = document.getElementById('pg-svg');
  var svg = d3.select(svgEl);
  var root = svg.append('g');
  var gLinks = root.append('g').attr('class', 'pg-links');
  var gNodes = root.append('g').attr('class', 'pg-nodes');
  var gLabels = root.append('g').attr('class', 'pg-labels');
  var gCards = root.append('g').attr('class', 'pg-cards');
  var linkSel = gLinks.selectAll('path');
  var nodeSel = gNodes.selectAll('circle');
  var labelSel = gLabels.selectAll('text');
  var links = [];

  // Fit the layout to the map's box: SPREAD scales the spacing with the room
  // each paper gets, so a big screen spreads the papers out at the same dot
  // size, and ASPECT pulls harder vertically on a wide map so the layout takes
  // the box's shape instead of sitting in a round clump.
  var boxW = svgEl.clientWidth, boxH = Math.max(svgEl.clientHeight, 1);
  var clamp = function (v, lo, hi) { return Math.min(Math.max(v, lo), hi); };
  var SPREAD = clamp(Math.sqrt(boxW * boxH / papers.length) / 120, 1, 2.5);
  var ASPECT = clamp(boxW / boxH, 1, 2.5);

  var sim = d3.forceSimulation()
    .force('charge', d3.forceManyBody().strength(-240 * SPREAD).distanceMax(500 * SPREAD))
    .force('link', d3.forceLink().id(function (d) { return d.i; }))
    .force('x', d3.forceX(0).strength(0.04))
    .force('y', d3.forceY(0).strength(0.04 * ASPECT))
    .force('collide', d3.forceCollide().radius(function (d) { return d.r + 24; }))
    .stop()
    .on('tick', positions);

  var zoom = d3.zoom()
    .scaleExtent([0.25, 6])
    // Plain scrolling scrolls the page; pinch or ⌘/Ctrl-scroll zooms the map.
    .filter(function (ev) {
      return ev.type === 'wheel' ? (ev.ctrlKey || ev.metaKey) : (!ev.ctrlKey && !ev.button);
    })
    .on('zoom', function (ev) {
      root.attr('transform', ev.transform);
      state.zoomK = ev.transform.k;
      styleLabels();
      drawCards();
    });
  svg.call(zoom).on('dblclick.zoom', null);
  svg.on('click', function (ev) { if (ev.target === svgEl) clearSelection(); });

  // The layout only wakes once the pointer actually moves: waking it on
  // mousedown would drift the node out from under the cursor and swallow the click.
  var dragging = false;
  var drag = d3.drag()
    .clickDistance(4)
    .on('start', function () { dragging = false; })
    .on('drag', function (ev, d) {
      if (!dragging) { dragging = true; sim.alphaTarget(0.25).restart(); }
      d.fx = ev.x; d.fy = ev.y;
    })
    .on('end', function (ev, d) {
      if (dragging) sim.alphaTarget(0);
      dragging = false;
      d.fx = null; d.fy = null;
    });

  function update(initial) {
    V = computeView();
    papers.forEach(function (p) {
      var n = (byNode.get(p.i) || []).length;
      p.r0 = 5.5 + 1.6 * Math.sqrt(n);   // on-screen radius at the opening zoom
      p.r = p.r0 / kLay;
    });
    links = V.shown.map(function (e) { return { source: e.a, target: e.b, e: e }; });

    sim.nodes(papers);
    sim.force('link').links(links)
      .distance(function (l) { return SPREAD * (75 + 90 * (1 - l.e.w / maxW)); })
      .strength(function (l) { return 0.1 + 0.5 * l.e.w / maxW; });
    sim.force('collide').radius(function (d) { return d.r + 24; });

    // Every link is in the DOM; which ones show is decided in highlight().
    linkSel = gLinks.selectAll('path')
      .data(edges, function (e) { return e.a + '-' + e.b; })
      .join('path')
      .attr('class', function (e) { return 'pg-link is-' + e.kind; })
      .attr('stroke-width', function (e) { return 0.8 + 2.4 * e.w / maxW; });

    nodeSel = gNodes.selectAll('circle')
      .data(papers, function (d) { return d.id; })
      .join(function (enter) {
        return enter.append('circle')
          .attr('class', 'pg-node')
          .attr('tabindex', 0)
          .attr('role', 'button')
          .attr('fill', function (d) { return TRACK_COLOR[d.track] || cssVar('--ink'); })
          .attr('aria-label', function (d) { return d.title + ' (' + (TRACK_LABEL[d.track] || '') + ')'; })
          .on('click', function (ev, d) { ev.stopPropagation(); select(d); })
          .on('keydown', function (ev, d) {
            if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); select(d, { focusPanel: true }); }
          })
          .on('mouseenter focus', function (ev, d) { state.hover = d; highlight(); })
          .on('mouseleave blur', function () { state.hover = null; highlight(); })
          .call(drag);
      })
      .attr('r', function (d) { return d.r; });

    labelSel = gLabels.selectAll('text')
      .data(papers, function (d) { return d.id; })
      .join('text')
      .attr('class', 'pg-label')
      .text(function (d) { return shortTitle(d.title); });

    if (initial) {
      settle();
      nodeSel.attr('r', function (d) { return d.r; });
      positions();
      fit(false);
    } else {
      sim.alpha(0.6).restart();
    }
    renderFilters();
    highlight();
    if (state.selected) renderPanel();
  }

  // A gentle arc between two papers, bowing to the same side for each pair.
  function arc(e) {
    var s = papers[e.a], t = papers[e.b];
    var dx = t.x - s.x, dy = t.y - s.y;
    var len = Math.sqrt(dx * dx + dy * dy) || 1;
    var mx = (s.x + t.x) / 2 - dy / len * len * 0.16;
    var my = (s.y + t.y) / 2 + dx / len * len * 0.16;
    return 'M' + s.x + ',' + s.y + 'Q' + mx + ',' + my + ' ' + t.x + ',' + t.y;
  }

  function positions() {
    linkSel.attr('d', arc);
    nodeSel.attr('cx', function (d) { return d.x; }).attr('cy', function (d) { return d.y; });
    labelSel.attr('x', function (d) { return d.x; }).attr('y', function (d) { return d.y; });
    styleLabels();
    drawCards();
  }

  /* ----------------------------------------------------- highlighting */

  function neighbours(p) {
    return new Set((byNode.get(p.i) || []).map(function (e) { return other(e, p); }));
  }

  function searchMatches() {
    if (!state.query) return null;
    var q = state.query;
    return new Set(papers.filter(function (p) {
      return p.title.toLowerCase().indexOf(q) >= 0 ||
        p.authors.join(' ').toLowerCase().indexOf(q) >= 0 ||
        p.keywords.some(function (k) { return kwLabel(k).toLowerCase().indexOf(q) >= 0; });
    }));
  }

  var focus = null;    // the set of papers kept bright, or null for none
  var anchor = null;   // the paper whose links alone are drawn

  // What stays bright, in order of precedence: a keyword picked from the
  // panel, the selected or hovered paper and its neighbours, the tracks
  // picked out in the legend, search matches.
  function highlight() {
    var sel = state.selected;
    anchor = state.tag ? null : (sel || state.hover);
    if (state.tag) {
      focus = new Set(papers.filter(function (p) { return p.keywords.indexOf(state.tag) >= 0; }));
    } else if (anchor) {
      focus = neighbours(anchor); focus.add(anchor);
    } else if (state.tracksHi.size) {
      focus = new Set(papers.filter(function (p) { return state.tracksHi.has(p.track); }));
    } else if (state.query) {
      focus = searchMatches();
    } else {
      focus = null;
    }

    nodeSel
      .classed('is-faded', function (d) { return !!focus && !focus.has(d); })
      .classed('is-selected', function (d) { return d === sel; })
      .classed('is-hover', function (d) { return d === state.hover && d !== sel; })
      .classed('is-match', function (d) {
        return !anchor && !!focus && focus.has(d) && d !== sel;
      });

    // With a paper picked out, only its own links are drawn, all of them.
    // With a set of papers picked out, only the links among them. Otherwise
    // the strongest links of every paper, faintly.
    linkSel
      .classed('is-on', !!anchor)
      .classed('is-hidden', function (e) {
        if (anchor) return e.a !== anchor.i && e.b !== anchor.i;
        if (!V.shownSet.has(e)) return true;
        if (focus) return !(focus.has(papers[e.a]) && focus.has(papers[e.b]));
        return false;
      });
    styleLabels();
    drawCards();
    renderHint();
  }

  /* ------------------------------------------------- label placement */

  // Short labels never overlap each other or a dot. They're placed in screen
  // space, most important first (papers in focus, then the best connected):
  // each tries the side of its dot the layout gave it, then the other side,
  // and stays hidden if neither is clear. The hovered and selected papers
  // get a white card instead (drawCards).

  var degree = function (d) { return (byNode.get(d.i) || []).length; };

  // Label widths in screen px, measured once the site font has loaded.
  function measureLabels() {
    var ctx = document.createElement('canvas').getContext('2d');
    ctx.font = LABEL_SIZE + 'px ' + (cssVar('--font-body') || 'sans-serif');
    papers.forEach(function (p) { p.lw = Math.ceil(ctx.measureText(shortTitle(p.title)).width) + 2; });
  }

  // [x0, y0, x1, y1] of a label beside, above or below a dot at (x, y) with
  // radius r.
  var SIDES = ['right', 'left', 'below', 'above'];
  function labelRect(x, y, r, w, side, unit) {
    var g = r + LABEL_GAP * unit, h = LABEL_H * unit;
    if (side === 'left') return [x - g - w, y - h / 2, x - g, y + h / 2];
    if (side === 'above') return [x - w / 2, y - r - LABEL_GAP * unit / 2 - h, x + w / 2, y - r - LABEL_GAP * unit / 2];
    if (side === 'below') return [x - w / 2, y + r + LABEL_GAP * unit / 2, x + w / 2, y + r + LABEL_GAP * unit / 2 + h];
    return [x + g, y - h / 2, x + g + w, y + h / 2];
  }
  var rectsMeet = function (a, b, pad) {
    return a[0] < b[2] + pad && b[0] < a[2] + pad && a[1] < b[3] + pad && b[1] < a[3] + pad;
  };
  var rectMeetsCircle = function (a, cx, cy, r, pad) {
    var nx = Math.max(a[0], Math.min(cx, a[2])), ny = Math.max(a[1], Math.min(cy, a[3]));
    var dx = cx - nx, dy = cy - ny;
    return dx * dx + dy * dy < (r + pad) * (r + pad);
  };

  // Decide which labels show and on which side, for a given view transform.
  function placeLabels(t) {
    var k = t.k;
    var all = k >= LABEL_ZOOM;
    var dots = papers.map(function (d) { return [t.applyX(d.x), t.applyY(d.y), d.r * k]; });
    var order = papers.filter(function (d) {
      if (d === state.selected || d === state.hover) return false;
      return all || !focus || focus.has(d);
    }).sort(function (a, b) {
      var fa = focus && focus.has(a) ? 0 : 1, fb = focus && focus.has(b) ? 0 : 1;
      return fa - fb || degree(b) - degree(a) || a.i - b.i;
    });
    var placed = [];
    // labels stay in the open part of the map, clear of the floating panels
    // and of the filter card when it is folded into the corner
    var area = freeArea(), card = foldedCard();
    papers.forEach(function (d) { d.labelOn = false; });
    order.forEach(function (d) {
      var c = dots[d.i];
      var sides = d.side ? [d.side].concat(SIDES.filter(function (s) { return s !== d.side; })) : SIDES;
      for (var s = 0; s < sides.length; s++) {
        var rect = labelRect(c[0], c[1], c[2], d.lw, sides[s], 1);
        var clear = rect[0] >= area.left - 16 && rect[1] >= 0 && rect[2] <= area.right + 16 && rect[3] <= svgEl.clientHeight &&
          !(card && rectsMeet(rect, card, LABEL_PAD)) &&
          placed.every(function (p) { return !rectsMeet(rect, p, LABEL_PAD); }) &&
          dots.every(function (o, j) { return j === d.i || !rectMeetsCircle(rect, o[0], o[1], o[2], LABEL_PAD); });
        if (clear) { d.labelOn = true; d.labelSide = sides[s]; placed.push(rect); return; }
      }
    });
  }

  function styleLabels() {
    var t = d3.zoomTransform(svgEl), k = t.k;
    var all = k >= LABEL_ZOOM;
    placeLabels(t);
    labelSel
      .classed('is-hidden', function (d) { return !d.labelOn; })
      .classed('is-faded', function (d) { return all && !!focus && !focus.has(d); })
      .attr('text-anchor', function (d) {
        return d.labelSide === 'left' ? 'end' : d.labelSide === 'right' ? 'start' : 'middle';
      })
      .attr('font-size', LABEL_SIZE / k)
      .attr('dx', function (d) {
        if (d.labelSide === 'left') return -(d.r + LABEL_GAP / k);
        if (d.labelSide === 'right') return d.r + LABEL_GAP / k;
        return 0;
      })
      .attr('dy', function (d) {
        // baselines: centred beside the dot; or at the bottom / top of the
        // label box above / below it
        if (d.labelSide === 'above') return -(d.r + (LABEL_GAP / 2 + 3.5) / k);
        if (d.labelSide === 'below') return d.r + (LABEL_GAP / 2 + LABEL_H - 3.5) / k;
        return 4 / k;
      })
      .attr('stroke-width', 3.5 / k);
  }

  /* --------------------------------------------- label-aware layout */

  // A force that pushes papers apart until their labels (at the zoom the
  // map will open at, kLay) clear each other and the other dots.
  var kLay = 1;
  function forceLabels() {
    var nodes = [];
    function force(alpha) {
      var u = 1 / kLay, pad = LABEL_PAD * u, push = 0.6 * alpha;
      var rects = nodes.map(function (d) { return labelRect(d.x, d.y, d.r, d.lw * u, d.side, u); });
      for (var i = 0; i < nodes.length; i++) {
        var a = nodes[i], ra = rects[i];
        for (var j = i + 1; j < nodes.length; j++) {
          var b = nodes[j], rb = rects[j];
          var ox = Math.min(ra[2], rb[2]) - Math.max(ra[0], rb[0]) + pad;
          var oy = Math.min(ra[3], rb[3]) - Math.max(ra[1], rb[1]) + pad;
          if (ox > 0 && oy > 0) {
            if (oy <= ox) {
              var sy = a.y < b.y || (a.y === b.y && i < j) ? -1 : 1;
              a.vy += sy * oy * push; b.vy -= sy * oy * push;
            } else {
              var sx = a.x < b.x ? -1 : 1;
              a.vx += sx * ox * push; b.vx -= sx * ox * push;
            }
          }
        }
        // the label against every other dot
        for (var m = 0; m < nodes.length; m++) {
          if (m === i) continue;
          var o = nodes[m];
          if (rectMeetsCircle(ra, o.x, o.y, o.r, pad)) {
            var cy = (ra[1] + ra[3]) / 2;
            var dir = o.y < cy ? -1 : 1;
            var depth = (LABEL_H * u) / 2 + o.r + pad - Math.abs(o.y - cy);
            o.vy += dir * depth * push; a.vy -= dir * depth * push * 0.5;
          }
        }
      }
    }
    force.initialize = function (_) { nodes = _; };
    return force;
  }

  // The opening layout: the plain force layout first, then a few passes that
  // fit the view, settle which side each label sits on, and make room for
  // the labels at that zoom. Phones skip the label passes (there's no room
  // to make); their labels are placed, and the crowded ones hidden, instead.
  function settle() {
    sim.force('labels', null);
    sim.alpha(1);
    for (var i = 0; i < 320; i++) sim.tick();
    if (!wide()) return;
    // While making room, links and the pull to the centre ease off so the
    // label force can open up the dense middle.
    var link = sim.force('link'), linkStrength = link.strength();
    link.strength(function (l, i, ls) { return 0.4 * linkStrength(l, i, ls); });
    sim.force('x').strength(0.02);
    sim.force('y').strength(0.02);   // labels need height, so no flattening here
    sim.force('labels', forceLabels());
    for (var pass = 0; pass < 10; pass++) {
      var tr = fitTransform();
      kLay = tr.k;
      // dots keep their on-screen size whatever zoom the map opens at
      papers.forEach(function (d) { d.r = d.r0 / kLay; });
      sim.force('collide').radius(function (d) { return d.r + 14; });
      tr = fitTransform();
      kLay = tr.k;
      placeLabels(tr);
      papers.forEach(function (d) { d.side = d.labelOn ? d.labelSide : (d.side || 'right'); });
      if (pass > 1 && papers.every(function (d) { return d.labelOn; })) break;
      sim.alpha(0.5);
      for (var t = 0; t < 300; t++) sim.tick();
    }
    link.strength(linkStrength);
    sim.force('x').strength(0.04);
    sim.force('y').strength(0.04 * ASPECT);
    kLay = fitTransform().k;
  }

  // The full title in a white box beside the hovered and selected papers.
  function drawCards() {
    var who = [];
    if (state.selected) who.push(state.selected);
    if (state.hover && state.hover !== state.selected) who.push(state.hover);
    var k = state.zoomK;
    var fs = 12 / k, lh = 15 / k, pad = 7 / k, gap = 8 / k;
    var a = freeArea();
    var t = d3.zoomTransform(svgEl);

    var cards = gCards.selectAll('g').data(who, function (d) { return d.id; });
    cards.exit().remove();
    var enter = cards.enter().append('g').attr('class', 'pg-card-label');
    enter.append('rect');
    enter.append('text');
    cards = enter.merge(cards)
      .classed('is-selected', function (d) { return d === state.selected; });

    cards.each(function (d) {
      var g = d3.select(this);
      var lines = wrapTitle(d.title);
      var text = g.select('text')
        .attr('font-size', fs)
        .attr('y', 0);
      var ts = text.selectAll('tspan').data(lines);
      ts.exit().remove();
      ts.enter().append('tspan').merge(ts)
        .attr('x', 0)
        .attr('dy', function (_, i) { return i === 0 ? 0 : lh; })
        .text(function (l) { return l; });
      var bb = text.node().getBBox();
      var w = bb.width + pad * 2, hh = bb.height + pad * 2;
      // to the right of the dot, or the left when that would run off the view
      var right = t.applyX(d.x) + (d.r + gap) * k + w * k < a.right;
      var x0 = right ? d.x + d.r + gap : d.x - d.r - gap - w;
      var y0 = d.y - hh / 2;
      g.attr('transform', 'translate(' + x0 + ',' + y0 + ')');
      g.select('rect')
        .attr('width', w).attr('height', hh)
        .attr('rx', 4 / k)
        .attr('stroke-width', 1 / k);
      text.attr('transform', 'translate(' + pad + ',' + (pad - bb.y) + ')');
    });
  }

  /* ------------------------------------------------------- view moves */

  function freeArea() {
    var W = svgEl.clientWidth, H = svgEl.clientHeight;
    var left = 0, right = W;
    if (wide()) {
      var f = document.getElementById('pg-filters');
      if (!f.classList.contains('is-collapsed')) left = f.offsetLeft + f.offsetWidth;
      var panel = document.getElementById('pg-panel');
      if (!panel.hidden) right = W - (panel.offsetWidth + 12);
    }
    return { left: left + 16, right: right - 16, top: 16, bottom: H - 56 };
  }

  // The filter card folded into the map's top-left corner, as [x0, y0, x1,
  // y1] in the map's screen space, or null when it's open (on wide screens
  // freeArea() already leaves out the open panel's column).
  function foldedCard() {
    var f = document.getElementById('pg-filters');
    if (!f.classList.contains('is-collapsed')) return null;
    return [f.offsetLeft, f.offsetTop, f.offsetLeft + f.offsetWidth, f.offsetTop + f.offsetHeight];
  }

  // Whether any dot, or on wide screens any label, would sit under the card.
  function underCard(t, card) {
    var withLabels = wide();
    return papers.some(function (d) {
      var x = t.applyX(d.x), y = t.applyY(d.y), r = d.r * t.k;
      if (rectMeetsCircle(card, x, y, r, LABEL_PAD)) return true;
      return withLabels && rectsMeet(labelRect(x, y, r, d.lw || 0, d.side, 1), card, LABEL_PAD);
    });
  }

  // Screen-space bounds of the dots and their labels at zoom k (before
  // translation). Labels keep their screen size, so they're added in px.
  // On phones there's no room for every label, so only the dots are fitted.
  function boundsAt(k) {
    var b = [Infinity, Infinity, -Infinity, -Infinity];
    var withLabels = wide();
    papers.forEach(function (d) {
      var x = d.x * k, y = d.y * k, r = d.r * k;
      var lr = withLabels ? labelRect(x, y, r, d.lw || 0, d.side, 1) : [x, y, x, y];
      b[0] = Math.min(b[0], x - r, lr[0]); b[1] = Math.min(b[1], y - r, lr[1]);
      b[2] = Math.max(b[2], x + r, lr[2]); b[3] = Math.max(b[3], y + r, lr[3]);
    });
    return b;
  }

  // The largest zoom (up to 1.4) at which every dot and label fits the free
  // area, centred in it. If that would put anything under the folded filter
  // card, fit below the card or beside it, whichever leaves the map larger.
  function fitTransform() {
    var a = freeArea(), card = foldedCard();
    var tr = fitInto(a);
    if (!card || !underCard(tr, card)) return tr;
    var below = fitInto({ left: a.left, right: a.right, top: Math.max(a.top, card[3] + 8), bottom: a.bottom });
    var beside = fitInto({ left: Math.max(a.left, card[2] + 8), right: a.right, top: a.top, bottom: a.bottom });
    return below.k >= beside.k ? below : beside;
  }

  function fitInto(a) {
    var W = Math.max(a.right - a.left, 120), H = Math.max(a.bottom - a.top, 120);
    var fits = function (k) { var b = boundsAt(k); return b[2] - b[0] <= W && b[3] - b[1] <= H; };
    var k = 1.4;
    if (!fits(k)) {
      var lo = 0.05, hi = 1.4;
      for (var i = 0; i < 30; i++) { var mid = (lo + hi) / 2; if (fits(mid)) lo = mid; else hi = mid; }
      k = lo;
    }
    var b = boundsAt(k);
    return d3.zoomIdentity
      .translate(a.left + (W - (b[2] - b[0])) / 2 - b[0], a.top + (H - (b[3] - b[1])) / 2 - b[1])
      .scale(k);
  }

  function fit(animate) {
    if (!sim.nodes().length) return;
    var tr = fitTransform();
    (animate ? svg.transition().duration(450) : svg).call(zoom.transform, tr);
  }

  // When the map's box changes size (a resized window, a rotated tablet),
  // lay the papers out again just as a page load at the new size would:
  // spacing and shape from the new box, fresh starting positions, then the
  // label passes and the fit. Height changes under 8%, such as a phone's
  // toolbar sliding away, are left alone.
  function watchSize() {
    var lastW = boxW, lastH = boxH, timer = null;
    function relayout() {
      var w = svgEl.clientWidth, hh = svgEl.clientHeight;
      if (!w || !hh) return;   // hidden
      if (Math.abs(w - lastW) < 2 && Math.abs(hh - lastH) < lastH * 0.08) return;
      lastW = w; lastH = hh;
      SPREAD = clamp(Math.sqrt(w * hh / papers.length) / 120, 1, 2.5);
      ASPECT = clamp(w / hh, 1, 2.5);
      sim.stop();
      sim.force('charge').strength(-240 * SPREAD).distanceMax(500 * SPREAD);
      sim.force('y').strength(0.04 * ASPECT);
      kLay = 1;
      papers.forEach(function (d) {
        d.x = d.y = d.vx = d.vy = NaN;   // d3 lays them out afresh
        d.fx = d.fy = null;
        d.side = undefined;
        d.labelOn = false;
      });
      update(true);
    }
    var later = function () { clearTimeout(timer); timer = setTimeout(relayout, 200); };
    if (window.ResizeObserver) new ResizeObserver(later).observe(svgEl);
    else window.addEventListener('resize', later);
  }

  function centreOn(p) {
    var a = freeArea();
    var t = d3.zoomTransform(svgEl);
    var sx = t.applyX(p.x), sy = t.applyY(p.y);
    // leave room on the right for the paper's card
    if (sx > a.left + 40 && sx < a.right - 260 && sy > a.top + 40 && sy < a.bottom - 40) return;
    svg.transition().duration(450).call(zoom.translateTo, p.x, p.y, [(a.left + a.right) / 2, (a.top + a.bottom) / 2]);
  }

  document.getElementById('pg-zoom-in').addEventListener('click', function () { svg.transition().duration(250).call(zoom.scaleBy, 1.4); });
  document.getElementById('pg-zoom-out').addEventListener('click', function () { svg.transition().duration(250).call(zoom.scaleBy, 1 / 1.4); });
  document.getElementById('pg-fit').addEventListener('click', function () { fit(true); });
  function copyLink(btn) {
    var done = function () {
      btn.classList.add('is-copied');
      var old = btn.getAttribute('title');
      btn.setAttribute('title', 'Link copied');
      setTimeout(function () { btn.classList.remove('is-copied'); btn.setAttribute('title', old || ''); }, 1500);
    };
    if (navigator.clipboard) navigator.clipboard.writeText(location.href).then(done, function () {});
  }

  /* -------------------------------------------------------- selection */

  function setHash(p) {
    var base = location.pathname + location.search;
    history.replaceState(null, '', p ? base + '#paper=' + encodeURIComponent(p.id) : base);
  }

  function select(p, opts) {
    opts = opts || {};
    if (state.selected === p && !opts.force) { clearSelection(); return; }
    state.selected = p;
    state.showAllRelated = false;
    setHash(p);
    renderPanel();
    highlight();
    centreOn(p);   // only moves the view if the paper sits under a panel or off-screen
    if (opts.focusPanel) document.getElementById('pg-panel').focus();
  }

  function clearSelection() {
    if (!state.selected) return;
    var was = state.selected;
    state.selected = null;
    setHash(null);
    var panel = document.getElementById('pg-panel');
    panel.hidden = true;
    stage.classList.remove('has-panel');
    highlight();
    if (panel.contains(document.activeElement)) {
      var node = nodeSel.filter(function (d) { return d === was; }).node();
      if (node) node.focus();
    }
  }

  function setTag(k) {
    state.tag = state.tag === k ? null : k;
    highlight();
    if (state.selected) renderPanel();
  }

  /* ------------------------------------------------------ detail panel */

  function relatedOf(p) {
    return (byNode.get(p.i) || []).map(function (e) { return { p: other(e, p), e: e }; });
  }

  // Why two papers are joined, for the Related list.
  function why(e, p) {
    var parts = [];
    if (e.kw.length) parts.push('Keywords: ' + e.kw.map(kwLabel).join(', '));
    if (e.pk.length) {
      var pairs = e.pk.map(function (pr) {
        var mine = pr[0], theirs = pr[1];
        if (p && p.keywords.indexOf(pr[1]) >= 0 && p.keywords.indexOf(pr[0]) < 0) { mine = pr[1]; theirs = pr[0]; }
        return '“' + kwLabel(mine) + '” ~ “' + kwLabel(theirs) + '”';
      });
      parts.push('Related keywords: ' + pairs.join('; '));
    }
    if (e.text) parts.push('Similar title and abstract: ' + e.text.join(', '));
    return parts.join(' · ');
  }

  function renderPanel() {
    var p = state.selected;
    var panel = document.getElementById('pg-panel');
    if (!p) return;
    var related = relatedOf(p);
    var list = state.showAllRelated ? related : related.slice(0, RELATED_SHOWN);

    var abstract = h('p', { class: 'pg-abstract', text: p.abstract });
    var more = h('button', {
      type: 'button', class: 'pg-more', text: 'Show more', hidden: true,
      onclick: function () {
        var open = abstract.classList.toggle('is-open');
        this.textContent = open ? 'Show less' : 'Show more';
      }
    });

    panel.replaceChildren.apply(panel, [
      h('div', { class: 'pg-panel-head' },
        h('span', { class: 'pg-badge' }, dot(p.track), TRACK_LABEL[p.track] || ''),
        h('button', { type: 'button', class: 'pg-close', 'aria-label': 'Close paper details', onclick: clearSelection }, '×')),
      h('h3', { class: 'pg-title', text: p.title }),
      h('p', { class: 'pg-authors', text: p.authors.join(', ') }),
      h('div', { class: 'pg-actions' },
        h('a', { class: 'pg-btn pg-btn--primary', href: forumUrl(p.id), target: '_blank', rel: 'noopener', text: 'Open on OpenReview' }),
        p.poster ? h('a', { class: 'pg-btn', href: p.poster, target: '_blank', rel: 'noopener', text: 'View poster' }) : null,
        h('button', { type: 'button', class: 'pg-btn', text: 'Copy link', onclick: function () { copyLink(this); } })),
      p.tldr ? h('p', { class: 'pg-tldr' }, h('span', { class: 'pg-tldr-label', text: 'TLDR' }), ' ', p.tldr) : null,
      h('h4', { class: 'pg-sub', text: 'Abstract' }),
      abstract,
      more,
      p.keywords.length ? h('h4', { class: 'pg-sub', text: 'Keywords' }) : null,
      p.keywords.length ? h('div', { class: 'pg-chips' }, p.keywords.map(function (k) {
        var n = kwCount.get(k) || 1;
        return h('button', {
          type: 'button', class: 'pg-chip', 'aria-pressed': String(state.tag === k), disabled: n < 2,
          title: n < 2 ? 'Only this paper uses this keyword' : 'Pick out the ' + n + ' papers with this keyword',
          onclick: function () { setTag(k); }
        }, kwLabel(k), h('span', { class: 'n', text: String(n) }));
      })) : null,
      h('h4', { class: 'pg-sub' }, 'Related papers ', h('span', { class: 'pg-sub-count', text: '(' + related.length + ')' })),
      related.length
        ? h('ol', { class: 'pg-related' }, list.map(function (r) {
            return h('li', { class: 'is-' + r.e.kind }, h('button', {
              type: 'button',
              onclick: function () { select(r.p); }
            }, dot(r.p.track), h('span', { class: 't', text: r.p.title }), h('span', { class: 'why', text: why(r.e, p) })));
          }))
        : h('p', { class: 'pg-empty', text: 'No links to other papers.' }),
      related.length > RELATED_SHOWN && !state.showAllRelated
        ? h('button', { type: 'button', class: 'pg-more', text: 'Show all ' + related.length,
            onclick: function () { state.showAllRelated = true; renderPanel(); } })
        : null
    ].filter(Boolean));
    panel.hidden = false;
    stage.classList.add('has-panel');
    panel.scrollTop = 0;
    requestAnimationFrame(function () {
      if (abstract.scrollHeight > abstract.clientHeight + 2) more.hidden = false;
    });
  }

  /* ----------------------------------------------------------- filters */

  var tracksEl = document.getElementById('pg-tracks');

  // Built once; renderFilters() then only syncs their pressed states.
  function buildFilters() {
    tracksEl.replaceChildren.apply(tracksEl, D.tracks.map(function (t) {
      var n = papers.filter(function (p) { return p.track === t.key; }).length;
      return h('li', null, h('button', {
        type: 'button', 'data-track': t.key, class: 'pg-track-' + t.key,
        onclick: function () {
          if (state.tracksHi.has(t.key)) state.tracksHi.delete(t.key); else state.tracksHi.add(t.key);
          renderFilters();
          highlight();
        }
      }, dot(t.key), h('span', { text: t.label }), h('span', { class: 'count', text: String(n) })));
    }));
  }

  function renderFilters() {
    tracksEl.querySelectorAll('button').forEach(function (b) {
      b.setAttribute('aria-pressed', String(state.tracksHi.has(b.dataset.track)));
    });
    document.querySelectorAll('#pg-topk button').forEach(function (b) {
      b.setAttribute('aria-pressed', String(Number(b.dataset.k) === state.topK));
    });
    document.getElementById('pg-summary').textContent =
      papers.length + ' papers, ' + V.shown.length + ' of ' + edges.length + ' links drawn.';
  }

  document.querySelectorAll('#pg-topk button').forEach(function (b) {
    b.addEventListener('click', function () { state.topK = Number(b.dataset.k); update(); });
  });

  var filters = document.getElementById('pg-filters');
  var hideBtn = document.getElementById('pg-hide');
  function setFiltersOpen(open) {
    filters.classList.toggle('is-collapsed', !open);
    hideBtn.setAttribute('aria-expanded', String(open));
    hideBtn.textContent = open ? 'Hide' : 'Filters';
  }
  hideBtn.addEventListener('click', function () {
    setFiltersOpen(filters.classList.contains('is-collapsed'));
    // the open panel and the folded card each claim a different corner, so
    // the labels find their places again
    styleLabels();
  });

  /* ------------------------------------------------------------ search */

  var searchEl = document.getElementById('pg-search');
  var resultsEl = document.getElementById('pg-results');

  function renderResults() {
    var m = searchMatches();
    if (!m) { resultsEl.hidden = true; resultsEl.replaceChildren(); return; }
    var hits = Array.from(m).slice(0, 8);
    resultsEl.replaceChildren.apply(resultsEl, hits.length
      ? hits.map(function (p) {
          return h('li', null, h('button', {
            type: 'button', onclick: function () { pick(p); }
          }, dot(p.track), h('span', { text: p.title })));
        })
      : [h('li', { class: 'pg-noresult', text: 'No papers match.' })]);
    resultsEl.hidden = false;
  }

  function pick(p) {
    searchEl.value = '';
    state.query = '';
    renderResults();
    select(p, { force: true });
  }

  searchEl.addEventListener('input', function () {
    state.query = searchEl.value.trim().toLowerCase();
    renderResults();
    highlight();
  });
  searchEl.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') {
      var m = searchMatches();
      var first = m && Array.from(m)[0];
      if (first) { ev.preventDefault(); pick(first); }
    } else if (ev.key === 'Escape' && searchEl.value) {
      ev.stopPropagation();
      searchEl.value = '';
      state.query = '';
      renderResults();
      highlight();
    }
  });

  document.addEventListener('keydown', function (ev) {
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (ev.key === '/' && !typing) {
      ev.preventDefault();
      if (filters.classList.contains('is-collapsed')) setFiltersOpen(true);
      searchEl.focus();
    } else if (ev.key === 'Escape') {
      if (state.tag) setTag(state.tag);
      else if (state.selected) clearSelection();
      else if (state.tracksHi.size) { state.tracksHi.clear(); renderFilters(); highlight(); }
    }
  });

  /* -------------------------------------------------------------- hint */

  function renderHint() {
    var hint = document.getElementById('pg-hint');
    var clear = function (fn) { return h('button', { type: 'button', class: 'pg-link-btn', text: 'Clear', onclick: fn }); };
    if (state.tag) {
      hint.replaceChildren((focus ? focus.size : 0) + ' papers with the keyword “' + kwLabel(state.tag) + '”. ',
        clear(function () { setTag(state.tag); }));
    } else if (state.selected) {
      var r = relatedOf(state.selected).length;
      hint.textContent = shortTitle(state.selected.title) + ' and its ' + r + ' related paper' + (r === 1 ? '' : 's') + '.';
    } else if (state.tracksHi.size) {
      var names = D.tracks.filter(function (t) { return state.tracksHi.has(t.key); }).map(function (t) { return t.label; });
      hint.replaceChildren((focus ? focus.size : 0) + ' papers in ' + names.join(' and ') + '. ',
        clear(function () { state.tracksHi.clear(); renderFilters(); highlight(); }));
    } else {
      hint.textContent = wide()
        ? 'Click a paper for its abstract and connections. Pinch or ' +
          (/Mac|iP/.test(navigator.platform) ? '⌘' : 'Ctrl') + '-scroll to zoom.'
        : 'Tap a paper for its abstract and connections.';
    }
  }

  /* -------------------------------------------------------- paper list */

  // One box per track under the map, using the CFP page's track-box classes
  // (.track / .track-<key> / .topic-list in styles.css).
  function renderList() {
    var listEl = document.getElementById('pg-list');
    listEl.replaceChildren.apply(listEl, D.tracks.map(function (t) {
      var ps = papers.filter(function (p) { return p.track === t.key; })
        .sort(function (a, b) { return a.title.localeCompare(b.title); });
      if (!ps.length) return null;
      return h('div', { class: 'track track-' + t.key + ' pg-col' },
        h('h3', null, t.label + ' ', h('span', { class: 'pg-sub-count', text: '(' + ps.length + ')' })),
        h('ul', { class: 'topic-list pg-list' }, ps.map(function (p) {
          return h('li', null,
            h('a', {
              href: '#paper=' + encodeURIComponent(p.id),
              text: p.title,
              onclick: function (ev) {
                ev.preventDefault();
                document.getElementById('paper-map').scrollIntoView({ block: 'start' });
                select(p, { force: true });
              }
            }),
            h('span', { class: 'pg-list-authors' }, p.authors.join(', '),
              p.poster ? [' · ', h('a', { class: 'pg-list-poster', href: p.poster, target: '_blank', rel: 'noopener', text: 'Poster' })] : null));
        })));
    }).filter(Boolean));
  }

  /* -------------------------------------------------------------- start */

  if (D.sample) document.getElementById('pg-sample').hidden = false;
  // The filter panel starts folded unless the map is wide enough to keep
  // room for every title beside it.
  if (svgEl.clientWidth < 1150) setFiltersOpen(false);
  buildFilters();
  renderList();

  function fromHash() {
    var m = location.hash.match(/^#paper=(.+)$/);
    var p = m && byId.get(decodeURIComponent(m[1]));
    if (p) select(p, { force: true });
  }

  // Lay out once the label font has loaded, so label widths are measured in
  // the font they're drawn in (or after 1.5s, with whatever font is there).
  var fontReady = document.fonts && document.fonts.load
    ? document.fonts.load(LABEL_SIZE + 'px ' + (cssVar('--font-body') || 'sans-serif')).catch(function () {})
    : Promise.resolve();
  Promise.race([fontReady, new Promise(function (r) { setTimeout(r, 1500); })]).then(function () {
    measureLabels();
    update(true);
    fromHash();
    window.addEventListener('hashchange', fromHash);
    watchSize();
  });
})();
