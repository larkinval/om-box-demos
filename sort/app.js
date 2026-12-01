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
/* Настройки демо «Разбери посылки» в стиле вымышленного маркетплейса NEON. Всё, что меняется под бренд, лежит здесь.
   Демо некоммерческое, для показа рекламодателям; баллы условные. */
window.SORT_CONFIG = {
  demo: "sort",
  text: {
    headline: "Разбери<br><em>посылки</em>",
    headlineReward: "Смена<br><em>закрыта!</em>",
    headlineFinal: "Забери<br><em>баллы</em>",
    points: "баллов", pcs: "шт.",
    bins: { a: "курьером<br>домой", b: "в пункт<br>выдачи" },
    ok: "+{n}", fix: "+{n} · исправили", robot: "забрал робот · 0",
    totalUnit: "баллов NEON", totalNote: "{n} {word} разобрано · {ok} верно", words: ["посылка", "посылки", "посылок"], bonus: "до {min} баллов добавил NEON",
    resultCap: "твой результат", resultText: "Наведи камеру или назови код в пункте NEON — начислим на первый заказ",
    codeLabel: "код для получения", ptsLabel: "баллов на заказ", scan: "наведи камеру →",
    sum: { a: "курьером домой", b: "в пункт выдачи" },
    where: "<b>Пункт NEON — 1 этаж</b> · у главного входа",
  },
  // рука; бездействие до автопоказа; длительность смены; не позже этой секунды лента встаёт; награда до оффера
  seconds: { hint: 3, idle: 5, play: 12, hardStop: 18, reward: 2.6 },
  /* лента: скорость до игры, в начале и в конце смены (px/с); расстояние между посылками; радиус захвата */
  belt: { idle: 200, from: 300, to: 520, gap: 540, grab: 210 },
  points: { ok: 50, fix: 20, min: 300 },
  kinds: ["box", "bag", "env"],
  auto: { wrongEvery: 4 },                           // автопоказ: каждую четвёртую робот кладёт «не туда» и исправляет
  qr: { baseUrl: "https://example.com/" },
};

;
/* sounds.js */
/* Звуки «Разбери посылки» — свой набор: склад. Шорох картона, когда берёшь посылку; «пик» сканера за верную; двойной
   низкий сигнал, когда робот исправляет; глухой стук о стопку; гудок робота в конце ленты; в награду — счётчик
   сканера и аккорд. Всё синтезируется в браузере. */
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
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g); g.connect(out); o.start(at); o.stop(at + dur + 0.03);
  }
  function hiss(ctx, out, type, f0, f1, at, dur, vol, q) {
    var s = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise(ctx, dur + 0.05); fl.type = type; fl.Q.value = q || 0.8;
    fl.frequency.setValueAtTime(f0, at); if (f1) fl.frequency.exponentialRampToValueAtTime(f1, at + dur);
    g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(vol, at + Math.min(0.03, dur / 4)); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    s.connect(fl); fl.connect(g); g.connect(out); s.start(at); s.stop(at + dur + 0.05);
  }
  S.define("grab", function (t, a, ctx, out) { hiss(ctx, out, "bandpass", 1800, 900, t, 0.09, 0.16, 1.2); });
  S.define("ok", function (t, a, ctx, out) { tone(ctx, out, "square", 1960, 0, t, 0.09, 0.07); tone(ctx, out, "sine", 2940, 0, t, 0.12, 0.06); });
  S.define("fix", function (t, a, ctx, out) { tone(ctx, out, "square", 660, 0, t, 0.08, 0.07); tone(ctx, out, "square", 660, 0, t + 0.13, 0.08, 0.07); });
  S.define("thud", function (t, a, ctx, out) { tone(ctx, out, "sine", 140, 70, t, 0.12, 0.4); hiss(ctx, out, "lowpass", 700, 250, t, 0.07, 0.18); });
  S.define("robot", function (t, a, ctx, out) { tone(ctx, out, "sawtooth", 220, 110, t, 0.2, 0.06); });
  S.define("tick", function (t, k, ctx, out) { tone(ctx, out, "square", 1400 + 900 * (k || 0), 0, t, 0.03, 0.04); });
  S.define("reward", function (t, a, ctx, out) { [523, 659, 784, 1047].forEach(function (f, i) { tone(ctx, out, "triangle", f, 0, t + 1.5 + i * 0.03, 1, 0.1); }); });
  S.define("final", function (t, a, ctx, out) { tone(ctx, out, "sine", 1175, 0, t + 0.15, 0.3, 0.1); tone(ctx, out, "sine", 1568, 0, t + 0.3, 0.6, 0.1); });
})();

;
/* sort.js */
/* «Разбери посылки» — сцена: по ленте едут посылки, палец снимает их и сбрасывает в одну из двух ячеек — «курьером
   домой» (a, синяя) или «в пункт выдачи» (b, розовая), по цвету наклейки. Верно — больше баллов, не туда — робот
   перекладывает, уехала с ленты — забирает робот. Проигрыша нет: минимум баллов достаётся всем.
   Зависит от OmKit.stage, flow, offer, qr, sound, pointers и window.SORT_CONFIG. */
(function () {
  "use strict";
  var K = window.OmKit, C = window.SORT_CONFIG, T = C.text, SEC = C.seconds, BL = C.belt, PT = C.points;
  var $ = function (id) { return document.getElementById(id); };
  var BELT_Y = 870, BIN_TOP = 1090, BIN_X = { a: 100, b: 1110 }, SIZE = 300;

  var state = {
    phase: "wait",              // wait (лента едет, смена не начата) → play → reward → final
    touched: false, auto: false,
    t0: 0, endAt: 0,            // начало и конец смены, мс
    points: 0, total: 0,
    count: { a: 0, b: 0 },      // сколько посылок лежит в ячейках
    sorted: 0, correct: 0, missed: 0,
    parcels: [], n: 0, seed: 11, lastRobotPop: 0,
  };
  var flow, stageEl, q, last = 0, drag = null;

  function fill(s, o) { return s.replace(/\{(\w+)\}/g, function (m, k) { return o[k]; }); }
  function rnd() { state.seed = (state.seed * 16807) % 2147483647; return (state.seed - 1) / 2147483646; }
  function headline(html) { var h = $("headline"); h.innerHTML = html; h.classList.remove("is-new"); void h.offsetWidth; h.classList.add("is-new"); }

  /* посылка: вид (box — коробка, bag — пакет, env — конверт) и адрес (a — домой, b — пункт выдачи) */
  function parcelSvg(kind, dest) {
    var c = dest === "a" ? "#005bff" : "#f1117e", ic = dest === "a" ? '<path d="M-20 2L0 -15l20 17"/><path d="M-14 0v18h28V0"/>' : '<path d="M0 22s17-15 17-28a17 17 0 0 0-34 0C-17 7 0 22 0 22z"/><circle cx="0" cy="-6" r="6"/>';
    function st(x, y) { return '<g transform="translate(' + x + " " + y + ')"><circle r="40" fill="' + c + '"/><g fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round">' + ic + "</g></g>"; }
    var b = kind === "box" ? '<rect x="10" y="26" width="180" height="150" rx="12" fill="#d7a468"/><rect x="10" y="26" width="180" height="42" rx="12" fill="#c38f52"/><rect x="88" y="26" width="24" height="150" fill="#f0d9b5" opacity=".85"/>' + st(142, 124)
      : kind === "bag" ? '<path d="M26 44Q100 16 174 44L186 164Q100 190 14 164Z" fill="#dfe8f7"/><path d="M26 44Q100 16 174 44L170 66Q100 42 30 66Z" fill="#c6d4ec"/><path d="M70 30Q100 4 130 30" stroke="#c6d4ec" stroke-width="12" fill="none" stroke-linecap="round"/>' + st(100, 118)
      : '<rect x="6" y="52" width="188" height="118" rx="12" fill="#f3e3c4"/><path d="M6 60L100 122L194 60" stroke="#d9c39a" stroke-width="8" fill="none"/>' + st(146, 132);
    return '<svg viewBox="0 0 200 200">' + b + "</svg>";
  }
  function place(p) { p.el.style.transform = "translate3d(" + p.x.toFixed(1) + "px," + p.y.toFixed(1) + "px,0) rotate(" + p.rot + "deg) scale(" + (p.sc || 1) + ")"; }
  function spawn(x) {
    var p = { id: ++state.n, kind: C.kinds[Math.floor(rnd() * C.kinds.length)], dest: rnd() < 0.5 ? "a" : "b", x: x, y: BELT_Y, rot: Math.round(rnd() * 10 - 5), st: "belt", el: document.createElement("div") };
    p.el.className = "par on-belt"; p.el.innerHTML = parcelSvg(p.kind, p.dest); stageEl.appendChild(p.el); place(p); state.parcels.push(p);
    return p;
  }
  function remove(p) { var i = state.parcels.indexOf(p); if (i >= 0) state.parcels.splice(i, 1); p.el.classList.add("is-gone"); setTimeout(function () { if (p.el.parentNode) p.el.parentNode.removeChild(p.el); }, 320); }
  function pop(cls, text, x, y) {
    var d = document.createElement("div"); d.className = "pop " + cls; d.textContent = text; d.style.cssText = "left:" + Math.max(40, Math.min(1500, x)) + "px;top:" + y + "px";
    stageEl.appendChild(d); setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 920);
  }
  function score(n) {
    state.points += n; var e = $("pts"); e.firstChild.nodeValue = state.points; e.classList.remove("is-bump"); void e.offsetWidth; e.classList.add("is-bump");
  }

  /* ── ячейки ── */
  function slot(side, i) { var c = i % 3, r = Math.floor(i / 3); return { x: BIN_X[side] + 55 + c * 290 + (r % 2 ? 20 : 0) + 140, y: 3470 - 250 - r * 235 + 140 }; }
  function fly(p, x, y, ms, ease) { p.el.style.transition = "transform " + ms + "ms " + (ease || "cubic-bezier(.5,0,.9,.6)"); p.x = x; p.y = y; place(p); }
  function stackIn(p, side, ms) {
    var s = slot(side, state.count[side]++); p.st = "stack"; p.sc = 0.93; p.rot = (p.id * 37) % 13 - 6;
    fly(p, s.x, s.y, ms || 480); $("n" + side).firstChild.nodeValue = state.count[side];
    setTimeout(function () { K.sound.play("thud"); }, (ms || 480) - 40);
  }
  function dropIn(p, side) {                                          // посылку отпустили над ячейкой
    if (p.st === "stack" || p.st === "fix") return false;
    p.el.classList.remove("drag", "on-belt"); state.sorted++;
    if (p.dest === side) {
      state.correct++; score(PT.ok); pop("ok", fill(T.ok, { n: PT.ok }), p.x - 90, p.y - 260); K.sound.play("ok"); stackIn(p, side);
    } else {                                                          // не туда: робот перекладывает в правильную, баллов меньше
      p.st = "fix"; score(PT.fix); pop("fix", fill(T.fix, { n: PT.fix }), p.x - 240, p.y - 260); K.sound.play("fix");
      fly(p, BIN_X[side] + 475, 1700, 260, "ease-out");
      setTimeout(function () { stackIn(p, p.dest, 620); }, 300);
    }
    return true;
  }

  /* ── смена ── */
  function speed(now) {
    if (state.phase === "wait") return BL.idle;
    if (state.phase !== "play") return 0;
    return BL.from + (BL.to - BL.from) * Math.min(1, (now - state.t0) / (SEC.play * 1000));
  }
  function start(now, auto) {
    if (state.phase !== "wait") return;
    state.phase = "play"; state.t0 = now; state.auto = !!auto; $("hint").classList.remove("is-on");
    state.endAt = Math.max(now + 5000, Math.min(now + q("play", SEC.play) * 1000, performance.now() - flow.elapsed() * 1000 + SEC.hardStop * 1000));
  }
  function frame(now) {
    var dt = Math.min(0.05, (now - (last || now)) / 1000), v = speed(now), lastX = 9999; last = now;
    if (state.phase === "play" && now >= state.endAt) finish();
    $("belt").style.setProperty("--belt", v ? (150 / v).toFixed(3) + "s" : "0s"); $("belt").classList.toggle("is-stop", !v);
    state.parcels.slice().forEach(function (p) {
      if (p.st !== "belt") return;
      p.x += v * dt; place(p); lastX = Math.min(lastX, p.x);
      if (state.phase === "play" && state.auto && !p.aimed && p.x > p.autoX) autoDrop(p);
      if (p.x > 2160 + SIZE / 2) {                                    // уехала с ленты: в игре её забирает робот
        if (state.phase === "play") { state.missed++; if (now - state.lastRobotPop > 900) { state.lastRobotPop = now; pop("robot", T.robot, 1380, 1040); K.sound.play("robot"); } }
        remove(p);
      }
    });
    if ((state.phase === "wait" || state.phase === "play") && lastX > BL.gap - SIZE / 2) { var np = spawn(-SIZE / 2); np.autoX = 500 + rnd() * 900; }
    if (state.phase !== "final") requestAnimationFrame(frame);
  }
  function autoDrop(p) {                                              // автопоказ: робот разбирает сам, иногда ошибается и исправляет
    p.aimed = true;
    var wrong = state.sorted % C.auto.wrongEvery === C.auto.wrongEvery - 1, side = wrong ? (p.dest === "a" ? "b" : "a") : p.dest;
    p.st = "drag"; p.el.classList.add("drag"); p.el.classList.remove("on-belt"); fly(p, BIN_X[side] + 475, 1500, 320, "ease-in-out");
    setTimeout(function () { if (state.phase === "play" && p.st === "drag") dropIn(p, side); else if (p.st === "drag") remove(p); }, 340);
  }
  function finish() {
    if (state.phase !== "play" && state.phase !== "wait") return;
    state.phase = "reward"; flow.stopIdle();
    if (drag) { remove(drag.p); drag = null; }
    state.parcels.slice().forEach(function (p) { if (p.st === "belt" || p.st === "drag") remove(p); });
    SEC_done();
  }
  function SEC_done() {
    var total = state.total = Math.max(PT.min, state.points), n = state.sorted, t0 = performance.now() + 350, ms = 1300, lastTick = 0;
    $("totalUnit").textContent = T.totalUnit;
    $("totalNote").textContent = fill(T.totalNote, { n: n, word: K.offer.plural(n, T.words), ok: state.correct }) + (state.points < PT.min ? " · " + fill(T.bonus, { min: PT.min }) : "");
    headline(T.headlineReward); stageEl.classList.add("is-reward"); K.sound.play("reward");
    (function count() {
      if (state.phase !== "reward") return;
      var now = performance.now(), k = Math.max(0, Math.min(1, (now - t0) / ms)), e = 1 - Math.pow(1 - k, 3);
      $("totalNum").textContent = Math.round(total * e);
      if (k > 0 && k < 1 && now - lastTick > 80) { lastTick = now; K.sound.play("tick", e); }
      if (k < 1) requestAnimationFrame(count);
    })();
    setTimeout(final, q("reward", SEC.reward) * 1000);
  }
  function final() {
    if (state.phase !== "reward") return;
    state.phase = "final";
    var d = new Date(), two = function (x) { return (x < 10 ? "0" : "") + x; }, total = state.total;
    $("resultCap").textContent = T.resultCap; $("resultBig").innerHTML = total + " <small>" + T.points + "</small>"; $("resultText").textContent = T.resultText;
    $("codeNum").textContent = two(d.getDate()) + "·" + two(d.getMonth() + 1); $("codeLabel").textContent = T.codeLabel; $("ptsNum").textContent = total; $("ptsLabel").textContent = T.ptsLabel; $("scan").textContent = T.scan;
    $("suma").innerHTML = "<b>" + state.count.a + "</b>" + T.sum.a; $("sumb").innerHTML = "<b>" + state.count.b + "</b>" + T.sum.b;
    K.qr.render($("finalQr"), K.offer.url(C.qr.baseUrl, { demo: C.demo, choice: ["n" + state.sorted, "ok" + state.correct], percent: total }), { dark: "#001a34" });
    headline(T.headlineFinal); stageEl.classList.add("is-final"); K.sound.play("final");
  }

  /* ── касания: схватить посылку с ленты и сбросить в ячейку ── */
  function binAt(x, y) { return y > BIN_TOP ? (x < 1080 ? "a" : "b") : null; }
  function hot(side) { ["a", "b"].forEach(function (s) { $("bin" + s).classList.toggle("hot", s === side); }); }
  function down(id, x, y) {
    K.sound.unlock();
    if (state.phase !== "wait" && state.phase !== "play") return;
    var now = performance.now();
    state.touched = true; state.auto = false; flow.touch(); $("hint").classList.remove("is-on");
    if (state.phase === "wait") start(now, false);
    if (drag) return;                                                  // одна посылка в руке; дубль первого касания сюда же
    var best = null, bd = BL.grab;
    state.parcels.forEach(function (p) { if (p.st !== "belt") return; var d = Math.sqrt((p.x - x) * (p.x - x) + (p.y - y) * (p.y - y)); if (d < bd) { bd = d; best = p; } });
    if (!best) return;
    drag = { id: id, p: best, dx: best.x - x, dy: best.y - y }; best.st = "drag"; best.el.classList.add("drag"); best.el.classList.remove("on-belt"); best.el.style.transition = "none"; K.sound.play("grab");
  }
  function move(id, x, y) {
    if (!drag || drag.id !== id) return;
    flow.touch(); drag.p.x = x + drag.dx; drag.p.y = y + drag.dy; place(drag.p); hot(binAt(drag.p.x, drag.p.y));
  }
  function up(id) {
    if (!drag || drag.id !== id) return;
    var p = drag.p, side = binAt(p.x, p.y); drag = null; hot(null);
    if (state.phase !== "play") return;
    if (side) dropIn(p, side);
    else { p.st = "belt"; p.el.classList.remove("drag"); p.el.classList.add("on-belt"); p.el.style.transition = "transform 200ms ease-out"; p.y = BELT_Y; place(p); setTimeout(function () { p.el.style.transition = "none"; }, 220); }   // отпустил над лентой — едет дальше
  }

  /* ── запуск ── */
  var HOME = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11.5L12 4l9 7.5"/><path d="M5.5 10v9.5h13V10"/><path d="M10 19.5v-5h4v5"/></svg>';
  var PIN = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s7-6.2 7-11.5a7 7 0 0 0-14 0C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.6"/></svg>';
  function build() {
    stageEl = $("stage"); K.stage.init(stageEl);
    q = function (name, def) { var m = new RegExp("[?&]" + name + "=([\\d.]+)").exec(location.search); return m ? Number(m[1]) : def; };
    $("headline").innerHTML = T.headline; $("ptsWord").textContent = T.points; $("where").innerHTML = T.where;
    $("capa").innerHTML = HOME + "<span>" + T.bins.a + "</span>"; $("capb").innerHTML = PIN + "<span>" + T.bins.b + "</span>";
    $("pcsa").textContent = T.pcs; $("pcsb").textContent = T.pcs;
    [1830, 1180, 520].forEach(function (x) { var p = spawn(x); p.autoX = x + 120; });   // на старте лента уже с посылками
    K.pointers.bind(stageEl, { down: down, move: move, up: up });
    requestAnimationFrame(frame);

    // ?idle=N — секунды до автопоказа; ?play=N — длительность смены; ?reward=N — награды
    var idle = q("idle", SEC.idle);
    flow = K.flow.create({ idleMs: idle * 1000, onIdle: function () { if (state.phase === "wait") start(performance.now(), true); else if (state.phase === "play" && !drag) state.auto = true; } });
    flow.at(Math.min(SEC.hint, idle - 0.5), function () { if (state.phase === "wait") $("hint").classList.add("is-on"); });
  }

  window.Sort = { debug: { state: state, finish: finish, drop: function (side) { var p = state.parcels.filter(function (x) { return x.st === "belt" && x.x > 100 && x.x < 2060; })[0]; if (state.phase === "wait") start(performance.now(), false); return p ? (p.el.style.transition = "none", dropIn(p, side || p.dest), p.dest) : null; } } };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build); else build();
})();
