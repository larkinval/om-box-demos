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
/* Настройки демо «Лифт по этажам» в стиле вымышленного застройщика «Аэроплан». Всё, что меняется под бренд, лежит здесь.
   Демо некоммерческое, для показа рекламодателям; квартал, цены, ставка и подарок условные. */
window.ESTATE_CONFIG = {
  demo: "estate",
  text: {
    headline: "Поднимись<br>на <em>свой этаж</em>",
    headlinePlan: "Выбери<br><em>планировку</em>",
    headlineReward: "Твоё окно —<br>на <em>{f} этаже</em>",
    headlineFinal: "Твоя квартира<br>с <em>расчётом</em>",
    of: "из {n}", floor: "этаж",
    per: "в ипотеку от <b>{sum} ₽</b> в месяц",
    go: "Рассчитать ипотеку",
    view: "Вид с {f}-го этажа",
    where: "<b>Квартал у реки</b> · сдача в 2028 году",
    calcCap: "считаем ипотеку", calcUnit: "₽/мес", calcSub: "{full}, {m} м²<br>{price} ₽",
    proj: "<b>Квартал у реки</b> · корп. 3<br>сдача в 2028 году",
    what: "{name} · {m} м²<br>{f} / {n} этаж",
    finish: "С отделкой",
    pvLabel: "Первый взнос", sumLabel: "Платёж в месяц",
    how: "Семейная ипотека {rate} %, {years} лет. Расчёт примерный.",
    promoCap: "подарок", promoTitle: "Бронь<br>на 3 дня —<br>бесплатно", promoText: "Наведи камеру: квартира и расчёт откроются в телефоне",
    mini: "Вид из твоего окна",
    office: "<b>Офис продаж — 1 этаж</b> · у главного входа",
  },
  // рука; бездействие до автопоказа; расчёт запускается в любом случае; награда до оффера; счётчик платежа
  seconds: { hint: 3, idle: 5, calcMax: 15, reward: 3.6, count: 1.5 },
  /* дом: этажей, первый жилой, стартовый; ход кабины по экрану (px холста): нижний жилой этаж — yLow, верхний — yHigh */
  house: { floors: 24, from: 2, start: 9, yLow: 1950, yHigh: 650 },
  neighbours: [19, 15],                              // этажность соседних домов на экране награды (слева, справа)
  auto: { floor: 17, plan: "k2", speed: 2.6, planAfter: 0.9, calcAfter: 2.2 },   // автопоказ: куда едет лифт, этажей в секунду, паузы
  /* планировки: цена на первом жилом этаже; за каждый этаж выше цена растёт на floorStep */
  plans: [
    { id: "s", name: "Студия", full: "Студия", m: 24, base: 6400000, windows: ["RB"] },
    { id: "k1", name: "1-комн.", full: "1-комнатная", m: 36, base: 8900000, windows: ["RA", "RB"] },
    { id: "k2", name: "2-комн.", full: "2-комнатная", m: 54, base: 12600000, windows: ["RA", "RB"] },
  ],
  plan: "k1",                                        // планировка на старте
  floorStep: 0.008,
  mortgage: { rate: 6, years: 30, pv: [20, 30, 50], def: 20 },
  /* виды из окна: с какого этажа картинка, какая её часть видна в полосе оффера и метка в карточке квартиры */
  views: [
    { from: 2, file: "img/view-1.webp", mini: "50% 60%", tag: "Вид во двор" },
    { from: 6, file: "img/view-2.webp", mini: "50% 50%", tag: "Вид на парк" },
    { from: 12, file: "img/view-3.webp", mini: "50% 42%", tag: "Вид на реку" },
    { from: 19, file: "img/view-4.webp", mini: "50% 66%", tag: "Панорамный вид" },
  ],
  qr: { baseUrl: "https://example.com/" },
};

;
/* sounds.js */
/* Звуки «Лифта по этажам» — свой набор: мягкая маримба. Каждый этаж — нота, чем выше этаж, тем выше тон (пентатоника);
   остановка — «дзынь» лифта в два колокольчика; планировка — деревянный щелчок с нотой; награда — перебор вверх
   по этажам; счётчик платежа — тихие щелчки и аккорд в конце; оффер — звон ключей. Всё синтезируется в браузере. */
(function () {
  "use strict";
  var S = window.OmKit.sound;
  var SCALE = [0, 2, 4, 7, 9];                                        // мажорная пентатоника
  function note(n) { return 196 * Math.pow(2, (SCALE[n % 5] + 12 * Math.floor(n / 5)) / 12); }   // от соль малой октавы
  function tone(ctx, out, type, f, at, dur, vol) {
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f, at);
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g); g.connect(out); o.start(at); o.stop(at + dur + 0.03);
  }
  function mallet(ctx, out, f, at, vol) {                              // маримба: основной тон и короткий призвук на 4-й гармонике
    tone(ctx, out, "sine", f, at, 0.42, vol); tone(ctx, out, "sine", f * 4, at, 0.07, vol * 0.3);
  }
  S.define("floor", function (t, f, ctx, out) { mallet(ctx, out, note((f || 2) - 2), t, 0.26); });
  S.define("stop", function (t, f, ctx, out) { tone(ctx, out, "sine", 1319, t, 0.7, 0.13); tone(ctx, out, "sine", 1047, t + 0.16, 0.9, 0.13); });
  S.define("plan", function (t, id, ctx, out) {
    var n = { s: 5, k1: 7, k2: 9 }[id] || 7;
    tone(ctx, out, "triangle", 1800, t, 0.03, 0.12); mallet(ctx, out, note(n), t + 0.02, 0.3); mallet(ctx, out, note(n + 2), t + 0.11, 0.22);
  });
  S.define("press", function (t, a, ctx, out) { tone(ctx, out, "triangle", 440, t, 0.07, 0.18); tone(ctx, out, "sine", 660, t + 0.05, 0.18, 0.14); });
  S.define("reward", function (t, a, ctx, out) {                      // перебор вверх вместе с волной окон
    for (var i = 0; i < 14; i++) mallet(ctx, out, note(i + 3), t + 0.5 + i * 0.09, 0.2);
  });
  S.define("count", function (t, k, ctx, out) { tone(ctx, out, "triangle", 900 + 700 * (k || 0), t, 0.03, 0.06); });
  S.define("sum", function (t, a, ctx, out) { [note(10), note(12), note(14)].forEach(function (f, i) { tone(ctx, out, "sine", f, t + i * 0.03, 1.1, 0.14); }); });
  S.define("final", function (t, a, ctx, out) {                       // звон ключей
    [2637, 3136, 2349, 3520, 2794].forEach(function (f, i) { tone(ctx, out, "sine", f, t + 0.25 + i * 0.07, 0.35, 0.07); tone(ctx, out, "triangle", f * 1.5, t + 0.25 + i * 0.07, 0.12, 0.03); });
  });
  S.define("pv", function (t, v, ctx, out) { tone(ctx, out, "triangle", 1500, t, 0.03, 0.1); mallet(ctx, out, note(v >= 50 ? 11 : v >= 30 ? 9 : 7), t + 0.02, 0.24); });
})();

;
/* estate.js */
/* «Лифт по этажам» — сцена: дом на всю высоту экрана, палец ведёт кабину лифта, сцена едет следом; меняются этаж,
   цена и вид в окне. Выбрал этаж и планировку — дом показывает окно, считает ипотеку и отдаёт квартиру по QR.
   Счёта и проигрыша нет: бронь получает каждый.
   Зависит от OmKit.stage, flow, offer, qr, sound, pointers и window.ESTATE_CONFIG. */
(function () {
  "use strict";
  var K = window.OmKit, C = window.ESTATE_CONFIG, T = C.text, HS = C.house;
  var $ = function (id) { return document.getElementById(id); };
  var P = 250, ROOF = 170, UNDER = 620;                               // шаг этажа, крыша и подземная часть в координатах дома, px
  var HOUSE_TOP = 560, COL_X = 1085, TINY = 0.46, GROUND = 3600;      // верх колонки дома; правая граница зоны лифта; масштаб и земля квартала
  var PER = (HS.yLow - HS.yHigh) / (HS.floors - HS.from);             // ход пальца на один этаж

  var state = {
    phase: "ride",              // ride → reward → final
    touched: false,
    pos: HS.start, target: HS.start, floor: HS.start,   // положение кабины (дробный этаж), цель, текущий этаж
    plan: C.plan, picked: false,                        // планировка; выбрана ли касанием
    pv: C.mortgage.def,
    drag: null, moving: false,
    auto: false, autoRide: false, autoTimers: [],
    raf: 0, last: 0, viewKey: "",
  };
  var flow, stageEl, q, big, wins = {}, nums = {}, tiny = [], views = [];

  function fill(s, o) { return s.replace(/\{(\w+)\}/g, function (m, k) { return o[k]; }); }
  function money(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " "); }
  function headline(html) { var h = $("headline"); if (h.dataset.v === html) return; h.dataset.v = html; h.innerHTML = html; h.classList.remove("is-new"); void h.offsetWidth; h.classList.add("is-new"); }
  function planOf(id) { return C.plans.filter(function (p) { return p.id === id; })[0]; }
  function price(id, f) { return Math.round(planOf(id).base * (1 + C.floorStep * (f - HS.from)) / 1000) * 1000; }
  function pay(p, pv) { var r = C.mortgage.rate / 1200, n = C.mortgage.years * 12; return p * (1 - pv / 100) * r / (1 - Math.pow(1 + r, -n)); }
  function clampF(f) { return Math.max(HS.from, Math.min(HS.floors, f)); }
  function cabY(f) { return HS.yLow - (f - HS.from) * PER; }          // где кабина на экране, когда она на этаже f
  function floorAt(y) { return clampF(HS.from + (HS.yLow - y) / PER); }
  function viewIndex(f) { for (var i = C.views.length - 1; i >= 0; i--) if (f >= C.views[i].from) return i; return 0; }

  /* ── планы квартир: тёмные стены и тонкие перегородки, как на карточках сайта ── */
  function planSvg(id) {
    var W = 'stroke="#282d3c" stroke-width="5" fill="none" stroke-linejoin="round"', L = 'stroke="#282d3c" stroke-width="2" fill="none"', G = 'stroke="#8c94a8" stroke-width="1.4" fill="none"';
    var b = { s: '<path ' + W + ' d="M14 22H86V78H14Z"/><path ' + L + ' d="M14 52H40V78M40 60V52"/><path ' + G + ' d="M20 58h12v14H20zM52 30h26v16H52zM50 62h8M66 78V70"/><path stroke="#fff" stroke-width="6" d="M52 22H78"/><path ' + L + ' d="M52 20H78M52 24H78"/>',
      k1: '<path ' + W + ' d="M8 16H92V84H8Z"/><path ' + L + ' d="M52 16V60M52 60H8M30 60V84M52 70V84"/><path ' + G + ' d="M14 66h10v12H14zM60 24h24v16H60zM16 26h26v18H16zM60 66h20v8H60z"/><path stroke="#fff" stroke-width="6" d="M16 16H42M60 16H84"/><path ' + L + ' d="M16 14H42M16 18H42M60 14H84M60 18H84"/>',
      k2: '<path ' + W + ' d="M4 14H96V86H4Z"/><path ' + L + ' d="M36 14V54M68 14V54M4 54H96M26 54V86M50 54V86"/><path ' + G + ' d="M8 62h12v16H8zM10 22h20v16H10zM42 22h20v16H42zM74 22h16v14H74zM58 64h30v12H58z"/><path stroke="#fff" stroke-width="6" d="M10 14H30M42 14H62M74 14H90"/><path ' + L + ' d="M10 12H30M10 16H30M42 12H62M42 16H62M74 12H90M74 16H90"/>' };
    return '<svg viewBox="0 0 100 100">' + (b[id] || b.k1) + "</svg>";
  }

  /* ── дом рисуется кодом: бесшовно прокручивается, окна зажигаются по одному.
     Координаты дома: x 0…900, фасад 90…810, шахта лифта 370…530; N этажей с шагом P. k — масштаб (квартал в награде). ── */
  function towerSvg(o) {
    var N = o.N, H = ROOF + N * P + UNDER, s = "", f, y, u = o.uid, k = o.k || 1;
    function yTop(fl) { return ROOF + (N - fl) * P; }
    s += '<defs><linearGradient id="gl' + u + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#cfe4fd"/><stop offset=".5" stop-color="#9cc8f8"/><stop offset="1" stop-color="#bcdafb"/></linearGradient><linearGradient id="sh' + u + '" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#dbe9fb"/><stop offset=".5" stop-color="#f3f8ff"/><stop offset="1" stop-color="#dbe9fb"/></linearGradient></defs>';
    s += '<rect x="330" y="40" width="240" height="130" rx="14" fill="#d3dae8"/><rect x="74" y="' + (ROOF - 30) + '" width="752" height="30" rx="8" fill="#c3ccdd"/>';
    if (o.sign) s += '<rect x="394" y="-10" width="112" height="112" rx="34" fill="#007bfb"/><path d="M430 26l28 20-28 20" stroke="#fff" stroke-width="13" fill="none" stroke-linecap="round" stroke-linejoin="round" transform="rotate(-90 450 46)"/>';
    for (f = N; f >= 1; f--) {
      y = yTop(f);
      if (f === 1) {                                                  // первый этаж: вход и витрины
        s += '<rect x="90" y="' + y + '" width="720" height="' + P + '" fill="#183059"/>';
        s += '<rect x="126" y="' + (y + 46) + '" width="210" height="' + (P - 46) + '" rx="10" fill="#daecff"/><rect x="564" y="' + (y + 46) + '" width="210" height="' + (P - 46) + '" rx="10" fill="#daecff"/>';
        s += '<rect x="384" y="' + (y + 70) + '" width="132" height="' + (P - 70) + '" rx="10" fill="#f4f6fb"/><path d="M450 ' + (y + 70) + "V" + (y + P) + '" stroke="#183059" stroke-width="6"/><rect x="350" y="' + (y + 34) + '" width="200" height="30" rx="15" fill="#007bfb"/>';
        continue;
      }
      s += '<rect x="90" y="' + y + '" width="720" height="' + P + '" fill="' + (f % 2 ? "#e6ebf5" : "#edf1f8") + '"/><rect x="90" y="' + (y + P - 10) + '" width="720" height="10" fill="#d0d8e7"/>';
      [[90, "L"], [530, "R"]].forEach(function (w) {
        var x0 = w[0];
        s += '<rect class="w" data-f="' + f + '" data-s="' + w[1] + 'A" x="' + (x0 + 30) + '" y="' + (y + 50) + '" width="96" height="150" rx="8" fill="url(#gl' + u + ')"/>';
        s += '<rect class="w" data-f="' + f + '" data-s="' + w[1] + 'B" x="' + (x0 + 154) + '" y="' + (y + 50) + '" width="96" height="150" rx="8" fill="url(#gl' + u + ')"/>';
        s += '<path d="M' + (x0 + 78) + " " + (y + 50) + "v150M" + (x0 + 202) + " " + (y + 50) + 'v150" stroke="#fff" stroke-width="5" opacity=".8"/>';
        s += '<rect x="' + (x0 + 140) + '" y="' + (y + 152) + '" width="124" height="62" rx="6" fill="#fff" opacity=".55"/><rect x="' + (x0 + 136) + '" y="' + (y + 146) + '" width="132" height="10" rx="5" fill="#aab6cc"/>';
      });
      if (o.nums) s += '<text class="num" data-n="' + f + '" x="66" y="' + (y + P / 2 + 14) + '" text-anchor="end">' + f + "</text>";
    }
    s += '<rect x="370" y="' + ROOF + '" width="160" height="' + ((N - 1) * P) + '" fill="url(#sh' + u + ')"/><path d="M370 ' + ROOF + "v" + ((N - 1) * P) + "M530 " + ROOF + "v" + ((N - 1) * P) + '" stroke="#b9c7de" stroke-width="6"/><path d="M450 ' + ROOF + "v" + ((N - 1) * P) + '" stroke="#c9d6ea" stroke-width="4" stroke-dasharray="4 26"/>';
    var g = yTop(1) + P;                                              // земля, деревья, паркинг
    [[40, 130, 1], [850, 120, 0.9]].forEach(function (t) { var r = t[1]; s += '<rect x="' + (t[0] + 4) + '" y="' + (g - 170) + '" width="16" height="170" fill="#8a6f55"/><circle cx="' + (t[0] + 12) + '" cy="' + (g - 250 * t[2]) + '" r="' + r + '" fill="#63bb7e"/><circle cx="' + (t[0] + 52) + '" cy="' + (g - 330 * t[2]) + '" r="' + r * 0.7 + '" fill="#7fcc93"/><circle cx="' + (t[0] - 40) + '" cy="' + (g - 200 * t[2]) + '" r="' + r * 0.6 + '" fill="#52ab70"/>'; });
    s += '<rect x="0" y="' + g + '" width="900" height="30" rx="6" fill="#8fd0a2"/>';
    if (!o.flat) {
      s += '<rect x="90" y="' + (g + 30) + '" width="720" height="440" fill="#eef1f6"/><path d="M90 ' + (g + 250) + 'h720" stroke="#d0d8e7" stroke-width="10"/><rect x="370" y="' + (g + 30) + '" width="160" height="440" fill="url(#sh' + u + ')"/>';
      [[130, 110], [590, 110], [130, 330], [590, 330]].forEach(function (c) { s += '<rect x="' + c[0] + '" y="' + (g + c[1]) + '" width="180" height="70" rx="26" fill="#c9d2e3"/><rect x="' + (c[0] + 36) + '" y="' + (g + c[1] - 34) + '" width="108" height="50" rx="22" fill="#c9d2e3"/>'; });
      s += '<circle cx="450" cy="' + (g + 140) + '" r="46" fill="#007bfb"/><text x="450" y="' + (g + 162) + '" text-anchor="middle" font-family="Montserrat" font-weight="700" font-size="60" fill="#fff">P</text>';
    }
    var hh = o.flat ? g + 40 : H;
    return { svg: '<svg width="' + 900 * k + '" height="' + hh * k + '" viewBox="0 0 900 ' + hh + '">' + s + "</svg>", N: N, yTop: yTop, ground: g };
  }
  function indexWindows(root) {
    var m = {};
    [].forEach.call(root.querySelectorAll(".w"), function (r) { var f = r.getAttribute("data-f"); (m[f] = m[f] || {})[r.getAttribute("data-s")] = r; });
    return m;
  }

  /* ── этаж, цена, окно квартиры ── */
  function markWindows(map, f, on) {
    var m = map[f]; if (!m) return;
    planOf(state.plan).windows.forEach(function (s) { if (m[s]) m[s].classList.toggle("me", on); });
  }
  function clearMe(map) { Object.keys(map).forEach(function (f) { Object.keys(map[f]).forEach(function (s) { map[f][s].classList.remove("me"); }); }); }
  function showNumbers() {
    var p = price(state.plan, state.floor);
    $("priceNum").textContent = money(p) + " ₽";
    $("per").innerHTML = fill(T.per, { sum: money(pay(p, C.mortgage.def)) });
  }
  function setFloor(f, quiet) {
    if (f === state.floor && !quiet) return;
    if (nums[state.floor]) nums[state.floor].classList.remove("cur");
    clearMe(wins);
    state.floor = f;
    if (nums[f]) nums[f].classList.add("cur");
    markWindows(wins, f, true);
    var b = $("floorNum"); b.textContent = f;
    if (!quiet) { b.classList.remove("is-tick"); void b.offsetWidth; b.classList.add("is-tick"); K.sound.play("floor", f); }
    $("winTag").textContent = fill(T.view, { f: f });
    showNumbers();
  }
  function pick(id) {
    if (state.phase !== "ride" || !planOf(id)) return false;
    clearMe(wins); state.plan = id; state.picked = true; markWindows(wins, state.floor, true);
    [].forEach.call(document.querySelectorAll("[data-plan]"), function (el) { el.classList.toggle("on", el.dataset.plan === id); });
    showNumbers(); $("go").classList.add("is-hot"); K.sound.play("plan", id);
    return true;
  }

  /* ── кадр: кабина догоняет цель, дом едет за ней, вид в окне меняется с высотой ── */
  function render() {
    var pos = state.pos, y = cabY(pos);
    big.style.transform = "translate3d(0," + (y - (big._yTop(pos) + P / 2) - HOUSE_TOP).toFixed(1) + "px,0)";
    $("cab").style.transform = "translate3d(0," + (y - HOUSE_TOP - 104).toFixed(1) + "px,0)";
    var key = pos.toFixed(2); if (key === state.viewKey) return; state.viewKey = key;
    var op = views.map(function (im, i) { return i ? Math.max(0, Math.min(1, pos - (C.views[i].from - 1))) : 1; });   // вид наплывает поверх нижнего за один этаж
    for (var i = 0; i < views.length; i++) {
      var from = C.views[i].from, to = i + 1 < views.length ? C.views[i + 1].from : HS.floors + 1;
      var seen = op[i] > 0.004 && !(i + 1 < views.length && op[i + 1] >= 1);
      views[i].style.opacity = op[i].toFixed(3); views[i].style.visibility = seen ? "visible" : "hidden";
      var k = Math.max(0, Math.min(1, (pos - from) / Math.max(1, to - 1 - from)));   // внутри вида картинка плавно сползает вниз: «поднимаемся»
      if (seen) views[i].style.transform = "scale(1.14) translate3d(0," + ((k - 0.5) * 6).toFixed(2) + "%,0)";
    }
  }
  function frame(now) {
    if (state.phase !== "ride") return;
    var dt = Math.min(0.1, (now - (state.last || now)) / 1000); state.last = now;
    if (state.autoRide) {                                             // автопоказ: лифт сам едет на нужный этаж
      var d = C.auto.floor - state.target, step = C.auto.speed * dt;
      if (Math.abs(d) <= step) { state.target = C.auto.floor; state.autoRide = false; arrived(); } else state.target += d > 0 ? step : -step;
    }
    var diff = state.target - state.pos;
    if (Math.abs(diff) > 0.002) { state.pos += diff * (1 - Math.exp(-dt * 16)); state.moving = true; }
    else if (state.moving) { state.pos = state.target; state.moving = false; if (state.drag == null && !state.autoRide) settle(); }
    var f = Math.round(state.pos); if (f !== state.floor) setFloor(f);
    render();
    state.raf = requestAnimationFrame(frame);
  }
  function settle() {                                                 // кабина встала на этаж
    var c = $("cab"); c.classList.remove("is-stop"); void c.offsetWidth; c.classList.add("is-stop"); K.sound.play("stop", state.floor);
  }

  /* ── автопоказ ── */
  function later(fn, sec) { state.autoTimers.push(setTimeout(fn, sec * 1000)); }
  function stopAuto() { state.autoTimers.forEach(clearTimeout); state.autoTimers = []; if (state.autoRide) { state.autoRide = false; state.target = Math.round(state.target); } state.auto = false; }
  function arrived() {
    later(function () { if (state.phase === "ride" && state.auto && !state.picked) pick(C.auto.plan); }, C.auto.planAfter);
    later(function () { if (state.auto) calc(); }, C.auto.calcAfter);
  }
  function onIdle() {
    if (state.phase !== "ride" || state.drag != null) return;
    if (state.touched) return calc();                                 // человек выбрал и ушёл: считаем его этаж
    if (state.auto) return;
    state.auto = true; $("hint").classList.remove("is-on");
    if (Math.round(state.target) === C.auto.floor) arrived(); else state.autoRide = true;
  }

  /* ── награда: камера отъезжает, окна квартала зажигаются волной, платёж набегает ── */
  function calc() {
    if (state.phase !== "ride") return;
    stopAuto(); flow.stopIdle(); state.drag = null; cancelAnimationFrame(state.raf);
    var f = clampF(Math.round(state.target)); state.pos = state.target = f; if (f !== state.floor) setFloor(f, true); render();
    state.phase = "reward"; $("hint").classList.remove("is-on"); $("go").classList.remove("is-hot");
    var pl = planOf(state.plan), p = price(pl.id, f), main = tiny[1];
    markWindows(main.wins, f, true);
    var pin = $("pin"); pin.textContent = f; pin.style.left = (820 * TINY + 6) + "px"; pin.style.top = ((main.t.yTop(f) + P / 2) * TINY - 65) + "px";
    $("calcCap").textContent = T.calcCap; $("calcSub").innerHTML = fill(T.calcSub, { full: pl.full, m: pl.m, price: money(p) });
    headline(fill(T.headlineReward, { f: f })); stageEl.classList.add("is-reward"); K.sound.play("reward");
    var top = Math.max.apply(null, tiny.map(function (t) { return t.t.N; }));
    for (var fl = 2; fl <= top; fl++) (function (fl) {                 // волна окон снизу вверх
      setTimeout(function () {
        tiny.forEach(function (t, ti) { var m = t.wins[fl]; if (!m) return; Object.keys(m).forEach(function (s, si) { if ((fl * 7 + ti * 3 + si * 5) % 5 < 3 && !m[s].classList.contains("me")) m[s].classList.add("on"); }); });
      }, 500 + (fl - 2) * 55);
    })(fl);
    var sum = pay(p, state.pv), t0 = performance.now() + 900, ms = C.seconds.count * 1000, lastTick = 0;
    $("calcSum").textContent = "0";
    (function count() {
      if (state.phase !== "reward") return;
      var now = performance.now(), k = Math.max(0, Math.min(1, (now - t0) / ms)), e = 1 - Math.pow(1 - k, 3);
      $("calcSum").textContent = money(sum * e);
      if (k > 0 && k < 1 && now - lastTick > 70) { lastTick = now; K.sound.play("count", e); }
      if (k < 1) requestAnimationFrame(count); else K.sound.play("sum");
    })();
    setTimeout(final, q("reward", C.seconds.reward) * 1000);
  }

  /* ── оффер: карточка квартиры, живой расчёт, личный QR ── */
  function showPay(bump) {
    var p = price(state.plan, state.floor), b = $("sumNum");
    b.innerHTML = money(pay(p, state.pv)) + " <small>₽</small>";
    if (bump) { b.classList.remove("is-bump"); void b.offsetWidth; b.classList.add("is-bump"); }
    [].forEach.call(document.querySelectorAll("[data-pv]"), function (el) { el.classList.toggle("on", Number(el.dataset.pv) === state.pv); });
    K.qr.render($("finalQr"), K.offer.url(C.qr.baseUrl, { demo: C.demo, choice: ["f" + state.floor, state.plan, "pv" + state.pv] }), { dark: "#282d3c" });
  }
  function setPv(v) {
    if (state.phase !== "final" || C.mortgage.pv.indexOf(v) < 0 || v === state.pv) return false;
    state.pv = v; showPay(true); K.sound.play("pv", v); return true;
  }
  function final() {
    if (state.phase !== "reward") return;
    state.phase = "final";
    var f = state.floor, pl = planOf(state.plan), p = price(pl.id, f), v = C.views[viewIndex(f)];
    $("flatPlan").innerHTML = planSvg(pl.id); $("flatProj").innerHTML = T.proj;
    $("flatWhat").innerHTML = fill(T.what, { name: pl.name, m: pl.m, f: f, n: HS.floors });
    $("flatCost").textContent = money(p) + " ₽";
    $("flatTags").innerHTML = "<span>" + T.finish + "</span><span>" + v.tag + "</span>";
    $("calcSum").textContent = money(pay(p, state.pv));
    $("miniImg").src = v.file; $("miniImg").style.objectPosition = v.mini || "50% 42%";
    showPay(false);
    headline(T.headlineFinal); stageEl.classList.add("is-final"); K.sound.play("final");
  }

  /* ── касания ── */
  var lastDown = { t: 0, el: null, kind: "" };
  function down(id, x, y, target) {
    var now = performance.now(), kind = String(id).charAt(0);          // первое касание на боксе приходит дважды (pointer, потом touch)
    var dup = kind === "t" && lastDown.kind === "p" && now - lastDown.t < 600 && lastDown.el === target;
    lastDown.t = now; lastDown.el = target; lastDown.kind = dup ? "t" : kind;
    K.sound.unlock();
    if (state.phase === "final") {                                    // в финале живут только кнопки взноса
      var pv = target && target.closest ? target.closest("[data-pv]") : null;
      if (pv && !dup) setPv(Number(pv.dataset.pv));
      return;
    }
    if (state.phase !== "ride") return;
    state.touched = true; flow.touch(); stopAuto(); $("hint").classList.remove("is-on"); $("go").classList.add("is-hot");
    var el = target && target.closest ? target.closest("[data-plan], #go") : null;
    if (el) {
      if (dup) return;                                                 // кнопка уже нажата первым событием пары
      el.classList.add("is-press"); setTimeout(function () { el.classList.remove("is-press"); }, 180);
      if (el.id === "go") { K.sound.play("press"); calc(); } else pick(el.dataset.plan);
      return;
    }
    if (x > COL_X || y < 330 || y > 2130) return;                     // лифт ведётся в колонке дома, в зоне касания
    state.drag = id; state.target = floorAt(y); $("cab").classList.add("is-grab");
  }
  function move(id, x, y) {
    if (id !== state.drag || state.phase !== "ride") return;
    flow.touch(); state.target = floorAt(y);
  }
  function up(id) {
    if (id !== state.drag) return;
    state.drag = null; $("cab").classList.remove("is-grab");
    if (state.phase !== "ride") return;
    state.target = Math.round(state.target); state.moving = true;      // кабина доезжает до целого этажа
    if (!state.picked) headline(T.headlinePlan);
    flow.touch();
  }

  /* ── запуск ── */
  function build() {
    stageEl = $("stage"); K.stage.init(stageEl);
    q = function (name, def) { var m = new RegExp("[?&]" + name + "=([\\d.]+)").exec(location.search); return m ? Number(m[1]) : def; };
    $("headline").innerHTML = T.headline; $("headline").dataset.v = T.headline;
    $("floorOf").textContent = fill(T.of, { n: HS.floors }); $("floorWord").textContent = T.floor;
    $("go").textContent = T.go; $("where").innerHTML = T.where;
    $("pvLabel").textContent = T.pvLabel; $("sumLabel").textContent = T.sumLabel;
    $("how").textContent = fill(T.how, { rate: C.mortgage.rate, years: C.mortgage.years });
    $("promoCap").textContent = T.promoCap; $("promoTitle").innerHTML = T.promoTitle; $("promoText").textContent = T.promoText;
    $("miniTag").textContent = T.mini; $("office").innerHTML = T.office; $("calcUnit").textContent = T.calcUnit;

    var t = towerSvg({ N: HS.floors, uid: "b", nums: true, sign: true });
    big = $("tower"); big.innerHTML = t.svg; big._yTop = t.yTop; wins = indexWindows(big);
    [].forEach.call(big.querySelectorAll(".num"), function (n) { nums[n.getAttribute("data-n")] = n; });

    /* квартал для награды: три дома от земли до крыши, средний — наш */
    [[300, C.neighbours[0]], [850, HS.floors], [1400, C.neighbours[1]]].forEach(function (a, i) {
      var tt = towerSvg({ N: a[1], uid: "q" + i, sign: i === 1, flat: true, k: TINY }), d = document.createElement("div");
      d.className = "tw " + (i === 1 ? "main" : "side"); d.style.cssText = "left:" + a[0] + "px;top:" + (GROUND - tt.ground * TINY) + "px";
      d.innerHTML = tt.svg + (i === 1 ? '<div class="pin" id="pin"></div>' : ""); $("quarter").appendChild(d);
      tiny.push({ el: d, t: tt, wins: indexWindows(d) });
    });

    C.plans.forEach(function (p) {
      var el = document.createElement("div"); el.className = "plan" + (p.id === state.plan ? " on" : ""); el.dataset.plan = p.id;
      el.innerHTML = planSvg(p.id) + "<i>" + p.name + "</i><u>" + p.m + " м²</u>"; $("plans").appendChild(el);
    });
    C.mortgage.pv.forEach(function (v) { var el = document.createElement("span"); el.dataset.pv = v; el.textContent = v + "%"; $("pv").appendChild(el); });
    C.views.forEach(function (v) { var im = document.createElement("img"); im.alt = ""; im.src = v.file; $("win").insertBefore(im, $("winBar")); views.push(im); });   // верхние виды лежат поверх нижних

    var hint = $("hint"); hint.style.top = (cabY(HS.start) - 20) + "px";
    setFloor(HS.start, true); render();

    K.pointers.bind(stageEl, { down: down, move: move, up: up });
    state.raf = requestAnimationFrame(frame);

    // ?idle=N, ?auto=N — секунды до автопоказа и до принудительного расчёта; ?reward=N — длительность награды
    var idle = q("idle", C.seconds.idle), auto = q("auto", C.seconds.calcMax);
    flow = K.flow.create({ idleMs: idle * 1000, onIdle: onIdle });
    flow.at(Math.min(C.seconds.hint, idle - 0.5), function () { if (!state.touched && !state.auto && state.phase === "ride") $("hint").classList.add("is-on"); });
    flow.at(auto, calc);                                              // к этой секунде расчёт запускается в любом случае
  }

  window.Estate = { debug: { state: state, price: price, pay: pay, cabY: cabY, pick: pick, calc: calc, setPv: setPv,
    setFloor: function (f) { state.target = state.pos = clampF(f); setFloor(clampF(Math.round(f)), true); render(); return state.floor; } } };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build); else build();
})();
