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
/* Настройки демо «Построй башню» в стиле вымышленной сети детских товаров «Детская планета». Всё, что меняется под бренд,
   лежит здесь. Демо некоммерческое, для показа рекламодателям; скидки условные. */
window.TOWER_CONFIG = {
  demo: "tower",
  brand: "детская <i>планета</i>",
  text: {
    headline: "Построй<br><em>башню</em>",
    headlineReward: "Башня<br><em>готова!</em>",
    headlineFinal: "Забери<br><em>подарок</em>",
    exact: "ровно", ruler: "ростомер башни",
    pill: "Коснись — кубик упадёт",
    ok: "Ровно! ★", near: "Почти!",
    total: "{ok} из {all} ровно",
    offerCap: "твоя скидка", offerWhat: "на игрушки и конструкторы",
    scan: "наведи камеру на планету →", scanNote: "{ok} из {all} кубиков ровно · скидка действует сегодня",
    where: "<b>Детская планета — 2 этаж</b> · рядом с фудкортом",
  },
  /* кубики снизу вверх: буква и цвет. Сверху вниз читается слово */
  cubes: [["К", "#ff3b4f"], ["О", "#ffb800"], ["Р", "#22b85c"], ["А", "#00b4ea"], ["Д", "#0575f5"], ["О", "#8a4dff"], ["П", "#ff3b4f"]],
  /* ширина первого кубика и наименьшая; keep — какая доля кубика остаётся при любом промахе; «ровно» — сдвиг не больше exact px; размах крана от центра; период качания
     на первом и последнем кубике, с; ускорение падения, px/с² */
  game: { width: 560, minWidth: 300, keep: 0.72, exact: 25, swing: 520, periodFrom: 2.3, periodTo: 1.5, gravity: 9000 },
  // рука; бездействие до автопоказа; сколько кубик ждёт касания, прежде чем упасть сам; после этой секунды кубики
  // не ждут вовсе; награда до оффера
  seconds: { hint: 3, idle: 5, hold: 1.8, rush: 12, reward: 3.2 },
  auto: { offsets: [0, 0, 48, 0, -56, 0, 0], lazy: 40 },   // автопоказ: сдвиг каждого кубика; lazy — сдвиг, когда кубик упал сам
  tiers: [{ min: 0, percent: 10 }, { min: 3, percent: 15 }, { min: 5, percent: 20 }],   // ровных попаданий → скидка
  qr: { baseUrl: "https://example.com/" },
};

;
/* sounds.js */
/* Звуки «Построй башню» — свой набор: детская комната. Щелчок захвата крана; деревянный стук кубика (каждый следующий
   выше тоном); ксилофон за «ровно»; треск отломанного края; ксилофонная гамма по буквам слова; свист ракеты;
   в оффере — музыкальная шкатулка. Всё синтезируется в браузере. */
(function () {
  "use strict";
  var S = window.OmKit.sound;
  function noise(ctx, sec) {
    var b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * sec), ctx.sampleRate), d = b.getChannelData(0);
    for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  function tone(ctx, out, type, f0, f1, at, dur, vol) {
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, at); if (f1) o.frequency.exponentialRampToValueAtTime(f1, at + dur);
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g); g.connect(out); o.start(at); o.stop(at + dur + 0.03);
  }
  function burst(ctx, out, type, f0, f1, q, at, dur, vol) {
    var s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise(ctx, dur + 0.03); f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, at); if (f1) f.frequency.exponentialRampToValueAtTime(f1, at + dur);
    g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(vol, at + Math.min(0.02, dur / 3)); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    s.connect(f); f.connect(g); g.connect(out); s.start(at);
  }
  var SCALE = [523, 587, 659, 784, 880, 1047, 1175];          // до-ре-ми-соль-ля-до-ре: башня растёт — нота выше
  function xylo(ctx, out, f, at, vol) { tone(ctx, out, "sine", f, 0, at, 0.5, vol); tone(ctx, out, "sine", f * 4, 0, at, 0.12, vol * 0.3); }
  S.define("release", function (t, a, ctx, out) { burst(ctx, out, "highpass", 2400, 0, 0.8, t, 0.03, 0.18); tone(ctx, out, "square", 240, 160, t, 0.05, 0.05); });
  /* дерево: низкий удар и короткий «ток» поверх */
  S.define("knock", function (t, i, ctx, out) {
    var f = 150 + (i || 0) * 16;
    tone(ctx, out, "sine", f * 1.6, f, t, 0.16, 0.5); tone(ctx, out, "triangle", f * 5.2, f * 4.6, t, 0.045, 0.2); burst(ctx, out, "bandpass", 900, 0, 1.5, t, 0.04, 0.2);
  });
  S.define("bell", function (t, i, ctx, out) { var f = SCALE[(i || 0) % SCALE.length]; xylo(ctx, out, f, t + 0.05, 0.22); xylo(ctx, out, f * 1.5, t + 0.15, 0.18); });
  S.define("crack", function (t, i, ctx, out) { burst(ctx, out, "bandpass", 1700, 600, 2.5, t + 0.03, 0.09, 0.3); burst(ctx, out, "highpass", 3000, 0, 0.7, t + 0.07, 0.03, 0.15); });
  S.define("letter", function (t, i, ctx, out) { xylo(ctx, out, SCALE[SCALE.length - 1 - ((i || 0) % SCALE.length)] * 2, t, 0.16); });
  /* ракета: шум разгоняется вверх и свист уходит */
  S.define("rocket", function (t, a, ctx, out) {
    burst(ctx, out, "bandpass", 300, 3200, 0.9, t, 1.3, 0.3); tone(ctx, out, "sine", 500, 2600, t + 0.15, 1.1, 0.08);
  });
  S.define("offer", function (t, a, ctx, out) { [1047, 1319, 1568, 2093, 1568, 2093].forEach(function (f, i) { xylo(ctx, out, f, t + i * 0.13, 0.13); }); });
})();

;
/* tower.js */
/* «Построй башню» — сцена: под потолком кран возит кубик влево-вправо, касание в любом месте роняет его на башню.
   Встал ровно — кубик целый и звёздочка на ростомере; со сдвигом — свесившийся край отламывается, кубик становится уже,
   и следующий такой же ширины. Мимо башни уронить нельзя. Семь кубиков читаются сверху вниз как слово, с вершины стартует
   ракета; скидка зависит от числа ровных попаданий, минимум есть у всех.
   Зависит от OmKit.stage, flow, offer, qr, sound, pointers и window.TOWER_CONFIG. */
(function () {
  "use strict";
  var K = window.OmKit, C = window.TOWER_CONFIG, T = C.text, SEC = C.seconds, G = C.game, N = C.cubes.length;
  var $ = function (id) { return document.getElementById(id); };
  var CX = 1080, FLOOR = 3480, CH = 270, HOLD_Y = 860, TOUCH = [400, 2030];

  var state = {
    phase: "play",              // play → reward → final
    touched: false, auto: false,
    idx: 0,                     // какой по счёту кубик сейчас в кране или падает
    ok: 0, results: [],         // ровных попаданий; по кубикам: true — ровно
    tower: [],                  // поставленные кубики: {cx, w, el}
    cur: null,                  // кубик в работе: {el, w, x, y, vy, st: "pop" | "held" | "fall", since}
    x: CX, ph: -Math.PI / 2, prevX: CX,   // тележка крана
  };
  var flow, stageEl, cubesEl, q, last = 0;

  function fill(s, o) { return s.replace(/\{(\w+)\}/g, function (m, k) { return o[k]; }); }
  function renew(el, cls) { cls = cls || "is-new"; el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }
  function headline(html) { var h = $("headline"); h.innerHTML = html; renew(h); }
  function place(el, cx, w, y, rot) { el.style.width = w + "px"; el.style.transform = "translate3d(" + (cx - w / 2).toFixed(1) + "px," + y.toFixed(1) + "px,0)" + (rot ? " rotate(" + rot.toFixed(1) + "deg)" : ""); }
  function topOf(i) { return FLOOR - CH * (i + 1); }
  function under() { return state.tower.length ? state.tower[state.tower.length - 1] : { cx: CX, w: G.width }; }   // на что ставим
  function period() { return G.periodFrom + (G.periodTo - G.periodFrom) * state.idx / (N - 1); }

  /* ── кубик в кране ── */
  function spawn() {
    var c = C.cubes[state.idx], el = document.createElement("div");
    el.className = "cube tw is-in"; el.textContent = c[0]; el.style.background = c[1]; cubesEl.appendChild(el);
    state.cur = { el: el, w: under().w, x: state.x, y: HOLD_Y, vy: 0, st: "pop", since: performance.now() };
    place(el, state.x, state.cur.w, HOLD_Y); $("trolley").classList.remove("is-open");
  }
  function drop() {
    var c = state.cur; if (!c || c.st !== "held" || state.phase !== "play") return false;
    c.st = "fall"; c.vy = 0; $("trolley").classList.add("is-open"); $("ghost").classList.remove("is-on");
    $("hint").classList.remove("is-on"); $("pill").classList.add("is-off"); K.sound.play("release");
    return true;
  }
  function tag(kind, cx, w, y) {
    var t = document.createElement("div"); t.className = "tag pop " + kind; t.textContent = kind === "ok" ? T.ok : T.near;
    var right = cx + w / 2 + 70; t.style.transform = "translate3d(" + (right < 1560 ? right : cx - w / 2 - 520) + "px," + (y + 70) + "px,0)";
    stageEl.appendChild(t); setTimeout(function () { t.remove(); }, 1050);
  }
  function chipOff(color, left, w, y, dir) {              // отломанный край: падает, крутится, гаснет
    var el = document.createElement("div"); el.className = "chipoff"; el.style.background = color; el.style.width = w + "px";
    el.style.borderRadius = dir > 0 ? "0 44px 44px 0" : "44px 0 0 44px"; el.style.zIndex = 6; stageEl.appendChild(el);
    var fall = FLOOR + 400 - y;
    if (el.animate) {
      el.animate([{ transform: "translate(" + left + "px," + y + "px) rotate(0deg)", opacity: 0.95 },
        { transform: "translate(" + (left + dir * 170) + "px," + (y + fall) + "px) rotate(" + dir * 150 + "deg)", opacity: 0 }],
        { duration: 500 + fall * 0.22, easing: "cubic-bezier(.4,0,.9,.5)" }).onfinish = function () { el.remove(); };
    } else el.remove();
  }
  function land() {
    var c = state.cur, u = under(), i = state.idx, y = topOf(i), off = c.x - u.cx, exact = Math.abs(off) <= G.exact, cx, w = c.w;
    if (exact) cx = u.cx;
    else if (i === 0) cx = Math.max(u.cx - 220, Math.min(u.cx + 220, c.x));   // первый кубик встаёт на основание целым, где уронили
    else {
      var l = Math.max(c.x - w / 2, u.cx - u.w / 2), r = Math.min(c.x + w / 2, u.cx + u.w / 2), nw = r - l, dir = off > 0 ? 1 : -1;
      var least = Math.max(G.minWidth, w * G.keep);                                                     // за один раз срезает не больше доли кубика
      if (nw < least) { nw = least; l = dir > 0 ? u.cx + u.w / 2 - nw : u.cx - u.w / 2; }                 // промах: встаёт на край
      var cut = Math.min(w - nw, 260);
      if (cut > 4) chipOff(C.cubes[i][1], dir > 0 ? l + nw : l - cut, cut, y, dir);
      cx = l + nw / 2; w = nw;
    }
    place(c.el, cx, w, y); renew(c.el, "is-land"); c.el.classList.remove("is-in");
    state.tower.push({ cx: cx, w: w, el: c.el }); state.results.push(exact); state.cur = null;
    var tick = $("tick-" + i); tick.classList.add("on");
    if (exact) { state.ok++; tick.classList.add("star"); $("ptsNum").textContent = state.ok; renew($("pts")); }
    tag(exact ? "ok" : "near", cx, w, y);
    K.sound.play("knock", i); K.sound.play(exact ? "bell" : "crack", i);
    state.idx++;
    if (state.idx >= N) setTimeout(reward, 550); else setTimeout(function () { if (state.phase === "play") spawn(); }, 260);
  }

  /* ── кадр: кран ездит, кубик висит или падает ── */
  function frame(now) {
    var dt = Math.min(0.05, (now - (last || now)) / 1000); last = now;
    if (state.phase === "play") {
      state.prevX = state.x; state.ph += dt * 2 * Math.PI / period(); state.x = CX + G.swing * Math.sin(state.ph);
      $("trolley").style.transform = "translate3d(" + (state.x - 150).toFixed(1) + "px,0,0)";
      var c = state.cur;
      if (c && c.st === "pop" && now - c.since > 220) { c.st = "held"; c.since = now; }
      if (c && c.st !== "fall") {
        c.x = state.x; place(c.el, c.x, c.w, HOLD_Y);
        if (state.idx === 0 && !state.auto) { var g = $("ghost"); g.classList.add("is-on"); place(g, c.x, c.w, 0); }
        if (c.st === "held") {
          var u = under(), held = (now - c.since) / 1000, target = null;
          if (state.auto) target = u.cx + (C.auto.offsets[state.idx] || 0);
          else if (state.touched && (held > SEC.hold || flow.elapsed() > SEC.rush)) target = u.cx + C.auto.lazy;   // человек замер — кубик падает сам
          if (target !== null && held > 0.15 && (state.prevX - target) * (state.x - target) <= 0) { c.x = target; place(c.el, c.x, c.w, HOLD_Y); drop(); }
        }
      } else if (c) {
        c.vy += G.gravity * dt; c.y += c.vy * dt;
        var y = topOf(state.idx);
        if (c.y >= y) land(); else place(c.el, c.x, c.w, c.y);
      }
    }
    requestAnimationFrame(frame);
  }

  /* ── награда и оффер ── */
  function reward() {
    if (state.phase !== "play") return;
    state.phase = "reward"; stageEl.classList.add("is-reward"); headline(T.headlineReward);
    var top = state.tower[N - 1], rocket = $("rocket"), y0 = topOf(N - 1) - 500;
    state.tower.slice().reverse().forEach(function (t, i) { setTimeout(function () { renew(t.el, "is-flash"); K.sound.play("letter", i); }, 150 + i * 130); });   // «П-О-Д-А-Р-О-К» сверху вниз
    rocket.style.left = top.cx - 150 + "px"; rocket.style.top = y0 + "px";
    setTimeout(function () { rocket.classList.add("is-on"); }, 300);
    setTimeout(function () {
      rocket.classList.remove("is-on"); rocket.classList.add("is-fly"); K.sound.play("rocket");
      [[-380, 250, 0], [340, 120, 20], [480, 500, -15], [-480, 640, 10], [200, -160, -8]].forEach(function (p, i) {
        var s = document.createElement("div"); s.className = "spark"; s.textContent = "★"; s.style.left = top.cx + p[0] - 60 + "px"; s.style.top = y0 + p[1] + "px"; s.style.rotate = p[2] + "deg"; s.style.animationDelay = i * 0.09 + "s";
        stageEl.appendChild(s); setTimeout(function () { s.remove(); }, 1900);
      });
    }, 1350);
    var total = $("total"); total.textContent = fill(T.total, { ok: state.ok, all: N });
    total.style.transform = "translate3d(" + Math.min(top.cx + top.w / 2 + 80, 1500) + "px," + (topOf(3) + 70) + "px,0)";
    setTimeout(finish, SEC.reward * 1000);
  }
  function finish() {
    if (state.phase === "final") return;
    state.phase = "final"; flow.stopIdle();
    var tier = K.offer.tier(state.ok, C.tiers), o = { ok: state.ok, all: N };
    $("offerCap").textContent = T.offerCap; $("offerBig").textContent = "−" + tier.percent + "%"; $("offerWhat").textContent = T.offerWhat;
    $("scan").textContent = T.scan; $("scanNote").textContent = fill(T.scanNote, o);
    K.qr.render($("finalQr"), K.offer.url(C.qr.baseUrl, { demo: C.demo, choice: ["ok" + state.ok], percent: tier.percent }), { dark: "#10182b" });
    var word = $("word"); word.innerHTML = "";
    C.cubes.slice().reverse().forEach(function (c, i) {
      var el = document.createElement("div"); el.className = "cube"; el.textContent = c[0]; el.style.background = c[1];
      el.style.transform = "translate3d(" + (205 + i * 252) + "px,0,0) rotate(" + ((i * 37) % 9 - 4) + "deg)"; el.style.animationDelay = 0.45 + i * 0.07 + "s"; word.appendChild(el);
    });
    stageEl.classList.remove("is-reward"); stageEl.classList.add("is-final"); headline(T.headlineFinal); K.sound.play("offer");
  }

  /* ── ввод и автопоказ ── */
  function down(id, x, y) {
    K.sound.unlock(); flow.touch();
    if (state.phase !== "play" || y < TOUCH[0] || y > TOUCH[1]) return;
    state.touched = true; state.auto = false;
    drop();
  }
  function autoplay() { if (state.phase === "play" && !state.touched) { state.auto = true; $("hint").classList.remove("is-on"); $("ghost").classList.remove("is-on"); } }

  /* ── запуск ── */
  function build() {
    stageEl = $("stage"); cubesEl = $("cubes"); K.stage.init(stageEl);
    q = function (name, def) { var m = new RegExp("[?&]" + name + "=([\\d.]+)").exec(location.search); return m ? Number(m[1]) : def; };
    $("brand").innerHTML = C.brand; $("headline").innerHTML = T.headline; $("ptsWord").textContent = T.exact;
    $("rulerCap").textContent = T.ruler; $("where").innerHTML = T.where; $("pill").innerHTML = "<span>" + T.pill + "</span>";
    var h = ""; for (var i = N - 1; i >= 0; i--) h += '<i id="tick-' + i + '" style="top:' + (CH * (N - 1 - i)) + 'px">' + (i + 1) + "</i>";
    $("ruler").innerHTML = h;
    spawn(); K.pointers.bind(stageEl, { down: down }); requestAnimationFrame(frame);

    // ?idle=N — секунды до автопоказа; ?reward=N — длительность награды
    var idle = q("idle", SEC.idle); SEC.reward = q("reward", SEC.reward);
    flow = K.flow.create({ idleMs: idle * 1000, onIdle: autoplay });
    flow.at(Math.min(SEC.hint, idle - 0.5), function () { if (state.phase === "play" && !state.touched && !state.auto) $("hint").classList.add("is-on"); });
  }

  window.Tower = { debug: { state: state, drop: function (off) { var c = state.cur; if (!c || c.st !== "held") return false; state.touched = true; state.auto = false; c.x = under().cx + (off || 0); return drop(); }, finish: finish } };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build); else build();
})();
