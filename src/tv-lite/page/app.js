/*
 * CARTELERA LIVIANA (SPEC-51): la pantalla de turnos para el navegador de
 * cualquier televisor.
 *
 * Va tal cual al navegador, sin compilar. Por eso, solo ES5: nada de `let`,
 * flechas, plantillas, `fetch` ni promesas (lo vigila `tv-lite.spec.ts`). Los
 * televisores que la abren traen motores de 2014 en adelante.
 *
 * Primero las reglas puras (`TvLite`, que se prueban sin navegador) y luego la
 * página.
 */
var TvLite = (function () {
  'use strict';

  /** Un llamado visto por la foto se dice si es de hace menos de esto. */
  var RECENT_MS = 25000;
  /** Un reloj del servidor apenas adelantado no calla un llamado de ahora. */
  var FUTURE_MS = 5000;

  var ACCENTS = {
    Á: 'A', À: 'A', Ä: 'A', É: 'E', È: 'E', Ë: 'E', Í: 'I', Ì: 'I', Ï: 'I',
    Ó: 'O', Ò: 'O', Ö: 'O', Ú: 'U', Ù: 'U', Ü: 'U'
  };
  function plain(text) {
    return String(text || '')
      .toUpperCase()
      .replace(/[ÁÀÄÉÈËÍÌÏÓÒÖÚÙÜ]/g, function (c) { return ACCENTS[c]; });
  }

  function trim(text) {
    return String(text === null || text === undefined ? '' : text).replace(/^\s+|\s+$/g, '');
  }

  /** "CONS 01- CONSULTA EXTERNA": el nombre que trae la agenda. */
  var OFFICE = /^\s*CONS(?:ULTORIO)?\.?\s*(?:SIM\s*)?0*(\d+)\s*[-–]?\s*(.*)$/i;

  /** La franja de la tarjeta: "CONSULTA EXTERNA 1", como la cartelera grande. */
  function placeOf(slot) {
    if (slot.roomId) return trim(slot.serviceName) || trim(slot.place);
    var name = trim(slot.place || slot.officeName);
    if (slot.officeNumber === null || slot.officeNumber === undefined) return name;
    var service = trim(plain(slot.serviceName));
    var parts = OFFICE.exec(name);
    var extra = [];
    if (parts) {
      var known = ' ' + service + ' ';
      var words = plain(parts[2]).split(/\s+/);
      for (var i = 0; i < words.length; i += 1)
        if (words[i] && known.indexOf(' ' + words[i] + ' ') < 0) extra.push(words[i]);
    }
    var where = trim(service + ' ' + extra.join(' ')) || 'CONSULTORIO';
    return where + ' ' + slot.officeNumber;
  }

  /** Los dibujos del lugar (Phosphor Icons, MIT), los mismos de la cartelera grande. */
  var ICONS = {
    tooth: 'M168,24H88A56,56,0,0,0,32,79.75c0,42.72,8,75.4,14.7,95.28,8.72,25.8,20.62,45.49,32.64,54A15.67,15.67,0,0,0,88.47,232a16.09,16.09,0,0,0,16-14.9c.85-11.52,5-49.11,23.53-49.11s22.68,37.59,23.53,49.11a16.09,16.09,0,0,0,9.18,13.36,15.69,15.69,0,0,0,15.95-1.41c12-8.53,23.92-28.22,32.64-54C216,155.15,224,122.47,224,79.75A56,56,0,0,0,168,24Z',
    stethoscope: 'M240,160a32,32,0,1,0-39.93,31,8,8,0,0,0-.07,1,32,32,0,0,1-32,32H144a32,32,0,0,1-32-32V151.48c31.47-4,56-31.47,56-64.31V40a8,8,0,0,0-8-8H136a8,8,0,0,0,0,16h16V87.17c0,26.58-21.25,48.49-47.36,48.83A48,48,0,0,1,56,88V48H72a8,8,0,0,0,0-16H48a8,8,0,0,0-8,8V88a64,64,0,0,0,56,63.49V192a48.05,48.05,0,0,0,48,48h24a48.05,48.05,0,0,0,48-48,8,8,0,0,0-.07-1A32,32,0,0,0,240,160Zm-32,8a8,8,0,1,1,8-8A8,8,0,0,1,208,168Z'
  };
  /** SPEC-54: el diente o el fonendoscopio que manda la foto; nada si no lo trae. */
  function iconOf(slot) { return ICONS.hasOwnProperty(slot.icon) ? ICONS[slot.icon] : ''; }

  function two(n) { return (n < 10 ? '0' : '') + n; }

  /** La hora del NEGOCIO: el televisor puede tener mal la zona o la hora. */
  function clock(ms, utcOffset) {
    var d = new Date(ms + (utcOffset || 0) * 60000);
    var h = d.getUTCHours();
    return (h % 12 || 12) + ':' + two(d.getUTCMinutes()) + (h < 12 ? ' a. m.' : ' p. m.');
  }

  /** Lo que va debajo del nombre: las columnas activas, menos el lugar, que ya va en la franja. */
  function detailOf(slot, columns, utcOffset) {
    // Con varias funciones no viene servicio, y la franja ya dice la ventanilla (SPEC-63).
    if (slot.roomId) return trim(slot.serviceName) ? trim(slot.place) : '';
    var out = [];
    for (var i = 0; i < (columns || []).length; i += 1) {
      var value = '';
      switch (columns[i].field) {
        case 'document': value = slot.documentLast4 ? '•••' + slot.documentLast4 : ''; break;
        case 'professional': value = slot.professionalName; break;
        case 'calledAt': value = slot.calledAt ? clock(Date.parse(slot.calledAt), utcOffset) : ''; break;
        case 'program': value = slot.program; break;
        case 'specialty': value = slot.specialty; break;
      }
      value = trim(value);
      if (value) out.push(value);
    }
    return out.join(' · ');
  }

  /** "Consultorio 2" antes que "Consultorio 10", sin `Intl`. */
  function compare(a, b) {
    var x = plain(a).match(/\d+|\D+/g) || [];
    var y = plain(b).match(/\d+|\D+/g) || [];
    for (var i = 0; i < Math.min(x.length, y.length); i += 1) {
      if (x[i] === y[i]) continue;
      var both = /^\d/.test(x[i]) && /^\d/.test(y[i]);
      if (both && Number(x[i]) !== Number(y[i])) return Number(x[i]) - Number(y[i]);
      if (!both) return x[i] < y[i] ? -1 : 1;
    }
    return x.length - y.length;
  }

  /** Más allá de cualquier puerta (1 a 999). */
  var NO_NUMBER = 1000000;

  /** «Consultorio 4B» sigue siendo el 4; «Rayos X 2» no es el 2. */
  function doorOf(slot) {
    if (slot.roomId) return NO_NUMBER;
    if (typeof slot.officeNumber === 'number') return slot.officeNumber;
    var own = OFFICE.exec(trim(slot.place || slot.officeName));
    return own ? Number(own[1]) : NO_NUMBER;
  }

  /**
   * Solo los llamados, siempre del consultorio 1 en adelante, sea del servicio que
   * sea; luego los que no tienen número y, al final, las ventanillas de admisiones.
   */
  function called(slots) {
    var out = [];
    for (var i = 0; i < (slots || []).length; i += 1)
      if (slots[i].ticketId) out.push(slots[i]);
    return out.sort(function (a, b) {
      return (a.roomId ? 1 : 0) - (b.roomId ? 1 : 0) ||
        doorOf(a) - doorOf(b) ||
        compare(placeOf(a), placeOf(b)) ||
        compare(a.place, b.place) ||
        compare(a.professionalName, b.professionalName) ||
        compare(a.seat, b.seat);
    });
  }

  function latest(slots) {
    var last = null;
    for (var i = 0; i < slots.length; i += 1)
      if (!last || Date.parse(slots[i].calledAt) > Date.parse(last.calledAt)) last = slots[i];
    return last;
  }

  /** Ancho de una mayúscula en negrita y alto de un renglón, en veces la letra. */
  var LETTER = 0.7;
  var LINE = 1.12;

  /**
   * El nombre en uno o dos renglones y la letra más grande con que cabe. Se parte
   * por un espacio, en los dos renglones más parejos, solo si la letra gana un 15 %.
   */
  function fitName(name, width, height) {
    function fits(longest, lines) {
      return Math.min(lines === 1 ? height * 0.56 : (height * 0.96) / (2 * LINE), width / (Math.max(6, longest) * LETTER));
    }
    var best = { lines: [name], size: fits(name.length, 1) };
    var shortest = name.length;
    var cut = 0;
    for (var i = 1; i < name.length - 1; i += 1) {
      var longest = Math.max(i, name.length - i - 1);
      if (name.charAt(i) === ' ' && longest < shortest) { shortest = longest; cut = i; }
    }
    if (cut && fits(shortest, 2) > best.size * 1.15)
      best = { lines: [name.slice(0, cut), name.slice(cut + 1)], size: fits(shortest, 2) };
    return best;
  }

  /**
   * Cuántas tarjetas caben: una columna hasta 5; con más, dos si hay ancho. Con 1, 2 o 3
   * la tarjeta mide lo mismo (un tercio del alto): al llegar otro, no se mueven.
   */
  function plan(count, width, height, unit) {
    var cols = count > 5 && width > height * 0.7 ? 2 : 1;
    var most = Math.max(1, Math.floor(height / (11 * unit)));
    var rows = Math.min(most, Math.max(3, Math.ceil(count / cols)));
    return { cols: cols, rows: rows, perPage: cols * rows, pages: Math.max(1, Math.ceil(count / (cols * rows))) };
  }

  /**
   * Los llamados de la foto que toca decir. Anota en `seen` todos los que ve:
   * cada uno se dice una vez; repetir cambia su `voiceId` y vuelve a sonar.
   */
  function toSay(slots, seen, nowMs) {
    var out = [];
    for (var i = 0; i < slots.length; i += 1) {
      var id = slots[i].voiceId;
      if (!id || seen[id]) continue;
      seen[id] = true;
      var age = nowMs - Date.parse(slots[i].calledAt);
      if (age >= -FUTURE_MS && age <= RECENT_MS) out.push(slots[i]);
    }
    return out.sort(function (a, b) { return Date.parse(a.calledAt) - Date.parse(b.calledAt); });
  }

  /** Los mensajes completos del canal desde `from`; lo que falte, en la próxima. */
  function readEvents(text, from) {
    var events = [];
    var at = from;
    for (;;) {
      var rest = text.substring(at);
      var end = /\r?\n\r?\n/.exec(rest);
      if (!end) return { events: events, at: at };
      var lines = rest.substring(0, end.index).split(/\r?\n/);
      var data = [];
      for (var i = 0; i < lines.length; i += 1)
        if (lines[i].indexOf('data:') === 0) data.push(lines[i].substring(5).replace(/^ /, ''));
      at += end.index + end[0].length;
      if (data.length) {
        try { events.push(JSON.parse(data.join('\n'))); } catch (ignored) { /* un mensaje roto no corta el canal */ }
      }
    }
  }

  /** La campana: dos tonos de medio segundo, en un WAV hecho aquí (no hay archivo que bajar). */
  function bell() {
    var rate = 22050;
    var count = Math.floor(rate * 0.6);
    var bytes = new ArrayBuffer(44 + count * 2);
    var view = new DataView(bytes);
    function text(at, value) {
      for (var i = 0; i < value.length; i += 1) view.setUint8(at + i, value.charCodeAt(i));
    }
    text(0, 'RIFF'); view.setUint32(4, 36 + count * 2, true); text(8, 'WAVEfmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    text(36, 'data'); view.setUint32(40, count * 2, true);
    function tone(t, from, hz) {
      var s = t - from;
      if (s < 0) return 0;
      return Math.sin(2 * Math.PI * hz * s) * Math.min(1, s / 0.01) * Math.exp(-s * 9);
    }
    for (var i = 0; i < count; i += 1) {
      var t = i / rate;
      var tail = Math.min(1, (count - i) / 400);
      var sample = (tone(t, 0, 880) + tone(t, 0.18, 660)) * 0.45 * tail;
      view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample)) * 32767, true);
    }
    return bytes;
  }

  /** ¿Esta pantalla llega a sonar? Llama turnos, o tiene un video con sonido. */
  function sounds(screen) {
    return !!screen.layout.queue.visible || (!!screen.layout.video.visible && screen.media.videoMuted === false);
  }

  return {
    RECENT_MS: RECENT_MS,
    placeOf: placeOf, iconOf: iconOf, detailOf: detailOf, clock: clock, compare: compare, called: called,
    latest: latest, plan: plan, fitName: fitName, LETTER: LETTER, LINE: LINE, toSay: toSay, readEvents: readEvents, bell: bell, trim: trim, sounds: sounds
  };
})();

if (typeof document !== 'undefined') (function () {
  'use strict';

  var API = '/api';
  var POLL_MS = 4000;
  var POLL_WITH_CHANNEL_MS = 20000;
  /** El canal late cada 20 s: sin nada en este tiempo, se da por muerto. */
  var CHANNEL_QUIET_MS = 50000;
  var PAGE_MS = 8000;
  var FRESH_MS = 60000;
  /** Un llamado que esperó más que esto (sonido bloqueado, cola) ya no se dice. */
  var STALE_MS = 45000;

  function byId(id) { return document.getElementById(id); }
  function show(id, yes) { byId(id).style.display = yes ? 'block' : 'none'; }
  function setText(node, text) { node.textContent = text; }
  function make(className, text) {
    var node = document.createElement('div');
    node.className = className;
    if (text) setText(node, text);
    return node;
  }
  /** Un dibujo del alto de la letra. Un navegador sin SVG deja el sitio en blanco. */
  function drawing(path) {
    var SVG = 'http://www.w3.org/2000/svg';
    var node = document.createElementNS(SVG, 'svg');
    var line = document.createElementNS(SVG, 'path');
    node.setAttribute('viewBox', '0 0 256 256');
    node.setAttribute('class', 'icon');
    line.setAttribute('d', path);
    line.setAttribute('fill', 'currentColor');
    // Más grueso: de lejos, el fonendoscopio se pierde.
    line.setAttribute('stroke', 'currentColor');
    line.setAttribute('stroke-width', '9');
    line.setAttribute('stroke-linejoin', 'round');
    node.appendChild(line);
    return node;
  }
  function on(target, name, listener) { target.addEventListener(name, listener, false); }
  function hush(result) { if (result && result.then) result.then(function () {}, function () {}); }
  /** El tiempo que pasa, aunque el televisor corrija su reloj a mitad del día. */
  function elapsed() {
    return window.performance && performance.now ? performance.now() : new Date().getTime();
  }

  // --- Lo que recuerda este navegador -------------------------------------

  var memory = {};
  function recall(key) {
    try { return window.localStorage.getItem(key) || memory[key] || null; } catch (e) { return memory[key] || null; }
  }
  function remember(key, value) {
    memory[key] = value;
    try {
      if (value === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, value);
    } catch (e) { /* sin almacenamiento: vale para esta visita */ }
  }

  function deviceId() {
    var id = recall('turnos-tv-equipo');
    if (id && /^[0-9a-f]{32}$/.test(id)) return id;
    id = '';
    while (id.length < 32) id += Math.floor(Math.random() * 16).toString(16);
    remember('turnos-tv-equipo', id);
    return id;
  }

  // --- Pedir al servidor --------------------------------------------------

  function prepare(xhr, headers) {
    // Detrás del frontend manda su cookie; directo en el backend, este token.
    var token = recall('turnetix-tv-token');
    if (token) xhr.setRequestHeader('Authorization', 'Bearer ' + token);
    xhr.setRequestHeader('X-Device-Id', deviceId());
    xhr.setRequestHeader('Cache-Control', 'no-cache');
    // Un dominio de prueba de ngrok responde su aviso si falta esto.
    xhr.setRequestHeader('ngrok-skip-browser-warning', 'true');
    for (var name in headers || {})
      if (Object.prototype.hasOwnProperty.call(headers, name)) xhr.setRequestHeader(name, headers[name]);
  }

  /** `done(estado, cuerpo, xhr)`; estado 0 = no hubo respuesta. */
  function ask(method, path, options, done) {
    var xhr = new XMLHttpRequest();
    var finished = false;
    function finish(status, body) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      done(status, body, xhr);
    }
    xhr.open(method, API + path, true);
    if (options.binary) xhr.responseType = 'arraybuffer';
    prepare(xhr, options.headers);
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      if (options.binary) return finish(xhr.status, xhr.response);
      var body = null;
      try { body = JSON.parse(xhr.responseText); } catch (e) { /* no era JSON */ }
      finish(xhr.status, body);
    };
    xhr.onerror = function () { finish(0, null); };
    var timer = setTimeout(function () {
      finish(0, null);
      try { xhr.abort(); } catch (e) { /* ya terminó */ }
    }, options.timeout || 15000);
    xhr.send(null);
  }

  // --- Sonido -------------------------------------------------------------

  /*
   * Web Audio primero: suena encima del video. Un `<audio>` en algunos
   * televisores apaga el video, así que es el respaldo y lo pausa.
   */
  var Sound = {
    context: null, blocked: false, element: null, asked: false,
    init: function () {
      var Context = window.AudioContext || window.webkitAudioContext;
      try { this.context = Context ? new Context() : null; } catch (e) { this.context = null; }
      if (!this.context) {
        this.element = document.createElement('audio');
        this.tryElement(function (ok) { Sound.setBlocked(!ok); });
        return;
      }
      // Sin la norma de los navegadores nuevos arranca sola, pero tarda un momento.
      setTimeout(function () { Sound.setBlocked(Sound.asleep()); }, 700);
    },
    asleep: function () {
      var state = this.context && this.context.state;
      return state === 'suspended' || state === 'interrupted';
    },
    setBlocked: function (yes) {
      this.blocked = yes;
      this.tell();
      if (yes) try { byId('sound-button').focus(); } catch (e) { /* sin foco */ }
      else { Media.soundReady(); Voice.next(); }
    },
    /** El aviso del OK, solo donde algo va a sonar: no tapa una pantalla de pura publicidad muda. */
    tell: function () {
      var screen = state.mode === 'board' && state.photo ? state.photo.screen : null;
      show('sound', this.blocked && (!screen || TvLite.sounds(screen)));
    },
    /** Suena algo muy corto y callado: si el navegador lo niega, falta el OK. */
    tryElement: function (done) {
      playElement(TvLite.bell(), 'audio/wav', 0.01, done);
    },
    /** Dentro del OK (o el toque): solo ahí el navegador deja activar el sonido. */
    unlock: function () {
      // Un OK sobre el botón llega dos veces: como tecla y como clic.
      if (!this.blocked || this.asked) return;
      this.asked = true;
      if (!this.context) {
        playElement(TvLite.bell(), 'audio/wav', 0.6, function (ok) {
          Sound.asked = false;
          if (ok) Sound.setBlocked(false);
        });
        return;
      }
      try { hush(this.context.resume && this.context.resume()); } catch (e) { /* se mira abajo */ }
      this.wake(0);
    },
    /** Un televisor lento tarda en despertar el sonido: se mira varias veces. */
    wake: function (turn) {
      setTimeout(function () {
        if (Sound.asleep()) {
          if (turn < 12) return Sound.wake(turn + 1);
          Sound.asked = false;
          return;
        }
        play(TvLite.bell(), 'audio/wav', 0.6, function () { Sound.asked = false; Sound.setBlocked(false); });
      }, 250);
    }
  };

  function playElement(bytes, type, volume, done) {
    var audio = Sound.element || (Sound.element = document.createElement('audio'));
    var URLs = window.URL || window.webkitURL;
    var url = null;
    var over = false;
    function finish(ok) {
      if (over) return;
      over = true;
      clearTimeout(limit);
      audio.onended = audio.onerror = audio.onplaying = null;
      if (url) URLs.revokeObjectURL(url);
      Media.resume();
      done(ok);
    }
    var limit = setTimeout(function () { finish(false); }, 5000);
    try {
      url = URLs.createObjectURL(new Blob([bytes], { type: type }));
      audio.src = url;
      audio.volume = Math.max(0, Math.min(1, volume));
      audio.onended = function () { finish(true); };
      audio.onerror = function () { finish(false); };
      audio.onplaying = function () {
        clearTimeout(limit);
        limit = setTimeout(function () { finish(true); }, 30000);
      };
      Media.pause();
      var started = audio.play();
      if (started && started.then) started.then(function () {}, function () { finish(false); });
    } catch (e) { finish(false); }
  }

  function play(bytes, type, volume, done) {
    var context = Sound.context;
    if (!context) return playElement(bytes, type, volume, done);
    var over = false;
    function finish(ok) {
      if (over) return;
      over = true;
      clearTimeout(limit);
      Media.loud();
      done(ok);
    }
    // No entendió el formato: que lo intente el reproductor normal.
    function other() {
      if (over) return;
      over = true;
      clearTimeout(limit);
      playElement(bytes, type, volume, done);
    }
    var limit = setTimeout(other, 5000);
    try {
      hush(context.decodeAudioData(bytes.slice(0), function (buffer) {
        if (over) return;
        clearTimeout(limit);
        try {
          var source = context.createBufferSource();
          var gain = context.createGain ? context.createGain() : context.createGainNode();
          source.buffer = buffer;
          gain.gain.value = Math.max(0, Math.min(1, volume));
          source.connect(gain);
          gain.connect(context.destination);
          source.onended = function () { finish(true); };
          limit = setTimeout(function () { finish(true); }, buffer.duration * 1000 + 1500);
          Media.quiet();
          if (source.start) source.start(0); else source.noteOn(0);
        } catch (e) { other(); }
      }, other));
    } catch (e) { other(); }
  }

  /** La cola: un llamado a la vez, en el orden en que llegaron. */
  var Voice = {
    waiting: [], busy: false,
    add: function (item) {
      item.at = elapsed();
      this.waiting.push(item);
      this.next();
    },
    next: function () {
      if (this.busy) return;
      if (Sound.asleep()) {
        // Un televisor que durmió puede volver con el sonido dormido.
        if (!Sound.blocked) {
          try { hush(Sound.context.resume()); } catch (e) { /* se mira abajo */ }
          setTimeout(function () { if (Sound.asleep()) Sound.setBlocked(true); else Voice.next(); }, 400);
        }
        return;
      }
      if (Sound.blocked) return;
      var item = this.waiting.shift();
      if (!item) return;
      if (elapsed() - item.at > STALE_MS) return this.next();
      this.busy = true;
      this.say(item, function () {
        setTimeout(function () { Voice.busy = false; Voice.next(); }, 500);
      });
    },
    say: function (item, done) {
      function ring(volume, then) { play(TvLite.bell(), 'audio/wav', volume, then); }
      function onlyBell() { if (item.sound) ring(item.soundVolume, done); else done(); }
      if (!item.voice) return onlyBell();
      ask('GET', '/screens/voice/' + encodeURIComponent(item.id), { binary: true, timeout: 10000 }, function (status, bytes, xhr) {
        if (status !== 200 || !bytes || !bytes.byteLength) return onlyBell();
        var type = xhr.getResponseHeader('Content-Type') || 'audio/wav';
        function speak() { play(bytes, type, item.volume, function (ok) { if (ok) done(); else onlyBell(); }); }
        if (item.bell) ring(item.soundVolume, speak); else speak();
      });
    }
  };

  // --- Video e imágenes ---------------------------------------------------

  function brandPanel(region) {
    region.innerHTML = '';
    var house = make('house');
    if (state.logo) {
      var logo = make('house-logo');
      logo.style.backgroundImage = 'url("' + state.logo + '")';
      house.appendChild(logo);
    }
    house.appendChild(make('', state.name || 'Turnetix'));
    region.appendChild(house);
  }

  var Media = {
    video: null, held: false, videos: [], at: 0, failures: 0, muted: true, signature: '',
    still: '', lastTime: -1, stuck: 0, images: [], image: 0, imageTimer: null, imageSignature: '',

    setVideos: function (list, muted, visible, picture) {
      var signature = visible ? JSON.stringify([list, muted, state.name, state.logo, picture]) : '';
      if (signature === this.signature) return;
      this.signature = signature;
      this.still = picture || '';
      this.videos = visible ? list : [];
      this.muted = muted;
      this.at = 0;
      this.failures = 0;
      this.playVideo();
    },
    playVideo: function () {
      var region = byId('video');
      if (this.video) { try { this.video.pause(); this.video.removeAttribute('src'); this.video.load(); } catch (e) { /* ya no está */ } }
      this.video = null;
      region.innerHTML = '';
      if (!this.signature) return;
      if (!this.videos.length) return this.still ? this.picture(region, this.still) : brandPanel(region);
      if (this.failures >= this.videos.length) {
        // Ninguno sirvió: su primer cuadro, y otro intento al minuto.
        var item = this.videos[0];
        if (item.posterUrl) this.picture(region, item.posterUrl); else brandPanel(region);
        var signature = this.signature;
        setTimeout(function () {
          if (Media.signature !== signature) return;
          Media.failures = 0;
          Media.playVideo();
        }, 60000);
        return;
      }
      var video = document.createElement('video');
      var current = this.videos[this.at % this.videos.length];
      this.video = video;
      this.lastTime = -1;
      this.stuck = 0;
      video.setAttribute('playsinline', '');
      video.setAttribute('webkit-playsinline', '');
      video.setAttribute('autoplay', '');
      video.setAttribute('preload', 'auto');
      if (current.posterUrl) video.setAttribute('poster', current.posterUrl);
      video.loop = this.videos.length === 1;
      this.applyMuted();
      video.onended = function () { if (Media.video === video) Media.nextVideo(false); };
      video.onerror = function () { if (Media.video === video) setTimeout(function () { if (Media.video === video) Media.nextVideo(true); }, 1000); };
      video.onplaying = function () { if (Media.video === video) Media.failures = 0; };
      video.src = current.url;
      region.appendChild(video);
      if (!this.held) this.start();
    },
    applyMuted: function () {
      if (!this.video) return;
      // Con el sonido bloqueado, un video con sonido no arrancaría.
      var silent = this.muted || Sound.blocked;
      this.video.muted = silent;
      if (silent) this.video.setAttribute('muted', ''); else this.video.removeAttribute('muted');
    },
    start: function () { try { hush(this.video && this.video.play()); } catch (e) { /* lo vigila `watch` */ } },
    nextVideo: function (failed) {
      if (failed) this.failures += 1;
      this.at += 1;
      this.playVideo();
    },
    /** Un video trabado (pasa en televisores tras horas) se vuelve a poner. */
    watch: function () {
      var video = this.video;
      if (!video || this.held) return;
      if (video.paused) return this.start();
      if (video.currentTime !== this.lastTime) { this.lastTime = video.currentTime; this.stuck = 0; return; }
      this.stuck += 1;
      if (this.stuck >= 6) this.nextVideo(true);
    },
    pause: function () { this.held = true; try { if (this.video) this.video.pause(); } catch (e) { /* nada */ } },
    resume: function () { if (!this.held) return; this.held = false; this.start(); },
    quiet: function () { if (this.video && !this.muted) this.video.volume = 0.15; },
    loud: function () { if (this.video && !this.muted) this.video.volume = 1; },
    soundReady: function () { if (this.video && !this.muted) { this.applyMuted(); this.start(); } },

    picture: function (region, url) {
      var picture = make('picture');
      picture.style.backgroundImage = 'url("' + String(url).replace(/"/g, '%22') + '")';
      region.innerHTML = '';
      region.appendChild(picture);
    },
    setImages: function (list, seconds, visible) {
      var signature = visible ? JSON.stringify([list, seconds, state.name, state.logo]) : '';
      if (signature === this.imageSignature) return;
      this.imageSignature = signature;
      clearInterval(this.imageTimer);
      byId('images').innerHTML = '';
      if (!visible) return;
      this.images = list;
      this.image = 0;
      // El nombre del negocio mientras baja la primera, y si no hay ninguna.
      brandPanel(byId('images'));
      if (!list.length) return;
      this.showImage();
      if (list.length > 1)
        this.imageTimer = setInterval(function () { Media.image += 1; Media.showImage(); }, Math.max(3, seconds || 8) * 1000);
    },
    /** Se cambia cuando la nueva ya bajó: nunca un hueco en blanco. */
    showImage: function () {
      var url = this.images[this.image % this.images.length].url;
      var loader = new Image();
      loader.onload = function () { if (Media.images.length && Media.imageSignature) Media.picture(byId('images'), url); };
      loader.src = url;
    }
  };

  // --- La cartelera -------------------------------------------------------

  var state = {
    mode: 'start', photo: null, name: '', logo: null, serverMs: 0, serverAt: 0,
    seen: {}, first: true, page: 0, newest: null, misses: 0, drawn: ''
  };

  function serverNow() { return state.serverMs + (elapsed() - state.serverAt); }

  function setMode(mode) {
    state.mode = mode;
    show('start', mode === 'start');
    show('pair', mode === 'pair');
    show('board', mode === 'board');
    Sound.tell();
  }

  function unit() {
    var w = window.innerWidth || document.documentElement.clientWidth;
    var h = window.innerHeight || document.documentElement.clientHeight;
    return Math.max(2, Math.min(w, h) / 100);
  }

  function place(node, region) {
    node.style.display = region.visible ? 'block' : 'none';
    node.style.left = (region.x / 12) * 100 + '%';
    node.style.top = (region.y / 12) * 100 + '%';
    node.style.width = (region.w / 12) * 100 + '%';
    node.style.height = (region.h / 12) * 100 + '%';
  }

  function nameOf(slot) {
    return TvLite.trim(slot.patientName || slot.publicName) || 'Paciente en atención';
  }

  /** Las medidas de adentro de una tarjeta; el nombre cede sitio al detalle. */
  function insideOf(slot, box) {
    var photo = state.photo;
    var detail = TvLite.detailOf(slot, photo.settings.columns, photo.utcOffset);
    var band = Math.round(box.h * 0.34);
    var body = box.h - band - 6;
    return { band: band, body: body, detail: detail, width: box.w * 0.92, name: detail ? body * 0.62 : body };
  }

  /** `size`: la letra del nombre, la misma en todas las tarjetas. */
  function card(slot, box, isLast, size) {
    var fresh = serverNow() - Date.parse(slot.calledAt) < FRESH_MS;
    var node = make('card' + (isLast ? ' last' : '') + (fresh ? ' fresh' : ''));
    node.style.left = box.x + 'px';
    node.style.top = box.y + 'px';
    node.style.width = box.w + 'px';
    node.style.height = box.h + 'px';
    var inside = insideOf(slot, box);
    function line(className, text, height, most, perLetter, more) {
      var row = make(className, text);
      row.style.height = row.style.lineHeight = Math.round(height) + 'px';
      row.style.fontSize = Math.max(10, Math.floor(Math.min(most, inside.width / Math.max(6, text.length * perLetter + (more || 0))))) + 'px';
      node.appendChild(row);
      return row;
    }
    var icon = TvLite.iconOf(slot);
    var strip = line('place', TvLite.placeOf(slot), inside.band, inside.band * 0.58, 0.64, icon ? 1.75 : 0);
    if (icon) strip.insertBefore(drawing(icon), strip.firstChild);
    // Un nombre corto que con esta letra cabe en un renglón no se parte.
    var name = nameOf(slot);
    var lines = name.length * TvLite.LETTER * size <= inside.width ? [name] : TvLite.fitName(name, inside.width, inside.name).lines;
    var height = lines.length === 1 ? inside.name : size * TvLite.LINE;
    for (var i = 0; i < lines.length; i += 1) {
      var row = line('name', lines[i], height, size, TvLite.LETTER);
      if (lines.length > 1 && i === 0) row.style.marginTop = Math.floor((inside.name - 2 * Math.round(height)) / 2) + 'px';
      if (lines.length > 1 && i === 1) row.style.marginBottom = Math.floor((inside.name - 2 * Math.round(height)) / 2) + 'px';
    }
    if (inside.detail) line('detail', inside.detail, inside.body * 0.36, inside.body * 0.22, 0.56);
    if (fresh) node.appendChild(make('tag', 'NUEVO'));
    return node;
  }

  function drawCards() {
    var area = byId('cards');
    var slots = TvLite.called(state.photo.slots);
    var last = TvLite.latest(slots);
    var u = unit();
    var gap = Math.round(1.2 * u);
    var width = area.clientWidth;
    var height = area.clientHeight;
    var plan = TvLite.plan(slots.length, width, height, u);
    // Un llamado nuevo trae su página al frente.
    if (last && last.voiceId !== state.newest) {
      state.newest = last.voiceId;
      for (var n = 0; n < slots.length; n += 1) if (slots[n] === last) state.page = Math.floor(n / plan.perPage);
    }
    state.page = state.page % plan.pages;
    var fresh = 0;
    for (var f = 0; f < slots.length; f += 1) if (serverNow() - Date.parse(slots[f].calledAt) < FRESH_MS) fresh += 1;
    var drawn = JSON.stringify([slots, state.page, width, height, fresh, state.photo.settings.columns]);
    if (drawn === state.drawn) return;
    state.drawn = drawn;
    area.innerHTML = '';
    setText(byId('pages'), plan.pages > 1 ? state.page + 1 + ' / ' + plan.pages : '');
    if (!slots.length) return void area.appendChild(make('empty', 'En un momento llamaremos al siguiente paciente'));
    var w = Math.floor((width - gap * (plan.cols + 1)) / plan.cols);
    var h = Math.floor((height - gap * (plan.rows + 1)) / plan.rows);
    var from = state.page * plan.perPage;
    var to = Math.min(slots.length, from + plan.perPage);
    // La misma letra en todas: la del nombre que menos la deja crecer.
    var size = 8.5 * u;
    for (var s = from; s < to; s += 1) {
      var inside = insideOf(slots[s], { w: w, h: h });
      size = Math.min(size, TvLite.fitName(nameOf(slots[s]), inside.width, inside.name).size);
    }
    for (var i = from; i < to; i += 1) {
      // Se llenan por columnas: el orden se lee de arriba abajo.
      var col = Math.floor((i - from) / plan.rows);
      var row = (i - from) % plan.rows;
      area.appendChild(card(slots[i], { x: gap + col * (w + gap), y: gap + row * (h + gap), w: w, h: h }, slots[i] === last, size));
    }
  }

  function draw() {
    if (state.mode !== 'board' || !state.photo) return;
    document.documentElement.style.fontSize = unit() + 'px';
    var screen = state.photo.screen;
    var layout = screen.layout;
    byId('board').className = 'full' + (layout.showHeader === false ? ' no-header' : '');
    place(byId('queue'), layout.queue);
    place(byId('video'), layout.video);
    place(byId('images'), layout.images);
    setText(byId('business'), state.name || 'Turnetix');
    byId('logo').style.backgroundImage = state.logo ? 'url("' + state.logo + '")' : 'none';
    byId('business').style.left = state.logo ? '' : '3rem';
    if (layout.queue.visible) drawCards();
    Sound.tell();
    var media = screen.media;
    var videos = media.videos;
    var muted = media.videoMuted !== false;
    var background = state.photo.settings.background || '';
    var ofTheRoom = /^https?:/.test(background) ? background : '';
    // Sin videos, el fondo que eligió el negocio en Ajustes, como la cartelera grande.
    if (!videos.length && ofTheRoom && state.photo.settings.backgroundKind === 'video') {
      videos = [{ url: ofTheRoom, posterUrl: null }];
      muted = true;
      ofTheRoom = '';
    }
    Media.setVideos(videos, muted, layout.video.visible, ofTheRoom);
    Media.setImages(media.images, media.slideSeconds, layout.images.visible);
    tick();
  }

  function tick() {
    if (state.photo) setText(byId('clock'), TvLite.clock(serverNow(), state.photo.utcOffset));
  }

  function setBrand(brand) {
    state.name = (brand && brand.name) || '';
    state.logo = brand && brand.logo && brand.logo.url ? String(brand.logo.url).replace(/"/g, '%22') : null;
    draw();
  }

  /** Se pudo hablar con el servidor, o no: el aviso sale al segundo fallo. */
  function reached(yes) {
    state.misses = yes ? 0 : state.misses + 1;
    show('offline', state.misses >= 2);
  }

  var pollTimer = null;
  var loading = false;
  var again = false;

  function load() {
    if (loading) { again = true; return; }
    loading = true;
    clearTimeout(pollTimer);
    ask('GET', '/screens/board', {}, function (status, photo) {
      loading = false;
      if (state.mode === 'pair') return;
      if (status === 401) return startPairing();
      reached(status === 200);
      if (status === 200 && photo && photo.screen) {
        state.photo = photo;
        state.serverMs = Date.parse(photo.now);
        state.serverAt = elapsed();
        if (state.mode !== 'board') { setMode('board'); loadBrand(); openChannel(); }
        draw();
        var fresh = TvLite.toSay(photo.slots, state.seen, state.serverMs);
        for (var i = 0; i < fresh.length; i += 1) announce(fresh[i].voiceId, null);
      }
      if (again) { again = false; return load(); }
      pollTimer = setTimeout(load, Channel.alive() ? POLL_WITH_CHANNEL_MS : POLL_MS);
    });
  }

  function loadBrand() {
    ask('GET', '/screens/brand', {}, function (status, brand) {
      if (status === 200) setBrand(brand);
      else if (status !== 401) setTimeout(function () { if (state.mode === 'board') loadBrand(); }, 15000);
    });
  }

  /** `voice`: la del aviso en vivo; `null` = se supo por la foto; `false` = sin voz. */
  function announce(id, voice) {
    var settings = state.photo ? state.photo.settings : { soundEnabled: true, volume: 1 };
    var device = state.photo && state.photo.screen.device;
    var volume = typeof settings.volume === 'number' ? settings.volume : 1;
    Voice.add({
      id: id,
      voice: voice !== false && !(device && device.voice === false),
      volume: voice && typeof voice.volume === 'number' ? voice.volume : 1,
      bell: voice ? voice.bell !== false : settings.soundEnabled !== false,
      sound: settings.soundEnabled !== false,
      soundVolume: volume
    });
  }

  // --- El canal en vivo ---------------------------------------------------

  /*
   * El mismo canal de la cartelera, leído por partes con XMLHttpRequest:
   * `EventSource` no deja mandar el token. Si el navegador no entrega las
   * partes, queda la foto cada 4 s.
   */
  var Channel = {
    xhr: null, at: 0, last: -1e9, retry: null,
    alive: function () { return !!this.xhr && elapsed() - this.last < CHANNEL_QUIET_MS; }
  };

  function closeChannel() {
    clearTimeout(Channel.retry);
    var xhr = Channel.xhr;
    Channel.xhr = null;
    if (xhr) try { xhr.abort(); } catch (e) { /* ya cerrado */ }
  }

  function openChannel() {
    closeChannel();
    if (state.mode !== 'board') return;
    var xhr = new XMLHttpRequest();
    Channel.xhr = xhr;
    Channel.at = 0;
    Channel.opened = elapsed();
    function read() {
      if (Channel.xhr !== xhr || xhr.readyState < 3) return;
      var text = '';
      try { if (xhr.status === 200) text = xhr.responseText || ''; } catch (e) { return; }
      if (text.length > Channel.at) {
        Channel.last = elapsed();
        var part = TvLite.readEvents(text, Channel.at);
        Channel.at = part.at;
        for (var i = 0; i < part.events.length; i += 1) receive(part.events[i]);
      }
      if (xhr.readyState === 4 && Channel.xhr === xhr) {
        Channel.xhr = null;
        if (xhr.status === 401) return load();
        Channel.retry = setTimeout(openChannel, xhr.status === 200 ? 1000 : 8000 + Math.random() * 4000);
      }
    }
    xhr.onreadystatechange = read;
    xhr.onprogress = read;
    xhr.open('GET', API + '/screens/stream', true);
    prepare(xhr, { Accept: 'text/event-stream' });
    xhr.send(null);
  }

  function receive(event) {
    switch (event && event.type) {
      case 'ticket.called':
        var id = (event.voice && event.voice.id) || event.slot.voiceId;
        if (id && !state.seen[id]) { state.seen[id] = true; announce(id, event.voice || false); }
        load();
        break;
      case 'voice.test':
        announce(event.voice.id, event.voice);
        break;
      case 'brand.changed':
        setBrand(event);
        break;
      case 'day.changed':
        state.seen = {};
        load();
        break;
      case 'screen.unlinked':
        startPairing();
        break;
      case 'channel.ready': case 'office.freed': case 'board.changed': case 'settings.changed': case 'screen.changed':
        load();
        break;
    }
  }

  // --- Vincular -----------------------------------------------------------

  var pairTimer = null;

  function startPairing() {
    if (state.mode === 'pair') return;
    remember('turnetix-tv-token', null);
    closeChannel();
    clearTimeout(pollTimer);
    reached(true);
    state.photo = null;
    state.seen = {};
    state.drawn = '';
    Media.setVideos([], true, false, '');
    Media.setImages([], 8, false);
    document.documentElement.style.fontSize = unit() + 'px';
    setMode('pair');
    newCode();
  }

  function pairNote(text) { setText(byId('pair-note'), text); }

  function newCode() {
    clearTimeout(pairTimer);
    ask('POST', '/screens/pairing', {}, function (status, pairing, xhr) {
      if (status === 201 || status === 200) {
        if (!pairing || !pairing.code) return retryCode(5);
        setText(byId('pair-code'), String(pairing.code).replace(/^(\d{3})(\d{3})$/, '$1 $2'));
        pairNote('El código se renueva solo.');
        return waitForPanel(pairing);
      }
      setText(byId('pair-code'), '— — —');
      if (status === 429) {
        pairNote('Este televisor pidió muchos códigos. Sale otro en unos minutos.');
        return retryCode(Number(xhr.getResponseHeader('Retry-After')) || 60);
      }
      pairNote('Sin conexión con el servidor. Reintentando…');
      retryCode(5);
    });
  }

  function retryCode(seconds) { pairTimer = setTimeout(newCode, Math.min(900, seconds) * 1000); }

  function waitForPanel(pairing) {
    pairTimer = setTimeout(function () {
      ask('GET', '/screens/pairing/' + encodeURIComponent(pairing.pairingId), { headers: { 'X-Pairing-Secret': pairing.secret } }, function (status, answer) {
        if (status === 200 && answer && answer.status === 'linked') {
          if (answer.token) remember('turnetix-tv-token', answer.token);
          setMode('start');
          return load();
        }
        if (status === 404 || (answer && answer.status === 'expired')) return newCode();
        pairNote(status === 200 ? 'El código se renueva solo.' : 'Sin conexión con el servidor. Reintentando…');
        waitForPanel(pairing);
      });
    }, 3000);
  }

  // --- El control remoto --------------------------------------------------

  function fullScreen() {
    var page = document.documentElement;
    if (document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement) return;
    var enter = page.requestFullscreen || page.webkitRequestFullscreen || page.webkitRequestFullScreen || page.msRequestFullscreen;
    try { if (enter) hush(enter.call(page)); } catch (e) { /* el televisor no lo permite */ }
  }

  function keepAwake() {
    try { if (navigator.wakeLock && document.visibilityState === 'visible') hush(navigator.wakeLock.request('screen')); } catch (e) { /* no existe */ }
  }

  function pressed(event) {
    // Atrás y Escape son para salir; lo demás (OK, un clic, un toque) activa.
    var key = event.keyCode;
    if (event.type === 'keydown' && (key === 27 || key === 8 || key === 461 || key === 10009)) return;
    Sound.unlock();
    if (state.mode !== 'start') fullScreen();
    keepAwake();
  }

  var pointerTimer = null;
  function pointerMoved() {
    document.body.className = 'pointer';
    clearTimeout(pointerTimer);
    pointerTimer = setTimeout(function () { document.body.className = ''; }, 3000);
  }

  function begin() {
    document.documentElement.style.fontSize = unit() + 'px';
    on(document, 'keydown', pressed);
    on(document, 'click', pressed);
    on(document, 'mousemove', pointerMoved);
    on(document, 'visibilitychange', keepAwake);
    on(window, 'resize', function () { document.documentElement.style.fontSize = unit() + 'px'; state.drawn = ''; draw(); });
    keepAwake();
    Sound.init();
    setInterval(tick, 5000);
    setInterval(function () { Media.watch(); }, 5000);
    setInterval(function () {
      if (state.mode !== 'board' || !state.photo) return;
      state.page += 1;
      if (state.photo.screen.layout.queue.visible) drawCards();
    }, PAGE_MS);
    // El canal que dejó de latir se rehace; mientras, la foto va más seguido.
    setInterval(function () {
      if (state.mode === 'board' && Channel.xhr && !Channel.alive() && elapsed() - Channel.opened > CHANNEL_QUIET_MS) openChannel();
    }, 5000);
    load();
  }

  begin();
})();
