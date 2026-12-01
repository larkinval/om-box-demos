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
/* Настройки демо «Собери и крикни» в стиле вымышленной сети «Бургер Царь». Всё, что меняется под бренд, лежит здесь.
   Демо некоммерческое, для показа рекламодателям; состав и скидки условные. */
window.FOOD_CONFIG = {
  demo: "food",
  text: {
    headline: "Собери свой<br><em>бургер</em>",
    headlineShout: '<small>Насколько ты голоден?</small><em class="big">Крикни!</em>',
    headlineTap: '<small>Насколько ты голоден?</small><em class="big">Стучи!</em>',
    headlineReward: "Накричал<br>на <em>−{pc}%</em>",          // докричался сам
    headlineRewardTap: "Настучал<br>на <em>−{pc}%</em>",       // запасной режим без микрофона
    headlineRewardAuto: "Твоя скидка<br><em>−{pc}%</em>",      // никто не кричал
    headlineFinal: "Твой бургер<br>со <em>скидкой</em>",
    done: "Готово",
    count: "{n} из {max}",
    panelCap: "дальше", panelTitle: "Крикни<br>в микрофон", panelText: "Чем громче — тем больше скидка на комбо",
    dock: "Меню и купоны<br>в приложении",
    micTitle: "Кричи<br>громче!", micTitleTap: "Стучи<br>по бургеру!", micLeft: "ещё {n} с",
    micNote: "Звук не записывается — меряем только громкость", micNoteTap: "Чем чаще касания — тем выше пламя",
    badgeSub: "на комбо",
    mineTitle: "Твой бургер",
    couponCap: "купон", couponWhat: "на любое комбо", couponHow: "Покажи QR на кассе или открой в приложении",
    scan: "Наведи камеру", today: "действует сегодня",
    whereLine: "Фудкорт — <em>3 этаж</em>", whereSub: "Купон действует сегодня на любое комбо", whereSubFinal: "Бургер Царь · рядом с эскалатором",
  },
  // рука; бездействие до автосборки; шаг автосборки; сборка заканчивается в любом случае; шумомер; награда
  seconds: { hint: 3, idle: 5, autoStep: 1, buildMax: 13, shout: 6, reward: 2.4 },
  maxLayers: 4, doneFrom: 2,                       // слоёв в бургере; с какого слоя появляется «Готово»
  popular: ["patty", "cheese", "bacon", "tomato"], // состав, который собирается сам
  /* слой: файл, высота/ширина картинки, толщина в стопке (доля ширины бургера), ширина относительно булки */
  layers: {
    bunB: { file: "img/bun-bottom.webp", ar: 0.542, th: 0.19, k: 1, name: "Булка" },
    patty: { file: "img/patty.webp", ar: 0.538, th: 0.17, k: 0.96, name: "Котлета" },
    cheese: { file: "img/cheese.webp", ar: 0.509, th: 0.05, k: 0.98, name: "Сыр" },
    bacon: { file: "img/bacon.webp", ar: 0.369, th: 0.07, k: 0.96, name: "Бекон" },
    tomato: { file: "img/tomato.webp", ar: 0.388, th: 0.06, k: 0.94, name: "Томат" },
    lettuce: { file: "img/lettuce.webp", ar: 0.368, th: 0.07, k: 1.04, name: "Салат" },
    sauce: { file: "img/sauce.webp", ar: 0.31, th: 0.03, k: 0.9, name: "Соус" },
    bunT: { file: "img/bun-top.webp", ar: 0.565, th: 0.4, k: 1, name: "Булка" },
  },
  tiles: ["patty", "cheese", "bacon", "tomato", "lettuce", "sauce"],   // три слева, три справа
  crown: "img/crown.webp",
  /* шумомер: отметки (уровень 0…1, скидка, высота на экране). Уровень 1 = на rangeDb громче порога.
     Порог = шум зала + gateDb; шум зала бокс меряет сам, пока человек собирает бургер. Подбирать на боксе. */
  marks: [{ v: 0.33, pc: 10, y: 1140 }, { v: 0.66, pc: 20, y: 920 }, { v: 1, pc: 30, y: 700 }],
  mic: { gateDb: 6, rangeDb: 26, topDb: -4 },
  tap: { boost: 0.085, decay: 0.3 },               // запасной режим: прибавка за касание и спад в секунду
  qr: { baseUrl: "https://example.com/" },
};

;
/* sounds.js */
/* Звуки «Собери и крикни» — свой набор: кухня и огонь. Шлепок слоя (у мяса с шипением, у овощей с хрустом),
   мягкий стук булки, вспышка огня, в награду — рёв пламени и фанфары короны. Пока идёт шумомер, демо молчит:
   иначе микрофон услышит собственные динамики. Всё синтезируется в браузере, файлов нет. */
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
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g); g.connect(out); o.start(at); o.stop(at + dur + 0.03);
  }
  function hiss(ctx, out, type, f0, f1, at, dur, vol, q) {
    var s = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise(ctx, dur + 0.05); fl.type = type; fl.Q.value = q || 0.8;
    fl.frequency.setValueAtTime(f0, at); if (f1) fl.frequency.exponentialRampToValueAtTime(f1, at + dur);
    g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(vol, at + Math.min(0.05, dur / 4)); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    s.connect(fl); fl.connect(g); g.connect(out); s.start(at); s.stop(at + dur + 0.05);
  }
  var KIND = { patty: "meat", bacon: "meat", cheese: "soft", sauce: "soft", tomato: "fresh", lettuce: "fresh" };
  S.define("layer", function (t, id, ctx, out) {                    // слой шлёпнулся на бургер (звук к моменту приземления)
    var at = t + 0.3, k = KIND[id] || "soft";
    tone(ctx, out, "sine", k === "meat" ? 150 : 210, 80, at, 0.14, 0.4);
    if (k === "meat") hiss(ctx, out, "highpass", 5200, 3600, at + 0.02, 0.45, 0.09);          // шипение с гриля
    else if (k === "fresh") { hiss(ctx, out, "bandpass", 3000, 1800, at, 0.06, 0.2, 2); hiss(ctx, out, "bandpass", 2400, 0, at + 0.07, 0.04, 0.12, 3); }   // хруст
    else hiss(ctx, out, "lowpass", 900, 300, at, 0.16, 0.22);                                   // мягкий «плюх»
  });
  S.define("bun", function (t, a, ctx, out) { tone(ctx, out, "sine", 190, 95, t + 0.3, 0.22, 0.45); tone(ctx, out, "triangle", 660, 0, t + 0.42, 0.25, 0.08); });
  S.define("press", function (t, a, ctx, out) { tone(ctx, out, "triangle", 520, 340, t, 0.08, 0.16); });
  S.define("ignite", function (t, a, ctx, out) { hiss(ctx, out, "lowpass", 300, 1800, t, 0.4, 0.2); });      // короткая вспышка, дальше тишина для микрофона
  S.define("puff", function (t, a, ctx, out) { hiss(ctx, out, "bandpass", 700 + Math.random() * 500, 0, t, 0.09, 0.14, 1.2); });
  S.define("reward", function (t, a, ctx, out) {                    // рёв пламени, корона падает, фанфары
    hiss(ctx, out, "lowpass", 400, 2600, t, 0.9, 0.3); hiss(ctx, out, "lowpass", 2200, 200, t + 0.5, 0.8, 0.16);
    tone(ctx, out, "sine", 170, 90, t + 0.42, 0.2, 0.4);
    [[523, 0.55], [659, 0.68], [784, 0.81], [1047, 0.97]].forEach(function (n, i) {
      tone(ctx, out, "sawtooth", n[0], 0, t + n[1], i === 3 ? 0.7 : 0.16, 0.07); tone(ctx, out, "square", n[0] * 2, 0, t + n[1], i === 3 ? 0.5 : 0.12, 0.025);
    });
  });
  S.define("coupon", function (t, a, ctx, out) { hiss(ctx, out, "bandpass", 2600, 5200, t + 0.6, 0.22, 0.12, 4); tone(ctx, out, "triangle", 1568, 0, t + 0.85, 0.5, 0.1); });   // отрыв купона по перфорации
})();

;
/* food.js */
/* «Собери и крикни» — сцена: человек касаниями собирает бургер, потом кричит в микрофон; чем громче, тем выше пламя
   и больше скидка. Проигрыша нет: первая отметка достаётся всем.
   Зависит от OmKit.stage, flow, offer, qr, sound, pointers и window.FOOD_CONFIG. */
(function () {
  "use strict";
  var K = window.OmKit, C = window.FOOD_CONFIG, T = C.text, LY = C.layers;
  var $ = function (id) { return document.getElementById(id); };
  var W = 800;                                                        // ширина бургера на холсте, px
  var FLAME_D = "M200 0C230 90 330 150 330 290C330 330 320 350 310 370C340 340 350 300 345 265C400 340 400 430 370 500C330 580 260 600 200 600C130 600 60 570 30 490C0 410 20 330 70 270C65 320 80 350 100 370C70 250 150 180 170 110C180 80 190 40 200 0Z";
  var MIC = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3" fill="#fff"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v4"/></svg>';
  var TAP = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 14a8 8 0 0 1-8 8"/><path d="M18 11v-1a2 2 0 0 0-2-2a2 2 0 0 0-2 2"/><path d="M14 10V9a2 2 0 0 0-2-2a2 2 0 0 0-2 2v1"/><path d="M10 9.5V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v10"/><path d="M18 11a2 2 0 1 1 4 0v3a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/></svg>';
  var BASE_Y = 1790, TIP0 = 1540;                                     // основание пламени и его вершина в покое, px холста

  var state = {
    phase: "build",             // build → shout → reward → final
    touched: false,
    picked: [],                 // выбранные слои по порядку
    cum: 0,                     // высота стопки, px
    autoTimer: 0, raf: 0, closing: false,
    mode: "mic",                // mic — меряем голос; tap — запасной режим, пламя растёт от касаний
    level: 0, peak: 0, tapLevel: 0, forced: null, shoutT0: 0, shoutMs: 0, voiced: false, tapped: false,
    percent: 0,
  };
  var flow, stageEl, q;
  var mic = { ctx: null, stream: null, analyser: null, buf: null, floor: null, smooth: null, asked: false };

  function fill(s, o) { return s.replace(/\{(\w+)\}/g, function (m, k) { return o[k]; }); }
  function headline(html) { var h = $("headline"); h.innerHTML = html; h.classList.remove("is-new"); void h.offsetWidth; h.classList.add("is-new"); }

  /* ── сборка ──────────────────────────────────────── */
  function place(id, still) {
    var l = LY[id], w = W * l.k, n = $("shake").querySelectorAll(".layer").length;
    var img = document.createElement("img");
    img.className = "layer" + (still ? " still" : ""); img.alt = ""; img.src = l.file;
    img.style.cssText = "left:" + (-w / 2) + "px;width:" + w + "px;height:" + (w * l.ar) + "px;bottom:" + (state.cum - (n ? W * 0.045 : 0)) + "px";
    $("shake").appendChild(img); state.cum += W * l.th;
    return img;
  }
  function pips() {
    var n = state.picked.length, h = "";
    for (var i = 0; i < C.maxLayers; i++) h += '<b class="' + (i < n ? "on" : "") + '"></b>';
    $("pips").innerHTML = h + "<span>" + fill(T.count, { n: n, max: C.maxLayers }) + "</span>";
    $("done").classList.toggle("is-on", n >= C.doneFrom && n < C.maxLayers && state.phase === "build" && !state.closing);
  }
  function add(id) {
    if (state.phase !== "build" || state.closing || state.picked.length >= C.maxLayers || !LY[id]) return false;
    state.picked.push(id); place(id); K.sound.play("layer", id);
    var tile = document.querySelector('[data-ing="' + id + '"]');
    if (tile) {
      var n = state.picked.filter(function (p) { return p === id; }).length, u = tile.querySelector("u");
      if (!u) { u = document.createElement("u"); tile.appendChild(u); }
      u.textContent = "×" + n; tile.classList.add("hot"); setTimeout(function () { tile.classList.remove("hot"); }, 260);
    }
    pips();
    if (state.picked.length >= C.maxLayers) setTimeout(close, 520);
    return true;
  }
  /* верхняя булка: бургер готов, дальше шумомер */
  function close() {
    if (state.phase !== "build" || state.closing) return;
    state.closing = true; stopAuto(); flow.stopIdle(); $("hint").classList.remove("is-on"); $("done").classList.remove("is-on");
    if (!state.picked.length) C.popular.slice(0, C.maxLayers).forEach(function (id) { state.picked.push(id); place(id, true); });
    var before = state.cum; place("bunT"); K.sound.play("bun");
    var cw = W * 0.69, crown = document.createElement("img");          // корона ждёт награды на верхней булке
    crown.className = "crown"; crown.alt = ""; crown.src = C.crown;
    crown.style.cssText = "left:" + (-cw / 2) + "px;width:" + cw + "px;bottom:" + (before - W * 0.045 + W * LY.bunT.ar * LY.bunT.k - W * 0.12) + "px";
    $("shake").appendChild(crown);
    setTimeout(startShout, 750);
  }

  /* ── автосборка: слои падают сами ── */
  function stopAuto() { clearInterval(state.autoTimer); state.autoTimer = 0; }
  function startAuto() {
    if (state.autoTimer || state.phase !== "build" || state.closing) return;
    $("hint").classList.remove("is-on");
    var tick = function () {
      if (state.phase !== "build" || state.closing) return stopAuto();
      var id = C.popular.filter(function (p) { return state.picked.indexOf(p) < 0; })[0] || C.popular[0];
      add(id);
    };
    tick(); state.autoTimer = setInterval(tick, C.seconds.autoStep * 1000);
  }

  /* ── микрофон: только громкость, запись не ведётся ── */
  function askMic() {
    if (mic.asked || q("mic", 1) === 0) { mic.asked = true; return; }
    mic.asked = true;
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
      navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false }).then(function (stream) {
        if (state.phase === "reward" || state.phase === "final") { stream.getTracks().forEach(function (t) { t.stop(); }); return; }
        var AC = window.AudioContext || window.webkitAudioContext;
        mic.stream = stream; mic.ctx = new AC();
        mic.analyser = mic.ctx.createAnalyser(); mic.analyser.fftSize = 1024; mic.analyser.smoothingTimeConstant = 0;
        mic.ctx.createMediaStreamSource(stream).connect(mic.analyser);   // к динамикам не подключаем: звук никуда не идёт
        mic.buf = new Float32Array(mic.analyser.fftSize);
        if (mic.ctx.state === "suspended") mic.ctx.resume();
      }, function () {});
    } catch (e) {}
  }
  function micReady() { return !!(mic.analyser && mic.ctx && mic.ctx.state === "running"); }
  function micDb() {
    mic.analyser.getFloatTimeDomainData(mic.buf);
    for (var i = 0, s = 0; i < mic.buf.length; i++) s += mic.buf[i] * mic.buf[i];
    return 20 * Math.log(Math.max(1e-6, Math.sqrt(s / mic.buf.length))) / Math.LN10;
  }
  /* шум зала: медленно ползёт вверх и сразу падает до тихого — собственные звуки демо его не сбивают */
  function trackFloor() {
    if (!micReady()) return null;
    var db = micDb(); mic.smooth = mic.smooth == null ? db : mic.smooth + (db - mic.smooth) * 0.3;
    if (state.phase === "build") mic.floor = mic.floor == null ? mic.smooth : Math.min(mic.floor + 0.05, mic.smooth);
    return mic.smooth;
  }
  function micLevel() {
    var db = trackFloor(); if (db == null) return 0;
    var floor = mic.floor == null ? -50 : Math.max(-70, mic.floor), lo = floor + C.mic.gateDb, hi = Math.min(C.mic.topDb, lo + C.mic.rangeDb);
    return Math.max(0, Math.min(1.1, (db - lo) / Math.max(8, hi - lo)));
  }
  function stopMic() {
    try { if (mic.stream) mic.stream.getTracks().forEach(function (t) { t.stop(); }); if (mic.ctx) mic.ctx.close(); } catch (e) {}
    mic.stream = mic.analyser = mic.ctx = null;
  }

  /* ── шумомер ─────────────────────────────────────── */
  function tipY(v) {                                                  // высота вершины пламени по уровню: через отметки
    var pts = [{ v: 0, y: TIP0 }].concat(C.marks), i = 1;
    while (i < pts.length - 1 && v > pts[i].v) i++;
    var a = pts[i - 1], b = pts[i], k = (v - a.v) / (b.v - a.v);
    return a.y + (b.y - a.y) * Math.min(1.25, Math.max(0, k));
  }
  function tier(v) { for (var i = C.marks.length - 1; i >= 0; i--) if (v >= C.marks[i].v) return i; return -1; }
  function startShout() {
    if (state.phase !== "build") return;
    state.phase = "shout"; state.mode = micReady() ? "mic" : "tap";
    var tap = state.mode === "tap" && state.touched;                  // никто не трогал — зовём кричать, даже если микрофона нет
    headline(tap ? T.headlineTap : T.headlineShout);
    $("micTitle").innerHTML = tap ? T.micTitleTap : T.micTitle; $("micNote").textContent = tap ? T.micNoteTap : T.micNote; $("micDisc").innerHTML = tap ? TAP : MIC;
    stageEl.classList.add("is-shout");
    state.shoutT0 = performance.now(); state.shoutMs = q("shout", C.seconds.shout) * 1000;
    K.sound.play("ignite");
  }
  function shoutFrame(now) {
    var t = (now - state.shoutT0) / state.shoutMs, dt = 1 / 60;
    state.tapLevel = Math.max(0, state.tapLevel - C.tap.decay * dt);
    var voice = state.mode === "mic" ? micLevel() : 0;
    var raw = state.forced != null ? state.forced : Math.max(voice, state.tapLevel);
    if (voice >= C.marks[0].v || (state.forced != null && state.forced >= C.marks[0].v)) state.voiced = true;
    var gift = C.marks[0].v * 1.04 * Math.max(0, Math.min(1, (t - 0.45) / 0.4));   // первая отметка достаётся всем: пламя доходит само
    var target = Math.max(raw, gift);
    state.level += (target - state.level) * (target > state.level ? 0.35 : 0.1);
    state.peak = Math.max(state.peak, state.level);
    var held = tier(state.peak), show = Math.max(state.level, held >= 0 ? C.marks[held].v : 0);   // пламя не падает ниже взятой отметки
    drawFlame(show, now);
    [].forEach.call($("marks").children, function (m, i) { m.classList.toggle("on", i <= held); m.classList.toggle("now", i === held); });
    var lit = Math.round(Math.min(1, raw) * 14); [].forEach.call($("micBar").children, function (b, i) { b.classList.toggle("on", i < lit); });
    $("micDisc").style.setProperty("--lv", Math.min(1, raw).toFixed(2));
    $("micLeft").textContent = fill(T.micLeft, { n: Math.max(0, Math.ceil((1 - t) * state.shoutMs / 1000)) });
    var a = Math.min(1, raw) * 3.2; $("shake").style.transform = "rotate(" + ((Math.random() * 2 - 1) * a).toFixed(2) + "deg) translateX(" + ((Math.random() * 2 - 1) * a * 5).toFixed(1) + "px)";
    if (t >= 1) reward();
  }
  function drawFlame(v, now, burst) {
    var h = (BASE_Y - tipY(v)) * (1 + Math.sin(now / 90) * 0.02 + Math.sin(now / 37) * 0.012) * (burst || 1), sy = h / 1090;
    $("flame").style.transform = "translate(1080px," + BASE_Y + "px) scale(" + ((0.5 + 0.5 * Math.min(1, sy)) * (burst ? 1.12 : 1)).toFixed(3) + "," + sy.toFixed(3) + ")";
  }

  /* ── награда и оффер ─────────────────────────────── */
  function reward() {
    if (state.phase !== "shout") return;
    state.phase = "reward"; stopMic();
    var i = Math.max(0, tier(state.peak)), pc = C.marks[i].pc; state.percent = pc;
    $("shake").style.transform = "";
    var how = state.voiced ? T.headlineReward : state.tapped ? T.headlineRewardTap : T.headlineRewardAuto;
    headline(fill(how, { pc: pc }));
    $("badgePc").textContent = "−" + pc + "%"; $("badgeSub").textContent = T.badgeSub;
    $("micLeft").textContent = fill(T.micLeft, { n: 0 });
    var t0 = performance.now(), v = C.marks[i].v;
    (function burst() {                                               // пламя вспыхивает и держится до оффера
      if (state.phase !== "reward") return;
      var now = performance.now(), k = Math.min(1, (now - t0) / 350);
      drawFlame(v, now, 1 + 0.16 * Math.sin(k * Math.PI / 2)); requestAnimationFrame(burst);
    })();
    var box = $("sparks");
    for (var n = 0; n < 9; n++) {
      var s = document.createElement("div"), w = 70 + Math.random() * 70, x = 220 + Math.random() * 1720, y = 700 + Math.random() * 900;
      s.className = "spark"; s.innerHTML = '<svg width="' + w + '" height="' + w * 1.5 + '" viewBox="0 0 400 600"><path d="' + FLAME_D + '" fill="#f58538"/></svg>';
      s.style.cssText = "left:" + x + "px;top:" + y + "px;--fx:" + ((1080 - x) * 0.5) + "px;--fy:" + ((1400 - y) * 0.5) + "px;--w:" + (Math.random() * 0.5) + "s";
      box.appendChild(s);
    }
    stageEl.classList.add("is-reward"); K.sound.play("reward");
    setTimeout(final, C.seconds.reward * 1000);
  }
  function final() {
    if (state.phase !== "reward") return;
    state.phase = "final";
    var pc = state.percent, uniq = [], cnt = {};
    state.picked.forEach(function (id) { if (!cnt[id]) uniq.push(id); cnt[id] = (cnt[id] || 0) + 1; });
    $("mineTitle").textContent = T.mineTitle;
    $("mineRows").innerHTML = uniq.map(function (id) { return '<div class="rw"><img src="' + LY[id].file + '" alt=""><span>' + LY[id].name + "</span>" + (cnt[id] > 1 ? "<b>×" + cnt[id] + "</b>" : "") + "</div>"; }).join("");
    $("couponCap").textContent = T.couponCap; $("couponPc").textContent = "−" + pc + "%"; $("couponWhat").textContent = T.couponWhat; $("couponHow").textContent = T.couponHow;
    $("scanText").textContent = T.scan; $("todayText").textContent = T.today;
    var d = new Date(), two = function (n) { return (n < 10 ? "0" : "") + n; };
    $("couponCode").textContent = "OM · " + two(d.getDate()) + two(d.getMonth() + 1) + " · " + pc;
    K.qr.render($("finalQr"), K.offer.url(C.qr.baseUrl, { demo: C.demo, choice: state.picked, percent: pc }), { dark: "#502314" });
    $("fsub").textContent = T.whereSubFinal;
    headline(T.headlineFinal); stageEl.classList.add("is-final"); K.sound.play("coupon");
  }

  function frame(now) {
    if (state.phase === "build") trackFloor();
    else if (state.phase === "shout") shoutFrame(now);
    if (state.phase === "build" || state.phase === "shout") state.raf = requestAnimationFrame(frame);
  }

  /* ── касания ─────────────────────────────────────── */
  var lastDown = { t: 0, el: null };
  function down(id, x, y, target) {
    var now = performance.now(), kind = String(id).charAt(0);         // первое касание на боксе приходит дважды (pointer, потом touch): второе пропускаем
    if (kind === "t" && lastDown.kind === "p" && now - lastDown.t < 600 && lastDown.el === target) { lastDown.kind = "t"; return; }
    lastDown.t = now; lastDown.el = target; lastDown.kind = kind;
    K.sound.unlock(); if (mic.ctx && mic.ctx.state === "suspended") mic.ctx.resume();
    if (state.phase === "build") {
      state.touched = true; flow.touch(); stopAuto(); $("hint").classList.remove("is-on");
      var el = target && target.closest ? target.closest("[data-ing], #done") : null;
      if (!el) return;
      if (el.id === "done") { if (state.picked.length >= C.doneFrom) { el.classList.add("is-press"); K.sound.play("press"); close(); } }
      else add(el.dataset.ing);
    } else if (state.phase === "shout") {                             // касания раздувают пламя в любом режиме: запасной путь, если микрофон молчит
      state.touched = true; state.tapped = true; state.tapLevel = Math.min(1.1, state.tapLevel + C.tap.boost);
      if (state.mode === "tap") K.sound.play("puff");
    }
  }

  /* ── запуск ──────────────────────────────────────── */
  function build() {
    stageEl = $("stage"); K.stage.init(stageEl);
    q = function (name, def) { var m = new RegExp("[?&]" + name + "=([\\d.]+)").exec(location.search); return m ? Number(m[1]) : def; };
    $("headline").innerHTML = T.headline; $("done").textContent = T.done;
    $("panelCap").textContent = T.panelCap; $("panelTitle").innerHTML = T.panelTitle; $("panelText").textContent = T.panelText; $("dockText").innerHTML = T.dock;
    $("foot").innerHTML = T.whereLine; $("fsub").textContent = T.whereSub;
    K.qr.render($("dockQr"), K.offer.url(C.qr.baseUrl, { demo: C.demo }), { dark: "#502314" });
    [].forEach.call(document.querySelectorAll("#flame path"), function (p) { p.setAttribute("d", FLAME_D); });
    C.marks.forEach(function (m, i) {
      var el = document.createElement("div"); el.className = "mark"; el.style.top = (m.y - 65) + "px"; el.textContent = "−" + m.pc + "%"; $("marks").appendChild(el);
      var w = [150, 200, 260][i] || 200, st = document.createElement("div");
      st.innerHTML = '<svg width="' + w + '" height="' + w * 1.5 + '" viewBox="0 0 400 600"><path d="' + FLAME_D + '" fill="' + (i === C.marks.length - 1 ? "#d62300" : "#f58538") + '"/></svg>−' + m.pc + "%"; $("steps").appendChild(st);
    });
    C.tiles.forEach(function (id, i) {
      var t = document.createElement("div"), left = i < 3; t.className = "ing " + (left ? "left" : "right"); t.dataset.ing = id;
      t.style.cssText = "left:" + (left ? 110 : 1650) + "px;top:" + (650 + (i % 3) * 460) + "px";
      t.innerHTML = '<img src="' + LY[id].file + '" alt=""><i>' + LY[id].name + "</i>"; $("tiles").appendChild(t);
    });
    for (var b = "", i = 0; i < 14; i++) b += '<b style="height:' + (60 + i * 10) + 'px"></b>';
    $("micBar").innerHTML = b;
    place("bunB", true); pips();
    [C.crown, LY.bunT.file].forEach(function (src) { var im = new Image(); im.src = src; });   // чтобы булка и корона не моргнули при первом показе

    K.pointers.bind(stageEl, { down: down });
    askMic();
    state.raf = requestAnimationFrame(frame);

    // ?idle=N, ?auto=N — секунды до автосборки и до принудительного конца сборки; ?shout=N — длительность шумомера; ?mic=0 — без микрофона
    var idle = q("idle", C.seconds.idle), auto = q("auto", C.seconds.buildMax);
    flow = K.flow.create({ idleMs: idle * 1000, onIdle: startAuto });
    flow.at(Math.min(C.seconds.hint, idle - 0.5), function () { if (!state.touched && !state.autoTimer && state.phase === "build") $("hint").classList.add("is-on"); });
    flow.at(auto, close);                                             // к этой секунде сборка заканчивается в любом случае
  }

  window.Food = { debug: { state: state, mic: mic, add: add, close: close, level: function (v) { state.forced = v; return v; }, micReady: micReady } };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build); else build();
})();
