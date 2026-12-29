/*
 * Geräteprobe: eigenständige Testseite, kein Code der Darts-App, nur erfundene Daten.
 *
 * Aufbau: 1 Zustand, 2 Datenbank, 3 Testdateien, 4 Aufzeichnung (Bildschirm), 5 Prüfungen, 6 Ergebnistext, 7 Start.
 * Ergebnisse stehen im localStorage (Schlüssel "geraeteprobe.*"), Testdaten in der Datenbank "geraeteprobe-db",
 * die großen Datenmengen der Prüfungen 16 und 17 getrennt davon in "geraeteprobe-menge".
 */
'use strict';

const FASSUNG = '2';
const DB_NAME = 'geraeteprobe-db';
const MENGE_DB = 'geraeteprobe-menge';
const PREFIX = 'geraeteprobe.';
const SEITE = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`; // neu bei jedem Laden
const ALS_APP = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const KONTEXT = ALS_APP ? 'App' : 'Safari';
const KONTEXT_TEXT = ALS_APP ? 'App vom Home-Bildschirm' : 'im Browser (Safari)';

const $ = (id) => document.getElementById(id);
const jetzt = () => performance.now();
const ms = (zahl) => `${zahl.toFixed(1).replace('.', ',')} ms`;
const uhrzeit = (t = Date.now()) => new Date(t).toLocaleTimeString('de-DE');
const dauer = (msek) => {
  const s = Math.max(0, Math.round(msek / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
};
const mb = (bytes) => (bytes < 1e6 ? `${Math.round(bytes / 1000)} KB` : `${(bytes / 1e6).toFixed(1).replace('.', ',')} MB`);
const fehlertext = (e) => `${e?.name ?? 'Fehler'}: ${e?.message ?? e}`;

/* ---------- 1 Zustand ---------- */

function lies(name, ersatz) {
  try {
    return JSON.parse(localStorage.getItem(PREFIX + name)) ?? ersatz;
  } catch {
    return ersatz;
  }
}
function merke(name, wert) {
  try {
    if (wert === null) localStorage.removeItem(PREFIX + name);
    else localStorage.setItem(PREFIX + name, JSON.stringify(wert));
  } catch (e) {
    stoerung(`localStorage: ${fehlertext(e)}`);
  }
}

const S = lies('stand', { geraet: '', version: '', sperre: '', offen: 1, export: 0, tests: {} });
const sichern = () => merke('stand', S);
function T(nr) {
  return (S.tests[nr] ??= { urteil: '', notiz: '', auto: null, log: [] });
}

function stoerung(text) {
  const feld = $('stoerung');
  if (!feld) return;
  feld.hidden = false;
  feld.textContent = text;
}

/** Zeile ins Protokoll einer Prüfung. */
function log(nr, text) {
  const t = T(nr);
  t.log.push(`${uhrzeit()}  ${text}`);
  if (t.log.length > 60) t.log.splice(0, t.log.length - 60);
  sichern();
  zeichne(nr);
}

/** Automatische Auswertung. status: ok, auffaellig oder offen. */
function auto(nr, status, zeilen) {
  T(nr).auto = { status, zeilen };
  sichern();
  zeichne(nr);
}

/* ---------- 2 Datenbank ---------- */

let verbindung = null;
let verbindungsende = '';

function mitGrenze(versprechen, sekunden, was) {
  let uhr;
  const grenze = new Promise((_, nein) => {
    uhr = setTimeout(() => nein(new Error(`${was}: nach ${sekunden} s keine Antwort`)), sekunden * 1000);
  });
  return Promise.race([versprechen, grenze]).finally(() => clearTimeout(uhr));
}

function oeffne() {
  verbindung ??= mitGrenze(
    new Promise((ja, nein) => {
      const anfrage = indexedDB.open(DB_NAME, 1);
      anfrage.onupgradeneeded = () => {
        const db = anfrage.result;
        db.createObjectStore('darts', { keyPath: 'id' }).createIndex('gruppe', 'gruppe');
        db.createObjectStore('laeufe', { keyPath: 'id' });
        db.createObjectStore('messung', { keyPath: 'id' });
        db.createObjectStore('marken', { keyPath: 'id' });
      };
      anfrage.onsuccess = () => {
        const db = anfrage.result;
        db.onversionchange = () => { db.close(); verbindung = null; };
        db.onclose = () => { verbindungsende = `Verbindung um ${uhrzeit()} vom System geschlossen`; verbindung = null; };
        ja(db);
      };
      anfrage.onerror = () => nein(anfrage.error);
      anfrage.onblocked = () => nein(new Error('Öffnen blockiert'));
    }),
    8,
    'Datenbank öffnen',
  ).catch((e) => {
    verbindung = null;
    throw e;
  });
  return verbindung;
}

/** Eine Transaktion. Fertig ist sie erst, wenn der Browser "complete" meldet. */
function transaktion(db, tabellen, modus, arbeit, streng = false, sekunden = 8) {
  return mitGrenze(
    new Promise((ja, nein) => {
      const tx = db.transaction(tabellen, modus, streng ? { durability: 'strict' } : undefined);
      let ergebnis;
      tx.oncomplete = () => ja(ergebnis?.result);
      tx.onabort = () => nein(tx.error ?? new Error('Transaktion abgebrochen'));
      ergebnis = arbeit(tx);
    }),
    sekunden,
    'Transaktion',
  );
}
const lesen = async (tabelle) => transaktion(await oeffne(), [tabelle], 'readonly', (tx) => tx.objectStore(tabelle).getAll());

const dart = (gruppe, lauf, nr) => ({ id: `${lauf}-${nr}`, gruppe, lauf, nr, feld: `T${(nr % 20) + 1}`, zeit: Date.now(), kontext: KONTEXT });

async function pruefsumme(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const summeDerDarts = (liste) => pruefsumme(liste.map((d) => `${d.id}|${d.feld}|${d.zeit}`).sort().join('\n'));

/* ---------- 3 Testdateien ---------- */

const ANZAHL = { klein: 100, gross: 30000, sehrgross: 90000 };
const ZEICHEN = 'ÄÖÜ äöü ß € 🎯';

/** Erfundene Darts, auf jedem Gerät dieselben. So lässt sich der Inhalt ohne Vergleichsdatei prüfen. */
function erfundeneDarts(art) {
  const teile = [];
  let z = 12345;
  for (let i = 1; i <= ANZAHL[art]; i += 1) {
    z = (z * 1103515245 + 12345) % 2147483648;
    teile.push(JSON.stringify({ id: `probe-${i}`, nr: i, feld: `T${(z % 20) + 1}`, zufall: z, zeit: 1767225600000 + i * 7000, text: ZEICHEN, fuellung: 'probe '.repeat(90) }));
  }
  return `[${teile.join(',')}]`;
}

/** quelle liefert die Darts als JSON-Text, ohne Angabe werden sie frisch erzeugt. */
async function baueDatei(art, alsText = false, quelle = null) {
  S.export += 1;
  sichern();
  const darts = quelle ? await quelle() : erfundeneDarts(art);
  const kopf = JSON.stringify({ format: 'geraeteprobe', fassung: FASSUNG, geraet: S.geraet, art, exportNr: S.export, erstellt: new Date().toISOString(), anzahl: ANZAHL[art], pruefsumme: await pruefsumme(darts) });
  const inhalt = `${kopf.slice(0, -1)},"darts":${darts}}`;
  const name = `geraeteprobe-${S.geraet.toLowerCase()}-${art}.${alsText ? 'txt' : 'json'}`;
  const datei = new File([inhalt], name, { type: alsText ? 'text/plain' : 'application/json' });
  datei.exportNr = S.export;
  return datei;
}

/** Teilen. Rückgabe: geteilt, abgebrochen oder fehler. */
async function teile(nr, datei) {
  const text = `${datei.name}, Export Nr. ${datei.exportNr}, ${mb(datei.size)}`;
  if (!navigator.canShare?.({ files: [datei] })) {
    log(nr, `Teilen nicht möglich, das Gerät lehnt den Dateityp ab: ${text}`);
    return 'fehler';
  }
  const start = Date.now();
  try {
    await navigator.share({ files: [datei] });
    log(nr, `Teilen-Menü ohne Fehler beendet nach ${dauer(Date.now() - start)}: ${text}`);
    return 'geteilt';
  } catch (e) {
    if (e?.name === 'AbortError') {
      log(nr, `Teilen abgebrochen (erwartete Meldung des Geräts): ${text}`);
      return 'abgebrochen';
    }
    log(nr, `Teilen gescheitert, ${fehlertext(e)}: ${text}`);
    return 'fehler';
  }
}

/** Datei lesen und prüfen. Wirft nie, sondern liefert immer ein Ergebnis mit Klartext. */
async function pruefeDatei(datei) {
  const start = jetzt();
  const kopf = `${mb(datei.size)}, Typ „${datei.type || 'leer'}“`;
  const nein = (grund) => ({ gut: false, zeilen: [`Abgelehnt: ${grund}`, kopf] });
  if (datei.size === 0) return nein('Die Datei ist leer.');
  if (datei.size > 100e6) return nein('Die Datei ist größer als 100 MB.');
  let text;
  try {
    text = await datei.text();
  } catch (e) {
    return nein(`Die Datei ist nicht lesbar (${fehlertext(e)}).`);
  }
  const gelesen = jetzt();
  let daten;
  try {
    daten = JSON.parse(text);
  } catch {
    return nein('Die Datei enthält kein gültiges JSON.');
  }
  if (daten?.format !== 'geraeteprobe' || !Array.isArray(daten.darts) || !ANZAHL[daten.art]) return nein('Die Datei stammt nicht von dieser Testseite.');
  const darts = JSON.stringify(daten.darts);
  const summe = await pruefsumme(darts);
  const gleich = darts === erfundeneDarts(daten.art) && summe === daten.pruefsumme;
  return {
    gut: gleich,
    geraet: daten.geraet,
    art: daten.art,
    exportNr: daten.exportNr,
    zeilen: [
      gleich ? 'Inhalt identisch' : 'INHALT WEICHT AB',
      `${datei.name}, vom ${daten.geraet}, Export Nr. ${daten.exportNr}`,
      `${daten.darts.length} von ${ANZAHL[daten.art]} Darts, ${kopf}`,
      `Lesen ${ms(gelesen - start)}, insgesamt ${ms(jetzt() - start)}`,
    ],
  };
}

/* ---------- 4 Aufzeichnung: Wie lange war der Bildschirm an? ---------- */

const ZIEL = { 13: 600, 14: 300 }; // Sekunden
let takt = null;
let sperre = null;

function starteAufzeichnung(nr, wach) {
  if (lies('aufzeichnung', null)) return;
  merke('aufzeichnung', { nr, wach, start: Date.now(), letzter: Date.now(), seite: SEITE });
  log(nr, `Aufzeichnung gestartet, Wachhalten ${wach ? 'ein' : 'aus'}, automatische Sperre: ${S.sperre || 'nicht angegeben'}`);
  takt = setInterval(schlag, 1000);
  zeichneAlle();
}
function schlag() {
  const a = lies('aufzeichnung', null);
  if (!a) return clearInterval(takt);
  const nun = Date.now();
  if (nun - a.letzter > 5000) return beende('Unterbrechung', a.letzter); // Seite stand still
  a.letzter = nun;
  merke('aufzeichnung', a);
  const uhr = $(`uhr-${a.nr}`);
  if (uhr) uhr.textContent = dauer(nun - a.start);
  if (nun - a.start >= ZIEL[a.nr] * 1000) beende('Ziel', nun);
}
function beende(grund, ende) {
  const a = lies('aufzeichnung', null);
  if (!a) return;
  clearInterval(takt);
  merke('aufzeichnung', null);
  sperre?.release?.().catch(() => {});
  sperre = null;
  const zeit = dauer(ende - a.start);
  const sperrzeit = `Automatische Sperre: ${S.sperre || 'nicht angegeben'}`;
  if (grund === 'Hand') {
    auto(a.nr, 'offen', [`Von Hand beendet nach ${zeit}, bitte wiederholen`, sperrzeit]);
  } else if (grund === 'Ziel') {
    auto(a.nr, a.nr === 14 ? 'ok' : 'auffaellig', [`Der Bildschirm war ${zeit} durchgehend an`, sperrzeit]);
  } else {
    const gut = a.nr === 13;
    auto(a.nr, gut ? 'ok' : 'auffaellig', [`Bildschirm aus oder Seite verlassen nach ${zeit}`, sperrzeit]);
  }
  log(a.nr, `Aufzeichnung beendet (${grund}) nach ${zeit}`);
  zeichneAlle();
}

async function starteWach() {
  if (!navigator.wakeLock) {
    log(14, 'Die Schnittstelle zum Wachhalten fehlt auf diesem Gerät');
  } else {
    try {
      sperre = await navigator.wakeLock.request('screen');
      sperre.addEventListener('release', () => log(14, 'Das Gerät meldet: Wachhalten beendet'));
      log(14, 'Das Gerät meldet: Wachhalten gewährt');
    } catch (e) {
      log(14, `Wachhalten abgelehnt, ${fehlertext(e)}`);
    }
  }
  starteAufzeichnung(14, true);
}

/* ---------- 5 Prüfungen ---------- */

// Bausteine für die Oberfläche
function el(tag, eigenschaften = {}, ...kinder) {
  const e = Object.assign(document.createElement(tag), eigenschaften);
  e.append(...kinder);
  return e;
}
/** Taste, die Fehler abfängt und während der Arbeit gesperrt ist. */
function taste(nr, text, arbeit, klasse = '') {
  const b = el('button', { type: 'button', textContent: text, className: klasse });
  b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      await arbeit();
    } catch (e) {
      log(nr, `Fehler: ${fehlertext(e)}`);
      auto(nr, 'auffaellig', [fehlertext(e)]);
    } finally {
      b.disabled = false;
    }
  });
  return b;
}
/** Taste mit Dateiauswahl. filter leer = alle Dateien. */
function dateitaste(nr, text, filter, fertig, klasse = '') {
  const feld = el('input', { type: 'file', hidden: true });
  if (filter) feld.accept = filter;
  feld.addEventListener('cancel', () => log(nr, 'Dateiauswahl abgebrochen'));
  feld.addEventListener('change', async () => {
    const datei = feld.files[0];
    if (!datei) return;
    merke('arbeit', { nr, was: `Öffnen einer Datei mit ${mb(datei.size)}` });
    auto(nr, 'offen', ['Datei wird gelesen …']);
    try {
      const e = await pruefeDatei(datei);
      e.zeilen.forEach((z) => log(nr, z));
      fertig(e);
    } catch (e) {
      auto(nr, 'auffaellig', [fehlertext(e)]);
      log(nr, `Fehler: ${fehlertext(e)}`);
    } finally {
      merke('arbeit', null);
      feld.value = '';
    }
  });
  const knopf = el('button', { type: 'button', textContent: text, className: klasse });
  knopf.addEventListener('click', () => feld.click());
  return el('div', {}, knopf, feld);
}
const NUR_JSON = '.json,application/json';

/** Zwei Tasten: erst vorbereiten, dann teilen. Das Teilen muss direkt auf den Fingertipp folgen. */
function exporttasten(nr, art, { alsText = false, danach = () => {}, quelle = null } = {}) {
  let datei = null;
  const teilen = el('button', { type: 'button', textContent: `2. Datei teilen${alsText ? ' (.txt)' : ''}`, className: 'haupt', disabled: true });
  const vorbereiten = taste(nr, `1. ${art === 'klein' ? 'Datei' : 'Große Datei'} vorbereiten${alsText ? ' (.txt)' : ''}`, async () => {
    if (!S.geraet) return void alert('Bitte zuerst oben das Gerät wählen.');
    datei = null;
    teilen.disabled = true;
    merke('arbeit', { nr, was: 'Vorbereiten der Datei' });
    const start = jetzt();
    try {
      datei = await baueDatei(art, alsText, quelle);
    } finally {
      merke('arbeit', null);
    }
    log(nr, `Vorbereitet in ${ms(jetzt() - start)}: ${datei.name}, Export Nr. ${datei.exportNr}, ${mb(datei.size)}`);
    teilen.disabled = false;
  });
  teilen.addEventListener('click', async () => {
    teilen.disabled = true;
    danach(await teile(nr, datei), datei);
    teilen.disabled = false;
  });
  return [vorbereiten, teilen];
}

async function messeSchreiben() {
  const db = await oeffne();
  const zeilen = [];
  let alles = true;
  for (const streng of [false, true]) {
    const lauf = `messung-${SEITE}-${Date.now()}`;
    const zeiten = [];
    for (let i = 1; i <= 100; i += 1) {
      const start = jetzt();
      // vier Datensätze je Dart, so viele ändert später auch die App höchstens
      await transaktion(db, ['darts', 'messung'], 'readwrite', (tx) => {
        for (const teil of ['aufnahme', 'leg', 'spiel']) tx.objectStore('messung').put({ id: `${lauf}-${teil}`, nr: i });
        return tx.objectStore('darts').put(dart('messung', lauf, i));
      }, streng);
      zeiten.push(jetzt() - start);
    }
    const gespeichert = (await lesen('darts')).filter((d) => d.lauf === lauf).length;
    if (gespeichert !== 100) alles = false;
    zeiten.sort((a, b) => a - b);
    const mittel = zeiten.reduce((a, b) => a + b, 0) / 100;
    zeilen.push(`${streng ? 'Streng' : 'Normal'}: ${gespeichert} von 100 gespeichert, Mittel ${ms(mittel)}, 95 von 100 unter ${ms(zeiten[94])}, längste ${ms(zeiten[99])}`);
  }
  zeilen.forEach((z) => log(2, z));
  auto(2, alles ? 'ok' : 'auffaellig', zeilen);
}

// Prüfung 3: je Seitenaufruf ein Durchgang mit 5 Darts
const LAUF = `lauf-${SEITE}`;
let getippt = 0;
async function wirfDart(knopf, anzeige) {
  if (getippt >= 5) return;
  getippt += 1;
  const nr = getippt;
  const zaehler = lies('zaehler', {});
  zaehler[LAUF] = { nr, streng: S.streng === true, zeit: Date.now() };
  merke('zaehler', zaehler); // Zweitzähler, unabhängig von der Datenbank
  knopf.textContent = nr < 5 ? `Dart ${nr + 1} von 5` : 'Jetzt App wegwischen!';
  try {
    const db = await oeffne();
    await transaktion(db, ['darts', 'laeufe'], 'readwrite', (tx) => {
      tx.objectStore('laeufe').put({ id: LAUF, nr });
      return tx.objectStore('darts').put(dart('beenden', LAUF, nr));
    }, S.streng === true);
    anzeige.textContent = `Bestätigt gespeichert: ${nr}`;
  } catch (e) {
    log(3, `Dart ${nr}: ${fehlertext(e)}`);
  }
}
async function werteBeenden() {
  const zaehler = lies('zaehler', {});
  const darts = await lesen('darts');
  const laeufe = await lesen('laeufe');
  const ids = [...new Set([...Object.keys(zaehler), ...laeufe.map((l) => l.id)])].filter((id) => id !== LAUF).sort();
  if (!ids.length) return;
  let gut = 0;
  let fehlend = 0;
  const zeilen = ids.map((id, i) => {
    const da = darts.filter((d) => d.lauf === id).length;
    const lauf = laeufe.find((l) => l.id === id)?.nr ?? 0;
    const soll = zaehler[id]?.nr;
    if (da === 5 && lauf === 5) gut += 1;
    else fehlend += 1;
    const halb = da !== lauf ? ' HALBER STAND: Darts und Zähler passen nicht zusammen!' : '';
    return `Durchgang ${i + 1}: ${da} von 5 Darts gespeichert, Zweitzähler ${soll ?? 'fehlt'}${zaehler[id]?.streng ? ', streng' : ''}${halb}`;
  });
  auto(3, fehlend ? 'auffaellig' : gut >= 5 ? 'ok' : 'offen', [`${gut} von ${ids.length} Durchgängen vollständig${gut < 5 && !fehlend ? `, noch ${5 - gut}` : ''}`, ...zeilen]);
}

// Prüfung 4: lange weg, dann mit der alten Verbindung schreiben
function merkeWeg() {
  const w = lies('wechsel', null);
  if (w) { w.weg = Date.now(); merke('wechsel', w); }
}
function merkeZurueck() {
  const w = lies('wechsel', null);
  if (!w?.weg) return;
  w.laengste = Math.max(w.laengste, Date.now() - w.weg);
  w.weg = 0;
  merke('wechsel', w);
  log(4, `Zurück nach ${dauer(w.laengste)}${w.seite === SEITE ? '' : ', die Seite wurde dabei neu geladen'}`);
}
async function schreibeNachWechsel() {
  const w = lies('wechsel', null);
  if (!w) return void alert('Bitte zuerst „Prüfung beginnen“ antippen.');
  const neu = w.seite !== SEITE;
  const zeilen = [`Abwesend: ${dauer(w.laengste)}`, `Seite neu geladen: ${neu ? 'ja' : 'nein'}`];
  if (verbindungsende) zeilen.push(verbindungsende);
  const versuch = async () => {
    const start = jetzt();
    await transaktion(await oeffne(), ['darts'], 'readwrite', (tx) => tx.objectStore('darts').put(dart('wechsel', `wechsel-${Date.now()}`, 1)));
    return ms(jetzt() - start);
  };
  let gut = false;
  let gespeichert = true;
  const getrennt = verbindungsende !== '';
  try {
    zeilen.push(`Dart gespeichert in ${await versuch()}`);
    gut = true;
  } catch (e) {
    zeilen.push(`Erster Versuch gescheitert, ${fehlertext(e)}`);
    verbindung = null;
    try {
      zeilen.push(`Nach neuer Verbindung gespeichert in ${await versuch()}`);
    } catch (f) {
      gespeichert = false;
      zeilen.push(`Auch mit neuer Verbindung gescheitert, ${fehlertext(f)}. Bitte Seite schließen, neu öffnen und noch einmal versuchen.`);
    }
  }
  zeilen.forEach((z) => log(4, z));
  const langGenug = w.laengste >= 10 * 60 * 1000;
  if (!langGenug) zeilen.push('Noch keine 10 Minuten, bitte wiederholen');
  else if (gespeichert) merke('wechsel', null); // fertig, spätere App-Wechsel zählen nicht mehr
  auto(4, !gut || neu || getrennt ? 'auffaellig' : langGenug ? 'ok' : 'offen', zeilen);
}

async function merkeVorNeustart() {
  let darts = await lesen('darts');
  if (!darts.length) {
    await transaktion(await oeffne(), ['darts'], 'readwrite', (tx) => {
      for (let i = 1; i <= 20; i += 1) tx.objectStore('darts').put(dart('neustart', `neustart-${SEITE}`, i));
    });
    darts = await lesen('darts');
  }
  const bis = Math.max(...darts.map((d) => d.zeit));
  merke('neustart', { bis, anzahl: darts.length, summe: await summeDerDarts(darts), seite: SEITE });
  log(5, `Stand gemerkt: ${darts.length} Darts`);
  auto(5, 'offen', [`${darts.length} Darts gemerkt. Jetzt das Gerät neu starten.`]);
}
async function pruefeNachNeustart() {
  const n = lies('neustart', null);
  if (!n) return void alert('Bitte zuerst „Stand vor dem Neustart merken“ antippen.');
  if (n.seite === SEITE) return void alert('Die Seite läuft noch seit dem Merken. Bitte zuerst das Gerät neu starten.');
  const darts = (await lesen('darts')).filter((d) => d.zeit <= n.bis);
  const gleich = darts.length === n.anzahl && (await summeDerDarts(darts)) === n.summe;
  const zeilen = [`${darts.length} von ${n.anzahl} Darts vorhanden, Prüfsumme ${gleich ? 'gleich' : 'VERSCHIEDEN'}`];
  log(5, zeilen[0]);
  auto(5, gleich ? 'ok' : 'auffaellig', zeilen);
}

async function setzeMarke() {
  const wert = Math.random().toString(36).slice(2, 6).toUpperCase();
  await transaktion(await oeffne(), ['marken'], 'readwrite', (tx) => tx.objectStore('marken').put({ id: KONTEXT, wert }));
  log(6, `Marke ${wert} gesetzt (${KONTEXT_TEXT})`);
  await sucheMarken();
}
async function sucheMarken() {
  const marken = await lesen('marken');
  const fremd = marken.filter((m) => m.id !== KONTEXT);
  const eigene = marken.find((m) => m.id === KONTEXT);
  const zeilen = [`Hier geöffnet: ${KONTEXT_TEXT}`, `Eigene Marke: ${eigene?.wert ?? 'keine'}`, `Marke der anderen Seite: ${fremd[0]?.wert ?? 'keine'}`];
  zeilen.push(fremd.length ? 'Der Speicher ist NICHT getrennt' : 'Keine fremde Marke sichtbar. Das zählt, wenn auf der anderen Seite schon eine gesetzt ist.');
  log(6, zeilen.slice(1).join(' · '));
  auto(6, fremd.length ? 'auffaellig' : 'ok', zeilen);
}

async function pruefeSchnittstellen() {
  const probe = (typ, name) => {
    try {
      return navigator.canShare?.({ files: [new File(['{}'], name, { type: typ })] }) ? 'ja' : 'NEIN';
    } catch (e) {
      return fehlertext(e);
    }
  };
  let datenbank = 'ja';
  try { await oeffne(); } catch (e) { datenbank = fehlertext(e); }
  const s = navigator.storage;
  const vorher = await s?.persisted?.().catch(fehlertext);
  const nachher = await s?.persist?.().catch(fehlertext);
  const platz = await s?.estimate?.().catch(() => null);
  const antwort = (w) => (w === true ? 'ja' : w === false ? 'nein' : (w ?? 'Schnittstelle fehlt'));
  const zeilen = [
    `Geöffnet: ${KONTEXT_TEXT}`,
    `Sichere Verbindung (https): ${window.isSecureContext ? 'ja' : 'NEIN'}`,
    `Datenbank (IndexedDB): ${datenbank}`,
    `Dauerhafter Speicher: vorher ${antwort(vorher)}, nach Anfrage ${antwort(nachher)}`,
    `Speicherplatz laut Gerät: ${platz?.quota ? `${mb(platz.usage)} belegt von ${mb(platz.quota)}` : 'keine Angabe'}`,
    `JSON-Datei teilbar: ${probe('application/json', 'probe.json')}`,
    `Textdatei teilbar: ${probe('text/plain', 'probe.txt')}`,
    `Fenstersperre (Web Locks): ${navigator.locks ? 'ja' : 'NEIN'}`,
    `Wachhalten vorhanden: ${navigator.wakeLock ? 'ja' : 'NEIN'}`,
    `Kennung: ${navigator.userAgent}`,
  ];
  T(1).log = [];
  log(1, 'Schnittstellen abgefragt');
  auto(1, datenbank === 'ja' && window.isSecureContext && navigator.locks && navigator.canShare ? 'ok' : 'auffaellig', zeilen);
}

// Prüfungen 16 und 17: große Datenmengen in eigener Datenbank schreiben, lesen, teilen und wieder öffnen
const MENGE_GRENZE = 180; // Sekunden je Schritt

function oeffneMenge() {
  return mitGrenze(new Promise((ja, nein) => {
    const anfrage = indexedDB.open(MENGE_DB, 1);
    anfrage.onupgradeneeded = () => anfrage.result.createObjectStore('darts', { keyPath: 'id' }).createIndex('spiel', 'spiel');
    anfrage.onsuccess = () => {
      const db = anfrage.result;
      db.onversionchange = () => db.close();
      ja(db);
    };
    anfrage.onerror = () => nein(anfrage.error);
  }), 8, 'Datenbank für große Mengen öffnen');
}
function loescheDatenbank(name) {
  return mitGrenze(new Promise((ja, nein) => {
    const a = indexedDB.deleteDatabase(name);
    a.onsuccess = () => ja();
    a.onerror = () => nein(a.error);
  }), 60, 'Löschen');
}
async function mitMenge(modus, arbeit) {
  const db = await oeffneMenge();
  try {
    return await transaktion(db, ['darts'], modus, (tx) => arbeit(tx.objectStore('darts')), false, MENGE_GRENZE);
  } finally {
    db.close();
  }
}
/** Darts aus der Datenbank als derselbe Text, den erfundeneDarts() liefert. */
function alsText(darts) {
  return JSON.stringify(darts.sort((a, b) => a.nr - b.nr).map(({ spiel, ...rest }) => rest));
}
async function mengeAlsText(art) {
  const darts = await mitMenge('readonly', (t) => t.getAll());
  if (darts.length !== ANZAHL[art]) throw new Error(`In der Datenbank stehen ${darts.length} statt ${ANZAHL[art]} Darts. Bitte zuerst „Schreiben und lesen“ antippen`);
  return alsText(darts);
}
/** Belegter Speicher laut Gerät, gerundet und nicht auf jedem Gerät sofort aktuell. */
async function belegt() {
  const platz = await navigator.storage?.estimate?.().catch(() => null);
  return platz?.usage ?? null;
}

/** Fasst Datenbank, Teilen und Öffnen zusammen. Bestanden erst, wenn Datenbank und geöffnete Datei stimmen. */
function mengeStand(nr, teil, gut, zeilen) {
  const t = T(nr);
  t.schritte = { ...(teil === 'datenbank' ? {} : t.schritte), [teil]: { gut, zeilen } };
  const { datenbank, teilen, datei } = t.schritte;
  const da = [datenbank, teilen, datei].filter(Boolean);
  auto(nr, da.some((x) => !x.gut) ? 'auffaellig' : datenbank && datei ? 'ok' : 'offen', da.flatMap((x) => x.zeilen));
}

async function messeMenge(nr, art) {
  const anzahl = ANZAHL[art];
  const zeilen = [];
  const schritt = async (was, arbeit) => {
    merke('arbeit', { nr, was });
    auto(nr, 'offen', [...zeilen, `${was} …`]);
    await new Promise((weiter) => setTimeout(weiter, 50)); // damit die Anzeige vorher erscheint
    const start = jetzt();
    const ergebnis = await arbeit();
    return [ergebnis, jetzt() - start];
  };
  const melde = (zeile) => { zeilen.push(zeile); log(nr, zeile); };
  try {
    await schritt('Alte Testdaten entfernen', () => loescheDatenbank(MENGE_DB));
    const vorher = await belegt();
    const [soll] = await schritt('Darts erfinden', () => erfundeneDarts(art));
    const [, schreiben] = await schritt(`${anzahl} Darts schreiben`, async () => {
      const darts = JSON.parse(soll);
      // Eine einzige Transaktion wie später beim Import: ganz oder gar nicht. 60 Darts je erfundenem Spiel
      await mitMenge('readwrite', (t) => { for (const d of darts) t.put({ ...d, spiel: `spiel-${Math.ceil(d.nr / 60)}` }); });
    });
    melde(`${anzahl} Darts in einer Transaktion geschrieben: ${ms(schreiben)}`);
    const [darts, alle] = await schritt('Alle Darts lesen', () => mitMenge('readonly', (t) => t.getAll()));
    melde(`Alle gelesen: ${darts.length} in ${ms(alle)}`);
    const [spiel, eines] = await schritt('Ein Spiel lesen', () => mitMenge('readonly', (t) => t.index('spiel').getAll(`spiel-${Math.ceil(anzahl / 120)}`)));
    melde(`Ein Spiel gelesen: ${spiel.length} Darts in ${ms(eines)}`);
    const [gleich] = await schritt('Inhalt vergleichen', () => alsText(darts) === soll);
    melde(gleich ? 'Inhalt in der Datenbank identisch' : 'INHALT IN DER DATENBANK WEICHT AB');
    const nachher = await belegt();
    melde(`Speicher laut Gerät: ${vorher === null || nachher === null ? 'keine Angabe' : `${mb(vorher)} vorher, ${mb(nachher)} nachher`}`);
    mengeStand(nr, 'datenbank', gleich && spiel.length === 60, zeilen);
  } catch (e) {
    mengeStand(nr, 'datenbank', false, [...zeilen, fehlertext(e)]);
    log(nr, `Fehler: ${fehlertext(e)}`);
  } finally {
    merke('arbeit', null);
  }
}

function mengenPruefung(nr, art, groesse, extra) {
  return {
    nr, ...extra, titel: `${ANZAHL[art].toLocaleString('de-DE')} Darts`,
    tun: ['„Schreiben und lesen“ antippen und warten, bis das Ergebnis unten steht. Die Seite reagiert dabei zeitweise nicht.', `Große Datei vorbereiten (etwa ${groesse} MB), dann teilen und in iCloud Drive sichern.`, 'Danach „Große Datei öffnen“ antippen und sie wieder auswählen.', 'Zum Schluss „Testdarts löschen“ antippen und die Datei in der Dateien-App löschen.'],
    gut: 'Alles klappt ohne Absturz und der Inhalt ist in der Datenbank und in der Datei identisch.',
    bau: () => [
      taste(nr, 'Schreiben und lesen', () => messeMenge(nr, art), 'haupt'),
      ...exporttasten(nr, art, { quelle: () => mengeAlsText(art), danach: (e) => mengeStand(nr, 'teilen', e !== 'fehler', [`Teilen: ${e}`]) }),
      dateitaste(nr, 'Große Datei öffnen', NUR_JSON, (e) => mengeStand(nr, 'datei', e.gut && e.art === art, e.gut && e.art !== art ? ['Das war die Datei einer anderen Prüfung', ...e.zeilen] : e.zeilen)),
      taste(nr, 'Testdarts löschen', async () => {
        await loescheDatenbank(MENGE_DB);
        const rest = await belegt();
        log(nr, `Testdarts gelöscht${rest === null ? '' : `, Speicher laut Gerät jetzt ${mb(rest)}`}`);
      }),
    ],
  };
}

const PRUEFUNGEN = [
  {
    nr: 1, teil: 'Speichern', titel: 'Schnittstellen',
    tun: ['„Prüfen“ antippen, zuerst hier in Safari.', 'Danach dasselbe in der App vom Home-Bildschirm.'],
    gut: 'Alle Zeilen sind ausgefüllt. „Dauerhafter Speicher“ darf „nein“ sein, dann ist die Antwort selbst das Ergebnis.',
    bau: () => [taste(1, 'Prüfen', pruefeSchnittstellen, 'haupt')],
  },
  {
    nr: 2, titel: 'Schreibdauer',
    tun: ['„Schreibdauer messen“ antippen und kurz warten.'],
    gut: 'Zweimal 100 von 100 Darts sind gespeichert.',
    bau: () => [taste(2, 'Schreibdauer messen', messeSchreiben, 'haupt')],
  },
  {
    nr: 3, titel: 'Schreiben beim Beenden',
    tun: ['Fünfmal schnell auf „Dart“ tippen.', 'Die App SOFORT schließen: App-Umschalter öffnen und die App nach oben wegwischen.', 'App neu öffnen. Der Durchgang steht dann unten.', 'Insgesamt fünf Durchgänge machen.'],
    gut: 'Jeder Durchgang zeigt 5 von 5.',
    bau: () => {
      const anzeige = el('p', { className: 'leise', textContent: 'Bestätigt gespeichert: 0' });
      const knopf = el('button', { type: 'button', className: 'haupt gross', textContent: 'Dart 1 von 5' });
      knopf.addEventListener('click', () => wirfDart(knopf, anzeige));
      const streng = el('input', { type: 'checkbox', checked: S.streng === true });
      streng.style.cssText = 'width:22px;min-height:22px;margin:0';
      streng.addEventListener('change', () => { S.streng = streng.checked; sichern(); });
      const zeile = el('label', {}, streng, ' Streng speichern (nur einschalten, wenn vorher Darts gefehlt haben)');
      return [knopf, anzeige, zeile];
    },
  },
  {
    nr: 4, titel: 'App-Wechsel',
    tun: ['„Prüfung beginnen“ antippen.', '10 Minuten andere Apps benutzen, die Geräteprobe dabei NICHT wegwischen.', 'Zurückkehren und „Dart nach der Rückkehr speichern“ antippen.'],
    gut: 'Der Dart wird ohne Neuladen gespeichert.',
    bau: () => [
      taste(4, 'Prüfung beginnen', async () => {
        await oeffne();
        verbindungsende = '';
        merke('wechsel', { seite: SEITE, laengste: 0, weg: 0 });
        log(4, 'Prüfung begonnen');
        auto(4, 'offen', ['Läuft. Jetzt 10 Minuten andere Apps benutzen.']);
      }, 'haupt'),
      taste(4, 'Dart nach der Rückkehr speichern', schreibeNachWechsel),
    ],
  },
  {
    nr: 5, titel: 'Geräteneustart',
    tun: ['„Stand vor dem Neustart merken“ antippen.', 'Gerät ausschalten und wieder einschalten.', 'App öffnen und „Nach dem Neustart prüfen“ antippen.'],
    gut: 'Alle Darts sind da und die Prüfsumme ist gleich.',
    bau: () => [taste(5, 'Stand vor dem Neustart merken', merkeVorNeustart, 'haupt'), taste(5, 'Nach dem Neustart prüfen', pruefeNachNeustart)],
  },
  {
    nr: 6, titel: 'Getrennter Speicher',
    tun: ['In der App „Marke setzen“ antippen.', 'Diese Seite in Safari öffnen und dort „Nachsehen“ antippen.'],
    gut: 'In Safari steht bei „Marke der anderen Seite“ das Wort „keine“.',
    bau: () => [taste(6, 'Marke setzen', setzeMarke, 'haupt'), taste(6, 'Nachsehen', sucheMarken)],
  },
  {
    nr: 7, teil: 'Export und Import über iCloud Drive', titel: 'JSON in iCloud Drive sichern',
    tun: ['Datei vorbereiten, dann teilen.', 'Im Teilen-Menü „In Dateien sichern“ wählen, danach iCloud Drive und „Sichern“.', 'In der Dateien-App nachsehen, ob die Datei dort liegt und auf .json endet.'],
    gut: 'Die Datei liegt in iCloud Drive und endet auf .json.',
    bau: () => [
      ...exporttasten(7, 'klein', { danach: (e, d) => auto(7, e === 'geteilt' ? 'offen' : 'auffaellig', [e === 'geteilt' ? `Menü ohne Fehler beendet, bitte ${d.name} in der Dateien-App suchen` : `Ergebnis: ${e}`]) }),
      el('p', { className: 'leise', textContent: 'Nur wenn JSON scheitert, dieselbe Prüfung mit einer Textdatei:' }),
      ...exporttasten(7, 'klein', { alsText: true, danach: (e, d) => auto(7, e === 'geteilt' ? 'offen' : 'auffaellig', [`Textdatei: ${e}`, `Bitte ${d.name} in der Dateien-App suchen`]) }),
    ],
  },
  {
    nr: 8, titel: 'Teilen abbrechen',
    tun: ['Datei vorbereiten und teilen, das Teilen-Menü ohne Auswahl schließen.', 'Noch einmal „Datei teilen“ antippen und diesmal sichern.'],
    gut: 'Es erscheint keine Fehlermeldung und der zweite Versuch klappt.',
    bau: () => {
      const folge = [];
      return exporttasten(8, 'klein', {
        danach: (e) => {
          folge.push(e);
          const ab = folge.indexOf('abgebrochen');
          const gut = ab >= 0 && folge.includes('geteilt', ab);
          auto(8, folge.includes('fehler') ? 'auffaellig' : gut ? 'ok' : 'offen', [`Bisher: ${folge.join(', dann ')}`]);
        },
      });
    },
  },
  {
    nr: 9, titel: 'JSON aus iCloud Drive öffnen',
    tun: ['„Datei öffnen“ antippen, „Datei auswählen“ und die Datei aus Prüfung 7 in iCloud Drive wählen.', 'Ist sie ausgegraut, abbrechen und „Datei ohne Filter öffnen“ probieren.'],
    gut: 'Die Datei ist wählbar und die Seite meldet „Inhalt identisch“.',
    bau: () => {
      const fertig = (filter) => (e) => auto(9, e.gut && filter ? 'ok' : 'auffaellig', [...e.zeilen, filter ? 'Geöffnet mit JSON-Filter' : 'Geöffnet ohne Filter']);
      return [dateitaste(9, 'Datei öffnen', NUR_JSON, fertig(true), 'haupt'), dateitaste(9, 'Datei ohne Filter öffnen', '', fertig(false))];
    },
  },
  {
    nr: 10, titel: 'Große Datei',
    tun: ['Große Datei vorbereiten (etwa 20 MB), dann teilen und in iCloud Drive sichern.', 'Danach „Große Datei öffnen“ antippen und sie wieder auswählen.'],
    gut: 'Beides klappt ohne Absturz und die Seite meldet „Inhalt identisch“.',
    bau: () => [
      ...exporttasten(10, 'gross', { danach: (e) => auto(10, e === 'geteilt' ? 'offen' : 'auffaellig', [`Teilen: ${e}`, 'Jetzt die Datei wieder öffnen']) }),
      dateitaste(10, 'Große Datei öffnen', NUR_JSON, (e) => auto(10, e.gut && e.art === 'gross' ? 'ok' : 'auffaellig', e.art === 'klein' ? ['Das war die kleine Datei', ...e.zeilen] : e.zeilen)),
    ],
  },
  {
    nr: 11, titel: 'Datei des anderen Geräts',
    tun: ['Prüfung 7 muss auf dem anderen Gerät schon erledigt sein.', '„Datei des anderen Geräts öffnen“ antippen und dessen Datei in iCloud Drive wählen.', 'Fehlt sie, einige Minuten warten und die Dateien-App öffnen.'],
    gut: 'Die Seite nennt das andere Gerät und meldet „Inhalt identisch“.',
    bau: () => [dateitaste(11, 'Datei des anderen Geräts öffnen', NUR_JSON, (e) => {
      const fremd = e.geraet && e.geraet !== S.geraet;
      auto(11, e.gut && fremd ? 'ok' : 'auffaellig', e.gut && !fremd ? ['Die Datei stammt von diesem Gerät, bitte die andere wählen', ...e.zeilen] : e.zeilen);
    }, 'haupt')],
  },
  {
    nr: 12, titel: 'Gleicher Name und falsche Datei',
    tun: ['Datei vorbereiten und teilen, am selben Ort wie in Prüfung 7 sichern. Notieren, was das Gerät fragt.', 'In der Dateien-App nachsehen: Gibt es eine oder zwei Dateien?', 'Danach „Falsche Datei öffnen“ antippen und ein beliebiges Foto wählen. Es wird nur auf dem Gerät gelesen, nicht verschickt.'],
    gut: 'Die ältere Datei verschwindet nicht unbemerkt und das Foto wird abgelehnt.',
    bau: () => [
      ...exporttasten(12, 'klein', { danach: (e, d) => auto(12, e === 'geteilt' ? 'offen' : 'auffaellig', [`Teilen: ${e}, Export Nr. ${d.exportNr}`, 'Bitte in der Notiz festhalten, was das Gerät gefragt hat']) }),
      dateitaste(12, 'Falsche Datei öffnen', '', (e) => auto(12, e.gut ? 'auffaellig' : 'ok', e.gut ? ['Das war eine gültige Testdatei, bitte ein Foto wählen', ...e.zeilen] : [...e.zeilen, 'Falsche Datei erkannt. Die Frage nach dem gleichen Namen bitte in der Notiz beantworten.'])),
    ],
  },
  {
    nr: 13, teil: 'Bildschirm wach halten', titel: 'Gegenprobe ohne Wachhalten',
    tun: ['In den Einstellungen unter „Anzeige & Helligkeit“ die automatische Sperre auf die kürzeste Zeit stellen und hier auswählen.', 'Ladekabel trennen, Stromsparmodus ausschalten.', '„Aufzeichnung starten“ antippen und das Gerät nicht berühren, bis der Bildschirm ausgeht.', 'Entsperren und das Ergebnis ablesen.'],
    gut: 'Der Bildschirm geht nach der eingestellten Zeit aus.',
    bau: () => {
      const wahl = el('select');
      for (const w of ['', '30 Sekunden', '1 Minute', '2 Minuten', '3 Minuten', '4 Minuten', '5 Minuten', '10 Minuten', '15 Minuten', 'Nie']) wahl.append(el('option', { value: w, textContent: w || 'bitte wählen' }));
      wahl.value = S.sperre;
      wahl.addEventListener('change', () => { S.sperre = wahl.value; sichern(); });
      return [
        el('label', {}, 'Automatische Sperre steht jetzt auf', wahl),
        el('p', { id: 'uhr-13', className: 'uhr', textContent: '0 s' }),
        taste(13, 'Aufzeichnung starten', () => starteAufzeichnung(13, false), 'haupt'),
        taste(13, 'Von Hand beenden', () => lies('aufzeichnung', null)?.nr === 13 && beende('Hand', Date.now())),
      ];
    },
  },
  {
    nr: 14, titel: 'Mit Wachhalten',
    tun: ['„Mit Wachhalten starten“ antippen und das Gerät 5 Minuten nicht berühren.', 'Zuerst in der App vom Home-Bildschirm, danach dasselbe in Safari.'],
    gut: 'Der Bildschirm bleibt 5 Minuten an. Auf dem iPad mit 18.2.1 wird in der App das Gegenteil erwartet.',
    bau: () => [
      el('p', { id: 'uhr-14', className: 'uhr', textContent: '0 s' }),
      taste(14, 'Mit Wachhalten starten', starteWach, 'haupt'),
      taste(14, 'Von Hand beenden', () => lies('aufzeichnung', null)?.nr === 14 && beende('Hand', Date.now())),
    ],
  },
  {
    nr: 15, titel: 'Darts-App',
    tun: ['Die installierte Darts-App öffnen und ein Spiel starten, das nicht zählt.', 'Das Gerät 5 Minuten nicht berühren und die Zeit mit einer Uhr messen.', 'Hier das Ergebnis wählen und in der Notiz die Minuten und die Version der Darts-App festhalten.', 'Danach die automatische Sperre wieder auf den alten Wert stellen.'],
    gut: 'Das Ergebnis passt zu Prüfung 14 in der App.',
    bau: () => [],
  },
  mengenPruefung(16, 'gross', 20, { teil: 'Große Datenmengen' }),
  mengenPruefung(17, 'sehrgross', 61),
];

/* ---------- Karten zeichnen ---------- */

const URTEILE = { ja: 'bestanden', nein: 'nicht bestanden', '': 'offen' };
const STATUS = { ok: 'Automatisch: in Ordnung', auffaellig: 'Automatisch: auffällig', offen: 'Automatisch: noch nicht fertig' };

function baueKarten() {
  const ziel = $('pruefungen');
  for (const p of PRUEFUNGEN) {
    if (p.teil) ziel.append(el('h3', { textContent: p.teil }));
    const karte = el('details', { id: `p${p.nr}`, open: S.offen === p.nr });
    karte.append(el('summary', {}, el('span', { className: 'titel', textContent: `${p.nr}. ${p.titel}` }), el('span', { id: `stand-${p.nr}`, className: 'stand' })));
    karte.addEventListener('toggle', () => {
      if (karte.open) S.offen = p.nr;
      sichern();
    });

    const wahl = el('div', { className: 'wahl' });
    for (const wert of ['ja', 'nein']) {
      const knopf = el('input', { type: 'radio', name: `urteil-${p.nr}`, value: wert, checked: T(p.nr).urteil === wert });
      knopf.addEventListener('change', () => { T(p.nr).urteil = wert; sichern(); zeichne(p.nr); });
      wahl.append(el('label', {}, knopf, URTEILE[wert]));
    }
    const notiz = el('textarea', { rows: 2, value: T(p.nr).notiz });
    notiz.addEventListener('input', () => { T(p.nr).notiz = notiz.value; sichern(); });

    const kopierstand = el('p', { className: 'leise' });
    kopierstand.setAttribute('role', 'status');
    const kopie = el('textarea', { rows: 6, readOnly: true, hidden: true });
    const kopieren = el('button', { type: 'button', textContent: `Ergebnis ${p.nr} kopieren` });
    kopieren.addEventListener('click', () => kopiere(textZu(p.nr, true), kopierstand, kopie));

    karte.append(el('div', { className: 'inhalt' },
      el('ol', {}, ...p.tun.map((t) => el('li', { textContent: t }))),
      el('p', {}, el('strong', { textContent: 'Bestanden, wenn: ' }), p.gut),
      ...p.bau(),
      el('div', { id: `auto-${p.nr}`, className: 'auto', hidden: true }),
      el('div', { id: `log-${p.nr}`, className: 'protokoll', hidden: true }),
      el('fieldset', {}, el('legend', { textContent: 'Dein Ergebnis' }), wahl),
      el('label', {}, 'Notiz', notiz),
      kopieren, kopierstand, kopie));
    ziel.append(karte);
    zeichne(p.nr);
  }
}

function zeichne(nr) {
  const stand = $(`stand-${nr}`);
  if (!stand) return;
  const t = T(nr);
  stand.textContent = t.urteil ? URTEILE[t.urteil] : t.auto ? { ok: 'Ergebnis eintragen', auffaellig: 'auffällig', offen: 'läuft' }[t.auto.status] : 'offen';
  stand.className = `stand ${t.urteil}`;
  const a = $(`auto-${nr}`);
  a.hidden = !t.auto;
  if (t.auto) {
    a.className = `auto ${t.auto.status}`;
    a.replaceChildren(el('strong', { textContent: STATUS[t.auto.status] }), ...t.auto.zeilen.map((z) => el('div', { textContent: z })));
  }
  const l = $(`log-${nr}`);
  l.hidden = !t.log.length;
  l.textContent = t.log.join('\n');
  l.scrollTop = l.scrollHeight;
}
const zeichneAlle = () => PRUEFUNGEN.forEach((p) => zeichne(p.nr));

/* ---------- 6 Ergebnistext ---------- */

const kopfzeile = () => `Gerät: ${S.geraet || 'nicht gewählt'}, Version ${S.version || 'nicht angegeben'} · ${KONTEXT_TEXT} · Testseite Fassung ${FASSUNG} · ${new Date().toLocaleString('de-DE')}`;

function textZu(nr, mitKopf) {
  const p = PRUEFUNGEN.find((x) => x.nr === nr);
  const t = T(nr);
  const zeilen = [`Prüfung ${nr}: ${p.titel}`];
  if (mitKopf) zeilen.push(kopfzeile());
  zeilen.push(`Ergebnis: ${URTEILE[t.urteil]}`);
  if (t.notiz.trim()) zeilen.push(`Notiz: ${t.notiz.trim()}`);
  if (t.auto) zeilen.push(STATUS[t.auto.status], ...t.auto.zeilen.map((z) => `  ${z}`));
  if (t.log.length) zeilen.push('Protokoll:', ...t.log.map((z) => `  ${z}`));
  return zeilen.join('\n');
}
const allesAlsText = () => ['GERÄTEPROBE', kopfzeile(), '', ...PRUEFUNGEN.map((p) => `${textZu(p.nr, false)}\n`)].join('\n');

/** Kopiert den Text. Klappt das nicht, erscheint er zum Markieren von Hand. */
async function kopiere(text, meldung, feld) {
  try {
    await navigator.clipboard.writeText(text);
    feld.hidden = true;
    meldung.textContent = 'Kopiert. Du kannst den Text jetzt einfügen.';
  } catch {
    feld.hidden = false;
    feld.value = text;
    feld.focus();
    feld.select();
    meldung.textContent = 'Automatisch kopieren geht hier nicht. Bitte den markierten Text von Hand kopieren.';
  }
}

/* ---------- 7 Start ---------- */

function verdrahteKopf() {
  $('umgebung').textContent = `Geöffnet: ${KONTEXT_TEXT} · Fassung ${FASSUNG}`;
  $('geraet').value = S.geraet;
  $('version').value = S.version;
  $('geraet').addEventListener('change', (e) => {
    S.geraet = e.target.value;
    S.version = { iPhone: '27.2.1', iPad: '18.2.1' }[S.geraet] ?? '';
    $('version').value = S.version;
    sichern();
  });
  $('version').addEventListener('input', (e) => { S.version = e.target.value.trim(); sichern(); });
  $('alles-kopieren').addEventListener('click', () => kopiere(allesAlsText(), $('kopiert'), $('kopiertext')));
  $('loeschen').addEventListener('click', async () => {
    if (!confirm('Alle Testdaten und Ergebnisse dieser Testseite hier löschen? Das lässt sich nicht rückgängig machen.')) return;
    try { (await verbindung)?.close(); } catch { /* war nicht offen */ }
    verbindung = null;
    for (const name of [DB_NAME, MENGE_DB]) await loescheDatenbank(name).catch((e) => alert(fehlertext(e)));
    Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).forEach((k) => localStorage.removeItem(k));
    location.reload();
  });
}

async function start() {
  verdrahteKopf();
  baueKarten();

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      merkeWeg();
      if (lies('aufzeichnung', null)) beende('Bildschirm', Date.now());
    } else {
      merkeZurueck();
    }
  });
  window.addEventListener('error', (e) => stoerung(`Fehler der Testseite: ${e.message}`));
  window.addEventListener('unhandledrejection', (e) => stoerung(`Fehler der Testseite: ${fehlertext(e.reason)}`));

  // Reste eines früheren Seitenaufrufs auswerten
  merkeZurueck();
  const alt = lies('aufzeichnung', null);
  if (alt) beende('Seite beendet', alt.letzter);
  const arbeit = lies('arbeit', null);
  if (arbeit) {
    merke('arbeit', null);
    log(arbeit.nr, `ABGEBROCHEN: Die Seite wurde beendet während: ${arbeit.was}`);
    auto(arbeit.nr, 'auffaellig', [`Die Seite wurde beendet während: ${arbeit.was}`]);
  }
  try {
    await werteBeenden();
  } catch (e) {
    stoerung(`Datenbank nicht lesbar: ${fehlertext(e)}`);
    log(3, `Auswertung nicht möglich, ${fehlertext(e)}`);
  }
  if (S.offen > 1) $(`p${S.offen}`)?.scrollIntoView();
}
start();
