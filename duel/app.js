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
/* Настройки демо «Дуэль» в стиле вымышленного оператора МСТ. Всё, что меняется под бренд, лежит здесь.
   Демо некоммерческое, для показа рекламодателям; подарки условные. */
window.DUEL_CONFIG = {
  demo: "duel",
  text: {
    headline: "Кто быстрее<br>поймает <em>сеть?</em>",
    headlineWin: { a: "Красный<br>поймал <em>5G!</em>", b: "Синий<br>поймал <em>5G!</em>", tie: "Ничья:<br>оба с <em>5G!</em>" },
    headlineFinal: "Заберите<br><em>гигабайты</em>", headlineFinalSolo: "Забери<br><em>гигабайты</em>",
    players: { a: "игрок 1", b: "игрок 2" }, bot: "бот МСТ",
    join: "коснись,<br>чтобы играть", joinSub: { a: "один — против бота", b: "вдвоём интереснее" },
    win: "победа", good: "хорошая игра", tie: "ничья",
    unit: "Мбит/с", gb: "ГБ", gift: "в подарок при переходе в МСТ со своим номером", scan: "наведи камеру",
    friendTitle: "Позови<br>друга", friendText: "вдвоём интереснее: каждому свой подарок",
    where: "<b>Салон МСТ — 1 этаж</b> · рядом с эскалатором",
  },
  // рука; бездействие до автопоказа; гонка длится не дольше; через сколько пустое поле берёт бот; награда до оффера
  seconds: { hint: 3, idle: 5, race: 12, botAfter: 1.2, reward: 2.5 },
  goal: 12,                                          // сигналов до победы
  /* сигналы: жизнь; пауза между появлениями в начале и в конце гонки; радиус попадания; поле (в координатах левого игрока) */
  signal: { life: 1.3, gapFrom: 0.85, gapTo: 0.55, hit: 200, x: [300, 860], y: [760, 1900] },
  bot: { delay: [0.5, 0.9], miss: 0.22 },            // бот: задержка реакции и доля пропусков
  speeds: [0, 40, 120, 240, 420, 900],               // скорость на телефоне по числу полосок
  gift: { win: 30, other: 15 },
  qr: { baseUrl: "https://example.com/" },
};

;
/* sounds.js */
/* Звуки «Дуэли» — свой набор: связь. У каждого игрока свой голос (красный — звонкий синус, синий — мягкий треугольник
   октавой ниже), тон растёт с каждым пойманным сигналом; появление сигнала — короткий «пик»; победа — гудки соединения
   и перебор; оффер — сигнал уведомления. Всё синтезируется в браузере. */
(function () {
  "use strict";
  var S = window.OmKit.sound, SCALE = [0, 2, 4, 7, 9];
  function note(base, n) { return base * Math.pow(2, (SCALE[n % 5] + 12 * Math.floor(n / 5)) / 12); }
  function tone(ctx, out, type, f, at, dur, vol) {
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f, at);
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g); g.connect(out); o.start(at); o.stop(at + dur + 0.03);
  }
  S.define("spawn", function (t, a, ctx, out) { tone(ctx, out, "sine", 1760, t, 0.05, 0.05); });
  S.define("hit", function (t, a, ctx, out) {
    a = a || {}; var n = (a.n || 1) - 1;
    if (a.side === "b") { tone(ctx, out, "triangle", note(262, n), t, 0.3, 0.22); tone(ctx, out, "triangle", note(262, n) * 2, t, 0.1, 0.07); }
    else { tone(ctx, out, "sine", note(392, n), t, 0.3, 0.2); tone(ctx, out, "sine", note(392, n) * 3, t, 0.06, 0.05); }
  });
  S.define("win", function (t, a, ctx, out) {                        // два гудка соединения и перебор вверх
    [0, 0.28].forEach(function (d) { tone(ctx, out, "sine", 425, t + d, 0.2, 0.14); tone(ctx, out, "sine", 850, t + d, 0.2, 0.05); });
    [0, 2, 4, 7, 9, 12, 16].forEach(function (s, i) { tone(ctx, out, "triangle", 523 * Math.pow(2, s / 12), t + 0.6 + i * 0.07, 0.4, 0.1); });
  });
  S.define("final", function (t, a, ctx, out) { tone(ctx, out, "sine", 1319, t + 0.15, 0.25, 0.1); tone(ctx, out, "sine", 1760, t + 0.3, 0.5, 0.1); });
})();

;
/* duel.js */
/* «Дуэль» — сцена: экран пополам, слева красный игрок (a), справа синий (b). В обоих полях одновременно и зеркально
   вспыхивают сигналы; кто быстрее касается своих, тот раньше «ловит сеть». Пустое поле берёт бот; подошедший человек
   забирает его касанием. Проигрыша нет: подарок получают оба.
   Зависит от OmKit.stage, flow, offer, qr, sound, pointers и window.DUEL_CONFIG. */
(function () {
  "use strict";
  var K = window.OmKit, C = window.DUEL_CONFIG, T = C.text, SEC = C.seconds, SG = C.signal;
  var $ = function (id) { return document.getElementById(id); };
  var SIDES = ["a", "b"];
  var WAVE = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"><path d="M4.5 9.5a11 11 0 0 1 15 0"/><path d="M7.5 13a6.6 6.6 0 0 1 9 0"/><circle cx="12" cy="17.2" r="1.7" fill="#fff" stroke="none"/></svg>';

  var state = {
    phase: "wait",              // wait → race → reward → final
    touched: false, demo: false,                         // demo — автопоказ: играют два бота
    t0: 0,                                               // когда началась гонка, мс
    p: { a: { score: 0, human: false, bot: false }, b: { score: 0, human: false, bot: false } },
    signals: [],                                         // живые сигналы: {id, side, x, y, el, dead, botTimer}
    winner: null, n: 0, seed: 7,
  };
  var flow, stageEl, q, timers = [];

  function later(fn, sec) { var id = setTimeout(fn, sec * 1000); timers.push(id); return id; }
  function rnd() { state.seed = (state.seed * 16807) % 2147483647; return (state.seed - 1) / 2147483646; }   // свой генератор: бот и раскладка повторяемы
  function headline(html) { var h = $("headline"); h.innerHTML = html; h.classList.remove("is-new"); void h.offsetWidth; h.classList.add("is-new"); }

  /* ── счёт и телефоны ── */
  function show(side) {
    var p = state.p[side], k = Math.min(1, p.score / C.goal), bars = p.score >= C.goal ? 5 : Math.floor(k * 5);
    $("score" + side).firstChild.nodeValue = p.score;
    [].forEach.call($("bars" + side).children, function (b, i) { b.classList.toggle("on", i < bars); });
    var f = k * 5, i0 = Math.min(4, Math.floor(f)), sp = C.speeds[i0] + (C.speeds[i0 + 1] - C.speeds[i0]) * (f - i0);
    $("spd" + side).firstChild.nodeValue = Math.round(sp);
    $("phone" + side).classList.toggle("full", bars >= 5);
    var lead = state.p.a.score === state.p.b.score ? null : state.p.a.score > state.p.b.score ? "a" : "b";
    SIDES.forEach(function (s) { $("field" + s).classList.toggle("lead", s === lead); });
  }
  function label(side) { var p = state.p[side], w = $("who" + side); w.textContent = p.bot ? T.bot : T.players[side]; w.classList.toggle("bot", p.bot); }

  /* ── сигналы ── */
  function spawn() {
    if (state.phase !== "race") return;
    var x = SG.x[0] + rnd() * (SG.x[1] - SG.x[0]), y = SG.y[0] + rnd() * (SG.y[1] - SG.y[0]), n = ++state.n;
    SIDES.forEach(function (side) {                                   // одна и та же точка в обоих полях, зеркально
      var el = document.createElement("div"), s = { id: n, side: side, x: side === "a" ? x : 2160 - x, y: y, el: el, dead: false };
      el.className = "sig " + side; el.style.cssText = "left:" + s.x + "px;top:" + s.y + "px;--life:" + SG.life + "s"; el.innerHTML = WAVE + "<i></i>";
      stageEl.appendChild(el); state.signals.push(s);
      s.lifeTimer = later(function () { expire(s); }, SG.life);
      if (state.p[side].bot) botAim(s);
    });
    K.sound.play("spawn");
    var k = Math.min(1, (performance.now() - state.t0) / (SEC.race * 1000));
    later(spawn, SG.gapFrom + (SG.gapTo - SG.gapFrom) * k);            // темп растёт к концу
  }
  function drop(s, cls) {
    if (s.dead) return false;
    s.dead = true; clearTimeout(s.lifeTimer); clearTimeout(s.botTimer);
    state.signals.splice(state.signals.indexOf(s), 1);
    s.el.classList.add(cls); setTimeout(function () { if (s.el.parentNode) s.el.parentNode.removeChild(s.el); }, 320);
    return true;
  }
  function expire(s) { drop(s, "is-gone"); }
  function catchSig(s) {
    if (state.phase !== "race" || !drop(s, "is-hit")) return false;
    var p = state.p[s.side]; p.score++;
    var plus = document.createElement("div"); plus.className = "plus " + s.side; plus.textContent = "+1"; plus.style.cssText = "left:" + (s.x + 110) + "px;top:" + (s.y - 210) + "px";
    stageEl.appendChild(plus); setTimeout(function () { if (plus.parentNode) plus.parentNode.removeChild(plus); }, 720);
    var sc = $("score" + s.side); sc.classList.add("is-bump"); setTimeout(function () { sc.classList.remove("is-bump"); }, 150);
    show(s.side); K.sound.play("hit", { side: s.side, n: p.score });
    if (p.score >= C.goal) finish();
    return true;
  }
  function botAim(s) {                                                // бот: ловит с задержкой и иногда пропускает
    if (rnd() < C.bot.miss) return;
    s.botTimer = later(function () { if (state.p[s.side].bot) catchSig(s); }, C.bot.delay[0] + rnd() * (C.bot.delay[1] - C.bot.delay[0]));
  }
  function setBot(side, on) {
    var p = state.p[side]; if (p.bot === on) return;
    p.bot = on; label(side);
    if (on) state.signals.forEach(function (s) { if (s.side === side) botAim(s); });
    else state.signals.forEach(function (s) { if (s.side === side) clearTimeout(s.botTimer); });
  }

  /* ── гонка ── */
  function start(demo) {
    if (state.phase !== "wait") return;
    state.phase = "race"; state.t0 = performance.now(); state.demo = !!demo;
    SIDES.forEach(function (s) { $("join" + s).classList.add("is-off"); $("hint" + s).classList.remove("is-on"); });
    if (demo) SIDES.forEach(function (s) { setBot(s, true); });
    else later(function () { if (state.phase === "race") SIDES.forEach(function (s) { if (!state.p[s].human) setBot(s, true); }); }, SEC.botAfter);   // пустое поле берёт бот
    spawn();
    later(finish, q("race", SEC.race));
  }
  function finish() {
    if (state.phase !== "race") return;
    state.phase = "reward"; flow.stopIdle();
    state.signals.slice().forEach(function (s) { drop(s, "is-gone"); });
    var a = state.p.a.score, b = state.p.b.score, w = a === b ? "tie" : a > b ? "a" : "b"; state.winner = w;
    SIDES.forEach(function (s) {
      var won = w === "tie" || w === s, c = $("crown" + s);
      c.textContent = w === "tie" ? T.tie : won ? T.win : T.good; c.classList.toggle("light", !won);
      $("phone" + s).classList.toggle("win", won);
      if (won) { [].forEach.call($("bars" + s).children, function (i) { i.classList.add("on"); }); $("phone" + s).classList.add("full"); $("spd" + s).firstChild.nodeValue = C.speeds[5]; }
    });
    var wv = $("waves"), cx = w === "b" ? 1585 : 575, col = w === "b" ? "0,124,255" : "255,0,50";
    wv.innerHTML = [1500, 1150, 800].map(function (d, i) { return '<i style="left:' + (cx - d / 2) + "px;top:" + (2855 - d / 2) + "px;width:" + d + "px;height:" + d + "px;box-shadow:inset 0 0 0 10px rgba(" + col + "," + (0.1 + i * 0.07) + ");animation-delay:" + (i * 0.25) + 's"></i>'; }).join("");
    headline(T.headlineWin[w]); stageEl.classList.add("is-reward"); K.sound.play("win");
    later(final, q("reward", SEC.reward));
  }
  /* ── оффер: каждому свой билет и свой QR; против бота — один билет ── */
  function final() {
    if (state.phase !== "reward") return;
    state.phase = "final";
    var w = state.winner, a = state.p.a, b = state.p.b, humans = (a.human ? 1 : 0) + (b.human ? 1 : 0);
    SIDES.forEach(function (s) {
      var p = state.p[s], tk = $("tk" + s), won = w === "tie" || w === s, mine = p.human || humans === 0;   // автопоказ: показываем оба билета
      if (!mine) { tk.className = "tk fin friend " + s; $("cap" + s).textContent = T.bot; $("big" + s).innerHTML = T.friendTitle; $("gift" + s).textContent = T.friendText; return; }
      var gb = won ? C.gift.win : C.gift.other;
      tk.className = "tk fin " + s + (won ? " win" : " other");
      $("cap" + s).textContent = (w === "tie" ? T.tie : won ? T.win : T.good) + (won ? " · " + (s === "a" ? a.score + " : " + b.score : b.score + " : " + a.score) : "");
      $("big" + s).innerHTML = gb + " <small>" + T.gb + "</small>"; $("gift" + s).textContent = T.gift; $("scan" + s).textContent = T.scan;
      K.qr.render($("qr" + s), K.offer.url(C.qr.baseUrl, { demo: C.demo, choice: [s, a.score + "-" + b.score], percent: gb }), { dark: "#1d2023" });
    });
    headline(humans === 1 ? T.headlineFinalSolo : T.headlineFinal); stageEl.classList.add("is-final"); K.sound.play("final");
  }

  /* ── касания: сторона экрана — игрок ── */
  function down(id, x, y) {
    K.sound.unlock();
    if (state.phase !== "wait" && state.phase !== "race") return;
    if (y < 470 || y > 2130) return;
    var side = x < 1080 ? "a" : "b", p = state.p[side];
    state.touched = true; flow.touch();
    if (!p.human) { p.human = true; setBot(side, false); }             // человек забирает поле у бота
    if (state.demo) { state.demo = false; }
    if (state.phase === "wait") return start(false);
    var best = null, bd = SG.hit;
    state.signals.forEach(function (s) { if (s.side !== side) return; var d = Math.sqrt((s.x - x) * (s.x - x) + (s.y - y) * (s.y - y)); if (d < bd) { bd = d; best = s; } });
    if (best) catchSig(best);                                          // дубль первого касания безвреден: сигнал уже пойман
  }

  /* ── запуск ── */
  function build() {
    stageEl = $("stage"); K.stage.init(stageEl);
    q = function (name, def) { var m = new RegExp("[?&]" + name + "=([\\d.]+)").exec(location.search); return m ? Number(m[1]) : def; };
    $("headline").innerHTML = T.headline; $("where").innerHTML = T.where;
    SIDES.forEach(function (s) {
      label(s); $("join" + s).innerHTML = "<b>" + T.join + "</b>" + T.joinSub[s];
      for (var b = "", i = 0; i < 5; i++) b += '<i style="height:' + (30 + i * 17.5) + '%"></i>';
      $("bars" + s).innerHTML = b; $("unit" + s).textContent = T.unit; show(s);
    });
    K.pointers.bind(stageEl, { down: down });

    // ?idle=N — секунды до автопоказа; ?race=N — длительность гонки; ?reward=N — награды
    var idle = q("idle", SEC.idle);
    flow = K.flow.create({ idleMs: idle * 1000, onIdle: function () { if (state.phase === "wait") start(true); } });
    flow.at(Math.min(SEC.hint, idle - 0.5), function () { if (state.phase === "wait") SIDES.forEach(function (s) { $("hint" + s).classList.add("is-on"); }); });
  }

  window.Duel = { debug: { state: state, start: start, finish: finish, catchAny: function (side) { var s = state.signals.filter(function (x) { return x.side === side; })[0]; return s ? catchSig(s) : false; } } };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build); else build();
})();
