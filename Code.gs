/**
 * Weihnachts-/Neujahrsfeier – Umfrage-Backend (Google Apps Script)
 * ---------------------------------------------------------------
 * Liegt im Google Sheet (Erweiterungen → Apps Script).
 * Speichert Antworten nur in DEINEM Sheet. Es gibt KEINEN Endpunkt,
 * der Ergebnisse herausgibt – Kollegen können nichts auslesen.
 *
 * Nach JEDER Änderung an CONFIG oder Code:
 *   Bereitstellen → Bereitstellungen verwalten → Bearbeiten (Stift)
 *   → Version: "Neue Version" → Bereitstellen.  (URL bleibt gleich)
 */

// ======================= KONFIGURATION ==========================
const CONFIG = {
  titel: 'Weihnachts- / Neujahrsfeier',
  veranstalter: 'Gregor',
  // Antworten werden bis einschließlich dieses Zeitpunkts angenommen
  frist: '2026-12-07T23:59:59+01:00',
  uhrzeit: 'ab 18:00 Uhr',
  // Freitag + Samstag im Januar 2027 (Format JJJJ-MM-TT)
  termine: [
                  '2027-01-02',
    '2027-01-08', '2027-01-09',
    '2027-01-15', '2027-01-16',
    '2027-01-22', '2027-01-23',
    '2027-01-29', '2027-01-30'
  ],
  ort: { name: 'Lotus Restaurant', adresse: 'Mannheimer Str., Weinheim' },
  budgets: ['bis 10 €', 'bis 15 €', 'bis 20 €'],

  // ---- E-Mail-Benachrichtigung ----
  // an: leer = dein Google-Konto. Nach Änderung: mailEinrichten() erneut ausführen.
  mail: {
    an: '',
    zwischenstandUhr: 20   // tägliche Zwischenstand-Mail (nur bei neuen Antworten)
  },

  // ---- Zweite Umfrage: Abstimmung über den Ort (später) ----
  // aktiv auf true setzen, Orte eintragen, neue Version bereitstellen.
  // Link dafür: <deine-Seite>/?u=ort
  ortUmfrage: {
    aktiv: false,
    frist: '2026-12-14T23:59:59+01:00',
    orte: [
      // 'Lotus Restaurant, Mannheimer Str., Weinheim',
      // 'Vorschlag 2',
    ]
  }
};
// ================================================================

const SHEET_ROH = 'Antworten (roh)';
const SHEET_AUSW = 'Auswertung';
const SHEET_ORT_ROH = 'Ort-Antworten (roh)';
const SHEET_ORT_AUSW = 'Ort-Auswertung';
const TZ = 'Europe/Berlin';

/** Einmal manuell im Editor ausführen: legt Blätter an + fragt Berechtigung ab. */
function setup() {
  const props = PropertiesService.getScriptProperties();
  // Gebundenes Skript (aus dem Sheet geöffnet) → dieses Sheet.
  // Eigenständiges Skript → einmalig ein neues Ergebnis-Sheet anlegen.
  let ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    const id = props.getProperty('SS_ID');
    ss = id ? SpreadsheetApp.openById(id)
            : SpreadsheetApp.create('Weihnachtsfeier-Umfrage – Ergebnisse');
  }
  props.setProperty('SS_ID', ss.getId());
  console.log('Ergebnis-Sheet: ' + ss.getUrl());
  ensureSheet_(ss, SHEET_ROH, ['Zeitstempel', 'Name', 'Name (normalisiert)', 'Teilnahme',
    'Termine', 'Wichteln', 'Budget', 'Ort OK?', 'Ortsvorschlag']);
  ensureSheet_(ss, SHEET_ORT_ROH, ['Zeitstempel', 'Name', 'Name (normalisiert)', 'Ort']);
  auswertungAktualisieren();
  safeToast_(ss, 'Setup fertig. Jetzt als Web-App bereitstellen.');
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Umfrage')
    .addItem('Auswertung aktualisieren', 'auswertungAktualisieren')
    .addItem('Ort-Auswertung aktualisieren', 'ortAuswertungAktualisieren')
    .addToUi();
}

// ------------------------- Web-API ------------------------------

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || '';
  if (action === 'config') return json_(publicConfig_());
  return json_({ ok: true, info: 'Umfrage-API' });
}

function doPost(e) {
  let data;
  try {
    data = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, fehler: 'Ungültige Anfrage.' });
  }
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
  } catch (err) {
    return json_({ ok: false, fehler: 'Server gerade ausgelastet – bitte gleich nochmal versuchen.' });
  }
  try {
    if (data.typ === 'termine') return json_(speichereTermine_(data));
    if (data.typ === 'ort') return json_(speichereOrt_(data));
    return json_({ ok: false, fehler: 'Unbekannter Umfragetyp.' });
  } catch (err) {
    console.error(err);
    return json_({ ok: false, fehler: 'Speichern fehlgeschlagen. Bitte später erneut versuchen.' });
  } finally {
    lock.releaseLock();
  }
}

function publicConfig_() {
  const jetzt = new Date();
  return {
    ok: true,
    titel: CONFIG.titel,
    veranstalter: CONFIG.veranstalter,
    frist: CONFIG.frist,
    geschlossen: jetzt > new Date(CONFIG.frist),
    uhrzeit: CONFIG.uhrzeit,
    termine: CONFIG.termine,
    ort: CONFIG.ort,
    budgets: CONFIG.budgets,
    ortUmfrage: {
      aktiv: !!CONFIG.ortUmfrage.aktiv,
      frist: CONFIG.ortUmfrage.frist,
      geschlossen: jetzt > new Date(CONFIG.ortUmfrage.frist),
      orte: CONFIG.ortUmfrage.aktiv ? CONFIG.ortUmfrage.orte : []
    }
  };
}

// ---------------------- Validierung -----------------------------
// (pure Funktionen – ohne Google-Dienste, daher testbar)

function bereinige_(s, max) {
  return String(s == null ? '' : s).replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, max);
}

function normName_(n) {
  return bereinige_(n, 60).toLowerCase();
}

/** Schützt vor Formel-Injection im Sheet (=, +, -, @ am Anfang). */
function zelle_(s) {
  if (s == null) return '';
  if (typeof s !== 'string') return s; // Datum/Zahl unverändert lassen
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
}

function validiereTermine_(d, cfg, jetzt) {
  if (jetzt > new Date(cfg.frist)) return { fehler: 'Die Umfrage ist geschlossen.' };
  const name = bereinige_(d.name, 60);
  if (name.length < 2) return { fehler: 'Bitte deinen Namen eintragen.' };

  const keinInteresse = d.keinInteresse === true;
  const erlaubt = {};
  cfg.termine.forEach(t => { erlaubt[t] = true; });
  const termine = Array.isArray(d.termine)
    ? d.termine.filter(t => erlaubt[t]).filter((t, i, a) => a.indexOf(t) === i).sort()
    : [];

  if (keinInteresse && termine.length) return { fehler: 'Bitte entweder Termine ODER „kein Interesse“ wählen.' };
  if (!keinInteresse && !termine.length) return { fehler: 'Bitte mindestens einen Termin oder „kein Interesse“ wählen.' };

  if (keinInteresse) {
    return { ok: true, name, keinInteresse: true, termine: [], wichteln: '', budget: '', ortOk: '', ortVorschlag: '' };
  }

  const wichteln = d.wichteln === 'ja' ? 'ja' : d.wichteln === 'nein' ? 'nein' : '';
  if (!wichteln) return { fehler: 'Bitte die Frage zum Wichteln beantworten.' };
  let budget = '';
  if (wichteln === 'ja') {
    if (cfg.budgets.indexOf(d.budget) === -1) return { fehler: 'Bitte eine Budgetgrenze fürs Wichteln wählen.' };
    budget = d.budget;
  }
  const ortOk = d.ortOk === 'ja' ? 'ja' : d.ortOk === 'nein' ? 'nein' : '';
  if (!ortOk) return { fehler: 'Bitte die Frage zum Ort beantworten.' };
  let ortVorschlag = '';
  if (ortOk === 'nein') {
    ortVorschlag = bereinige_(d.ortVorschlag, 200);
    if (ortVorschlag.length < 3) return { fehler: 'Bitte deinen Ortsvorschlag eintragen.' };
  }
  return { ok: true, name, keinInteresse: false, termine, wichteln, budget, ortOk, ortVorschlag };
}

function validiereOrt_(d, cfg, jetzt) {
  const ou = cfg.ortUmfrage;
  if (!ou.aktiv) return { fehler: 'Die Ort-Abstimmung ist noch nicht freigeschaltet.' };
  if (jetzt > new Date(ou.frist)) return { fehler: 'Die Ort-Abstimmung ist geschlossen.' };
  const name = bereinige_(d.name, 60);
  if (name.length < 2) return { fehler: 'Bitte deinen Namen eintragen.' };
  if (ou.orte.indexOf(d.ort) === -1) return { fehler: 'Bitte einen Ort auswählen.' };
  return { ok: true, name, ort: d.ort };
}

// ----------------------- Speichern ------------------------------

function speichereTermine_(d) {
  const v = validiereTermine_(d, CONFIG, new Date());
  if (!v.ok) return { ok: false, fehler: v.fehler };
  const ss = getSS_();
  const sh = ensureSheet_(ss, SHEET_ROH, ['Zeitstempel', 'Name', 'Name (normalisiert)', 'Teilnahme',
    'Termine', 'Wichteln', 'Budget', 'Ort OK?', 'Ortsvorschlag']);
  sh.appendRow([
    new Date(), zelle_(v.name), zelle_(normName_(v.name)),
    v.keinInteresse ? 'kein Interesse' : 'ja',
    v.termine.length ? "'" + v.termine.join(', ') : '', v.wichteln, v.budget, v.ortOk, zelle_(v.ortVorschlag)
  ]);
  auswertungAktualisieren();
  return { ok: true };
}

function speichereOrt_(d) {
  const v = validiereOrt_(d, CONFIG, new Date());
  if (!v.ok) return { ok: false, fehler: v.fehler };
  const ss = getSS_();
  const sh = ensureSheet_(ss, SHEET_ORT_ROH, ['Zeitstempel', 'Name', 'Name (normalisiert)', 'Ort']);
  sh.appendRow([new Date(), zelle_(v.name), zelle_(normName_(v.name)), zelle_(v.ort)]);
  ortAuswertungAktualisieren();
  return { ok: true };
}

// ----------------------- Auswertung -----------------------------

/** Letzte Antwort pro Name (normalisiert) gewinnt. */
function letzteProName_(rows, normIdx) {
  const map = {};
  rows.forEach(r => { if (r[normIdx]) map[r[normIdx]] = r; });
  return Object.keys(map).map(k => map[k])
    .sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'de'));
}

function terminLabel_(iso) {
  const tage = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const p = iso.split('-').map(Number);
  const dt = new Date(p[0], p[1] - 1, p[2]);
  return tage[dt.getDay()] + ' ' + ('0' + p[2]).slice(-2) + '.' + ('0' + p[1]).slice(-2) + '.';
}

/** Baut die Auswertungstabelle (pure, testbar). */
/**
 * Liest die Termin-Zelle robust: Google Sheets wandelt einen EINZELNEN
 * Termin ("2027-01-08") beim Speichern automatisch in ein Datum um.
 * Mehrere Termine ("2027-01-08, 2027-01-09") bleiben Text.
 */
function terminKeys_(v, tz) {
  if (Object.prototype.toString.call(v) === '[object Date]') {
    if (typeof Utilities !== 'undefined') return [Utilities.formatDate(v, tz || TZ, 'yyyy-MM-dd')];
    return [v.getFullYear() + '-' + ('0' + (v.getMonth() + 1)).slice(-2) + '-' + ('0' + v.getDate()).slice(-2)];
  }
  return String(v || '').split(',').map(x => x.trim()).filter(Boolean);
}

function baueAuswertung_(rohZeilen, cfg, tz) {
  const personen = letzteProName_(rohZeilen, 2);
  const kopf = ['Name', 'Letzte Antwort', 'Teilnahme']
    .concat(cfg.termine.map(terminLabel_))
    .concat(['Wichteln', 'Budget', 'Ort OK?', 'Ortsvorschlag']);
  const zeilen = personen.map(r => {
    const gewählt = terminKeys_(r[4], tz);
    return [r[1], r[0], r[3]]
      .concat(cfg.termine.map(t => gewählt.indexOf(t) > -1 ? '✔' : ''))
      .concat([r[5], r[6], r[7], r[8]]);
  });
  const summe = ['SUMME Zusagen', '', personen.filter(r => r[3] === 'ja').length + ' von ' + personen.length]
    .concat(cfg.termine.map((t, i) => zeilen.filter(z => z[3 + i] === '✔').length))
    .concat([
      'ja: ' + personen.filter(r => r[5] === 'ja').length + ' / nein: ' + personen.filter(r => r[5] === 'nein').length,
      cfg.budgets.map(b => b + ': ' + personen.filter(r => r[6] === b).length).join(' | '),
      'ja: ' + personen.filter(r => r[7] === 'ja').length + ' / nein: ' + personen.filter(r => r[7] === 'nein').length,
      ''
    ]);
  const vorschläge = personen.filter(r => r[8]).map(r => [r[8], r[1]]);
  return { kopf, zeilen, summe, vorschläge };
}

function auswertungAktualisieren() {
  const ss = getSS_();
  const roh = ss.getSheetByName(SHEET_ROH);
  const daten = roh && roh.getLastRow() > 1
    ? roh.getRange(2, 1, roh.getLastRow() - 1, 9).getValues() : [];
  const a = baueAuswertung_(daten, CONFIG, ss.getSpreadsheetTimeZone());

  const sh = ss.getSheetByName(SHEET_AUSW) || ss.insertSheet(SHEET_AUSW);
  sh.clear();
  const breite = a.kopf.length;
  sh.getRange(1, 1, 1, breite).setValues([a.kopf]).setFontWeight('bold').setBackground('#e8f0e8');
  let zeile = 2;
  if (a.zeilen.length) {
    sh.getRange(zeile, 1, a.zeilen.length, breite).setValues(a.zeilen.map(z => z.map(zelle_)));
    sh.getRange(zeile, 2, a.zeilen.length, 1).setNumberFormat('dd.MM.yyyy HH:mm');
    zeile += a.zeilen.length;
  }
  sh.getRange(zeile, 1, 1, breite).setValues([a.summe]).setFontWeight('bold').setBackground('#fff4d6');
  // bester Termin hervorheben
  const zahlen = a.summe.slice(3, 3 + CONFIG.termine.length);
  const max = Math.max.apply(null, zahlen);
  if (max > 0) zahlen.forEach((n, i) => {
    if (n === max) sh.getRange(zeile, 4 + i).setBackground('#b7e1b7');
  });
  zeile += 2;
  sh.getRange(zeile, 1, 1, 2).setValues([['Ortsvorschläge', 'von']]).setFontWeight('bold');
  if (a.vorschläge.length) {
    sh.getRange(zeile + 1, 1, a.vorschläge.length, 2).setValues(a.vorschläge.map(z => z.map(zelle_)));
  }
  sh.setFrozenRows(1);
  sh.setFrozenColumns(1);
  sh.autoResizeColumns(1, breite);
}

function ortAuswertungAktualisieren() {
  const ss = getSS_();
  const roh = ss.getSheetByName(SHEET_ORT_ROH);
  const daten = roh && roh.getLastRow() > 1
    ? roh.getRange(2, 1, roh.getLastRow() - 1, 4).getValues() : [];
  const personen = letzteProName_(daten, 2);
  const sh = ss.getSheetByName(SHEET_ORT_AUSW) || ss.insertSheet(SHEET_ORT_AUSW);
  sh.clear();
  sh.getRange(1, 1, 1, 3).setValues([['Name', 'Letzte Antwort', 'Ort']]).setFontWeight('bold').setBackground('#e8f0e8');
  if (personen.length) {
    sh.getRange(2, 1, personen.length, 3).setValues(personen.map(r => [r[1], r[0], r[3]].map(zelle_)));
    sh.getRange(2, 2, personen.length, 1).setNumberFormat('dd.MM.yyyy HH:mm');
  }
  let z = personen.length + 3;
  sh.getRange(z, 1, 1, 2).setValues([['Ort', 'Stimmen']]).setFontWeight('bold');
  const orte = CONFIG.ortUmfrage.orte;
  if (orte.length) {
    sh.getRange(z + 1, 1, orte.length, 2)
      .setValues(orte.map(o => [zelle_(o), personen.filter(r => r[3] === o).length]));
  }
  sh.autoResizeColumns(1, 3);
}

// ------------------------- E-Mail -------------------------------

/**
 * EINMAL manuell im Editor ausführen (und nach Änderung von CONFIG.frist/mail):
 * legt die Zeitpläne an und fragt die Mail-Berechtigung ab.
 */
function mailEinrichten() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (['zwischenstandMail', 'endergebnisMail'].indexOf(t.getHandlerFunction()) > -1) ScriptApp.deleteTrigger(t);
  });
  const ende = new Date(new Date(CONFIG.frist).getTime() + 15 * 60 * 1000);
  if (ende > new Date()) {
    ScriptApp.newTrigger('endergebnisMail').timeBased().at(ende).create();
    ScriptApp.newTrigger('zwischenstandMail').timeBased()
      .everyDays(1).atHour(CONFIG.mail.zwischenstandUhr).inTimezone(TZ).create();
  }
  // aktuellen Stand als "bereits gemeldet" merken
  PropertiesService.getScriptProperties().setProperty('GEMELDET', String(anzahlRoh_()));
  console.log('Mail an: ' + mailAn_() + ' | Endergebnis am ' +
    Utilities.formatDate(ende, TZ, 'dd.MM.yyyy HH:mm') + ' | Zwischenstand täglich ca. ' +
    CONFIG.mail.zwischenstandUhr + ':00 Uhr (nur bei neuen Antworten)');
}

/** Schickt sofort eine Mail mit dem aktuellen Stand (ändert keine Zeitpläne). */
function testMail() {
  sendeAuswertungsMail_('test', []);
  console.log('Mail mit aktuellem Stand an ' + mailAn_() + ' gesendet.');
}

function zwischenstandMail() {
  if (new Date() > new Date(CONFIG.frist)) return; // nach Frist übernimmt endergebnisMail
  const props = PropertiesService.getScriptProperties();
  const gemeldet = Number(props.getProperty('GEMELDET') || 0);
  const anzahl = anzahlRoh_();
  if (anzahl <= gemeldet) return; // nichts Neues → keine Mail
  const neu = rohZeilen_().slice(gemeldet).map(r => String(r[1]));
  sendeAuswertungsMail_('zwischenstand', neu);
  props.setProperty('GEMELDET', String(anzahl));
}

function endergebnisMail() {
  auswertungAktualisieren();
  sendeAuswertungsMail_('ende', []);
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === 'zwischenstandMail') ScriptApp.deleteTrigger(t);
  });
}

function sendeAuswertungsMail_(art, neu) {
  const ss = getSS_();
  const a = baueAuswertung_(rohZeilen_(), CONFIG, ss.getSpreadsheetTimeZone());
  const m = baueMail_(a, CONFIG, art, neu, ss.getUrl());
  MailApp.sendEmail({ to: mailAn_(), subject: m.betreff, body: m.text, htmlBody: m.html, name: 'Feier-Umfrage' });
}

function mailAn_() {
  return CONFIG.mail.an || Session.getEffectiveUser().getEmail();
}

function rohZeilen_() {
  const roh = getSS_().getSheetByName(SHEET_ROH);
  return roh && roh.getLastRow() > 1 ? roh.getRange(2, 1, roh.getLastRow() - 1, 9).getValues() : [];
}

function anzahlRoh_() {
  const roh = getSS_().getSheetByName(SHEET_ROH);
  return roh ? Math.max(0, roh.getLastRow() - 1) : 0;
}

function html_(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Baut Betreff, Text- und HTML-Inhalt (pure, testbar). */
function baueMail_(a, cfg, art, neu, sheetUrl) {
  const nT = cfg.termine.length;
  const personen = a.zeilen;
  const zusagen = personen.filter(z => z[2] === 'ja');
  const absagen = personen.filter(z => z[2] !== 'ja');
  const zahlen = a.summe.slice(3, 3 + nT);
  const max = Math.max.apply(null, zahlen.concat([0]));
  const beste = max > 0 ? cfg.termine.filter((t, i) => zahlen[i] === max).map(terminLabel_) : [];
  const rangliste = cfg.termine.map((t, i) => ({ l: terminLabel_(t), n: zahlen[i] }))
    .sort((x, y) => y.n - x.n);
  const gewählt = z => cfg.termine.filter((t, i) => z[3 + i] === '✔').map(terminLabel_).join(', ');
  const W = 3 + nT; // Index Wichteln

  const betreff = (art === 'ende' ? '🎄 Endergebnis' : art === 'test' ? 'Aktueller Stand' : 'Zwischenstand') +
    ' Feier-Umfrage: ' + personen.length + ' Antworten' +
    (beste.length ? ', Favorit ' + beste.join(' / ') + ' (' + max + ')' : '');

  const txt = [];
  if (art === 'zwischenstand' && neu.length) txt.push('Neu seit der letzten Mail: ' + neu.join(', '), '');
  if (art === 'ende') txt.push('Die Umfrage ist beendet.', '');
  txt.push('Antworten: ' + personen.length + ' (Zusagen ' + zusagen.length + ', kein Interesse ' + absagen.length + ')');
  txt.push('Bester Termin: ' + (beste.length ? beste.join(' / ') + ' mit ' + max + ' Zusagen' : '–'), '');
  txt.push('Zusagen pro Termin:');
  rangliste.forEach(r => txt.push('  ' + r.l + ': ' + r.n));
  txt.push('', 'Wichteln: ' + a.summe[W], 'Budget: ' + a.summe[W + 1], 'Ort Lotus ok: ' + a.summe[W + 2], '');
  txt.push('Wer hat was gewählt:');
  personen.forEach(z => txt.push('  ' + z[0] + ': ' + (z[2] === 'ja'
    ? gewählt(z) + ' | Wichteln ' + (z[W] || '–') + (z[W + 1] ? ' (' + z[W + 1] + ')' : '') +
      ' | Ort ' + (z[W + 2] === 'ja' ? 'ok' : 'Vorschlag: ' + z[W + 3])
    : 'kein Interesse')));
  if (a.vorschläge.length) {
    txt.push('', 'Ortsvorschläge:');
    a.vorschläge.forEach(v => txt.push('  ' + v[0] + ' (' + v[1] + ')'));
  }
  txt.push('', 'Sheet: ' + sheetUrl);

  const td = 'style="padding:4px 8px;border-bottom:1px solid #e2ddd1;vertical-align:top"';
  const th = 'style="padding:4px 8px;text-align:left;background:#e8f0e8"';
  let h = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#1d1d1b">';
  if (art === 'zwischenstand' && neu.length) h += '<p><b>Neu seit der letzten Mail:</b> ' + html_(neu.join(', ')) + '</p>';
  if (art === 'ende') h += '<p><b>Die Umfrage ist beendet.</b></p>';
  h += '<p>Antworten: <b>' + personen.length + '</b> (Zusagen ' + zusagen.length + ', kein Interesse ' + absagen.length + ')<br>' +
    'Bester Termin: <b style="color:#1f3d2b">' + (beste.length ? html_(beste.join(' / ')) + ' mit ' + max + ' Zusagen' : '–') + '</b></p>';
  h += '<table style="border-collapse:collapse"><tr><th ' + th + '>Termin</th><th ' + th + '>Zusagen</th></tr>' +
    rangliste.map(r => '<tr' + (r.n === max && max > 0 ? ' style="background:#b7e1b7"' : '') + '><td ' + td + '>' +
      html_(r.l) + '</td><td ' + td + '>' + r.n + '</td></tr>').join('') + '</table>';
  h += '<p>Wichteln: ' + html_(a.summe[W]) + '<br>Budget: ' + html_(a.summe[W + 1]) +
    '<br>Ort Lotus ok: ' + html_(a.summe[W + 2]) + '</p>';
  h += '<table style="border-collapse:collapse"><tr><th ' + th + '>Name</th><th ' + th + '>Termine</th><th ' + th +
    '>Wichteln</th><th ' + th + '>Ort</th></tr>' + personen.map(z => '<tr><td ' + td + '>' + html_(z[0]) + '</td>' +
      (z[2] === 'ja'
        ? '<td ' + td + '>' + html_(gewählt(z)) + '</td><td ' + td + '>' + html_((z[W] || '–') + (z[W + 1] ? ' (' + z[W + 1] + ')' : '')) +
          '</td><td ' + td + '>' + (z[W + 2] === 'ja' ? 'ok' : html_('Vorschlag: ' + z[W + 3])) + '</td>'
        : '<td ' + td + ' colspan="3"><i>kein Interesse</i></td>') + '</tr>').join('') + '</table>';
  if (a.vorschläge.length) {
    h += '<p><b>Ortsvorschläge:</b><br>' + a.vorschläge.map(v => html_(v[0]) + ' <span style="color:#6b6b66">(' + html_(v[1]) + ')</span>').join('<br>') + '</p>';
  }
  h += '<p><a href="' + html_(sheetUrl) + '">Ergebnis-Sheet öffnen</a></p></div>';
  return { betreff, text: txt.join('\n'), html: h };
}

// ------------------------- Helfer -------------------------------

function getSS_() {
  const id = PropertiesService.getScriptProperties().getProperty('SS_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

function ensureSheet_(ss, name, kopf) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, kopf.length).setValues([kopf]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function safeToast_(ss, msg) {
  try { ss.toast(msg, 'Umfrage', 8); } catch (e) { /* ignorieren */ }
}

// Für Node-Tests (in Apps Script ohne Wirkung)
if (typeof module !== 'undefined') {
  module.exports = { CONFIG, baueMail_, terminKeys_, validiereTermine_, validiereOrt_, baueAuswertung_, zelle_, terminLabel_, publicConfig_ };
}
