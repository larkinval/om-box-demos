/* stage.js */
/* OmKit.stage — холст 2160 × 3840, вписанный в окно любого размера, и защита киоска. */
(function () {
  "use strict";
  var K = (window.OmKit = window.OmKit || {});
  var W = 2160, H = 3840;
  var stage = {
    width: W, height: H, scale: 1, el: null,
    init: function (el) {
      stage.el = el;
      function fit() {
        stage.scale = Math.min(window.innerWidth / W, window.innerHeight / H);
        el.style.transform = "scale(" + stage.scale + ")";
      }
      fit();
      window.addEventListener("resize", fit);
      ["contextmenu", "dragstart", "selectstart", "gesturestart", "gesturechange"].forEach(function (t) {
        document.addEventListener(t, function (e) { e.preventDefault(); }, { passive: false });
      });
      // щипок и прокрутка страницы колесом с Ctrl
      window.addEventListener("wheel", function (e) { if (e.ctrlKey || e.metaKey) e.preventDefault(); }, { passive: false });
      return stage;
    },
    /* координаты окна → координаты холста */
    toCanvas: function (clientX, clientY) {
      var r = stage.el.getBoundingClientRect();
      return { x: (clientX - r.left) / stage.scale, y: (clientY - r.top) / stage.scale };
    },
  };
  K.stage = stage;
})();

;
/* flow.js */
/* OmKit.flow — время сценария, отложенные шаги и бездействие.
   flow = OmKit.flow.create({idleMs, onIdle});  flow.touch() сбрасывает бездействие;
   flow.at(sec, fn) — выполнить на секунде sec от старта;  flow.elapsed() — секунд с начала;  flow.stop(). */
(function () {
  "use strict";
  var K = (window.OmKit = window.OmKit || {});
  K.flow = {
    create: function (o) {
      var t0 = performance.now(), idle = null, timers = [], stopped = false;
      function arm() {
        clearTimeout(idle);
        if (stopped || !o.idleMs) return;
        idle = setTimeout(function () { if (!stopped) { o.onIdle && o.onIdle(); arm(); } }, o.idleMs);
      }
      var f = {
        touch: arm,
        elapsed: function () { return (performance.now() - t0) / 1000; },
        at: function (sec, fn) {
          var id = setTimeout(function () { if (!stopped) fn(); }, Math.max(0, sec * 1000 - (performance.now() - t0)));
          timers.push(id); return id;
        },
        cancel: function (id) { clearTimeout(id); },
        stopIdle: function () { clearTimeout(idle); o.idleMs = 0; },
        stop: function () { stopped = true; clearTimeout(idle); timers.forEach(clearTimeout); },
      };
      arm();
      return f;
    },
  };
})();

;
/* offer.js */
/* OmKit.offer — ступени скидки, ссылка для личного QR, склонение слов. Чистая логика. */
(function (root) {
  "use strict";
  var offer = {
    /* tiers: [{min, percent}] — берём ступень с наибольшим min, не превышающим count */
    tier: function (count, tiers) {
      var best = null;
      for (var i = 0; i < tiers.length; i++) {
        var t = tiers[i];
        if (count >= t.min && (!best || t.min > best.min)) best = t;
      }
      if (!best) best = tiers.reduce(function (a, b) { return a.min <= b.min ? a : b; });
      return best;
    },
    /* Ссылка с метками: откуда пришёл человек, что выбрал, какая скидка */
    url: function (base, o) {
      var u = new URL(base);
      u.searchParams.set("utm_source", "ombox");
      u.searchParams.set("utm_medium", "qr");
      u.searchParams.set("utm_campaign", o.demo);
      if (o.choice && o.choice.length) u.searchParams.set("c", o.choice.join(","));
      if (o.percent != null) u.searchParams.set("d", String(o.percent));
      return u.toString().replace(/%2C/g, ",");
    },
    /* forms: [один, два, пять] */
    plural: function (n, forms) {
      var a = Math.abs(n) % 100, b = a % 10;
      if (a > 10 && a < 20) return forms[2];
      if (b === 1) return forms[0];
      if (b >= 2 && b <= 4) return forms[1];
      return forms[2];
    },
  };
  root.OmKit = root.OmKit || {};
  root.OmKit.offer = offer;
  if (typeof module !== "undefined" && module.exports) module.exports = { offer: offer };
})(typeof window !== "undefined" ? window : globalThis);

;
/* qr.js */
/* OmKit.qr — генератор QR-кода без внешних библиотек.
   Байтовый режим, уровень коррекции M, версии 1–10 (до 213 байт — хватает для ссылки с метками).
   OmKit.qr.matrix(text) -> {size, get(x, y)};  OmKit.qr.render(el, text, {dark, light, quiet}) рисует SVG. */
(function (root) {
  "use strict";
  // [кодовых слов коррекции на блок, [число блоков, байт данных в блоке], ...] для уровня M
  var BLOCKS = [null,
    [10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]],
    [16, [4, 27]], [18, [4, 31]], [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]], [26, [4, 43], [1, 44]]];
  var ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

  function gfMul(x, y) {
    var z = 0;
    for (var i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; }
    return z & 0xff;
  }
  function rsDivisor(degree) {
    var res = []; for (var i = 0; i < degree - 1; i++) res.push(0); res.push(1);
    var rootv = 1;
    for (var k = 0; k < degree; k++) {
      for (var j = 0; j < res.length; j++) {
        res[j] = gfMul(res[j], rootv);
        if (j + 1 < res.length) res[j] ^= res[j + 1];
      }
      rootv = gfMul(rootv, 2);
    }
    return res;
  }
  function rsRemainder(data, divisor) {
    var res = divisor.map(function () { return 0; });
    data.forEach(function (b) {
      var factor = b ^ res.shift(); res.push(0);
      divisor.forEach(function (c, i) { res[i] ^= gfMul(c, factor); });
    });
    return res;
  }
  function utf8(text) {
    var out = [], s = unescape(encodeURIComponent(text));
    for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    return out;
  }
  function dataCapacity(ver) {
    var b = BLOCKS[ver], n = 0;
    for (var i = 1; i < b.length; i++) n += b[i][0] * b[i][1];
    return n;
  }

  function codewords(text) {
    var bytes = utf8(text), ver = 0;
    for (var v = 1; v <= 10; v++) {
      var need = 4 + (v < 10 ? 8 : 16) + bytes.length * 8;
      if (need <= dataCapacity(v) * 8) { ver = v; break; }
    }
    if (!ver) throw new Error("QR: текст длиннее 213 байт");
    var bits = [];
    function put(val, len) { for (var i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); }
    put(4, 4); put(bytes.length, ver < 10 ? 8 : 16);
    bytes.forEach(function (b) { put(b, 8); });
    var cap = dataCapacity(ver) * 8;
    put(0, Math.min(4, cap - bits.length));
    while (bits.length % 8) bits.push(0);
    for (var pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) put(pad, 8);
    var data = [];
    for (var i = 0; i < bits.length; i += 8) {
      var x = 0; for (var j = 0; j < 8; j++) x = (x << 1) | bits[i + j];
      data.push(x);
    }
    // блоки + коррекция + перемежение
    var spec = BLOCKS[ver], ecLen = spec[0], div = rsDivisor(ecLen), blocks = [], pos = 0;
    for (var g = 1; g < spec.length; g++) {
      for (var n = 0; n < spec[g][0]; n++) {
        var d = data.slice(pos, pos + spec[g][1]); pos += spec[g][1];
        blocks.push({ d: d, e: rsRemainder(d, div) });
      }
    }
    var out = [], maxD = Math.max.apply(null, blocks.map(function (b) { return b.d.length; }));
    for (var a = 0; a < maxD; a++) blocks.forEach(function (b) { if (a < b.d.length) out.push(b.d[a]); });
    for (var c = 0; c < ecLen; c++) blocks.forEach(function (b) { out.push(b.e[c]); });
    return { ver: ver, bytes: out };
  }

  function build(text) {
    var cw = codewords(text), ver = cw.ver, size = ver * 4 + 17;
    var mod = [], fn = [];
    for (var y = 0; y < size; y++) { mod.push(new Uint8Array(size)); fn.push(new Uint8Array(size)); }
    function set(x, y, dark) { mod[y][x] = dark ? 1 : 0; fn[y][x] = 1; }

    for (var i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    [[3, 3], [size - 4, 3], [3, size - 4]].forEach(function (c) {
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var dist = Math.max(Math.abs(dx), Math.abs(dy)), xx = c[0] + dx, yy = c[1] + dy;
        if (xx >= 0 && xx < size && yy >= 0 && yy < size) set(xx, yy, dist !== 2 && dist !== 4);
      }
    });
    var al = ALIGN[ver], n = al.length;
    for (var p = 0; p < n; p++) for (var q = 0; q < n; q++) {
      if ((p === 0 && q === 0) || (p === 0 && q === n - 1) || (p === n - 1 && q === 0)) continue;
      for (var ay = -2; ay <= 2; ay++) for (var ax = -2; ax <= 2; ax++)
        set(al[p] + ax, al[q] + ay, Math.max(Math.abs(ax), Math.abs(ay)) !== 1);
    }
    function drawFormat(mask) {
      var data = mask, rem = data; // уровень M = 00
      for (var k = 0; k < 10; k++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      var bits = ((data << 10) | rem) ^ 0x5412;
      function bit(i) { return ((bits >>> i) & 1) !== 0; }
      for (var a = 0; a <= 5; a++) set(8, a, bit(a));
      set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
      for (var b = 9; b < 15; b++) set(14 - b, 8, bit(b));
      for (var c = 0; c < 8; c++) set(size - 1 - c, 8, bit(c));
      for (var d = 8; d < 15; d++) set(8, size - 15 + d, bit(d));
      set(8, size - 8, true);
    }
    drawFormat(0);
    if (ver >= 7) {
      var rem = ver;
      for (var k = 0; k < 12; k++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      var vbits = (ver << 12) | rem;
      for (var t = 0; t < 18; t++) {
        var on = ((vbits >>> t) & 1) !== 0, va = size - 11 + (t % 3), vb = Math.floor(t / 3);
        set(va, vb, on); set(vb, va, on);
      }
    }
    // данные зигзагом
    var bi = 0, total = cw.bytes.length * 8;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) for (var j = 0; j < 2; j++) {
        var x = right - j, upward = ((right + 1) & 2) === 0, yy2 = upward ? size - 1 - vert : vert;
        if (!fn[yy2][x] && bi < total) { mod[yy2][x] = (cw.bytes[bi >>> 3] >>> (7 - (bi & 7))) & 1; bi++; }
      }
    }
    function maskAt(m, x, y) {
      switch (m) {
        case 0: return (x + y) % 2 === 0;
        case 1: return y % 2 === 0;
        case 2: return x % 3 === 0;
        case 3: return (x + y) % 3 === 0;
        case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
        case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
        case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
        default: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
      }
    }
    function applyMask(m) {
      for (var y = 0; y < size; y++) for (var x = 0; x < size; x++)
        if (!fn[y][x] && maskAt(m, x, y)) mod[y][x] ^= 1;
    }
    function penalty() {
      var res = 0, x, y, run, color, dark = 0;
      for (y = 0; y < size; y++) {              // ряды и столбцы одного цвета
        for (var dir = 0; dir < 2; dir++) {
          run = 0; color = -1;
          for (x = 0; x < size; x++) {
            var v = dir ? mod[x][y] : mod[y][x];
            if (v === color) { run++; if (run === 5) res += 3; else if (run > 5) res++; }
            else { color = v; run = 1; }
          }
        }
      }
      for (y = 0; y < size - 1; y++) for (x = 0; x < size - 1; x++) { // блоки 2×2
        var c0 = mod[y][x];
        if (c0 === mod[y][x + 1] && c0 === mod[y + 1][x] && c0 === mod[y + 1][x + 1]) res += 3;
      }
      var pat = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];                   // похожие на «глазок» узоры
      for (y = 0; y < size; y++) for (x = 0; x <= size - 11; x++) {
        var h1 = true, h2 = true, v1 = true, v2 = true;
        for (var k2 = 0; k2 < 11; k2++) {
          if (mod[y][x + k2] !== pat[k2]) h1 = false;
          if (mod[y][x + k2] !== pat[10 - k2]) h2 = false;
          if (mod[x + k2][y] !== pat[k2]) v1 = false;
          if (mod[x + k2][y] !== pat[10 - k2]) v2 = false;
        }
        res += (h1 + h2 + v1 + v2) * 40;
      }
      for (y = 0; y < size; y++) for (x = 0; x < size; x++) dark += mod[y][x];
      res += Math.floor(Math.abs((dark * 20) / (size * size) - 10)) * 10;
      return res;
    }
    var best = 0, bestP = Infinity;
    for (var m = 0; m < 8; m++) {
      applyMask(m); drawFormat(m);
      var pen = penalty();
      if (pen < bestP) { bestP = pen; best = m; }
      applyMask(m);
    }
    applyMask(best); drawFormat(best);
    return { size: size, version: ver, mask: best, get: function (x, y) { return mod[y][x] === 1; } };
  }

  var qr = {
    matrix: build,
    /* Рисует QR в элемент как SVG. Тёмные модули — тёмные: на прозрачном экране белое прозрачно. */
    render: function (el, text, o) {
      o = o || {};
      var m = build(text), q = o.quiet == null ? 3 : o.quiet, n = m.size + q * 2, path = "";
      for (var y = 0; y < m.size; y++) for (var x = 0; x < m.size; x++)
        if (m.get(x, y)) path += "M" + (x + q) + " " + (y + q) + "h1v1h-1z";
      el.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + n + " " + n +
        '" shape-rendering="crispEdges" role="img" aria-label="QR"><rect width="' + n + '" height="' + n +
        '" fill="' + (o.light || "#fff") + '"/><path d="' + path + '" fill="' + (o.dark || "#0b1626") + '"/></svg>';
      el.setAttribute("data-qr", text);
      return m;
    },
  };
  root.OmKit = root.OmKit || {};
  root.OmKit.qr = qr;
  if (typeof module !== "undefined" && module.exports) module.exports = { qr: qr };
})(typeof window !== "undefined" ? window : globalThis);

;
/* sound.js */
/* OmKit.sound — короткие звуки, синтезированные Web Audio (без файлов).
   sound.unlock() — вызвать по первому касанию;  sound.play(name, arg);  sound.rub(on, speed) — звук, пока палец ведёт по стеклу.
   sound.define(name, fn) и sound.rubVoice(make) — свои звуки демо поверх общих. */
(function () {
  "use strict";
  var K = (window.OmKit = window.OmKit || {});
  var ctx = null, master = null, rubGain = null, rubOn = false, customRub = null, voice = null;
  function ensure() {
    if (ctx) return true;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try {
      ctx = new AC(); master = ctx.createGain(); master.gain.value = 0.5; master.connect(ctx.destination);
    } catch (e) { ctx = null; return false; }
    return true;
  }
  function noiseBuffer(sec) {
    var b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * sec), ctx.sampleRate), d = b.getChannelData(0);
    for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  function bell(freq, at, dur, vol) {
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "sine"; o.frequency.value = freq;
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g); g.connect(master); o.start(at); o.stop(at + dur + 0.05);
  }
  var sounds = {
    found: function (t) { [1318, 1760, 2637].forEach(function (f, i) { bell(f, t + i * 0.07, 0.9, 0.22); }); },
    prize: function (t) { [784, 988, 1175, 1568, 1976].forEach(function (f, i) { bell(f, t + i * 0.09, 1.4, 0.2); }); },
    tick: function (t) { bell(880, t, 0.12, 0.08); },
    melt: function (t) {
      var s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      s.buffer = noiseBuffer(1.4); f.type = "bandpass"; f.Q.value = 0.8;
      f.frequency.setValueAtTime(3200, t); f.frequency.exponentialRampToValueAtTime(500, t + 1.3);
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.18, t + 0.2); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.35);
      s.connect(f); f.connect(g); g.connect(master); s.start(t);
    },
  };
  K.sound = {
    unlock: function () { if (ensure() && ctx.state === "suspended") ctx.resume(); },
    play: function (name, arg) {
      if (!ensure() || ctx.state !== "running" || !sounds[name]) return;
      try { sounds[name](ctx.currentTime + 0.01, arg, ctx, master); } catch (e) {}
    },
    /* свой звук демо: fn(t, arg, ctx, out). У каждого демо свой набор, чтобы они не звучали одинаково */
    define: function (name, fn) { sounds[name] = fn; },
    /* свой голос «ведения пальцем» вместо шороха по стеклу: make(ctx, out) -> {set(on, speed)} */
    rubVoice: function (make) { customRub = make; },
    /* шорох по стеклу: включён, пока палец движется */
    isRubbing: function () { return rubOn; },
    rub: function (on, speed) {
      rubOn = !!on;
      if (!ensure() || ctx.state !== "running") return;
      if (customRub) { try { voice = voice || customRub(ctx, master); voice.set(rubOn, speed || 0); } catch (e) {} return; }
      if (!rubGain) {
        var s = ctx.createBufferSource(), f = ctx.createBiquadFilter();
        s.buffer = noiseBuffer(2); s.loop = true; f.type = "bandpass"; f.frequency.value = 2600; f.Q.value = 1.4;
        rubGain = ctx.createGain(); rubGain.gain.value = 0;
        s.connect(f); f.connect(rubGain); rubGain.connect(master); s.start();
      }
      rubGain.gain.setTargetAtTime(on ? 0.1 : 0, ctx.currentTime, on ? 0.03 : 0.12);
    },
  };
})();

;
/* pointers.js */
/* OmKit.pointers — ввод пальцем, проверенный на боксе (плеер на Edge, Windows).
   Ведение одним пальцем Edge забирает себе, поэтому слушаем touch-события напрямую и отменяем жесты браузера;
   мышь и перо идут через pointer-события. Первое касание приходит дважды (pointer и touch) — дубль снимаем.

   OmKit.pointers.bind(root, {
     down(id, x, y, target) — палец коснулся; x, y в координатах холста 2160 × 3840; target — элемент под пальцем
     move(id, x, y), up(id)
   });
   Требует OmKit.stage. На элементах сцены должен стоять touch-action: none (см. kit.css). */
(function () {
  "use strict";
  var K = (window.OmKit = window.OmKit || {});
  K.pointers = {
    bind: function (root, h) {
      var sawTouch = false, live = {};
      function pt(cx, cy) { return K.stage.toCanvas(cx, cy); }
      function down(id, cx, cy, target) { var p = pt(cx, cy); live[id] = 1; h.down && h.down(id, p.x, p.y, target); }
      function move(id, cx, cy) { if (!live[id]) return; var p = pt(cx, cy); h.move && h.move(id, p.x, p.y); }
      function up(id) { if (!live[id]) return; delete live[id]; h.up && h.up(id); }

      function eachTouch(e, fn) {
        if (!sawTouch) {                               // первое касание могло уже прийти как pointer: убираем дубль
          sawTouch = true;
          Object.keys(live).forEach(function (k) { if (k.charAt(0) === "p") up(k); });
        }
        if (e.cancelable) e.preventDefault();          // не даём браузеру превратить ведение в прокрутку или жест «назад»
        for (var i = 0; i < e.changedTouches.length; i++) fn(e.changedTouches[i]);
      }
      var opt = { passive: false };
      root.addEventListener("touchstart", function (e) { eachTouch(e, function (t) { down("t" + t.identifier, t.clientX, t.clientY, t.target); }); }, opt);
      root.addEventListener("touchmove", function (e) { eachTouch(e, function (t) { move("t" + t.identifier, t.clientX, t.clientY); }); }, opt);
      function tEnd(e) { eachTouch(e, function (t) { up("t" + t.identifier); }); }
      root.addEventListener("touchend", tEnd, opt); root.addEventListener("touchcancel", tEnd, opt);

      function skip(e) { return sawTouch && e.pointerType !== "mouse"; }
      root.addEventListener("pointerdown", function (e) {
        if (skip(e)) return;
        try { root.setPointerCapture(e.pointerId); } catch (err) {}
        down("p" + e.pointerId, e.clientX, e.clientY, e.target);
      });
      root.addEventListener("pointermove", function (e) { if (!skip(e)) move("p" + e.pointerId, e.clientX, e.clientY); });
      function pEnd(e) { up("p" + e.pointerId); }
      root.addEventListener("pointerup", pEnd); root.addEventListener("pointercancel", pEnd);
      return { active: function () { return Object.keys(live).length; }, sawTouch: function () { return sawTouch; } };
    },
  };
})();

;
/* config.js */
/* Настройки демо «Витрина» в стиле вымышленной сети BERKUTOV. Всё, что меняется под бренд, лежит здесь.
   Демо некоммерческое, для показа рекламодателям; изделия, артикулы и цены условные. */
window.JEWEL_CONFIG = {
  demo: "jewel",
  brand: "BERKUTOV",
  text: {
    headline: "Покрути кольцо —<br>поймай три <em>блика</em>",
    headlineGift: "Три блика —<br><em>подарок твой</em>",
    headlineFinal: "Твоё кольцо<br>со <em>скидкой</em>",
    cap: "кольцо · {cap}", count: "{n} из {max}", toast: "Блик! <em>{n} из {max}</em>",
    gift: "Забрать подарок",
    passKind: "кольцо · артикул {art}", passLine: "{metal} · {stones}",
    dock: "Весь каталог BERKUTOV<br>в телефоне — наведи камеру",
    tagKind: "подарок за три блика", tagName: "{name}, {metal}", tagWhat: "на это кольцо", scan: "Наведи камеру",
    priceKind: "цена с подарком", priceNote: "Скидка действует сегодня в салоне и в приложении BERKUTOV",
    whereLine: "BERKUTOV — <em>1 этаж</em>", whereSub: "Салон рядом с центральным входом",
  },
  // рука; бездействие до автопоказа; пауза между бликами в автопоказе; подарок открыт в любом случае; кнопка ждёт; награда
  seconds: { hint: 3, idle: 5, autoGap: 2.4, auto: 17, gift: 2.2, reward: 1.9 },
  need: 3, discount: 20,
  spin: { pxPerFrame: 34, friction: 2.4, attract: 2.6, drift: 0.9, auto: 9, cooldown: 0.7 },   // px холста на кадр; затухание; кадров/с: сам, после касания, в автопоказе; пауза между бликами, с
  zoom: { max: 1.9, back: 1.6 },                                                                  // щипок: предел приближения; через сколько секунд вернуться
  start: { ring: "halo", metal: "yellow" },
  rings: [
    { id: "solitaire", name: "Бриллиант-солитер", cap: "бриллиант", stones: "бриллиант 0,5 карата", art: "1011201", price: 89990, old: 128990 },
    { id: "halo", name: "Сапфир в ореоле", cap: "сапфир в ореоле", stones: "сапфир 1,2 карата · 20 бриллиантов", art: "1011234", price: 64990, old: 92990 },
    { id: "trilogy", name: "Рубин и два бриллианта", cap: "рубин и бриллианты", stones: "рубин 0,8 карата · 2 бриллианта", art: "1011267", price: 74990, old: 106990 },
    { id: "emerald", name: "Изумруд", cap: "изумруд", stones: "изумруд 1 карат", art: "1011290", price: 58990, old: 83990 },
  ],
  metals: [
    { id: "yellow", name: "Жёлтое золото 585", short: "жёлтое золото", color: "#e2b24f" },
    { id: "white", name: "Белое золото 585", short: "белое золото", color: "#d9dbe0" },
    { id: "rose", name: "Розовое золото 585", short: "розовое золото", color: "#e8a48c" },
  ],
  qr: { baseUrl: "https://example.com/" },
};

;
/* frames.js */
/* Собрано tools/jewel_pack.py — руками не править. */
window.JEWEL_FRAMES = {"n":36,"have":{"solitaire":["yellow","white","rose"],"halo":["yellow","white","rose"],"trilogy":["yellow","white","rose"],"emerald":["yellow","white","rose"]},"sparks":{"solitaire":[[[0.495,0.184,0.1292,1.0,0,0,0],[0.585,0.222,0.1008,0.75,0,0,0],[0.383,0.362,0.0217,0.75,0,0,0]],[[0.51,0.184,0.1291,1.0,0,0,0],[0.607,0.212,0.1007,0.75,0,0,0],[0.415,0.362,0.0217,0.75,0,0,0]],[[0.524,0.183,0.1288,1.0,0,0,0],[0.623,0.208,0.1004,0.75,0,0,0],[0.447,0.361,0.0217,0.75,0,0,0]],[[0.541,0.183,0.1282,1.0,0,0,0],[0.637,0.202,0.1,0.75,0,0,0],[0.477,0.36,0.0217,0.75,0,0,0]],[[0.556,0.183,0.1273,1.0,0,0,0],[0.648,0.198,0.0993,0.75,0,0,0],[0.502,0.359,0.0217,0.75,0,0,0]],[[0.569,0.184,0.1264,1.0,0,0,0],[0.649,0.191,0.0986,0.75,0,0,0],[0.528,0.356,0.0217,0.75,0,0,0]],[[0.648,0.185,0.1253,1.0,0,0,0],[0.573,0.193,0.0978,0.75,0,0,0],[0.547,0.354,0.0217,0.75,0,0,0]],[[0.642,0.18,0.1242,1.0,0,0,0],[0.58,0.19,0.0968,0.75,0,0,0],[0.565,0.351,0.0217,0.75,0,0,0]],[[0.631,0.175,0.1229,1.0,0,0,0],[0.581,0.193,0.0958,0.75,0,0,0],[0.578,0.349,0.0217,0.75,0,0,0]],[[0.618,0.17,0.1217,1.0,0,0,0],[0.705,0.21,0.0949,0.75,0,0,0],[0.59,0.348,0.0217,0.75,0,0,0]],[[0.599,0.348,0.0217,0.75,0,0,0]],[[0.617,0.35,0.0217,0.75,0,0,0]],[[0.532,0.299,0.0217,0.75,0,0,0]],[[0.516,0.296,0.0217,0.75,0,0,0]],[[0.501,0.294,0.0217,0.75,0,0,0]],[[0.485,0.293,0.0217,0.75,0,0,0]],[[0.463,0.294,0.0217,0.75,0,0,0]],[[0.443,0.296,0.0217,0.75,0,0,0]],[[0.419,0.3,0.0217,0.75,0,0,0]],[[0.556,0.297,0.0217,0.75,0,0,0]],[[0.535,0.294,0.0217,0.75,0,0,0]],[[0.514,0.294,0.0217,0.75,0,0,0]],[[0.495,0.294,0.0217,0.75,0,0,0]],[[0.478,0.296,0.0217,0.75,0,0,0]],[[0.464,0.299,0.0217,0.75,0,0,0]],[[0.505,0.364,0.0217,0.75,0,0,0]],[[0.386,0.354,0.0217,0.75,0,0,0]],[[0.372,0.169,0.1217,1.0,0,0,0],[0.419,0.191,0.0949,0.75,0,0,0],[0.409,0.349,0.0217,0.75,0,0,0]],[[0.359,0.173,0.1229,1.0,0,0,0],[0.415,0.187,0.0958,0.75,0,0,0],[0.42,0.35,0.0217,0.75,0,0,0]],[[0.348,0.179,0.1242,1.0,0,0,0],[0.419,0.19,0.0968,0.75,0,0,0],[0.434,0.351,0.0217,0.75,0,0,0]],[[0.341,0.185,0.1253,1.0,0,0,0],[0.422,0.185,0.0978,0.75,0,0,0],[0.451,0.354,0.0217,0.75,0,0,0]],[[0.43,0.184,0.1264,1.0,0,0,0],[0.342,0.19,0.0986,0.75,0,0,0],[0.471,0.357,0.0217,0.75,0,0,0]],[[0.443,0.182,0.1273,1.0,0,0,0],[0.344,0.196,0.0993,0.75,0,0,0],[0.495,0.359,0.0217,0.75,0,0,0]],[[0.453,0.182,0.1282,1.0,0,0,0],[0.352,0.202,0.1,0.75,0,0,0],[0.522,0.361,0.0217,0.75,0,0,0]],[[0.467,0.183,0.1288,1.0,0,0,0],[0.365,0.207,0.1004,0.75,0,0,0],[0.552,0.362,0.0217,0.75,0,0,0]],[[0.48,0.184,0.1291,1.0,0,0,0],[0.39,0.214,0.1007,0.75,0,0,0],[0.355,0.362,0.0217,0.75,0,0,0]]],"halo":[[[0.527,0.202,0.1375,1.0,0,0,0],[0.431,0.207,0.1072,0.75,0,0,0],[0.645,0.236,0.0395,1.0,0,0,0]],[[0.533,0.201,0.1374,1.0,0,0,0],[0.477,0.219,0.1071,0.75,0,0,0],[0.437,0.225,0.0391,1.0,0,0,0]],[[0.543,0.199,0.1369,1.0,0,0,0],[0.631,0.212,0.1068,0.75,0,0,0],[0.559,0.201,0.0383,1.0,0,0,0]],[[0.547,0.198,0.1363,1.0,0,0,0],[0.635,0.208,0.1063,0.75,0,0,0],[0.512,0.201,0.0385,1.0,0,0,0]],[[0.554,0.196,0.1355,1.0,0,0,0],[0.635,0.203,0.1057,0.75,0,0,0],[0.601,0.197,0.0377,1.0,0,0,0]],[[0.56,0.193,0.1345,1.0,0,0,0],[0.634,0.199,0.1049,0.75,0,0,0],[0.675,0.212,0.0373,1.0,0,0,0]],[[0.594,0.191,0.1333,1.0,0,0,0],[0.658,0.204,0.104,0.75,0,0,0],[0.666,0.207,0.0369,1.0,0,0,0]],[[0.618,0.192,0.1322,1.0,0,0,0],[0.57,0.231,0.1031,0.75,0,0,0],[0.651,0.202,0.0365,1.0,0,0,0]],[[0.628,0.194,0.1309,1.0,0,0,0],[0.58,0.226,0.1021,0.75,0,0,0],[0.632,0.195,0.0361,1.0,0,0,0]],[[0.615,0.188,0.1296,1.0,0,0,0],[0.701,0.227,0.1011,0.75,0,0,0],[0.615,0.188,0.0357,1.0,0,0,0]],[[0.52,0.375,0.0217,0.75,0,0,0]],[[0.491,0.363,0.0217,0.75,0,0,0]],[[0.499,0.184,0.0217,0.75,0,0,0]],[[0.498,0.299,0.0217,0.75,0,0,0]],[[0.483,0.297,0.0217,0.75,0,0,0]],[[0.464,0.297,0.0217,0.75,0,0,0]],[[0.435,0.301,0.0217,0.75,0,0,0]],[[0.421,0.308,0.0217,0.75,0,0,0]],[[0.407,0.313,0.0217,0.75,0,0,0]],[[0.593,0.307,0.0217,0.75,0,0,0]],[[0.563,0.301,0.0217,0.75,0,0,0]],[[0.533,0.297,0.0217,0.75,0,0,0]],[[0.515,0.297,0.0217,0.75,0,0,0]],[[0.498,0.299,0.0217,0.75,0,0,0]],[[0.499,0.185,0.0217,0.75,0,0,0]],[[0.508,0.363,0.0217,0.75,0,0,0]],[[0.482,0.377,0.0217,0.75,0,0,0]],[[0.377,0.19,0.1296,1.0,0,0,0],[0.291,0.228,0.1011,0.75,0,0,0],[0.379,0.255,0.0397,1.0,0,0,0]],[[0.366,0.192,0.1309,1.0,0,0,0],[0.419,0.22,0.1021,0.75,0,0,0],[0.338,0.273,0.0401,1.0,0,0,0]],[[0.381,0.192,0.1322,1.0,0,0,0],[0.323,0.213,0.1031,0.75,0,0,0],[0.4,0.27,0.0405,1.0,0,0,0]],[[0.403,0.191,0.1333,1.0,0,0,0],[0.314,0.199,0.104,0.75,0,0,0],[0.425,0.28,0.0407,1.0,0,0,0]],[[0.385,0.183,0.1345,1.0,0,0,0],[0.309,0.209,0.1049,0.75,0,0,0],[0.469,0.286,0.0409,1.0,0,0,0]],[[0.384,0.193,0.1355,1.0,0,0,0],[0.442,0.196,0.1057,0.75,0,0,0],[0.537,0.225,0.0399,1.0,0,0,0]],[[0.444,0.198,0.1363,1.0,0,0,0],[0.361,0.208,0.1063,0.75,0,0,0],[0.55,0.275,0.0407,1.0,0,0,0]],[[0.465,0.195,0.1369,1.0,0,0,0],[0.367,0.212,0.1068,0.75,0,0,0],[0.578,0.295,0.0407,1.0,0,0,0]],[[0.462,0.201,0.1374,1.0,0,0,0],[0.519,0.214,0.1071,0.75,0,0,0],[0.614,0.289,0.0403,1.0,0,0,0]]],"trilogy":[[[0.556,0.23,0.1073,1.0,0.95,0.33,0.29],[0.293,0.311,0.0712,1.0,0,0,0],[0.4,0.356,0.0217,0.75,0,0,0]],[[0.575,0.222,0.1072,1.0,0.95,0.31,0.27],[0.329,0.28,0.0717,1.0,0,0,0],[0.626,0.355,0.0217,0.75,0,0,0]],[[0.592,0.218,0.1068,1.0,0.95,0.29,0.25],[0.429,0.269,0.0723,1.0,0,0,0],[0.658,0.353,0.0217,0.75,0.95,0.64,0.56]],[[0.604,0.215,0.1064,1.0,0.95,0.35,0.31],[0.459,0.271,0.0727,1.0,0,0,0],[0.672,0.361,0.0217,0.75,0,0,0]],[[0.615,0.21,0.1058,1.0,0.95,0.37,0.32],[0.488,0.272,0.0728,1.0,0,0,0],[0.537,0.381,0.0217,0.75,0.95,0.43,0.37]],[[0.621,0.205,0.1051,1.0,0.95,0.38,0.34],[0.518,0.272,0.0728,1.0,0,0,0],[0.464,0.381,0.0217,0.75,0,0,0]],[[0.623,0.2,0.1041,1.0,0.95,0.39,0.34],[0.567,0.264,0.0727,1.0,0,0,0],[0.501,0.381,0.0217,0.75,0,0,0]],[[0.62,0.196,0.1032,1.0,0.95,0.48,0.43],[0.595,0.26,0.0723,1.0,0,0,0],[0.537,0.385,0.0217,0.75,0,0,0]],[[0.617,0.192,0.1023,1.0,0.95,0.53,0.48],[0.628,0.255,0.0719,1.0,0,0,0],[0.568,0.362,0.0217,0.75,0,0,0]],[[0.608,0.188,0.1012,1.0,0.95,0.46,0.39],[0.666,0.251,0.0712,1.0,0,0,0],[0.588,0.341,0.0217,0.75,0,0,0]],[[0.595,0.337,0.0217,0.75,0,0,0]],[[0.535,0.274,0.0217,0.75,0,0,0]],[[0.504,0.274,0.0217,0.75,0,0,0]],[[0.473,0.275,0.0217,0.75,0,0,0]],[[0.442,0.276,0.0217,0.75,0,0,0]],[[0.412,0.28,0.0217,0.75,0,0,0]],[[0.385,0.286,0.0217,0.75,0,0,0]],[[0.361,0.293,0.0217,0.75,0,0,0]],[[0.434,0.296,0.0217,0.75,0,0,0]],[[0.543,0.294,0.0217,0.75,0,0,0]],[[0.613,0.287,0.0217,0.75,0,0,0]],[[0.587,0.281,0.0217,0.75,0,0,0]],[[0.557,0.277,0.0217,0.75,0,0,0]],[[0.526,0.274,0.0217,0.75,0,0,0]],[[0.495,0.275,0.0217,0.75,0,0,0]],[[0.464,0.275,0.0217,0.75,0,0,0]],[[0.385,0.349,0.0217,0.75,0,0,0]],[[0.387,0.188,0.1012,1.0,0.95,0.48,0.41],[0.384,0.192,0.0638,1.0,0.95,0.35,0.31],[0.411,0.343,0.0217,0.75,0,0,0]],[[0.376,0.19,0.1023,1.0,0.95,0.53,0.48],[0.356,0.196,0.0644,1.0,0.95,0.47,0.46],[0.431,0.364,0.0217,0.75,0,0,0]],[[0.37,0.195,0.1032,1.0,0.95,0.49,0.44],[0.329,0.202,0.0651,1.0,0.95,0.46,0.43],[0.453,0.38,0.0217,0.75,0,0,0]],[[0.371,0.201,0.1041,1.0,0.95,0.5,0.47],[0.306,0.209,0.066,1.0,0,0,0],[0.498,0.378,0.0217,0.75,0,0,0]],[[0.371,0.204,0.1051,1.0,0.95,0.52,0.48],[0.288,0.215,0.0668,1.0,0,0,0],[0.535,0.382,0.0217,0.75,0,0,0]],[[0.377,0.211,0.1058,1.0,0.95,0.53,0.49],[0.277,0.225,0.0677,1.0,0,0,0],[0.462,0.381,0.0217,0.75,0.95,0.53,0.48]],[[0.387,0.215,0.1064,1.0,0.95,0.38,0.34],[0.272,0.234,0.0687,1.0,0,0,0],[0.316,0.351,0.0217,0.75,0,0,0]],[[0.401,0.219,0.1068,1.0,0.95,0.3,0.26],[0.275,0.243,0.0695,1.0,0,0,0],[0.342,0.354,0.0217,0.75,0.95,0.6,0.51]],[[0.417,0.223,0.1072,1.0,0.95,0.28,0.24],[0.285,0.252,0.0703,1.0,0,0,0],[0.372,0.355,0.0217,0.75,0,0,0]]],"emerald":[[[0.574,0.224,0.1303,1.0,0,0,0],[0.425,0.231,0.1016,0.75,0,0,0],[0.376,0.363,0.0217,0.75,0,0,0]],[[0.592,0.216,0.1302,1.0,0,0,0],[0.444,0.234,0.1015,0.75,0,0,0],[0.405,0.363,0.0217,0.75,0,0,0]],[[0.604,0.212,0.1298,1.0,0,0,0],[0.467,0.24,0.1013,0.75,0,0,0],[0.432,0.364,0.0217,0.75,0,0,0]],[[0.613,0.208,0.1292,1.0,0,0,0],[0.512,0.308,0.1008,0.75,0,0,0],[0.462,0.363,0.0217,0.75,0,0,0]],[[0.617,0.204,0.1284,1.0,0,0,0],[0.703,0.301,0.1002,0.75,0,0,0],[0.489,0.362,0.0217,0.75,0,0,0]],[[0.619,0.199,0.1276,1.0,0,0,0],[0.723,0.269,0.0995,0.75,0,0,0],[0.512,0.361,0.0217,0.75,0,0,0]],[[0.616,0.195,0.1265,1.0,0,0,0],[0.547,0.238,0.0987,0.75,0,0,0],[0.533,0.36,0.0217,0.75,0,0,0]],[[0.608,0.189,0.1253,1.0,0,0,0],[0.562,0.222,0.0978,0.75,0,0,0],[0.55,0.361,0.0217,0.75,0,0,0]],[[0.602,0.186,0.1242,1.0,0,0,0],[0.713,0.233,0.0968,0.75,0,0,0],[0.566,0.361,0.0217,0.75,0,0,0]],[[0.589,0.183,0.123,1.0,0,0,0],[0.696,0.225,0.0959,0.75,0,0,0],[0.581,0.364,0.0217,0.75,0,0,0]],[[0.602,0.369,0.0217,0.75,0,0,0]],[[0.491,0.363,0.0217,0.75,0,0,0]],[[0.474,0.348,0.0217,0.75,0,0,0]],[[0.502,0.298,0.0217,0.75,0,0,0]],[[0.488,0.296,0.0217,0.75,0,0,0]],[[0.468,0.296,0.0217,0.75,0,0,0]],[[0.448,0.297,0.0217,0.75,0,0,0]],[[0.427,0.3,0.0217,0.75,0,0,0]],[[0.403,0.305,0.0217,0.75,0,0,0]],[[0.572,0.3,0.0217,0.75,0,0,0]],[[0.551,0.298,0.0217,0.75,0,0,0]],[[0.531,0.296,0.0217,0.75,0,0,0]],[[0.512,0.297,0.0217,0.75,0,0,0]],[[0.495,0.298,0.0217,0.75,0,0,0]],[[0.526,0.349,0.0217,0.75,0,0,0]],[[0.508,0.363,0.0217,0.75,0,0,0]],[[0.482,0.377,0.0217,0.75,0,0,0]],[[0.407,0.183,0.123,1.0,0,0,0],[0.296,0.224,0.0959,0.75,0,0,0],[0.448,0.39,0.0217,0.75,0,0,0]],[[0.396,0.186,0.1242,1.0,0,0,0],[0.281,0.234,0.0968,0.75,0,0,0],[0.433,0.362,0.0217,0.75,0,0,0]],[[0.384,0.189,0.1253,1.0,0,0,0],[0.433,0.222,0.0978,0.75,0,0,0],[0.449,0.361,0.0217,0.75,0,0,0]],[[0.379,0.195,0.1265,1.0,0,0,0],[0.45,0.229,0.0987,0.75,0,0,0],[0.467,0.361,0.0217,0.75,0,0,0]],[[0.378,0.199,0.1276,1.0,0,0,0],[0.469,0.251,0.0995,0.75,0,0,0],[0.488,0.362,0.0217,0.75,0,0,0]],[[0.377,0.202,0.1284,1.0,0,0,0],[0.399,0.299,0.1002,0.75,0,0,0],[0.51,0.363,0.0217,0.75,0,0,0]],[[0.383,0.208,0.1292,1.0,0,0,0],[0.483,0.308,0.1008,0.75,0,0,0],[0.537,0.363,0.0217,0.75,0,0,0]],[[0.39,0.211,0.1298,1.0,0,0,0],[0.532,0.24,0.1013,0.75,0,0,0],[0.566,0.364,0.0217,0.75,0,0,0]],[[0.404,0.216,0.1302,1.0,0,0,0],[0.552,0.233,0.1015,0.75,0,0,0],[0.348,0.364,0.0217,0.75,0,0,0]]]},"flashes":{"solitaire":[3,8,27,32],"halo":[3,8,27,32],"trilogy":[4,9,14,31],"emerald":[1,7,27,32]}};

;
/* sounds.js */
/* Звуки «Витрины» — свой набор: хрусталь и тонкий металл. Блик — колокольчик с призвуком, у каждого блика своя нота;
   смена металла — короткий звон кольца о стекло, смена кольца — мягкий щелчок футляра; подарок — восходящий перебор;
   награда — россыпь хрустальных нот, бирка — тихий «дзинь». Всё синтезируется в браузере, файлов нет. */
(function () {
  "use strict";
  var S = window.OmKit.sound;
  function bell(ctx, out, f, at, dur, vol, ratio) {                  // колокольчик: основной тон и негармоничный призвук
    [[1, 1], [ratio || 2.76, 0.35], [5.4, 0.12]].forEach(function (p) {
      if (f * p[0] > 16000) return;                                   // выше уже не слышно, а браузер ругается
      var o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; o.frequency.value = f * p[0];
      g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol * p[1], at + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, at + dur / (p[0] > 1 ? 2 : 1));
      o.connect(g); g.connect(out); o.start(at); o.stop(at + dur + 0.05);
    });
  }
  function click(ctx, out, f, at, vol) {
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "triangle"; o.frequency.setValueAtTime(f, at); o.frequency.exponentialRampToValueAtTime(f * 0.6, at + 0.05);
    g.gain.setValueAtTime(vol, at); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.07);
    o.connect(g); g.connect(out); o.start(at); o.stop(at + 0.1);
  }
  var NOTES = [1318.5, 1661.2, 1975.5, 2637];                        // ми, соль-диез, си, ми — блики складываются в аккорд
  S.define("blink", function (t, n, ctx, out) { var f = NOTES[Math.max(0, Math.min(3, (n || 1) - 1))]; bell(ctx, out, f, t, 1.6, 0.2); bell(ctx, out, f * 2, t + 0.05, 0.9, 0.07, 2.4); });
  S.define("metal", function (t, a, ctx, out) { bell(ctx, out, 3100, t, 0.5, 0.09, 1.52); });
  S.define("ring", function (t, a, ctx, out) { click(ctx, out, 520, t, 0.18); click(ctx, out, 300, t + 0.045, 0.12); });
  S.define("press", function (t, a, ctx, out) { click(ctx, out, 700, t, 0.16); });
  S.define("gift", function (t, a, ctx, out) { [1046.5, 1318.5, 1568, 2093].forEach(function (f, i) { bell(ctx, out, f, t + i * 0.09, 0.9, 0.11, 3.0); }); });
  S.define("reward", function (t, a, ctx, out) { for (var i = 0; i < 10; i++) bell(ctx, out, NOTES[i % 4] * (i > 5 ? 2 : 1), t + 0.1 + i * 0.12 + Math.random() * 0.04, 1.1, 0.07 + Math.random() * 0.05); });
  S.define("tag", function (t, a, ctx, out) { bell(ctx, out, 2093, t + 0.95, 1.2, 0.1, 2.0); });
})();

;
/* jewel.js */
/* «Витрина» — сцена: кольцо (круговая съёмка из Blender) крутится пальцем; на нескольких углах камень вспыхивает —
   три пойманных блика открывают подарок. Проигрыша нет: к сроку подарок открывается сам.
   Зависит от OmKit.stage, flow, offer, qr, sound, pointers, window.JEWEL_CONFIG и window.JEWEL_FRAMES (tools/jewel_pack.py). */
(function () {
  "use strict";
  var K = window.OmKit, C = window.JEWEL_CONFIG, T = C.text, F = window.JEWEL_FRAMES, N = F.n;
  var $ = function (id) { return document.getElementById(id); };
  var STAR = '<svg viewBox="0 0 24 24"><path d="M12 1c.9 6.2 4.8 10.1 11 11-6.2.9-10.1 4.8-11 11-.9-6.2-4.8-10.1-11-11 6.2-.9 10.1-4.8 11-11z" stroke="#1f6fe0" stroke-width="1.4"/></svg>';
  var RINGS = C.rings.filter(function (r) { return F.have[r.id]; });      // показываем только кольца, для которых есть съёмка

  var state = {
    phase: "play",              // play → gift (кнопка ждёт) → reward → final
    touched: false, auto: false,
    ring: null, metal: null,
    angle: 0, vel: 0,           // угол и скорость в кадрах
    frame: -1, got: 0, caught: {}, lastCatch: 0,
    zoom: 1, raf: 0, last: 0, spinTo: null,
  };
  var flow, stageEl, ctx, set = { key: "", imgs: [] }, ptr = {}, drag = null, pinch = null, zoomTimer = 0, giftTimer = 0, autoTimer = 0;

  function fill(s, o) { return s.replace(/\{(\w+)\}/g, function (m, k) { return o[k]; }); }
  function mod(n) { return ((n % N) + N) % N; }
  function money(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " ₽"; }
  function headline(html) { var h = $("headline"); h.innerHTML = html; h.classList.remove("is-new"); void h.offsetWidth; h.classList.add("is-new"); }
  function ringOf(id) { return RINGS.filter(function (r) { return r.id === id; })[0]; }
  function metalOf(id) { return C.metals.filter(function (m) { return m.id === id; })[0]; }
  function finalPrice(r) { return Math.floor(r.price * (100 - C.discount) / 1000) * 10; }

  /* ── кадры: в памяти держим только текущий набор (кольцо × металл) ── */
  function loadSet() {
    var key = state.ring + "/" + state.metal;
    if (set.key === key) return;
    var imgs = []; set = { key: key, imgs: imgs };
    var order = []; for (var k = 0; k < N; k++) order.push(mod(Math.round(state.angle) + (k % 2 ? -1 : 1) * Math.ceil(k / 2)));   // сначала текущий кадр и соседние
    order.forEach(function (i) {
      var im = new Image(); imgs[i] = im;
      im.onload = function () { if (set.imgs === imgs && i === mod(Math.round(state.angle))) draw(true); };
      im.src = "img/" + key + "/" + (i < 10 ? "0" : "") + i + ".webp";
    });
  }
  function draw(force) {
    var f = mod(Math.round(state.angle));
    if (f === state.frame && !force) return;
    var im = set.imgs[f];
    if (!im || !im.complete || !im.naturalWidth) return;               // кадр ещё грузится — держим прежний
    ctx.clearRect(0, 0, 1000, 1000); ctx.drawImage(im, 0, 0, 1000, 1000);
    var moved = f !== state.frame && state.frame >= 0; state.frame = f;   // после смены кольца первый кадр блик не дарит: его надо поймать поворотом
    sparks(f); if (moved) passed(f);
  }
  /* блики текущего кадра: до трёх звёздочек, плавно загораются и гаснут при повороте */
  function sparks(f) {
    var list = (F.sparks[state.ring] || [])[f] || [], els = $("sparks").children;
    for (var i = 0; i < els.length; i++) {
      var s = list[i], el = els[i];
      if (!s || state.phase === "reward") { el.style.opacity = 0; continue; }
      var tint = s[4] + s[5] + s[6] > 0;
      el.style.cssText = "transform:translate(" + (s[0] * 1200).toFixed(0) + "px," + (s[1] * 1200).toFixed(0) + "px);--s:" + Math.max(90, s[2] * 1200 * 2.2).toFixed(0) + "px;opacity:" + Math.min(1, s[3] * 0.9).toFixed(2) +
        ";--warm:" + (tint ? "rgb(" + Math.round(s[4] * 255) + "," + Math.round(s[5] * 255) + "," + Math.round(s[6] * 255) + ")" : "#ffb52e") + ";--cool:" + (tint ? "rgba(" + Math.round(s[4] * 200 + 55) + "," + Math.round(s[5] * 200 + 55) + "," + Math.round(s[6] * 200 + 55) + ",.9)" : "#4c9bff");
    }
  }

  /* ── блики-цели: кадры, где камень вспыхивает ── */
  function flashes() { return F.flashes[state.ring] || []; }
  function passed(f) {
    if (state.phase !== "play" || !(state.touched || state.auto)) return;   // пока никто не трогал, кольцо просто красуется
    var now = performance.now(), done = state.caught[state.ring] || (state.caught[state.ring] = {});
    if (flashes().indexOf(f) < 0 || done[f] || now - state.lastCatch < C.spin.cooldown * 1000) return;
    done[f] = true; state.lastCatch = now; state.got++; $("hint").classList.remove("is-on");
    var s = ((F.sparks[state.ring] || [])[f] || [])[0], fl = $("flash");
    fl.style.transform = ""; fl.style.left = ((s ? s[0] : 0.5) * 1200) + "px"; fl.style.top = ((s ? s[1] : 0.3) * 1200) + "px";
    fl.classList.remove("is-on"); void fl.offsetWidth; fl.classList.add("is-on");
    var t = $("toast"); t.innerHTML = fill(T.toast, { n: state.got, max: C.need }); t.classList.add("is-on");
    clearTimeout(t._h); t._h = setTimeout(function () { t.classList.remove("is-on"); }, 1300);
    state.vel *= 0.35; pips(); K.sound.play("blink", state.got);
    if (state.got >= C.need) setTimeout(showGift, 600);
  }
  function pips() {
    var h = ""; for (var i = 0; i < C.need; i++) h += STAR.replace("<svg", '<svg class="' + (i < state.got ? "on" : "") + '"').replace("<path", '<path fill="' + (i < state.got ? "#1f6fe0" : "none") + '" opacity="' + (i < state.got ? 1 : 0.45) + '"');
    $("pips").innerHTML = h + "<span>" + fill(T.count, { n: Math.min(state.got, C.need), max: C.need }) + "</span>";
  }

  /* ── выбор кольца и металла ── */
  function describe() {
    var r = ringOf(state.ring), m = metalOf(state.metal);
    $("cap").textContent = fill(T.cap, { cap: r.cap });
    $("passKind").textContent = fill(T.passKind, { art: r.art }); $("passName").textContent = r.name;
    $("passLine").textContent = fill(T.passLine, { metal: m.name, stones: r.stones });
    $("passPrice").innerHTML = money(r.price) + " <s>" + money(r.old) + "</s><u>−" + Math.round((1 - r.price / r.old) * 100) + "%</u>";
    [].forEach.call($("metals").children, function (el) { el.classList.toggle("on", el.dataset.metal === state.metal); el.style.display = F.have[state.ring].indexOf(el.dataset.metal) < 0 ? "none" : ""; });
    [].forEach.call($("thumbs").children, function (el) { el.classList.toggle("on", el.dataset.ring === state.ring); });
  }
  function setMetal(id) {
    if (state.phase !== "play" && state.phase !== "gift") return;
    if (id === state.metal || F.have[state.ring].indexOf(id) < 0) return;
    state.metal = id; loadSet(); describe(); K.sound.play("metal");
  }
  function setRing(id) {
    if (state.phase !== "play" && state.phase !== "gift") return;
    if (id === state.ring || !ringOf(id)) return;
    state.ring = id; if (F.have[id].indexOf(state.metal) < 0) state.metal = F.have[id][0];
    state.frame = -1; loadSet(); describe(); K.sound.play("ring");
  }

  /* ── автопоказ: кольцо само доворачивается до следующего блика ── */
  function nextFlash() {
    var done = state.caught[state.ring] || {}, f0 = mod(Math.round(state.angle)), best = null;
    flashes().forEach(function (f) { if (done[f]) return; var d = mod(f - f0) || N; if (best == null || d < best) best = d; });
    return best;
  }
  function startAuto() {
    if (state.auto || state.phase !== "play") return;
    state.auto = true; $("hint").classList.remove("is-on");
    var go = function () {
      if (state.phase !== "play" || drag) return;
      var d = nextFlash(); if (d == null) { state.got = C.need; pips(); return showGift(); }   // блики на этом кольце кончились — подарок
      state.spinTo = { from: state.angle, to: state.angle + d, t0: performance.now(), ms: Math.max(500, d / C.spin.auto * 1000) };
    };
    go(); autoTimer = setInterval(go, C.seconds.autoGap * 1000);
  }
  function stopAuto() { clearInterval(autoTimer); autoTimer = 0; state.auto = false; state.spinTo = null; }

  /* ── подарок, награда, оффер ── */
  function showGift() {
    if (state.phase !== "play") return;
    state.phase = "gift"; stopAuto(); flow.stopIdle(); $("hint").classList.remove("is-on");
    headline(T.headlineGift); $("gift").classList.add("is-on"); K.sound.play("gift");
    giftTimer = setTimeout(openGift, C.seconds.gift * 1000);         // никто не нажал — подарок открывается сам
  }
  function forceGift() { if (state.phase === "play") { state.got = C.need; pips(); showGift(); } }
  function openGift() {
    if (state.phase !== "gift") return;
    state.phase = "reward"; clearTimeout(giftTimer); drag = null; pinch = null; setZoom(1);
    $("gift").classList.remove("is-on"); $("toast").classList.remove("is-on"); sparks(state.frame);
    state.vel = 0; state.spinTo = { from: state.angle, to: state.angle + N, t0: performance.now(), ms: 1500 };   // полный оборот
    var box = $("burst");
    [[470, 420, 300], [1480, 330, 380], [1280, 560, 440], [330, 860, 240], [1600, 800, 280]].forEach(function (a, i) {
      var s = document.createElement("div"); s.className = "spark"; s.innerHTML = "<b></b><b></b><i></i>";
      s.style.cssText = "left:" + a[0] + "px;top:" + a[1] + "px;--s:" + a[2] + "px;--warm:#ffb52e;--cool:#4c9bff;--w:" + (i * 0.14) + "s"; box.appendChild(s);
    });
    K.sound.play("reward");
    setTimeout(final, C.seconds.reward * 1000);
  }
  function final() {
    if (state.phase !== "reward") return;
    state.phase = "final";
    var r = ringOf(state.ring), m = metalOf(state.metal);
    $("tagKind").textContent = T.tagKind; $("tagName").textContent = fill(T.tagName, { name: r.name, metal: m.short });
    $("tagPc").textContent = "−" + C.discount + "%"; $("tagWhat").textContent = T.tagWhat; $("scanText").textContent = T.scan;
    $("priceKind").textContent = T.priceKind; $("priceNote").textContent = T.priceNote;
    $("finalPrice").innerHTML = money(finalPrice(r)) + " <s>" + money(r.price) + "</s><u>−" + C.discount + "%</u>";
    K.qr.render($("finalQr"), K.offer.url(C.qr.baseUrl, { demo: C.demo, choice: [state.ring, state.metal], percent: C.discount }), { dark: "#111113" });
    headline(T.headlineFinal); stageEl.classList.add("is-final"); $("burst").innerHTML = ""; K.sound.play("tag");
  }

  /* ── кадр ────────────────────────────────────────── */
  function frame(now) {
    var dt = Math.min(0.05, (now - state.last) / 1000 || 0); state.last = now;
    if (state.spinTo) {                                                // заданный поворот: автопоказ и оборот в награду
      var s = state.spinTo, t = Math.min(1, (now - s.t0) / s.ms), e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      state.angle = s.from + (s.to - s.from) * e; if (t >= 1) state.spinTo = null;
    } else if (!drag) {
      var cruise = state.phase === "final" || !state.touched ? C.spin.attract : state.phase === "play" || state.phase === "gift" ? C.spin.drift : 0;
      state.vel += (cruise - state.vel) * Math.min(1, C.spin.friction * dt);   // инерция затухает до тихого вращения
      state.angle += state.vel * dt;
    }
    draw();
    state.raf = requestAnimationFrame(frame);
  }

  /* ── касания: один палец крутит, два — приближают ── */
  function setZoom(z, live) {
    state.zoom = Math.max(1, Math.min(C.zoom.max, z)); var b = $("ringBox");
    b.classList.toggle("is-pinch", !!live); b.style.setProperty("--zoom", state.zoom.toFixed(3));
  }
  var lastDown = { t: 0, el: null, kind: "" };
  function down(id, x, y, target) {
    var now = performance.now(), kind = String(id).charAt(0);          // первое касание на боксе приходит дважды (pointer, потом touch)
    var dup = kind === "t" && lastDown.kind === "p" && now - lastDown.t < 600 && lastDown.el === target;
    lastDown.t = now; lastDown.el = target; lastDown.kind = dup ? "t" : kind;
    K.sound.unlock();
    if (state.phase === "reward" || state.phase === "final") return;
    state.touched = true; flow.touch(); stopAuto(); $("hint").classList.remove("is-on");
    var el = target && target.closest ? target.closest("[data-metal], [data-ring], #gift") : null;
    if (el) {
      if (dup) return;                                                 // кнопка уже нажата первым событием пары
      if (el.id === "gift") { K.sound.play("press"); openGift(); }
      else if (el.dataset.metal) setMetal(el.dataset.metal); else setRing(el.dataset.ring);
      return;
    }
    if (!(target && target.closest && target.closest("#card"))) return;
    ptr[id] = { x: x, y: y };
    var ids = Object.keys(ptr);
    if (ids.length >= 2) {                                             // второй палец — щипок
      var a = ptr[ids[0]], b = ptr[ids[1]]; drag = null; clearTimeout(zoomTimer);
      pinch = { ids: [ids[0], ids[1]], d0: Math.max(40, Math.hypot(a.x - b.x, a.y - b.y)), z0: state.zoom };
    } else { drag = { id: id, x: x, a0: state.angle, lx: x, lt: now, v: 0 }; state.vel = 0; state.spinTo = null; }
  }
  function move(id, x, y) {
    if (!ptr[id]) return; ptr[id] = { x: x, y: y };
    if (pinch) { var a = ptr[pinch.ids[0]], b = ptr[pinch.ids[1]]; if (a && b) setZoom(pinch.z0 * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d0, true); return; }
    if (!drag || drag.id !== id) return;
    var now = performance.now(), dtm = Math.max(1, now - drag.lt);
    state.angle = drag.a0 + (x - drag.x) / C.spin.pxPerFrame;
    drag.v = drag.v * 0.6 + ((x - drag.lx) / C.spin.pxPerFrame) / (dtm / 1000) * 0.4; drag.lx = x; drag.lt = now;
  }
  function up(id) {
    delete ptr[id];
    if (pinch && pinch.ids.indexOf(id) >= 0) {
      pinch = null; setZoom(state.zoom);
      zoomTimer = setTimeout(function () { setZoom(1); }, C.zoom.back * 1000);   // камень рассмотрели — кольцо возвращается
      return;
    }
    if (drag && drag.id === id) { state.vel = Math.max(-40, Math.min(40, performance.now() - drag.lt < 120 ? drag.v : 0)); drag = null; }
  }

  /* ── запуск ──────────────────────────────────────── */
  function build() {
    stageEl = $("stage"); K.stage.init(stageEl); ctx = $("ring").getContext("2d");
    $("brand").textContent = C.brand; $("headline").innerHTML = T.headline; $("gift").textContent = T.gift;
    $("dockText").innerHTML = T.dock; $("foot").innerHTML = T.whereLine; $("fsub").textContent = T.whereSub;
    K.qr.render($("dockQr"), K.offer.url(C.qr.baseUrl, { demo: C.demo }), { dark: "#111113" });
    C.metals.forEach(function (m) { var i = document.createElement("i"); i.dataset.metal = m.id; i.style.background = m.color; $("metals").appendChild(i); });
    RINGS.forEach(function (r) { var d = document.createElement("div"); d.dataset.ring = r.id; d.innerHTML = '<img src="img/' + r.id + '/yellow/03.webp" alt="">'; $("thumbs").appendChild(d); });
    for (var i = 0; i < 3; i++) { var s = document.createElement("div"); s.className = "spark"; s.innerHTML = "<b></b><b></b><i></i>"; $("sparks").appendChild(s); }
    state.ring = (ringOf(C.start.ring) || RINGS[0]).id; state.metal = F.have[state.ring].indexOf(C.start.metal) >= 0 ? C.start.metal : F.have[state.ring][0];
    state.angle = 33; loadSet(); describe(); pips();

    K.pointers.bind(stageEl, { down: down, move: move, up: up });
    state.last = performance.now(); state.raf = requestAnimationFrame(frame);

    // ?idle=N и ?auto=N в адресе — секунды до автопоказа и до принудительного подарка; для проверок
    var q = function (name, def) { var m = new RegExp("[?&]" + name + "=([\\d.]+)").exec(location.search); return m ? Number(m[1]) : def; };
    var idle = q("idle", C.seconds.idle), auto = q("auto", C.seconds.auto);
    flow = K.flow.create({ idleMs: idle * 1000, onIdle: startAuto });
    flow.at(Math.min(C.seconds.hint, idle - 0.5), function () { if (!state.touched && !state.auto && state.phase === "play") $("hint").classList.add("is-on"); });
    flow.at(auto, forceGift);                                          // к этой секунде подарок открыт в любом случае
  }

  window.Jewel = { debug: { state: state, set: function () { return set; }, turn: function (frames) { state.touched = true; state.angle += frames; }, flashes: flashes, setMetal: setMetal, setRing: setRing, openGift: openGift, zoom: setZoom, busy: function () { return !!drag || !!pinch; } } };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build); else build();
})();
