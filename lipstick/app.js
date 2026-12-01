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
/* Настройки демо «Помада на стекле» в стиле вымышленной сети «ЛЭПАРФЮМ». Всё, что меняется под бренд, лежит здесь.
   Демо некоммерческое, для показа рекламодателям; цены условные. */
window.LIPSTICK_CONFIG = {
  demo: "lipstick",
  brand: { name: "ЛЭПАРФЮМ" },
  text: {
    headline: ["Выбери оттенок", "и нарисуй на стекле"],
    headlineFinal: "Твой оттенок —",
    erase: "Стереть",
    choose: "Это мой оттенок",
    palette: "Палитра",
    paletteSub: "помада-крем, 5 оттенков",
    promise: "на оттенок, которым ты рисуешь",
    dock: "Все помады ЛЭПАРФЮМ",
    cardLabel: "Твой оттенок",
    offerName: "Помада-крем для губ, оттенок «{shade}»",
    offerTerms: "до воскресенья, в магазине и на сайте",
    offerScan: "Наведи камеру телефона и забери скидку",
    whereLine: "— 1 этаж",
    whereSub: "Покажи код на кассе или открой его в телефоне",
  },
  price: 899,                                   // цена помады до скидки, ₽
  percent: 20,                                  // скидка на выбранный оттенок
  seconds: { hint: 3, idle: 5, auto: 19, reward: 2, life: 4 },   // рука-подсказка; бездействие; оффер сам; награда; сколько живёт мазок
  brush: 96,                                    // базовая толщина мазка, px холста
  cardCrop: 230,                                // сторона кусочка рисунка для карточки «Твой оттенок», px холста (показывается в 4 раза крупнее)
  startShade: "cherry",
  shades: [
    { id: "nude", name: "Нюд", no: "01", hex: "#c88672", img: "img/lip-nude.webp" },
    { id: "rose", name: "Роза", no: "03", hex: "#cf4f6e", img: "img/lip-rose.webp" },
    { id: "coral", name: "Коралл", no: "05", hex: "#e8503a", img: "img/lip-coral.webp" },
    { id: "cherry", name: "Вишня", no: "07", hex: "#a90f2d", img: "img/lip-cherry.webp" },
    { id: "plum", name: "Слива", no: "09", hex: "#5c1838", img: "img/lip-plum.webp" },
  ],
  qr: { baseUrl: "https://example.com/" },
};

;
/* sounds.js */
/* Звуки «Помады на стекле» — свой набор, не как у «Морозного стекла» (там звон льда и шорох по стеклу).
   Здесь всё мягкое и светлое: рисование звенит россыпью искр, у каждого оттенка своя нота,
   в награду — перебор арфы и «чмок». Всё синтезируется в браузере, файлов нет. */
(function () {
  "use strict";
  var S = window.OmKit.sound;

  /* щипок струны: треугольная волна с быстрым затуханием и мягким фильтром */
  function pluck(ctx, out, freq, at, dur, vol) {
    var o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter();
    o.type = "triangle"; o.frequency.value = freq; o2.type = "sine"; o2.frequency.value = freq * 2.01;
    f.type = "lowpass"; f.frequency.setValueAtTime(freq * 6, at); f.frequency.exponentialRampToValueAtTime(freq * 1.5, at + dur);
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(f); o2.connect(f); f.connect(g); g.connect(out);
    o.start(at); o2.start(at); o.stop(at + dur + 0.05); o2.stop(at + dur + 0.05);
  }
  /* «чмок»: короткий тон, падающий вниз */
  function kiss(ctx, out, at) {
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "sine"; o.frequency.setValueAtTime(1150, at); o.frequency.exponentialRampToValueAtTime(260, at + 0.09);
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.3, at + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.12);
    o.connect(g); g.connect(out); o.start(at); o.stop(at + 0.16);
  }

  // у каждого оттенка своя нота (пентатоника снизу вверх) + щелчок колпачка
  var NOTES = [392, 440, 523.25, 587.33, 659.25];
  S.define("shade", function (t, i, ctx, out) {
    pluck(ctx, out, 2400, t, 0.04, 0.1);                       // колпачок
    pluck(ctx, out, NOTES[(i || 0) % NOTES.length], t + 0.03, 0.7, 0.26);
  });
  // награда: перебор арфы вверх, мягкий аккорд под ним и «чмок»
  S.define("reward", function (t, a, ctx, out) {
    [523.25, 659.25, 783.99, 987.77, 1174.66, 1567.98].forEach(function (f, i) { pluck(ctx, out, f, t + i * 0.055, 1.6, 0.17); });
    [261.63, 392, 493.88].forEach(function (f) {
      var o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.06, t + 0.3); g.gain.exponentialRampToValueAtTime(0.0001, t + 2.2);
      o.connect(g); g.connect(out); o.start(t); o.stop(t + 2.3);
    });
    kiss(ctx, out, t + 0.5);
  });
  S.define("erase", function (t, a, ctx, out) {                // два мягких «тука» вниз, как салфеткой
    pluck(ctx, out, 330, t, 0.18, 0.16); pluck(ctx, out, 247, t + 0.09, 0.25, 0.16);
  });

  /* звук рисования: россыпь тонких звоночков, чем быстрее палец, тем гуще (выбор владельца 18.11) */
  S.rubVoice(function (ctx, out) {
      var SCALE = [1568, 1760, 2093, 2349, 2637, 3136, 3520, 4186], on = false, v = 0, timer = 0;
      var pad = ctx.createGain(); pad.gain.value = 0; pad.connect(out);
      [1046.5, 1568].forEach(function (f) { var o = ctx.createOscillator(); o.type = "sine"; o.frequency.value = f; o.connect(pad); o.start(); });
      function ping() {
        var t = ctx.currentTime + 0.005, f = SCALE[Math.floor(Math.random() * SCALE.length)] * (1 + (Math.random() - 0.5) * 0.012);
        var o = ctx.createOscillator(), g = ctx.createGain(), dur = 0.22 + Math.random() * 0.4, vol = 0.045 + Math.random() * 0.05;
        o.type = "sine"; o.frequency.value = f;
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g);
        if (ctx.createStereoPanner) { var p = ctx.createStereoPanner(); p.pan.value = Math.random() * 1.4 - 0.7; g.connect(p); p.connect(out); } else g.connect(out);
        o.start(t); o.stop(t + dur + 0.05);
      }
      function loop() { if (!on) { timer = 0; return; } ping(); timer = setTimeout(loop, 95 - v * 55 + Math.random() * 40); }
      return { set: function (o, speed) {
        on = o; v = Math.min(1, (speed || 0) / 4);
        pad.gain.setTargetAtTime(on ? 0.012 : 0, ctx.currentTime, on ? 0.08 : 0.2);
        if (on && !timer) loop();
      } };
  });
})();

;
/* brush.js */
/* Lip.Brush — мазок помады на холсте. Рисуется по кускам, пока палец движется:
   плотная лента переменной толщины + продольные полоски воска, блик, сухие пропуски, рваный край.

   var s = Lip.Brush.stroke(ctx, { hex: "#a90f2d", w: 96, seed: 7 });
   s.move(x, y, tMs)  — точка от пальца: толщина считается по скорости (медленно — толще, быстро — тоньше)
   s.to(x, y, k)      — точка с заданным множителем толщины k (для автопрохождения и палитры)
   s.end()            — закруглить конец
   s.retarget(ctx2)   — продолжить этот же мазок на другом холсте (мазок режется на куски, которые тают по очереди)
   s.pts              — принятые точки [x, y, k]
   Lip.Brush.swatch(ctx, pts, {hex, w}) — крупный план мазка одним гладким контуром (карточка «Твой оттенок»)
   s.box              — {x0, y0, x1, y1} занятая область или null, если ничего не нарисовано */
(function (root) {
  "use strict";

  function rng(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function mix(hex, to, a) {
    var c = [1, 3, 5].map(function (i) { return parseInt(hex.substr(i, 2), 16); });
    return "rgb(" + c.map(function (v) { return Math.round(v + (to - v) * a); }).join(",") + ")";
  }
  /* скорость пальца (px холста в мс) → множитель толщины */
  function kFromSpeed(v) { return Math.max(0.5, Math.min(1.22, 1.22 - v * 0.14)); }

  function stroke(g, o) {
    var R = rng(o.seed || 1), w = o.w, hex = o.hex;
    // дорожки поверх ленты: [смещение поперёк (доля толщины), цвет, толщина (доля w), длина штриха, длина пропуска, режим наложения]
    var lanes = [];
    function lane(off, style, lw, on, gap, op) {
      lanes.push({ off: off, style: style, lw: lw * w, on: on, gap: gap, op: op || "source-over", draw: R() > 0.3, left: 0, px: 0, py: 0 });
    }
    [-0.47, 0.47].forEach(function (x) { lane(x, hex, 0.085, [40, 160], [30, 120]); });                       // рваный край
    [-0.36, -0.21, -0.06, 0.1, 0.25, 0.38].forEach(function (x, i) {                                         // полоски воска
      lane(x, i % 2 ? mix(hex, 0, 0.2) : mix(hex, 255, 0.15), 0.04 + R() * 0.05, [260, 900], [40, 180]);
    });
    lane(-0.17, "rgba(255,255,255,.24)", 0.11, [w * 4, w * 9], [w * 0.4, w * 1.2]);            // блик
    lane(-0.2, "rgba(255,255,255,.3)", 0.035, [w * 2.5, w * 6], [w * 0.8, w * 2]);
    [-0.3, 0.02, 0.33].forEach(function (x) { lane(x + (R() - 0.5) * 0.08, "rgba(0,0,0,.4)", 0.02, [60, 240], [260, 900], "destination-out"); });   // сухие пропуски
    lanes.forEach(function (l) { l.left = (l.draw ? l.on[0] + R() * (l.on[1] - l.on[0]) : l.gap[0] + R() * (l.gap[1] - l.gap[0])) * R(); });

    var last = null, n = 0, vel = 0, kSm = 1, raw = null;
    var s = { box: null, points: 0, pts: [] };   // pts — принятые точки [x, y, k]: по ним мазок можно перерисовать в другом масштабе

    function grow(x, y, r) {
      var b = s.box;
      if (!b) { s.box = { x0: x - r, y0: y - r, x1: x + r, y1: y + r }; return; }
      if (x - r < b.x0) b.x0 = x - r; if (y - r < b.y0) b.y0 = y - r;
      if (x + r > b.x1) b.x1 = x + r; if (y + r > b.y1) b.y1 = y + r;
    }
    function halfDisc(x, y, r, ang) {
      g.save(); g.fillStyle = hex; g.beginPath(); g.arc(x, y, r, ang - Math.PI / 2, ang + Math.PI / 2); g.closePath(); g.fill(); g.restore();
    }

    s.to = function (x, y, k) {
      if (!last) {                                   // первая точка: ждём направления, чтобы закруглить начало
        last = { x: x, y: y, h: (w * k * 0.6) / 2, nx: 0, ny: 0, fresh: true, k: k };   // начало тоньше: мазок набирает толщину
        grow(x, y, w * 0.6); s.points = 1; s.pts.push([x, y, k]); return;
      }
      var dx = x - last.x, dy = y - last.y, len = Math.hypot(dx, dy);
      if (len < Math.max(5, w * 0.07)) return;       // слишком близко — копим
      var nx = -dy / len, ny = dx / len;
      if (!last.fresh && last.dx * dx + last.dy * dy < 0.25 * len) {   // резкий разворот: круглый сустав, лента не перекручивается
        g.save(); g.fillStyle = hex; g.beginPath(); g.arc(last.x, last.y, last.h, 0, 6.3); g.fill(); g.restore();
        last.nx = nx; last.ny = ny;
      } else if (!last.fresh) {                       // сглаживаем поворот, чтобы лента не ломалась
        nx = last.nx * 0.45 + nx * 0.55; ny = last.ny * 0.45 + ny * 0.55;
        var nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
      } else { last.nx = nx; last.ny = ny; halfDisc(last.x, last.y, last.h, Math.atan2(-dy, -dx)); }
      var taper = Math.min(1, 0.6 + n * 0.08), h = (w * k * taper) / 2;

      // лента: четырёхугольник между прошлой и новой точкой
      g.save();
      g.fillStyle = hex; g.strokeStyle = hex; g.lineWidth = 1.5; g.lineJoin = "round";
      g.beginPath();
      g.moveTo(last.x + last.nx * last.h, last.y + last.ny * last.h);
      g.lineTo(x + nx * h, y + ny * h); g.lineTo(x - nx * h, y - ny * h);
      g.lineTo(last.x - last.nx * last.h, last.y - last.ny * last.h);
      g.closePath(); g.fill(); g.stroke();
      // дорожки
      g.lineCap = "butt";
      for (var i = 0; i < lanes.length; i++) {
        var l = lanes[i], ax = last.x + last.nx * l.off * last.h * 2, ay = last.y + last.ny * l.off * last.h * 2;
        var bx = x + nx * l.off * h * 2, by = y + ny * l.off * h * 2;
        if (l.draw) {
          g.globalCompositeOperation = l.op; g.strokeStyle = l.style; g.lineWidth = l.lw * k;
          g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
        }
        l.left -= len;
        if (l.left <= 0) { l.draw = !l.draw; var rg = l.draw ? l.on : l.gap; l.left = rg[0] + R() * (rg[1] - rg[0]); }
      }
      g.restore();

      last = { x: x, y: y, h: h, nx: nx, ny: ny, dx: dx / len, dy: dy / len };
      n++; s.points = n + 1; s.pts.push([x, y, k]); grow(x, y, h + w * 0.06);
    };

    /* продолжить тот же мазок на другом холсте: стык не виден, состояние ленты и дорожек сохраняется */
    s.retarget = function (g2) { g = g2; };

    s.move = function (x, y, t) {
      if (!raw) { raw = { x: x, y: y, t: t }; s.to(x, y, 1); return; }
      var dt = Math.max(1, t - raw.t), d = Math.hypot(x - raw.x, y - raw.y);
      vel = vel * 0.7 + (d / dt) * 0.3;
      kSm = kSm * 0.75 + kFromSpeed(vel) * 0.25;
      raw = { x: x, y: y, t: t };
      s.to(x, y, kSm);
    };

    s.end = function () {
      if (!last) return;
      if (last.fresh) {                               // точка без движения: отпечаток помады
        last.h = (w * last.k) / 2;
        g.save(); g.fillStyle = hex; g.beginPath(); g.arc(last.x, last.y, last.h, 0, 6.3); g.fill();
        g.fillStyle = "rgba(255,255,255,.26)"; g.beginPath(); g.ellipse(last.x - last.h * 0.28, last.y - last.h * 0.3, last.h * 0.3, last.h * 0.16, -0.6, 0, 6.3); g.fill();
        g.restore();
      } else halfDisc(last.x, last.y, last.h, Math.atan2(last.dy, last.dx));
      last = null;
    };
    return s;
  }

  /* Крупный план мазка — образец оттенка для карточки. Лента рисуется одним гладким контуром
     (точки сглажены), полоски воска и блик — сплошными линиями: при увеличении нет ни стыков, ни ступенек. */
  function swatch(g, pts, o) {
    var w = o.w, hex = o.hex, i, it;
    for (it = 0; it < 3; it++) {                       // сглаживание срезанием углов
      var q = [pts[0]];
      for (i = 0; i < pts.length - 1; i++) {
        var a = pts[i], b = pts[i + 1];
        q.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25, a[2] * 0.75 + b[2] * 0.25]);
        q.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75, a[2] * 0.25 + b[2] * 0.75]);
      }
      q.push(pts[pts.length - 1]); pts = q;
    }
    var n = pts.length, nx = [], ny = [];
    for (i = 0; i < n; i++) {
      var p0 = pts[Math.max(0, i - 1)], p1 = pts[Math.min(n - 1, i + 1)], dx = p1[0] - p0[0], dy = p1[1] - p0[1], l = Math.hypot(dx, dy) || 1;
      nx.push(-dy / l); ny.push(dx / l);
    }
    function side(off) { var r = []; for (var j = 0; j < n; j++) { var h = off * w * pts[j][2]; r.push([pts[j][0] + nx[j] * h, pts[j][1] + ny[j] * h]); } return r; }
    function line(off, style, lw) {
      var r = side(off); g.strokeStyle = style; g.lineWidth = lw * w; g.beginPath();
      r.forEach(function (p, j) { g[j ? "lineTo" : "moveTo"](p[0], p[1]); }); g.stroke();
    }
    g.save(); g.lineJoin = "round"; g.lineCap = "round";
    var L = side(0.5), R = side(-0.5).reverse();
    g.fillStyle = hex; g.beginPath(); L.concat(R).forEach(function (p, j) { g[j ? "lineTo" : "moveTo"](p[0], p[1]); }); g.closePath(); g.fill();
    line(0.4, mix(hex, 0, 0.16), 0.16); line(-0.42, mix(hex, 0, 0.1), 0.12);          // края темнее: мазок выпуклый
    line(0.2, mix(hex, 0, 0.09), 0.05); line(0.06, mix(hex, 255, 0.1), 0.07); line(-0.3, mix(hex, 255, 0.08), 0.04);   // полоски воска
    line(-0.14, "rgba(255,255,255,.2)", 0.16); line(-0.17, "rgba(255,255,255,.34)", 0.04);                              // блик
    g.restore();
  }

  var api = { stroke: stroke, swatch: swatch, kFromSpeed: kFromSpeed, mix: mix };
  root.Lip = root.Lip || {};
  root.Lip.Brush = api;
  if (typeof module !== "undefined" && module.exports) module.exports = { Brush: api };
})(typeof window !== "undefined" ? window : globalThis);

;
/* lipstick.js */
/* «Помада на стекле» — сцена: выбор оттенка, рисование пальцем, награда, оффер.
   Защита от непристойных рисунков встроена в механику и не зависит от того, что нарисовали:
   мазок режется на куски, каждый кусок тает через несколько секунд; в финале показывается не рисунок,
   а очень крупный план кусочка мазка («Твой оттенок»).
   Зависит от OmKit.stage, flow, offer, qr, sound, pointers, Lip.Brush и window.LIPSTICK_CONFIG. */
(function () {
  "use strict";
  var K = window.OmKit, C = window.LIPSTICK_CONFIG, Brush = window.Lip.Brush;
  var $ = function (id) { return document.getElementById(id); };
  var GUIDE = { x: 810, y: 650 };
  var TILE = 1280, CUT_R = 400, CUT_MS = 600;   // кусок мазка: холст 1280 px; режем, когда палец ушёл на 400 px или прошло 0,6 с
  var STAR = '<svg viewBox="0 0 100 100"><path fill="currentColor" d="M50 0c4 30 16 42 50 50-34 8-46 20-50 50-4-30-16-42-50-50 34-8 46-20 50-50z"/></svg>';

  var state = {
    phase: "play",          // play → reward → final
    touched: false,         // человек коснулся экрана хотя бы раз
    shade: null,            // выбранный оттенок (объект из конфига)
    pens: {},               // активные мазки: id касания → перо
    chunks: [],             // куски мазков, которые сейчас на стекле
    last: null,             // точки последнего мазка [x, y, k] — из них делается карточка «Твой оттенок»
    auto: 0, autoPen: null,
    life: 4000, seed: 1,
  };
  var flow, stageEl, inkEl, byId = {}, pool = [];

  /* ── оттенок ─────────────────────────────────────── */
  function select(id, silent) {
    var s = byId[id]; if (!s) return;
    state.shade = s;
    stageEl.style.setProperty("--shade", s.hex);
    [].forEach.call($("rack").children, function (el) { el.classList.toggle("is-on", el.dataset.id === id); });
    [].forEach.call($("labels").children, function (el) { el.classList.toggle("is-on", el.dataset.id === id); });
    if (!silent) K.sound.play("shade", C.shades.indexOf(s));
  }

  /* ── куски мазка ─────────────────────────────────── */
  function inkState() {
    var any = state.chunks.length > 0;
    $("btnErase").classList.toggle("is-off", !any); $("guide").classList.toggle("is-faint", any);
  }
  function newChunk(x, y, hex) {
    var el = pool.pop();
    if (!el) { el = document.createElement("canvas"); el.width = el.height = TILE; }
    var left = Math.round(x - TILE / 2), top = Math.round(y - TILE / 2), g = el.getContext("2d");
    el.className = ""; el.style.transform = "translate(" + left + "px," + top + "px)";
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, TILE, TILE); g.setTransform(1, 0, 0, 1, -left, -top);
    inkEl.appendChild(el);
    var ch = { el: el, g: g, cx: x, cy: y, t0: performance.now(), hex: hex, marks: [[x, y]], timer: 0, dead: false };
    state.chunks.push(ch); inkState();
    return ch;
  }
  function seal(ch) { if (!ch.timer && !ch.dead) ch.timer = setTimeout(function () { melt(ch); }, state.life); }
  function star(x, y, size, hex, parent, dx, dy) {
    var s = document.createElement("div"); s.className = "star"; s.innerHTML = STAR;
    s.style.cssText = "--x:" + x + "px;--y:" + y + "px;--s:" + size / 100 + ";--dx:" + dx + "px;--dy:" + dy + "px;color:" + hex;
    s.addEventListener("animationend", function () { if (s.parentNode) s.parentNode.removeChild(s); });
    parent.appendChild(s);
  }
  function melt(ch, fast) {
    if (ch.dead) return;
    ch.dead = true; clearTimeout(ch.timer);
    ch.el.classList.add(fast ? "is-wiped" : "is-melting");
    if (!fast) ch.marks.forEach(function (m, i) {                 // мазок рассыпается искрами
      if (i % 2 === 0) star(m[0] + (Math.random() - 0.5) * 90, m[1] + (Math.random() - 0.5) * 90, 36 + Math.random() * 54, ch.hex, inkEl, (Math.random() - 0.5) * 120, -60 - Math.random() * 120);
    });
    setTimeout(function () {
      if (ch.el.parentNode) ch.el.parentNode.removeChild(ch.el);
      pool.push(ch.el);
      state.chunks.splice(state.chunks.indexOf(ch), 1); inkState();
    }, fast ? 260 : 920);
  }

  /* ── перо: мазок, который сам переходит с куска на кусок ── */
  function newPen(x, y) {
    var hex = state.shade.hex, ch = newChunk(x, y, hex);
    var pen = { ch: ch, hex: hex, brush: Brush.stroke(ch.g, { hex: hex, w: C.brush, seed: state.seed++ * 7919 }) };
    state.last = pen.brush.pts;
    return pen;
  }
  function penStep(pen, x, y) {                                    // перед новой точкой: не пора ли начать новый кусок
    var ch = pen.ch;
    if (performance.now() - ch.t0 > CUT_MS || Math.hypot(x - ch.cx, y - ch.cy) > CUT_R) {
      seal(ch); pen.ch = ch = newChunk(x, y, pen.hex); pen.brush.retarget(ch.g);
    } else if (Math.hypot(x - ch.marks[ch.marks.length - 1][0], y - ch.marks[ch.marks.length - 1][1]) > 120) ch.marks.push([x, y]);
  }
  function penEnd(pen) { pen.brush.end(); seal(pen.ch); }
  function endAll() { Object.keys(state.pens).forEach(function (id) { penEnd(state.pens[id]); }); state.pens = {}; }

  function erase() {
    if (!state.chunks.length) return;
    stopAuto(); state.pens = {};
    K.sound.play("erase");
    state.chunks.slice().forEach(function (ch) { melt(ch, true); });
  }

  /* сердце по пунктиру: точки берём с самой линии подсказки */
  function heartPoints() {
    var p = $("guidePath"), L = p.getTotalLength(), N = 150, pts = [];
    for (var i = 0; i <= N; i++) {
      var q = p.getPointAtLength((L * i) / N), u = i / N;
      pts.push([GUIDE.x + q.x + Math.sin(u * 14) * 3, GUIDE.y + q.y + Math.cos(u * 11) * 3, 0.9 + 0.16 * Math.sin(u * 9 + 3) + 0.08 * Math.sin(u * 23)]);
    }
    return pts;
  }
  function stopAuto() {
    if (!state.auto) return;
    cancelAnimationFrame(state.auto); state.auto = 0;
    if (state.autoPen) { penEnd(state.autoPen); state.autoPen = null; }
    $("pen").classList.remove("is-on");
  }
  /* автопрохождение: помада сама обводит сердце; сердце тает, как любой мазок, и через паузу рисуется снова */
  function autoHeart(ms) {
    if (state.phase !== "play" || state.auto || state.touched) return;
    $("tracer").classList.remove("is-on");
    var pts = heartPoints(), pen = (state.autoPen = newPen(pts[0][0], pts[0][1])), el = $("pen"), i = 0, t0 = performance.now();
    el.src = state.shade.img; el.classList.add("is-on");
    (function step() {
      var upto = Math.min(pts.length - 1, Math.floor(((performance.now() - t0) / ms) * pts.length));
      for (; i <= upto; i++) { penStep(pen, pts[i][0], pts[i][1]); pen.brush.to(pts[i][0], pts[i][1], pts[i][2]); }
      var p = pts[upto];
      el.style.transform = "translate(" + (p[0] - 68) + "px," + (p[1] - 24) + "px) rotate(-96deg)";
      if (upto < pts.length - 1) state.auto = requestAnimationFrame(step);
      else { state.auto = 0; penEnd(pen); state.autoPen = null; setTimeout(function () { el.classList.remove("is-on"); }, 300); }
    })();
  }

  /* ── карточка «Твой оттенок»: очень крупный план кусочка мазка ──
     Мазок перерисовывается заново в масштабе (а не растягивается с холста), поэтому он чёткий.
     В кадр 230 px при мазке шириной 96 px попадает одна полоса: рисунок или букву в ней не узнать. */
  function drawCard(hex) {
    var cc = $("cardCanvas"), g = cc.getContext("2d"), crop = C.cardCrop, k = cc.width / crop;
    var pts = state.last && state.last.length ? state.last : heartPoints();
    if (pts.length < 6) pts = heartPoints();                       // тычок или пустое стекло: берём сердце
    // центр кадра — середина мазка по длине пути
    var len = [0], i;
    for (i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    for (i = 0; len[i] < len[len.length - 1] / 2; i++) {}
    var cx = pts[i][0], cy = pts[i][1];
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cc.width, cc.height);
    g.setTransform(k, 0, 0, k, -(cx - crop / 2) * k, -(cy - crop / 2) * k);
    // рисуем только ближайшую часть мазка гладким контуром: нужен ровный образец оттенка
    var from = i, to = i, part = [];
    while (from > 0 && len[i] - len[from] < crop * 1.5) from--;
    while (to < pts.length - 1 && len[to] - len[i] < crop * 1.5) to++;
    for (var j = from; j <= to; j++) part.push([pts[j][0], pts[j][1], Math.max(0.95, pts[j][2])]);
    Brush.swatch(g, part, { hex: hex, w: C.brush });
    state.card = { cx: cx, cy: cy };
  }

  /* ── награда и оффер ─────────────────────────────── */
  function money(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " ₽"; }
  function finish() {
    if (state.phase !== "play") return;
    state.phase = "reward";
    stopAuto(); endAll(); flow.stopIdle(); clearTimeout(rubTimer); K.sound.rub(false);
    $("tracer").classList.remove("is-on");
    var sh = state.shade, T = C.text, name = sh.name + " " + sh.no;

    drawCard(sh.hex);
    state.chunks.slice().forEach(function (ch) { melt(ch); });     // всё, что на стекле, рассыпается искрами

    $("headline").innerHTML = "<span>" + T.headlineFinal + '</span><span class="is-shade">' + name + "</span>";
    $("cardLabel").textContent = T.cardLabel; $("cardShade").textContent = name;
    $("offerBrand").textContent = C.brand.name; $("offerName").textContent = T.offerName.replace("{shade}", name);
    $("offerPrice").textContent = money(Math.round(C.price * (100 - C.percent) / 100)); $("offerOld").textContent = money(C.price);
    $("offerPct").textContent = "−" + C.percent + "%";
    $("offerTerms").textContent = T.offerTerms; $("offerScan").textContent = T.offerScan;
    $("heroLip").src = sh.img;
    K.qr.render($("finalQr"), K.offer.url(C.qr.baseUrl, { demo: C.demo, choice: [sh.id], percent: C.percent }), { dark: "#000" });

    stageEl.classList.add("is-reward");
    K.sound.play("reward");
    // звёздочки вылетают из-под карточки и мерцают вокруг неё
    var box = $("stars"), cx = 1080, cy = 1480, n;
    setTimeout(function () {
      for (n = 0; n < 18; n++) { var a = (n / 18) * 6.283 + Math.random() * 0.3, r = 560 + Math.random() * 120; star(cx + Math.cos(a) * r * 0.5, cy + Math.sin(a) * r * 0.6, 60 + Math.random() * 110, sh.hex, box, Math.cos(a) * r, Math.sin(a) * r); }
      [[250, 780, 130], [1850, 930, 170], [1770, 2130, 110], [300, 2040, 150], [1010, 640, 70], [1900, 1520, 80], [220, 1420, 70]].forEach(function (p, q) {
        var s = document.createElement("div"); s.className = "star is-idle"; s.innerHTML = STAR;
        s.style.cssText = "--x:" + p[0] + "px;--y:" + p[1] + "px;--s:" + p[2] / 100 + ";animation-delay:" + q * 0.17 + "s"; box.appendChild(s);
      });
    }, 350);
    setTimeout(function () { state.phase = "final"; stageEl.classList.add("is-final"); }, C.seconds.reward * 1000);
  }

  /* ── касания ─────────────────────────────────────── */
  var rubTimer = 0;
  function rubPulse(v) { K.sound.rub(true, v); clearTimeout(rubTimer); rubTimer = setTimeout(function () { K.sound.rub(false); }, 140); }
  function press(el) { el.classList.add("is-press"); setTimeout(function () { el.classList.remove("is-press"); }, 160); }

  function down(id, x, y, target) {
    K.sound.unlock();
    if (state.phase !== "play") return;
    state.touched = true; flow.touch(); $("tracer").classList.remove("is-on");
    var actEl = target && target.closest ? target.closest("[data-act]") : null;
    if (actEl) {
      var act = actEl.dataset.act;
      if (act === "shade") {
        if (state.shade.id !== actEl.dataset.id) select(actEl.dataset.id);
        var lip = $("rack").querySelector('[data-id="' + actEl.dataset.id + '"]');
        lip.classList.remove("is-tap"); void lip.offsetWidth; lip.classList.add("is-tap");
      } else if (act === "erase") { press(actEl); erase(); }
      else if (act === "choose") { press(actEl); finish(); }
      return;
    }
    stopAuto();
    var pen = (state.pens[id] = newPen(x, y));
    pen.brush.move(x, y, performance.now());
  }
  function move(id, x, y) {
    var pen = state.pens[id];
    if (!pen || state.phase !== "play") return;
    flow.touch();
    var n = pen.brush.points, now = performance.now(), v = pen.lx == null ? 0 : Math.hypot(x - pen.lx, y - pen.ly) / Math.max(1, now - pen.lt);
    pen.lx = x; pen.ly = y; pen.lt = now;
    penStep(pen, x, y);
    pen.brush.move(x, y, now);
    if (pen.brush.points !== n) rubPulse(v);
  }
  function up(id) {
    var pen = state.pens[id]; if (!pen) return;
    penEnd(pen); delete state.pens[id];
  }

  /* ── запуск ──────────────────────────────────────── */
  function build() {
    var T = C.text;
    stageEl = $("stage"); K.stage.init(stageEl); inkEl = $("ink");

    $("headline").innerHTML = "<span>" + T.headline[0] + "</span><span>" + T.headline[1] + "</span>";
    $("btnErase").textContent = T.erase; $("btnChooseText").textContent = T.choose;
    $("paletteLabel").textContent = T.palette; $("paletteSub").textContent = T.paletteSub;
    $("promisePct").textContent = "−" + C.percent + "%"; $("promiseText").textContent = T.promise;
    $("dockText").textContent = T.dock; $("whereLine").textContent = T.whereLine; $("whereSub").textContent = T.whereSub;
    K.qr.render($("dockQr"), K.offer.url(C.qr.baseUrl, { demo: C.demo }), { dark: "#000" });

    var sg = $("swatchCanvas").getContext("2d");
    C.shades.forEach(function (s, i) {
      byId[s.id] = s;
      var lip = document.createElement("div"); lip.className = "lip"; lip.dataset.act = "shade"; lip.dataset.id = s.id; lip.style.left = i * 340 + "px";
      var img = new Image(); img.alt = s.name + " " + s.no; img.src = s.img; lip.appendChild(img); $("rack").appendChild(lip);
      var lab = document.createElement("div"); lab.dataset.act = "shade"; lab.dataset.id = s.id; lab.style.left = i * 340 + "px";
      lab.innerHTML = s.name + " <small>" + s.no + "</small>"; $("labels").appendChild(lab);
      var card = document.createElement("div"); card.innerHTML = "<b>" + C.brand.name + "</b><span>" + s.name + " " + s.no + "</span><em>" + money(C.price) + "</em>"; $("cards").appendChild(card);
      // мазок палитры — тем же мазком, что и под пальцем
      var st = Brush.stroke(sg, { hex: s.hex, w: 104, seed: 60 + i }), N = 60;
      for (var k = 0; k <= N; k++) {
        var u = k / N, e = Math.min(1, k / 6, (N - k) / 10);
        st.to(i * 384 + 50 + u * 264, 195 + Math.sin(u * Math.PI * 2.2 + i * 1.7) * 34 - u * 20, (0.75 + 0.3 * Math.sin(u * 5 + i * 1.7)) * (0.5 + 0.5 * e));
      }
      st.end();
    });
    select(C.startShade, true);
    K.pointers.bind(stageEl, { down: down, move: move, up: up });

    // ?idle=N, ?auto=N, ?life=N в адресе — секунды до автопрохождения, до оффера и жизни мазка; для проверок
    var q = function (name, def) { var m = new RegExp("[?&]" + name + "=([\\d.]+)").exec(location.search); return m ? Number(m[1]) : def; };
    var idle = q("idle", C.seconds.idle), auto = q("auto", C.seconds.auto);
    state.life = q("life", C.seconds.life) * 1000;
    flow = K.flow.create({ idleMs: idle * 1000, onIdle: function () { if (!state.touched) autoHeart(3000); } });
    flow.at(Math.min(C.seconds.hint, idle - 0.5), function () { if (!state.touched && !state.auto) $("tracer").classList.add("is-on"); });
    flow.at(auto, finish);                              // оффер появляется сам, даже если кнопку не нажали
    $("btnBar").style.animationDuration = auto + "s"; $("btnBar").classList.add("is-run");
  }

  window.Lip.debug = { state: state, finish: finish, select: select, erase: erase, rubbing: function () { return K.sound.isRubbing(); } };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build); else build();
})();
