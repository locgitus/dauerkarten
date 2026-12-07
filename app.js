/* Dauerkarten – Verwaltung der BVB-Dauerkarten einer Freundesgruppe
   Daten: Supabase (gemeinsam) oder localStorage (Demo-Modus)
   Spielplan: OpenLigaDB (api.openligadb.de) */
{
const CFG = Object.assign({
  supabaseUrl: "", supabaseKey: "", loginEmail: "",
  teamId: 7, teamName: "Dortmund",
  leagues: { BL: "bl1", DFB: "dfb", CL: "ucl" },
  syncHours: 3, sollBundesliga: 14
}, window.APP_CONFIG || {});

const SUPABASE_JS = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.117.3/dist/umd/supabase.js";
const OLDB = "https://api.openligadb.de/getmatchdata/";
const TZ = "Europe/Berlin";
const DEMO = !CFG.supabaseUrl || !CFG.supabaseKey;

const PEOPLE = ["Stefan R.", "Stefan W.", "Bernd", "Beppo"];
// feste Gäste: stehen immer oben in der Gäste-Auswahl (Ole nutzt standardmäßig „Stefan W. 63“)
const DEFAULT_GUESTS = ["Ole", "Lea", "Malte", "Janne", "Tessa", "Lotta", "Merle"];
// payee = an wen das Geld geht, wenn jemand anderes die Karte nimmt
const CARDS = [
  { id: "stefan_r",   label: "Stefan R.",    owner: "Stefan R.", payee: "Stefan R.", counts: true },
  { id: "stefan_w",   label: "Stefan W.",    owner: "Stefan W.", payee: "Stefan W.", counts: true },
  { id: "stefan_w63", label: "Stefan W. 63", owner: "Ole",       payee: "Stefan W.", counts: true },
  { id: "bernd",      label: "Bernd",        owner: "Bernd",     payee: "Bernd",     counts: true },
  { id: "beppo",      label: "Beppo",        owner: "Beppo",     payee: "Beppo",     counts: true },
  { id: "sopa",       label: "SOPA-Card",    owner: null,        payee: "Stefan R.", counts: true },
  // optionale Karten: nur sichtbar, wenn für ein Spiel zugeschaltet
  { id: "extra",      label: "J.P.",         owner: null,        payee: "Stefan W.", counts: false, optional: true },
  { id: "zusatz1",    label: "Zusatzkarte 1", short: "Zusatz 1", owner: null, payee: null, counts: false, optional: true, zusatz: true },
  { id: "zusatz2",    label: "Zusatzkarte 2", short: "Zusatz 2", owner: null, payee: null, counts: false, optional: true, zusatz: true }
];
const CARD = Object.fromEntries(CARDS.map(c => [c.id, c]));
const ZUSATZ = CARDS.filter(c => c.zusatz);
// €-Kästchen: bei festen Karten, wenn jemand anderes als der Geldempfänger geht; bei Zusatzkarten immer, sobald jemand eingetragen ist
const needsPay = (a, c) => !!a?.person && (c.zusatz || (a.person !== c.payee && a.person !== c.owner));
const COMP = { BL: "Bundesliga", DFB: "DFB-Pokal", CL: "Champions League", SONST: "Sonstiges" };
const COMP_SHORT = { BL: "Bundesliga", DFB: "Pokal", CL: "CL", SONST: "Sonstiges" };

const state = {
  matches: [], asg: new Map(), meta: {}, card: [],
  tab: "next", person: null, season: null,
  open: new Set(), closed: new Set(), guestEdit: null, rmSure: null, syncing: false,
  me: (() => { try { return localStorage.getItem("dk-me") || null; } catch (e) { return null; } })()
};
function setMe(name) {
  state.me = name || null;
  try { name ? localStorage.setItem("dk-me", name) : localStorage.removeItem("dk-me"); } catch (e) { /* privat-Modus */ }
  const b = document.getElementById("btn-me"); if (b) b.textContent = meLabel();
}
const meLabel = () => state.me ? `Ich bin ${state.me} – ändern` : "Wer bin ich? – auswählen";
let store;

/* ---------- Hilfsfunktionen ---------- */
const $ = s => document.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const key = (mid, card) => mid + "|" + card;
const nowISO = () => new Date().toISOString();

function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("on");
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), 2800);
}

function berlinParts(iso) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit"
  }).formatToParts(new Date(iso)).map(x => [x.type, x.value]));
  const y = +p.year, m = +p.month, d = +p.day;
  return { y, m, d, h: +p.hour, mi: +p.minute, dow: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
}
function tzOffsetMin(ts) {
  const p = berlinParts(new Date(ts).toISOString());
  return (Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - Math.floor(ts / 60000) * 60000) / 60000;
}
function berlinToISO(date, time) {
  const [y, m, d] = date.split("-").map(Number);
  const [h, mi] = (time || "15:30").split(":").map(Number);
  const naive = Date.UTC(y, m - 1, d, h, mi);
  let ts = naive - tzOffsetMin(naive) * 60000;
  ts = naive - tzOffsetMin(ts) * 60000;
  return new Date(ts).toISOString();
}
const pad = n => String(n).padStart(2, "0");
const WD = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const MON = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
const ddmm = p => `${pad(p.d)}.${pad(p.m)}.`;
const stamp = iso => { const p = berlinParts(iso); return `${WD[p.dow]} ${ddmm(p)} ${pad(p.h)}:${pad(p.mi)}`; };
function shiftDay(p, n) {
  const dt = new Date(Date.UTC(p.y, p.m - 1, p.d + n));
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate(), dow: dt.getUTCDay() };
}
function seasonOf(iso) { const p = berlinParts(iso); return p.m >= 7 ? p.y : p.y - 1; }
const currentSeason = () => seasonOf(nowISO());
const seasonLabel = s => `Saison ${s}/${String(s + 1).slice(2)}`;

const kickoffOf = m => m.kickoff_manual || m.kickoff;
const isConfirmed = m => !!m.kickoff_manual || !!m.confirmed;
const isPast = m => Date.parse(kickoffOf(m)) + 2.5 * 3600e3 < Date.now();
// Zählbeginn je Saison (Startjahr): Spiele davor gelten für alle festen Karten als genutzt,
// weil die App erst mitten in der Saison 2026/27 eingeführt wurde. Neue Saisons zählen ab 0.
const ZAEHLSTART = { 2026: "2026-11-28T00:00:00+01:00" };
const preStart = m => !!ZAEHLSTART[m.season] && Date.parse(kickoffOf(m)) < Date.parse(ZAEHLSTART[m.season]);
// Karte bei einem vergangenen Spiel genutzt? (eingetragen oder vor Zählbeginn)
const usedOn = (m, c) => !!personOf(m.id, c.id) || (c.counts && preStart(m));
const asgOf = (mid, card) => state.asg.get(key(mid, card));
const personOf = (mid, card) => asgOf(mid, card)?.person || null;
const recentChange = m => m.kickoff_changed_at && Date.now() - Date.parse(m.kickoff_changed_at) < 10 * 864e5;

function cardsOf(m) {
  return CARDS.filter(c => !c.optional || state.asg.has(key(m.id, c.id)));
}
// nächste freie Zusatzkarte eines Spiels (oder null, wenn beide belegt)
const nextZusatz = mid => ZUSATZ.find(c => !state.asg.has(key(mid, c.id))) || null;
function guestNames() {
  const s = new Set();
  for (const a of state.asg.values()) if (a.person && !PEOPLE.includes(a.person) && !DEFAULT_GUESTS.includes(a.person)) s.add(a.person);
  return [...DEFAULT_GUESTS, ...[...s].sort((a, b) => a.localeCompare(b, "de"))];
}

/* ---------- Speicher: Supabase ---------- */
function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("Script nicht ladbar")); document.head.appendChild(s);
  });
}
function check(r) { if (r.error) throw r.error; return r.data; }

function supabaseStore() {
  let sb;
  return {
    async init() {
      await loadScript(SUPABASE_JS);
      // Name des Geräts geht als Kopfzeile mit; die Datenbank trägt ihn in updated_by und den Verlauf ein
      const withMe = (url, opts = {}) => {
        const h = new Headers(opts.headers || {});
        if (state.me) h.set("x-dk-user", state.me);
        return fetch(url, { ...opts, headers: h });
      };
      sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, { auth: { persistSession: true, autoRefreshToken: true }, global: { fetch: withMe } });
    },
    async session() { return (await sb.auth.getSession()).data.session; },
    async login(pw) { const { error } = await sb.auth.signInWithPassword({ email: CFG.loginEmail, password: pw }); if (error) throw error; },
    async logout() { await sb.auth.signOut(); },
    async loadAll() {
      const [m, a, k, t] = await Promise.all([
        sb.from("matches").select("*"), sb.from("assignments").select("*"), sb.from("meta").select("*"), sb.from("card_tx").select("*")
      ]);
      return { matches: check(m), assignments: check(a), meta: Object.fromEntries(check(k).map(x => [x.key, x.value])), card: t.error ? [] : t.data }; // Crypto-Card optional
    },
    async upsertMatches(rows) { if (rows.length) check(await sb.from("matches").upsert(rows, { onConflict: "id" })); },
    async updateMatch(id, patch) { check(await sb.from("matches").update(patch).eq("id", id)); },
    async deleteMatch(id) { check(await sb.from("matches").delete().eq("id", id)); },
    async upsertAssignment(row) { check(await sb.from("assignments").upsert(row, { onConflict: "match_id,card" })); },
    async deleteAssignment(mid, card) { check(await sb.from("assignments").delete().eq("match_id", mid).eq("card", card)); },
    async setMeta(k, value) { check(await sb.from("meta").upsert({ key: k, value }, { onConflict: "key" })); },
    async loadHistory(n) { return check(await sb.from("history").select("*").order("at", { ascending: false }).limit(n)); },
    // Crypto-Card: Buchungen
    async insertTx(row) { return check(await sb.from("card_tx").insert(row).select().single()); },
    async updateTx(id, patch) { check(await sb.from("card_tx").update(patch).eq("id", id)); },
    async deleteTx(id) { check(await sb.from("card_tx").delete().eq("id", id)); }
  };
}

/* ---------- Speicher: Demo (localStorage) ---------- */
function localStore() {
  const KEY = "dauerkarten-demo-v1";
  let db;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { /* privat-Modus */ } };
  // gleiche Regeln wie der Datenbank-Trigger: Personenwechsel zählt allein, sonst €/abgesprochen
  const log = (o, n) => {
    const r = n || o, add = (field, a, b) => (db.history ||= []).push({ id: Date.now() + Math.random(), at: nowISO(), by_name: state.me, match_id: r.match_id, card: r.card, field, old_value: a, new_value: b });
    if (!o) { if (n.person) add("person", null, n.person); return; }
    if (!n) { if (o.person) add("person", o.person, null); return; }
    if ((o.person || null) !== (n.person || null)) return add("person", o.person || null, n.person || null);
    if (!!o.paid !== !!n.paid) add("paid", String(!!o.paid), String(!!n.paid));
    if (!!o.confirmed !== !!n.confirmed) add("confirmed", String(!!o.confirmed), String(!!n.confirmed));
  };
  return {
    async init() {
      try { db = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { db = null; }
      if (!db) { db = demoSeed(); save(); }
      if (!db.card) { db.card = cardSeed(db.matches); save(); }
    },
    async session() { return true; },
    async login() {}, async logout() {},
    async loadAll() { return structuredClone({ matches: db.matches, assignments: db.assignments, meta: db.meta, card: db.card }); },
    async insertTx(row) { const r = { ...row, id: Date.now(), updated_by: state.me }; db.card.push(r); save(); return structuredClone(r); },
    async updateTx(id, patch) { const r = db.card.find(x => x.id === id); if (r) Object.assign(r, patch, { updated_by: state.me }); save(); },
    async deleteTx(id) { db.card = db.card.filter(x => x.id !== id); save(); },
    async upsertMatches(rows) {
      for (const r of rows) { const i = db.matches.findIndex(m => m.id === r.id); if (i < 0) db.matches.push({ hidden: false, kickoff_manual: null, ...r }); else db.matches[i] = { ...db.matches[i], ...r }; }
      save();
    },
    async updateMatch(id, patch) { const m = db.matches.find(x => x.id === id); if (m) Object.assign(m, patch); save(); },
    async deleteMatch(id) { db.matches = db.matches.filter(m => m.id !== id); db.assignments = db.assignments.filter(a => a.match_id !== id); save(); },
    async upsertAssignment(row) {
      const i = db.assignments.findIndex(a => a.match_id === row.match_id && a.card === row.card);
      log(i < 0 ? null : db.assignments[i], row);
      if (i < 0) db.assignments.push(row); else db.assignments[i] = row; save();
    },
    async deleteAssignment(mid, card) {
      const old = db.assignments.find(a => a.match_id === mid && a.card === card); if (old) log(old, null);
      db.assignments = db.assignments.filter(a => !(a.match_id === mid && a.card === card)); save();
    },
    async setMeta(k, v) { db.meta[k] = v; save(); },
    async loadHistory(n) { return structuredClone((db.history || []).slice(-n).reverse()); }
  };
}

function cardSeed(matches) {
  const mid = (opp, comp) => matches.find(m => m.opponent === opp && m.competition === comp && m.season === 2026)?.id || null;
  const L = [
    ["2026-08-28", "in", 13, null, null, "Startguthaben vor dem HSV-Spiel"],
    ["2026-08-29", "out", 27.5, "Hamburger SV", "BL"], ["2026-08-29", "out", 27.5, "Hamburger SV", "BL"],
    ["2026-08-30", "in", 88, null, null, "Einzahlung"], ["2026-08-30", "in", 88, null, null, "Einzahlung"],
    ["2026-08-30", "in", 88, null, null, "Einzahlung"], ["2026-08-30", "in", 88, null, null, "Einzahlung"],
    ["2026-09-12", "out", 33, "SC Paderborn 07", "BL"], ["2026-09-12", "out", 27.5, "SC Paderborn 07", "BL"],
    ["2026-10-12", "out", 27.5, "SV Werder Bremen", "BL"], ["2026-10-12", "out", 5.5, "SV Werder Bremen", "BL"],
    ["2026-10-26", "out", 11, "Eintracht Frankfurt", "BL"], ["2026-10-26", "out", 22, "Eintracht Frankfurt", "BL"],
    ["2026-10-29", "out", 22, "SV Werder Bremen", "DFB"], ["2026-10-29", "out", 16.5, "SV Werder Bremen", "DFB"],
    ["2026-11-04", "out", 16.5, "Real Betis", "CL"],
    ["2026-11-07", "out", 27.5, "SV 07 Elversberg", "BL"], ["2026-11-07", "out", 21.7, "SV 07 Elversberg", "BL"],
    ["2026-11-29", "out", 22, "Bayer 04 Leverkusen", "BL"], ["2026-12-01", "out", 11, "Bayer 04 Leverkusen", "BL"]
  ];
  return L.map(([day, kind, amount, opp, comp, note], i) => ({ id: i + 1, day, kind, amount, match_id: opp ? mid(opp, comp) : null, note: note || null, updated_by: null }));
}

function demoSeed() {
  // Echte Heimspiele 2026/27 laut OpenLigaDB (Stand 27.11.2026), Beispielbelegung ausgedacht
  const F = [
    ["83157","BL","1. Spieltag","Hamburger SV","2026-08-29T16:30:00Z",1],
    ["87392","CL","1. Spieltag","Villarreal CF","2026-09-08T19:00:00Z",1],
    ["83174","BL","3. Spieltag","SC Paderborn 07","2026-09-12T13:30:00Z",1],
    ["83192","BL","5. Spieltag","SV Werder Bremen","2026-10-09T18:30:00Z",1],
    ["83210","BL","7. Spieltag","Eintracht Frankfurt","2026-10-24T16:30:00Z",1],
    ["87623","DFB","2. Runde","SV Werder Bremen","2026-10-27T19:45:00Z",1],
    ["87456","CL","4. Spieltag","Real Betis","2026-11-04T20:00:00Z",1],
    ["83228","BL","9. Spieltag","SV 07 Elversberg","2026-11-07T14:30:00Z",1],
    ["83246","BL","11. Spieltag","Bayer 04 Leverkusen","2026-11-29T18:30:00Z",1],
    ["87490","CL","6. Spieltag","Inter Mailand","2026-12-09T20:00:00Z",1],
    ["83264","BL","13. Spieltag","FC Augsburg","2026-12-12T14:30:00Z",1],
    ["83282","BL","15. Spieltag","1. FSV Mainz 05","2027-01-08T19:30:00Z",1],
    ["83300","BL","17. Spieltag","SC Freiburg","2027-01-16T14:30:00Z",0],
    ["87524","CL","8. Spieltag","AEK Athen","2027-01-27T20:00:00Z",1],
    ["83319","BL","19. Spieltag","TSG Hoffenheim","2027-01-30T14:30:00Z",0],
    ["83336","BL","21. Spieltag","VfB Stuttgart","2027-02-13T14:30:00Z",0],
    ["83354","BL","23. Spieltag","1. FC Union Berlin","2027-02-27T14:30:00Z",0],
    ["83372","BL","25. Spieltag","FC Bayern München","2027-03-06T14:30:00Z",0],
    ["83390","BL","27. Spieltag","Borussia Mönchengladbach","2027-03-20T14:30:00Z",0],
    ["83408","BL","29. Spieltag","FC Schalke 04","2027-04-10T13:30:00Z",0],
    ["83426","BL","31. Spieltag","RB Leipzig","2027-04-24T13:30:00Z",0],
    ["83444","BL","33. Spieltag","1. FC Köln","2027-05-15T13:30:00Z",0]
  ];
  const matches = F.map(([id, c, r, o, k, conf]) => ({
    id: "old-" + id, season: 2026, competition: c, round: r, opponent: o, kickoff: k,
    confirmed: !!conf, kickoff_manual: null, kickoff_changed_at: null, source: "openligadb", hidden: false, updated_at: nowISO()
  }));
  // Beispielbelegung
  const plan = {
    "old-83157": { stefan_r: "Stefan R.", stefan_w: "Stefan W.", bernd: "Bernd", beppo: "Beppo", sopa: ["Jonas", true] },
    "old-87392": { stefan_r: "Stefan R.", stefan_w: ["Micha", true], bernd: "Bernd", beppo: "Beppo" },
    "old-83174": { stefan_r: "Stefan R.", stefan_w: "Stefan W.", bernd: "Bernd", beppo: "Beppo", sopa: ["Bernd", true], extra: ["Jonas", true] },
    "old-83192": { stefan_r: "Stefan R.", stefan_w: "Stefan W.", bernd: ["Jonas", true], beppo: "Beppo", sopa: ["Micha", false] },
    "old-83210": { stefan_r: "Stefan R.", stefan_w: "Stefan W.", bernd: "Bernd", sopa: ["Jonas", true] },
    "old-87623": { stefan_r: "Stefan R.", bernd: "Bernd", beppo: "Beppo" },
    "old-87456": { stefan_r: "Stefan R.", stefan_w: "Stefan W.", bernd: "Bernd", beppo: ["Micha", false] },
    "old-83228": { stefan_r: "Stefan R.", stefan_w: "Stefan W.", bernd: "Bernd", beppo: "Beppo", sopa: ["Beppo", false] },
    "old-83246": { stefan_r: "Stefan R.", stefan_w: "Stefan W.", bernd: "Bernd", beppo: ["Jonas", false], sopa: ["Beppo", false], extra: [null, false] },
    "old-87490": { stefan_r: "Stefan R.", bernd: "Bernd" },
    "old-83264": { stefan_w: "Stefan W.", beppo: "Beppo" }
  };
  // noch nicht abgesprochen (gelb) – Rest bestätigt (grün)
  const tentative = new Set(["old-83246|beppo", "old-83246|sopa", "old-87490|bernd", "old-83264|beppo"]);
  const assignments = [];
  for (const [mid, cards] of Object.entries(plan)) for (const [card, v] of Object.entries(cards)) {
    const [person, paid] = Array.isArray(v) ? v : [v, false];
    assignments.push({ match_id: mid, card, person, paid, confirmed: !!person && !tentative.has(mid + "|" + card), updated_at: nowISO() });
  }
  return { matches, assignments, meta: { last_sync: "2026-11-27T10:00:00Z" } };
}

/* ---------- Spielplan-Abgleich mit OpenLigaDB ---------- */
async function fetchJSON(url) {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}
const normRound = s => String(s || "").replace(/^(\d+)\.(\S)/, "$1. $2").trim();
const utc = s => (s && !/Z|[+-]\d\d:?\d\d$/.test(s) ? s + "Z" : s);

function toRow(m, comp, season, confirmed) {
  return {
    id: "old-" + m.matchID, season, competition: comp, round: normRound(m.group?.groupName),
    opponent: m.team2?.teamName || "?", kickoff: new Date(utc(m.matchDateTimeUTC)).toISOString(),
    confirmed: !!confirmed, source: "openligadb"
  };
}

async function fetchFixtures(season) {
  const out = [], failed = [];
  try {
    const all = await fetchJSON(`${OLDB}${CFG.leagues.BL}/${season}`);
    // Ein Spieltag gilt als terminiert, wenn seine Spiele verschiedene Anstoßzeiten haben.
    // Nicht terminierte Spieltage stehen bei OpenLigaDB komplett auf einem Platzhalter (z. B. Sa 15:30).
    const times = new Map();
    for (const m of all) {
      const g = m.group?.groupOrderID;
      if (!times.has(g)) times.set(g, new Set());
      times.get(g).add(m.matchDateTimeUTC);
    }
    for (const m of all) if (m.team1?.teamId === CFG.teamId) out.push(toRow(m, "BL", season, times.get(m.group?.groupOrderID).size > 1));
  } catch (e) { failed.push("Bundesliga"); }
  for (const comp of ["DFB", "CL"]) {
    try {
      const list = await fetchJSON(`${OLDB}${CFG.leagues[comp]}/${season}/${encodeURIComponent(CFG.teamName)}`);
      for (const m of list) if (m.team1?.teamId === CFG.teamId) {
        const p = berlinParts(utc(m.matchDateTimeUTC));
        out.push(toRow(m, comp, season, !(p.h === 0 && p.mi === 0)));
      }
    } catch (e) { failed.push(COMP[comp]); }
  }
  return { rows: out, failed };
}

async function sync(force) {
  if (state.syncing) return;
  const last = Date.parse(state.meta.last_sync || 0) || 0;
  if (!force && Date.now() - last < CFG.syncHours * 3600e3) return;
  state.syncing = true;
  try {
    const season = currentSeason();
    const { rows, failed } = await fetchFixtures(season);
    if (!rows.length) { if (force || !DEMO) toast("Spielplan konnte nicht geladen werden."); return; }
    const ex = new Map(state.matches.map(m => [m.id, m]));
    const t = nowISO(), up = [];
    for (const r of rows) {
      const e = ex.get(r.id);
      if (!e) { up.push({ ...r, kickoff_changed_at: null, updated_at: t }); continue; }
      const moved = Date.parse(e.kickoff) !== Date.parse(r.kickoff) || (!e.confirmed && r.confirmed);
      if (moved || e.opponent !== r.opponent || e.round !== r.round || !!e.confirmed !== r.confirmed)
        up.push({ ...r, kickoff_changed_at: moved ? t : (e.kickoff_changed_at || null), updated_at: t });
    }
    await store.upsertMatches(up);
    await store.setMeta("last_sync", t);
    await reload();
    render();
    if (failed.length) toast("Nicht erreichbar: " + failed.join(", "));
    else if (force) toast(up.length ? `${up.length} Spiel(e) neu oder geändert` : "Spielplan ist aktuell");
  } catch (e) {
    console.error(e); if (force) toast("Abgleich fehlgeschlagen");
  } finally { state.syncing = false; }
}

/* ---------- Daten laden ---------- */
async function reload() {
  const d = await store.loadAll();
  state.matches = d.matches;
  state.asg = new Map(d.assignments.map(a => [key(a.match_id, a.card), a]));
  state.meta = d.meta || {};
  state.card = d.card || [];
}

function seasonMatches() {
  return state.matches
    .filter(m => m.season === state.season && !m.hidden)
    .sort((a, b) => Date.parse(kickoffOf(a)) - Date.parse(kickoffOf(b)));
}

/* ---------- Darstellung ---------- */
function stubHTML(m) {
  const iso = kickoffOf(m), p = berlinParts(iso), conf = isConfirmed(m);
  let wd = WD[p.dow], time = `${pad(p.h)}:${pad(p.mi)}`, cls = "time";
  if (!conf) {
    cls = "time open"; time = "Termin offen";
    if (p.dow === 6) wd = "Fr–So"; else if (p.dow === 2 || p.dow === 3) wd = "Di/Mi";
  }
  return `<div class="stub"><span class="wd">${wd}</span><span class="day">${p.d}</span><span class="mon">${MON[p.m - 1]}</span><span class="${cls}">${time}</span></div>`;
}

function metaHTML(m) {
  const p = berlinParts(kickoffOf(m));
  const bits = [`<span class="badge ${esc(m.competition)}">${esc(COMP_SHORT[m.competition] || m.competition)}</span>`];
  if (m.round) bits.push(`<span>${esc(m.round)}</span>`);
  if (!isConfirmed(m)) {
    if (p.dow === 6) bits.push(`<span>nicht terminiert · <span style="white-space:nowrap">Fr ${ddmm(shiftDay(p, -1))}–So ${ddmm(shiftDay(p, 1))}</span></span>`);
    else bits.push(`<span>nicht terminiert · um den ${ddmm(p)}</span>`);
  }
  if (recentChange(m)) bits.push(`<span class="badge new">${m.confirmed ? "neu terminiert" : "verlegt"}</span>`);
  if (m.kickoff_manual) bits.push(`<span>eigene Zeit</span>`);
  if (m.source === "manual") bits.push(`<span>manuell</span>`);
  return `<div class="meta">${bits.join("")}</div>`;
}

function summaryHTML(m, past) {
  const cards = cardsOf(m);
  const set = cards.filter(c => personOf(m.id, c.id));
  const names = cards.map(c => {
    const per = personOf(m.id, c.id);
    if (!per) {
      if (!past) return "";
      return c.counts && preStart(m) ? `${esc(c.label)}: genutzt (vor Start)` : `<span style="color:var(--red)">${esc(c.label)}: nicht genutzt</span>`;
    }
    const hit = state.person && per === state.person;
    const st = asgOf(m.id, c.id)?.confirmed ? "ok" : "tent";
    const n = `<i class="mini-dot ${st}" aria-hidden="true"></i><b${hit ? ' class="hit-name"' : ""}>${esc(per)}</b>`;
    return per === c.owner ? n : `${n} (${c.owner ? "Karte " : ""}${esc(c.label)})`;
  }).filter(Boolean);
  const head = past ? "" : `${set.length}/${cards.length} vergeben · `;
  const leer = past && preStart(m) ? "vor Zählbeginn – feste Karten als genutzt gewertet" : "noch niemand eingetragen";
  return `<div class="summary-names">${head}${names.join(" · ") || leer}</div>`;
}

function slotParts(m, c, past) {
  const a = asgOf(m.id, c.id), per = a?.person || "";
  const k = key(m.id, c.id);
  let ctrl;
  if (state.guestEdit === k) {
    ctrl = `<input class="guest" data-k="${esc(k)}" type="text" placeholder="Name des Gastes" enterkeyhint="done" autocomplete="off">`;
  } else {
    const opt = n => `<option value="${esc(n)}"${n === per ? " selected" : ""}>${esc(n)}</option>`;
    const guests = guestNames();
    if (per && !PEOPLE.includes(per) && !guests.includes(per)) guests.push(per);
    const pre = past && c.counts && preStart(m);
    const opts = [`<option value="">${pre ? "genutzt (vor Start)" : past ? "ungenutzt" : "– offen –"}</option>`,
      `<optgroup label="Gruppe">${PEOPLE.map(opt).join("")}</optgroup>`,
      `<optgroup label="Gäste">${guests.map(opt).join("")}<option value="__guest">Gast eintragen …</option></optgroup>`];
    const cls = per ? "set" : (past && !pre ? "miss" : "");
    ctrl = `<select class="person ${cls}" data-k="${esc(k)}" aria-label="${esc(c.label)}: wer nimmt die Karte">${opts.join("")}</select>`;
  }
  let dot = `<span class="dot none" aria-hidden="true"><i></i></span>`;
  let pay = `<span class="pay none" aria-hidden="true"></span>`;
  if (per) {
    const t = a.confirmed ? `${per}: bestätigt – antippen für „noch nicht abgesprochen“` : `${per}: noch nicht abgesprochen – antippen zum Bestätigen`;
    dot = `<button type="button" class="dot ${a.confirmed ? "ok" : "tent"}" data-k="${esc(k)}" data-toggle="confirmed" title="${esc(t)}" aria-label="${esc(t)}" aria-pressed="${a.confirmed ? "true" : "false"}"><i></i></button>`;
    if (needsPay(a, c)) pay = payHTML(k, a, c);
  }
  const hit = state.person && per === state.person ? " hit" : "";
  return { ctrl, dot, pay, hit, per };
}

function payHTML(k, a, c) {
  const to = c.zusatz ? "" : ` an ${c.payee}`;
  const t = a.paid ? `Bezahlt${to} – antippen zum Zurücksetzen` : `Noch nicht bezahlt${to} – antippen, wenn bezahlt`;
  return `<button type="button" class="pay${a.paid ? " paid" : ""}" data-k="${esc(k)}" data-toggle="paid" title="${esc(t)}" aria-label="${esc(t)}" aria-pressed="${a.paid ? "true" : "false"}"><b>€</b><i></i></button>`;
}

// Entfernen-Knopf für optionale Karten (J.P., Zusatz). Mit eingetragener Person: zweimal tippen.
function rmHTML(m, c, asLink) {
  const k = key(m.id, c.id), sure = state.rmSure === k;
  const t = sure ? `${c.label} wirklich entfernen? Nochmal tippen` : `${c.label} für dieses Spiel entfernen`;
  const txt = asLink ? (sure ? "wirklich entfernen?" : "entfernen") : (sure ? "?" : "×");
  return `<button type="button" class="${asLink ? "rm-link" : "rm"}${sure ? " sure" : ""}" data-act="rmextra" data-id="${esc(m.id)}" data-card="${esc(c.id)}" title="${esc(t)}" aria-label="${esc(t)}">${txt}</button>`;
}

// „zuletzt geändert von …“ (nur wenn bekannt)
function byInfo(m, c) {
  const a = asgOf(m.id, c.id);
  return a?.updated_by && a.updated_at ? { who: a.updated_by, when: stamp(a.updated_at) } : null;
}
function slotHTML(m, c, past) {
  const { ctrl, dot, pay, hit } = slotParts(m, c, past);
  const rm = c.optional ? rmHTML(m, c, true) : "";
  const b = byInfo(m, c);
  const by = b ? `<small class="by" title="zuletzt geändert von ${esc(b.who)}, ${esc(b.when)}">${esc(b.who)} · ${esc(b.when)}</small>` : "";
  return `<div class="slot${hit}"><div class="lbl">${esc(c.label)}${by}${rm}</div>${ctrl}${dot}${pay}</div>`;
}

function legendHTML() {
  return `<p class="legend"><i class="lg-dot tent"></i> noch nicht abgesprochen <i class="lg-dot ok"></i> bestätigt <span class="lg-pay"><b>€</b><i></i></span> bezahlt (nur wenn jemand eine fremde Karte nimmt)</p>`;
}

/* Desktop: Saison-Matrix (Zeile = Spiel, Spalte = Karte) */
const wide = window.matchMedia("(min-width: 1360px)");

function matrixHTML(list, past) {
  // optionale Spalten (J.P., Zusatz) nur zeigen, wenn sie in dieser Liste vorkommen
  const cols = CARDS.filter(c => !c.optional || list.some(m => state.asg.has(key(m.id, c.id))));
  const head = cols.map(c => `<th scope="col">${esc(c.short || c.label)}</th>`).join("");
  let rows = "", lastMonth = "";
  for (const m of list) {
    const iso = kickoffOf(m), p = berlinParts(iso), conf = isConfirmed(m);
    const month = `${MON[p.m - 1]} ${p.y}`;
    if (month !== lastMonth) {
      rows += `<tr class="mrow-month"><th colspan="${cols.length + 3}" scope="rowgroup">${["Januar","Februar","März","April","Mai","Juni","Juli","August","September","Oktober","November","Dezember"][p.m - 1]} ${p.y}</th></tr>`;
      lastMonth = month;
    }
    let wd = WD[p.dow], time = `${pad(p.h)}:${pad(p.mi)}`;
    if (!conf) { time = "offen"; if (p.dow === 6) wd = "Fr–So"; else if (p.dow === 2 || p.dow === 3) wd = "Di/Mi"; }
    const cells = cols.map(c => {
      if (c.optional && !state.asg.has(key(m.id, c.id))) return `<td class="cell"></td>`;
      const { ctrl, dot, pay, hit } = slotParts(m, c, past);
      const rm = c.optional ? rmHTML(m, c, false) : "";
      const b = byInfo(m, c);
      const tip = b ? ` title="zuletzt geändert von ${esc(b.who)}, ${esc(b.when)}"` : "";
      return `<td class="cell${hit}"${tip}><div class="cellbox${c.optional ? " opt" : ""}">${ctrl}<span class="marks">${dot}${pay}</span>${rm}</div></td>`;
    }).join("");
    const ownEmpty = CARDS.some(c => c.owner && !personOf(m.id, c.id));
    const nz = nextZusatz(m.id);
    const addOpt = CARDS.filter(c => c.optional && !c.zusatz && !state.asg.has(key(m.id, c.id)))
      .map(c => `<button type="button" class="mini" data-act="extra" data-id="${esc(m.id)}" data-card="${esc(c.id)}" title="${esc(c.label)} für dieses Spiel zuschalten">＋ ${esc(c.label)}</button>`).join("");
    rows += `<tr class="mrow${recentChange(m) ? " changed" : ""}">
      <td class="mwhen"><span class="mwd">${wd}</span><span class="mdate">${pad(p.d)}.${pad(p.m)}.</span><span class="mtime${conf ? "" : " open"}">${time}</span></td>
      <td class="mgame"><div class="mopp">${esc(m.opponent)}</div>${metaHTML(m)}</td>
      ${cells}
      <td class="macts">${ownEmpty ? `<button type="button" class="mini" data-act="own" data-id="${esc(m.id)}" title="Jeder seine eigene Karte (nur leere Felder)">Eigene</button>` : ""}${addOpt}${nz ? `<button type="button" class="mini" data-act="extra" data-id="${esc(m.id)}" data-card="${esc(nz.id)}" title="Zusatzkarte für dieses Spiel hinzufügen">＋ Zusatz</button>` : ""}<button type="button" class="edit" data-act="edit" data-id="${esc(m.id)}" aria-label="Spiel bearbeiten" title="Spiel bearbeiten">✎</button></td>
    </tr>`;
  }
  return `<div class="matrix-wrap"><table class="matrix${past ? " is-past" : ""}">
    <thead><tr><th scope="col">Termin</th><th scope="col">Spiel</th>${head}<th><span class="sr">Aktionen</span></th></tr></thead>
    <tbody>${rows}</tbody></table></div>
    ${legendHTML()}`;
}

function matchHTML(m, i, past) {
  const cards = cardsOf(m);
  const defaultOpen = !past && i < 3;
  const open = state.open.has(m.id) || (defaultOpen && !state.closed.has(m.id));
  const ownEmpty = CARDS.some(c => c.owner && !personOf(m.id, c.id));
  const actions = [];
  if (ownEmpty) actions.push(`<button type="button" class="btn ghost" data-act="own" data-id="${esc(m.id)}">Eigene Karten eintragen</button>`);
  // optionale Karten (J.P.) zuschalten; entfernt wird über „entfernen“ am Slot
  for (const c of CARDS.filter(c => c.optional && !c.zusatz && !state.asg.has(key(m.id, c.id))))
    actions.push(`<button type="button" class="btn ghost" data-act="extra" data-id="${esc(m.id)}" data-card="${esc(c.id)}">＋ ${esc(c.label)}</button>`);
  const nz = nextZusatz(m.id);
  if (nz) actions.push(`<button type="button" class="btn ghost" data-act="extra" data-id="${esc(m.id)}" data-card="${esc(nz.id)}">＋ Zusatzkarte</button>`);
  return `<details class="match fold" data-id="${esc(m.id)}"${open ? " open" : ""}>
    <summary><div class="fold-grid">${stubHTML(m)}<div class="body">
      <div class="head"><div><h3 class="opp">${esc(m.opponent)}</h3>${metaHTML(m)}</div>
      <button type="button" class="edit" data-act="edit" data-id="${esc(m.id)}" aria-label="Spiel bearbeiten" title="Spiel bearbeiten">✎</button></div>
      ${summaryHTML(m, past)}
    </div></div></summary>
    <div class="slots-wrap"><div class="slots">${cards.map(c => slotHTML(m, c, past)).join("")}</div>
    <div class="row-actions">${actions.join("")}</div></div>
  </details>`;
}

function renderFilter() {
  const el = $("#filter");
  if (state.tab === "stats" || state.tab === "card") { el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = [null, ...PEOPLE].map(p =>
    `<button type="button" data-person="${esc(p || "")}" aria-pressed="${state.person === p}">${p ? esc(p) : "Alle"}</button>`).join("");
}

function renderList(past) {
  let list = seasonMatches().filter(m => isPast(m) === past);
  if (past) list.reverse();
  if (state.person) list = list.filter(m => CARDS.some(c => personOf(m.id, c.id) === state.person));
  if (!list.length) {
    const msg = state.person ? `Keine ${past ? "vergangenen" : "geplanten"} Spiele für ${esc(state.person)}.`
      : (past ? "Noch keine vergangenen Heimspiele in dieser Saison." : "Keine kommenden Heimspiele. Über ＋ lässt sich ein Spiel manuell anlegen.");
    return `<p class="empty">${msg}</p>`;
  }
  if (wide.matches) return matrixHTML(list, past);
  return list.map((m, i) => matchHTML(m, i, past)).join("") + legendHTML();
}

function renderStats() {
  const ms = seasonMatches();
  const bl = ms.filter(m => m.competition === "BL");
  const goal = CFG.sollBundesliga, total = Math.max(bl.length, 17);
  const blPast = bl.filter(isPast), blFut = bl.filter(m => !isPast(m));
  let html = `<h2 class="section-title">Nutzung Bundesliga (Ziel ${goal} von 17)</h2><div class="stat-grid">`;
  for (const c of CARDS.filter(c => c.counts)) {
    const used = blPast.filter(m => usedOn(m, c)).length;
    const missed = blPast.length - used;
    const planned = blFut.filter(m => personOf(m.id, c.id)).length;
    const remaining = blFut.length;
    const need = Math.max(0, goal - used);
    let msg, cls = "";
    if (used >= goal) { msg = "Ziel erreicht."; cls = "ok"; }
    else if (used + remaining < goal) { msg = `Ziel nicht mehr erreichbar – höchstens ${used + remaining} möglich.`; cls = "warn"; }
    else if (remaining - need <= 1) { msg = `Knapp: noch ${need} der ${remaining} restlichen Spiele nötig.`; cls = "warn"; }
    else msg = `Noch ${need} der ${remaining} restlichen Spiele nötig (${remaining - need} dürfen ausfallen).`;
    const allUsed = ms.filter(m => isPast(m) && usedOn(m, c)).length;
    html += `<div class="stat">
      <div class="stat-head"><h3>${c.owner ? "Karte " : ""}${esc(c.label)}</h3><div class="big">${used}<small> / ${goal}</small></div></div>
      <div class="bar" role="img" aria-label="${used} genutzt, ${planned} geplant"><span class="u" style="width:${(used / total * 100).toFixed(1)}%"></span><span class="p" style="width:${(planned / total * 100).toFixed(1)}%"></span><span class="goal" style="left:${(goal / total * 100).toFixed(1)}%"></span></div>
      <p class="${cls}">${msg}</p>
      <p>Nicht genutzt: ${missed} · geplant: ${planned} · alle Wettbewerbe genutzt: ${allUsed}</p>
    </div>`;
  }
  // Personen
  const rows = [...PEOPLE, "Gäste"].map(p => {
    const match = a => p === "Gäste" ? !PEOPLE.includes(a.person) : a.person === p;
    let went = 0, plan = 0;
    for (const m of ms) for (const c of cardsOf(m)) {
      const a = asgOf(m.id, c.id); if (!a?.person || !match(a)) continue;
      isPast(m) ? went++ : plan++;
    }
    return `<tr><td>${esc(p)}</td><td class="n">${went}</td><td class="n">${plan}</td></tr>`;
  });
  html += `</div><div class="stat-cols"><section><h2 class="section-title">Wer war wie oft</h2>
    <table class="tbl"><thead><tr><th>Person</th><th class="n">im Stadion</th><th class="n">geplant</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
  // offene Zahlungen
  const open = [];
  for (const m of ms) for (const c of cardsOf(m)) {
    const a = asgOf(m.id, c.id);
    if (needsPay(a, c) && !a.paid) open.push({ m, c, a });
  }
  html += `</section><section><h2 class="section-title">Noch nicht bezahlt</h2>`;
  if (!open.length) html += `<p class="empty" style="padding:16px">Alles bezahlt.</p>`;
  for (const { m, c, a } of open) {
    const p = berlinParts(kickoffOf(m)), k = key(m.id, c.id);
    html += `<div class="open-pay"><div><b>${esc(a.person)}</b>${c.zusatz ? "" : ` → ${esc(c.payee)}`}<small>${WD[p.dow]} ${ddmm(p)} ${esc(m.opponent)} · ${c.owner ? "Karte " : ""}${esc(c.label)}</small></div>
      ${payHTML(k, a, c)}</div>`;
  }
  html += `</section></div><section class="hist-sec"><h2 class="section-title">Verlauf</h2>
    <ol id="hist" class="hist">${state.histHTML || `<li class="muted">Wird geladen …</li>`}</ol></section>`;
  return html;
}

/* ---------- Crypto-Card ---------- */
const eur = n => (Math.round(n * 100) / 100).toLocaleString("de-DE", { style: "currency", currency: "EUR" });
const dayOf = iso => { const p = berlinParts(iso); return `${p.y}-${pad(p.m)}-${pad(p.d)}`; };
const dayLabel = d => { const [y, m, dd] = d.split("-").map(Number); return `${WD[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()]} ${pad(dd)}.${pad(m)}.`; };
const todayISO = () => dayOf(nowISO());
const matchLabel = m => `${esc(m.opponent)}${m.competition !== "BL" ? ` <small>(${esc(COMP_SHORT[m.competition] || m.competition)})</small>` : ""}`;
// letztes Heimspiel am oder vor dem Buchungstag (Vorschlag für die Zuordnung)
function autoMatch(day) {
  const ms = state.matches.filter(m => !m.hidden && dayOf(kickoffOf(m)) <= day)
    .sort((a, b) => Date.parse(kickoffOf(b)) - Date.parse(kickoffOf(a)));
  return ms[0] || null;
}
function cardTxs() {
  return state.card.filter(t => seasonOf(t.day + "T12:00:00Z") === state.season)
    .sort((a, b) => a.day < b.day ? -1 : a.day > b.day ? 1 : (a.kind === b.kind ? a.id - b.id : (a.kind === "in" ? -1 : 1)));
}
// Ausgaben je Spiel + Guthaben danach (Einzahlungen bis zum letzten Buchungstag des Spiels)
function cardGroups(txs) {
  const g = new Map();
  for (const t of txs) if (t.kind === "out") {
    const m = t.match_id && state.matches.find(x => x.id === t.match_id);
    const k = m ? m.id : "d:" + t.day;
    if (!g.has(k)) g.set(k, { key: k, m, sort: m ? dayOf(kickoffOf(m)) : t.day, last: t.day, spent: 0, n: 0 });
    const x = g.get(k); x.spent += +t.amount; x.n++; if (t.day > x.last) x.last = t.day;
  }
  const list = [...g.values()].sort((a, b) => a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0);
  let out = 0;
  for (const x of list) {
    out += x.spent;
    const inn = txs.filter(t => t.kind === "in" && t.day <= x.last).reduce((s, t) => s + +t.amount, 0);
    x.balance = inn - out;
  }
  return list;
}
function niceStep(range) {
  const raw = range / 5, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}
// Balken = Ausgaben je Spiel, Linie = Guthaben danach – eine gemeinsame €-Achse
function cardChart(groups) {
  if (!groups.length) return `<p class="empty" style="padding:16px">Noch keine Ausgaben eingetragen.</p>`;
  // Breite = echte Pixelbreite, damit Schrift am Handy lesbar bleibt
  const W = Math.round(Math.max(300, Math.min(1100, ($("#view")?.clientWidth || 720) - 24))), H = W < 520 ? 240 : 280, L = 52, R = 14, T = 18, B = 34;
  const vals = groups.flatMap(g => [g.spent, g.balance]);
  let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  const step = niceStep(hi - lo || 10);
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step; if (hi === lo) hi = lo + step;
  const y = v => T + (hi - v) / (hi - lo) * (H - T - B);
  const bw = (W - L - R) / groups.length, x = i => L + bw * i + bw / 2;
  const barW = Math.max(6, Math.min(34, bw * 0.5));
  const every = Math.max(1, Math.ceil(40 / bw)); // Datumsbeschriftung ausdünnen, wenn es eng wird
  let svg = `<svg class="cc-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Ausgaben je Spiel und Guthaben danach">`;
  for (let v = lo; v <= hi + 1e-9; v += step) {
    const yy = y(v).toFixed(1);
    svg += `<line class="cc-grid${Math.abs(v) < 1e-9 ? " zero" : ""}" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/><text class="cc-ax" x="${L - 8}" y="${yy}" text-anchor="end" dominant-baseline="middle">${Math.round(v)} €</text>`;
  }
  groups.forEach((g, i) => {
    const y0 = y(0), y1 = y(g.spent), h = Math.max(1, y0 - y1), bx = x(i) - barW / 2, r = Math.min(4, h, barW / 2);
    // Balken mit abgerundetem oberen Ende, an der Nulllinie verankert
    svg += `<path class="cc-bar" d="M${bx},${y0} V${y1 + r} Q${bx},${y1} ${bx + r},${y1} H${bx + barW - r} Q${bx + barW},${y1} ${bx + barW},${y1 + r} V${y0} Z"/>`;
    const lab = g.m ? ddmm(berlinParts(kickoffOf(g.m))) : dayLabel(g.key.slice(2)).slice(3);
    if ((groups.length - 1 - i) % every === 0) svg += `<text class="cc-ax" x="${x(i)}" y="${H - B + 18}" text-anchor="middle">${lab}</text>`;
  });
  const pts = groups.map((g, i) => `${x(i).toFixed(1)},${y(g.balance).toFixed(1)}`).join(" ");
  svg += `<polyline class="cc-line" points="${pts}"/>`;
  groups.forEach((g, i) => { svg += `<circle class="cc-dot" cx="${x(i)}" cy="${y(g.balance)}" r="4.5"/>`; });
  const lg = groups[groups.length - 1], li = groups.length - 1;
  svg += `<text class="cc-lbl" x="${Math.min(x(li), W - R - 4)}" y="${y(lg.balance) - 12}" text-anchor="${li ? "end" : "start"}">${eur(lg.balance)}</text>`;
  // unsichtbare Trefferflächen für Tooltip (Hover/Tippen)
  groups.forEach((g, i) => {
    const t = `${g.m ? `${g.m.opponent} ${ddmm(berlinParts(kickoffOf(g.m)))}` : `ohne Spiel ${dayLabel(g.key.slice(2))}`}|Ausgaben ${eur(g.spent)}|Guthaben danach ${eur(g.balance)}`;
    svg += `<rect class="cc-hit" x="${L + bw * i}" y="${T}" width="${bw}" height="${H - T - B}" data-tip="${esc(t)}"/>`;
  });
  svg += `</svg>`;
  return `<div class="cc-chart"><div class="cc-legend"><span><i class="sw bar"></i>Ausgaben je Spiel</span><span><i class="sw line"></i>Guthaben danach</span></div>${svg}<div class="cc-tip" hidden></div></div>`;
}
function renderCard() {
  const txs = cardTxs();
  const inn = txs.filter(t => t.kind === "in").reduce((a, t) => a + +t.amount, 0);
  const out = txs.filter(t => t.kind === "out").reduce((a, t) => a + +t.amount, 0);
  const bal = inn - out, groups = cardGroups(txs);
  let html = `<div class="cc-actions"><button type="button" class="btn primary" data-act="tx-new" data-kind="out">＋ Abbuchung</button><button type="button" class="btn" data-act="tx-new" data-kind="in">＋ Einzahlung</button></div>
  <div class="stat-grid cc-tiles">
    <div class="stat"><h3>Guthaben aktuell</h3><div class="big${bal < 0 ? " neg" : ""}">${eur(bal)}</div><p>Stand nach allen Buchungen dieser Saison</p></div>
    <div class="stat"><h3>Eingezahlt (Haben)</h3><div class="big">${eur(inn)}</div><p>${txs.filter(t => t.kind === "in").length} Gutschriften (inkl. Startguthaben)</p></div>
    <div class="stat"><h3>Ausgegeben (Soll)</h3><div class="big">${eur(out)}</div><p>${txs.filter(t => t.kind === "out").length} Abbuchungen</p></div>
    <div class="stat"><h3>Durchschnitt je Spiel</h3><div class="big">${groups.length ? eur(out / groups.length) : "–"}</div><p>über ${groups.length} ${groups.length === 1 ? "Spiel" : "Spiele"}${groups.length ? ` · min. ${eur(Math.min(...groups.map(g => g.spent)))} · max. ${eur(Math.max(...groups.map(g => g.spent)))}` : ""}</p></div>
  </div>
  <h2 class="section-title">Ausgaben und Guthaben je Spiel</h2>${cardChart(groups)}`;
  if (groups.length) {
    html += `<table class="tbl cc-tbl"><thead><tr><th>Spiel</th><th class="n">ausgegeben</th><th class="n">Guthaben danach</th></tr></thead><tbody>${
      [...groups].reverse().map(g => `<tr><td>${g.m ? `${ddmm(berlinParts(kickoffOf(g.m)))} ${matchLabel(g.m)}` : `${dayLabel(g.key.slice(2))} <small>(ohne Spiel)</small>`}</td><td class="n">${eur(g.spent)}</td><td class="n${g.balance < 0 ? " neg" : ""}">${eur(g.balance)}</td></tr>`).join("")
    }</tbody></table>`;
  }
  // Kontoauszug, neueste oben, mit laufendem Saldo
  let run = 0; const rows = txs.map(t => { run += t.kind === "in" ? +t.amount : -t.amount; return { t, saldo: run }; }).reverse();
  html += `<h2 class="section-title">Buchungen</h2>`;
  if (!rows.length) html += `<p class="empty" style="padding:16px">Noch keine Buchungen.</p>`;
  else html += `<table class="tbl cc-book"><thead><tr><th>Datum</th><th>Buchung</th><th class="n">Soll</th><th class="n">Haben</th><th class="n">Saldo</th><th></th></tr></thead><tbody>${
    rows.map(({ t, saldo }) => {
      const m = t.match_id && state.matches.find(x => x.id === t.match_id);
      const what = t.kind === "in" ? esc(t.note || "Einzahlung") : `${m ? matchLabel(m) : "ohne Spiel"}${t.note ? ` <small>· ${esc(t.note)}</small>` : ""}`;
      return `<tr><td class="d">${dayLabel(t.day)}</td><td>${what}</td><td class="n">${t.kind === "out" ? eur(+t.amount) : ""}</td><td class="n">${t.kind === "in" ? eur(+t.amount) : ""}</td><td class="n${saldo < 0 ? " neg" : ""}">${eur(saldo)}</td><td class="e"><button type="button" class="edit" data-act="tx-edit" data-id="${esc(t.id)}" aria-label="Buchung bearbeiten" title="Buchung bearbeiten">✎</button></td></tr>`;
    }).join("")
  }</tbody></table>`;
  return html;
}

/* ---------- Verlauf ---------- */
const HIST_N = 60;
function histRow(h) {
  const m = state.matches.find(x => x.id === h.match_id), c = CARD[h.card];
  const game = m ? `${esc(m.opponent)} ${ddmm(berlinParts(kickoffOf(m)))}` : "gelöschtes Spiel";
  const card = c ? `${c.owner ? "Karte " : ""}${esc(c.label)}` : esc(h.card);
  const o = esc(h.old_value), n = esc(h.new_value);
  let what;
  if (h.field === "person") what = !h.old_value ? `trägt <b>${n}</b> ein` : !h.new_value ? `entfernt <b>${o}</b>` : `ändert ${o} → <b>${n}</b>`;
  else if (h.field === "paid") what = h.new_value === "true" ? "markiert als bezahlt" : "nimmt „bezahlt“ zurück";
  else if (h.field === "confirmed") what = h.new_value === "true" ? "markiert als abgesprochen" : "nimmt „abgesprochen“ zurück";
  else what = esc(h.field);
  return `<li><span class="when">${esc(stamp(h.at))}</span><span class="what"><b class="who">${esc(h.by_name || "Unbekannt")}</b> ${what}<small>${game} · ${card}</small></span></li>`;
}
async function loadHistory() {
  if (!store?.loadHistory) return;
  try {
    const rows = await store.loadHistory(HIST_N);
    state.histHTML = rows.length ? rows.map(histRow).join("") : `<li class="muted">Noch keine Änderungen protokolliert.</li>`;
  } catch (e) { console.error(e); state.histHTML = `<li class="muted">Verlauf konnte nicht geladen werden.</li>`; }
  const el = document.getElementById("hist"); if (el) el.innerHTML = state.histHTML;
}

function renderSeasonSelect() {
  const seasons = new Set(state.matches.map(m => m.season)); seasons.add(currentSeason());
  const sel = $("#season");
  sel.innerHTML = [...seasons].sort((a, b) => b - a).map(s => `<option value="${s}"${s === state.season ? " selected" : ""}>${seasonLabel(s)}</option>`).join("");
}

function render() {
  renderSeasonSelect();
  renderFilter();
  document.querySelectorAll(".tabs button").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === state.tab)));
  $("#view").className = state.tab === "stats" ? "is-stats" : state.tab === "card" ? "is-stats is-card" : (wide.matches ? "is-matrix" : "is-list");
  $("#view").innerHTML = state.tab === "stats" ? renderStats() : state.tab === "card" ? renderCard() : renderList(state.tab === "past");
  if (state.tab === "stats") loadHistory();
  const ls = state.meta.last_sync;
  $("#sync-info").textContent = ls ? `Spielplan zuletzt abgeglichen: ${new Intl.DateTimeFormat("de-DE", { timeZone: TZ, dateStyle: "short", timeStyle: "short" }).format(new Date(ls))}` : "Spielplan noch nicht abgeglichen";
  const g = document.querySelector("input.guest"); if (g) g.focus();
}

/* ---------- Änderungen speichern ---------- */
async function saveAssignment(k, person) {
  const [mid, card] = k.split("|");
  const cur = state.asg.get(k);
  person = person ? person.trim() : null;
  try {
    // optionale Karten (J.P., Zusatz) bleiben beim Leeren als freier Slot stehen
    if (!person && !CARD[card]?.optional) {
      if (cur) { state.asg.delete(k); render(); await store.deleteAssignment(mid, card); }
      return;
    }
    const same = cur && cur.person === person;
    const row = { match_id: mid, card, person, paid: same ? !!cur.paid : false, confirmed: same ? !!cur.confirmed : false, updated_at: nowISO(), updated_by: state.me };
    state.asg.set(k, row); render();
    await store.upsertAssignment(row);
  } catch (e) { failed(e); }
}
async function toggleField(k, field) {
  const cur = state.asg.get(k); if (!cur || !["paid", "confirmed"].includes(field)) return;
  const row = { ...cur, [field]: !cur[field], updated_at: nowISO(), updated_by: state.me };
  state.asg.set(k, row); render();
  try { await store.upsertAssignment(row); } catch (e) { failed(e); }
}
async function fillOwn(mid) {
  state.open.add(mid);
  const rows = CARDS.filter(c => c.owner && !personOf(mid, c.id)).map(c => ({ match_id: mid, card: c.id, person: c.owner, paid: false, confirmed: false, updated_at: nowISO(), updated_by: state.me }));
  rows.forEach(r => state.asg.set(key(mid, r.card), r)); render();
  try { for (const r of rows) await store.upsertAssignment(r); } catch (e) { failed(e); }
}
async function addExtra(mid, card) {
  const c = CARD[card]; if (!c?.optional || state.asg.has(key(mid, card))) return;
  state.open.add(mid);
  const row = { match_id: mid, card, person: null, paid: false, confirmed: false, updated_at: nowISO(), updated_by: state.me };
  state.asg.set(key(mid, card), row); render();
  try { await store.upsertAssignment(row); } catch (e) { failed(e); }
}
async function removeExtra(mid, card) {
  if (!CARD[card]?.optional) return;
  const k = key(mid, card);
  if (personOf(mid, card) && state.rmSure !== k) {
    state.rmSure = k; render();
    clearTimeout(removeExtra.t); removeExtra.t = setTimeout(() => { if (state.rmSure === k) { state.rmSure = null; render(); } }, 4000);
    return;
  }
  state.rmSure = null;
  state.asg.delete(k); render();
  try { await store.deleteAssignment(mid, card); } catch (e) { failed(e); }
}
async function failed(e) {
  console.error(e);
  toast("Speichern fehlgeschlagen – Daten werden neu geladen");
  try { await reload(); } catch (x) { if (isAuthError(x)) return showLogin(); }
  render();
}
const isAuthError = e => e && (e.status === 401 || e.code === "PGRST301" || /JWT/i.test(e.message || ""));

/* ---------- Dialog: Spiel anlegen / bearbeiten ---------- */
function openModal(m) {
  const manual = !m || m.source === "manual";
  const iso = m ? kickoffOf(m) : null, p = iso ? berlinParts(iso) : null;
  const dateVal = p ? `${p.y}-${pad(p.m)}-${pad(p.d)}` : "";
  const timeVal = p && isConfirmed(m) ? `${pad(p.h)}:${pad(p.mi)}` : "";
  $("#modal-title").textContent = m ? (manual ? "Spiel bearbeiten" : m.opponent) : "Spiel hinzufügen";
  let f = "";
  if (manual) {
    f += `<label class="field"><span>Wettbewerb</span><select name="competition">${Object.entries(COMP).map(([k, v]) => `<option value="${k}"${m?.competition === k ? " selected" : ""}>${v}</option>`).join("")}</select></label>
      <label class="field"><span>Gegner</span><input name="opponent" required value="${esc(m?.opponent || "")}" autocomplete="off"></label>
      <label class="field"><span>Runde / Spieltag (optional)</span><input name="round" value="${esc(m?.round || "")}" autocomplete="off"></label>`;
  } else {
    f += `<p class="muted" style="margin:-6px 0 14px">Termin kommt automatisch von OpenLigaDB. Eine eigene Zeit hat Vorrang, bis sie zurückgesetzt wird.</p>`;
  }
  f += `<label class="field"><span>${manual ? "Datum" : "Eigenes Datum"}</span><input type="date" name="date" ${manual ? "required" : ""} value="${dateVal}"></label>
    <label class="field"><span>Anstoß (leer = noch nicht terminiert)</span><input type="time" name="time" value="${timeVal}"></label>`;
  if (!manual) f += `<label class="check"><input type="checkbox" name="hidden"> Spiel ausblenden</label>`;
  f += `<div class="modal-actions">`;
  if (m && manual) f += `<button type="button" class="btn danger left" data-act="del">Löschen</button>`;
  if (m && !manual && m.kickoff_manual) f += `<button type="button" class="btn left" data-act="reset">Zeit zurücksetzen</button>`;
  f += `<button type="button" class="btn ghost" data-act="cancel">Abbrechen</button><button type="submit" class="btn primary">Speichern</button></div>`;
  const form = $("#modal-form");
  form.innerHTML = f; form.dataset.id = m?.id || ""; form.dataset.mode = "";
  $("#modal").hidden = false;
  form.querySelector("input,select")?.focus();
}
function closeModal() { $("#modal").hidden = true; }

// Crypto-Card: Buchung anlegen / bearbeiten
function openTxModal(kind, tx) {
  kind = tx ? tx.kind : kind;
  const out = kind === "out", day = tx?.day || todayISO();
  $("#modal-title").textContent = `${out ? "Abbuchung" : "Einzahlung"} ${tx ? "bearbeiten" : "eintragen"}`;
  const ms = state.matches.filter(m => !m.hidden && m.season === state.season).sort((a, b) => Date.parse(kickoffOf(a)) - Date.parse(kickoffOf(b)));
  const sel = tx ? tx.match_id : autoMatch(day)?.id;
  const opts = [`<option value="">– kein Spiel –</option>`, ...ms.map(m => {
    const p = berlinParts(kickoffOf(m));
    return `<option value="${esc(m.id)}"${m.id === sel ? " selected" : ""}>${WD[p.dow]} ${ddmm(p)} ${esc(m.opponent)}${m.competition !== "BL" ? ` (${esc(COMP_SHORT[m.competition] || m.competition)})` : ""}</option>`;
  })].join("");
  const amt = tx ? Number(tx.amount).toFixed(2).replace(".", ",") : "";
  let f = `<label class="field"><span>Datum</span><input type="date" name="day" required value="${esc(day)}"></label>
    <label class="field"><span>Betrag in €</span><input name="amount" required inputmode="decimal" autocomplete="off" placeholder="z. B. 27,50" value="${esc(amt)}"></label>`;
  if (out) f += `<label class="field"><span>Spiel (Vorschlag: letztes Heimspiel bis zum Datum)</span><select name="match_id"${tx ? ' data-touched="1"' : ""}>${opts}</select></label>`;
  f += `<label class="field"><span>Notiz (optional)</span><input name="note" autocomplete="off" value="${esc(tx?.note || "")}"></label>
    <div class="modal-actions">${tx ? `<button type="button" class="btn danger left" data-act="tx-del">Löschen</button>` : ""}<button type="button" class="btn ghost" data-act="cancel">Abbrechen</button><button type="submit" class="btn primary">Speichern</button></div>`;
  const form = $("#modal-form");
  form.innerHTML = f; form.dataset.id = tx ? String(tx.id) : ""; form.dataset.mode = "tx"; form.dataset.kind = kind;
  $("#modal").hidden = false;
  form.querySelector('[name="amount"]').focus();
}
const parseEUR = v => {
  v = String(v || "").trim().replace(/\s|€/g, "");
  if (v.includes(",")) v = v.replace(/\./g, "").replace(",", ".");
  const n = Math.round(parseFloat(v) * 100) / 100;
  return isFinite(n) && n > 0 ? n : null;
};
async function submitTx(form) {
  const fd = new FormData(form), id = form.dataset.id, kind = form.dataset.kind;
  const amount = parseEUR(fd.get("amount")), day = String(fd.get("day") || "");
  if (!amount || !day) return toast("Datum und Betrag angeben");
  const row = { day, kind, amount, match_id: kind === "out" ? (fd.get("match_id") || null) : null, note: String(fd.get("note") || "").trim() || null, updated_at: nowISO(), updated_by: state.me };
  try {
    if (id) await store.updateTx(isNaN(+id) ? id : +id, row); else await store.insertTx(row);
    closeModal(); await reload(); render(); toast("Gespeichert");
  } catch (err) { failed(err); closeModal(); }
}

// „Wer bist du?“ – wird pro Gerät gespeichert, kein Passwort
function openWhoModal() {
  $("#modal-title").textContent = "Wer bist du?";
  const form = $("#modal-form");
  form.dataset.id = ""; form.dataset.mode = "";
  form.innerHTML = `<p class="muted" style="margin:-6px 0 14px">Damit alle sehen, wer etwas eingetragen oder geändert hat. Wird nur auf diesem Gerät gespeichert, ändern jederzeit über ⋯.</p>
    <div class="who-grid">${PEOPLE.map(n => `<button type="button" class="btn${n === state.me ? " primary" : ""}" data-act="who" data-name="${esc(n)}">${esc(n)}</button>`).join("")}</div>
    <div class="modal-actions"><button type="button" class="btn ghost" data-act="cancel">${state.me ? "Abbrechen" : "Später"}</button></div>`;
  $("#modal").hidden = false;
  form.querySelector("button")?.focus();
}

async function submitModal(e) {
  e.preventDefault();
  if (e.target.dataset.mode === "tx") return submitTx(e.target);
  const form = e.target, id = form.dataset.id, fd = new FormData(form);
  const m = state.matches.find(x => x.id === id);
  const date = fd.get("date"), time = fd.get("time");
  try {
    if (!m || m.source === "manual") {
      const opponent = String(fd.get("opponent") || "").trim();
      if (!opponent || !date) return toast("Gegner und Datum angeben");
      const kickoff = berlinToISO(date, time);
      const row = {
        id: m?.id || "man-" + (crypto.randomUUID ? crypto.randomUUID() : Date.now()),
        season: seasonOf(kickoff), competition: fd.get("competition"), round: String(fd.get("round") || "").trim() || null,
        opponent, kickoff, confirmed: !!time, source: "manual", kickoff_changed_at: m?.kickoff_changed_at || null, updated_at: nowISO()
      };
      await store.upsertMatches([row]);
      state.season = row.season;
    } else {
      const patch = { updated_at: nowISO() };
      if (fd.get("hidden")) patch.hidden = true;
      if (date) {
        const k = berlinToISO(date, time || "15:30");
        if (Date.parse(k) !== Date.parse(kickoffOf(m)) || (!!time && !isConfirmed(m))) patch.kickoff_manual = time ? k : null;
      }
      await store.updateMatch(m.id, patch);
      if (patch.hidden) toast("Ausgeblendet. Über die Datenbank wieder einblendbar.");
    }
    closeModal(); await reload(); render();
  } catch (err) { failed(err); closeModal(); }
}

async function modalAction(act, name) {
  const id = $("#modal-form").dataset.id;
  if (act === "cancel") return closeModal();
  if (act === "who") { setMe(name); closeModal(); toast(`Hallo ${name}!`); return render(); }
  if (act === "tx-del") {
    const b = $("#modal-form").querySelector('[data-act="tx-del"]');
    if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "Wirklich löschen?"; return; }
    try { await store.deleteTx(isNaN(+id) ? id : +id); closeModal(); await reload(); render(); toast("Gelöscht"); }
    catch (err) { failed(err); closeModal(); }
    return;
  }
  try {
    if (act === "del") {
      const form = $("#modal-form"), b = form.querySelector('[data-act="del"]');
      if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "Wirklich löschen?"; return; }
      await store.deleteMatch(id);
    }
    if (act === "reset") await store.updateMatch(id, { kickoff_manual: null, updated_at: nowISO() });
    closeModal(); await reload(); render();
  } catch (e) { failed(e); closeModal(); }
}

/* ---------- Ereignisse ---------- */
function bind() {
  wide.addEventListener("change", () => render());
  $("#view").addEventListener("change", e => {
    const t = e.target;
    if (t.matches("select.person")) {
      if (t.value === "__guest") { state.guestEdit = t.dataset.k; state.open.add(t.dataset.k.split("|")[0]); render(); }
      else saveAssignment(t.dataset.k, t.value);
    }
  });
  $("#view").addEventListener("keydown", e => {
    const t = e.target;
    if (t.matches("input.guest")) {
      if (e.key === "Enter") { e.preventDefault(); t.blur(); }
      if (e.key === "Escape") { state.guestEdit = null; render(); }
    }
  });
  $("#view").addEventListener("focusout", e => {
    const t = e.target;
    if (t.matches("input.guest")) {
      const k = t.dataset.k, v = t.value.trim(); state.guestEdit = null;
      if (v) saveAssignment(k, v); else render();
    }
  });
  $("#view").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.toggle && b.dataset.k) { e.preventDefault(); return toggleField(b.dataset.k, b.dataset.toggle); }
    const act = b.dataset.act, id = b.dataset.id;
    if (act === "edit") { e.preventDefault(); e.stopPropagation(); return openModal(state.matches.find(m => m.id === id)); }
    if (act === "own") return fillOwn(id);
    if (act === "extra") return addExtra(id, b.dataset.card || "extra");
    if (act === "rmextra") return removeExtra(id, b.dataset.card || "extra");
    if (act === "tx-new") return openTxModal(b.dataset.kind, null);
    if (act === "tx-edit") return openTxModal(null, state.card.find(t => String(t.id) === id));
  });
  // Tooltip der Crypto-Card-Grafik (Maus und Tippen)
  const showTip = hit => {
    const box = hit.closest(".cc-chart"), tip = box?.querySelector(".cc-tip"); if (!tip) return;
    const [a, b2, c] = hit.dataset.tip.split("|");
    tip.innerHTML = `<b>${esc(a)}</b><span>${esc(b2)}</span><span>${esc(c)}</span>`;
    tip.hidden = false;
    const r = hit.getBoundingClientRect(), br = box.getBoundingClientRect();
    tip.style.left = Math.max(4, Math.min(br.width - tip.offsetWidth - 4, r.left - br.left + r.width / 2 - tip.offsetWidth / 2)) + "px";
    box.querySelectorAll(".cc-hit.on").forEach(x => x.classList.remove("on")); hit.classList.add("on");
  };
  $("#view").addEventListener("pointerover", e => { const h = e.target.closest?.(".cc-hit"); if (h) showTip(h); });
  $("#view").addEventListener("pointerout", e => {
    const h = e.target.closest?.(".cc-hit"); if (!h || e.pointerType === "touch") return;
    const tip = h.closest(".cc-chart")?.querySelector(".cc-tip"); if (tip) tip.hidden = true; h.classList.remove("on");
  });
  $("#view").addEventListener("toggle", e => {
    const d = e.target; if (!d.matches?.("details.match")) return;
    const id = d.dataset.id;
    if (d.open) { state.open.add(id); state.closed.delete(id); } else { state.open.delete(id); state.closed.add(id); }
  }, true);
  document.querySelector(".tabs").addEventListener("click", e => {
    const b = e.target.closest("button[data-tab]"); if (!b) return;
    state.tab = b.dataset.tab; render(); window.scrollTo(0, 0);
  });
  $("#filter").addEventListener("click", e => {
    const b = e.target.closest("button[data-person]"); if (!b) return;
    state.person = b.dataset.person || null; render();
  });
  $("#season").addEventListener("change", e => { state.season = +e.target.value; render(); });
  $("#btn-add").addEventListener("click", () => openModal(null));
  const menu = $("#menu"), mb = $("#btn-menu");
  mb.addEventListener("click", e => { e.stopPropagation(); menu.hidden = !menu.hidden; mb.setAttribute("aria-expanded", String(!menu.hidden)); });
  document.addEventListener("click", e => { if (!menu.hidden && !menu.contains(e.target)) { menu.hidden = true; mb.setAttribute("aria-expanded", "false"); } });
  $("#btn-sync").addEventListener("click", () => { menu.hidden = true; toast("Spielplan wird abgeglichen …"); sync(true); });
  $("#btn-logout").addEventListener("click", async () => { menu.hidden = true; await store.logout(); if (DEMO) return toast("Im Demo-Modus gibt es kein Login"); showLogin(); });
  $("#modal-form").addEventListener("submit", submitModal);
  let rz; window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (state.tab === "card" && $("#modal").hidden) render(); }, 200); });
  $("#modal-form").addEventListener("change", e => {
    const f = e.currentTarget;
    if (f.dataset.mode !== "tx") return;
    const sel = f.querySelector('select[name="match_id"]'); if (!sel) return;
    if (e.target === sel) { sel.dataset.touched = "1"; return; }
    if (e.target.name === "day" && !sel.dataset.touched) { const m = autoMatch(e.target.value); sel.value = m && [...sel.options].some(o => o.value === m.id) ? m.id : ""; }
  });
  $("#modal-form").addEventListener("click", e => { const b = e.target.closest("button[data-act]"); if (b) modalAction(b.dataset.act, b.dataset.name); });
  $("#btn-me").textContent = meLabel();
  $("#btn-me").addEventListener("click", () => { menu.hidden = true; openWhoModal(); });
  $("#modal").addEventListener("click", e => { if (e.target.id === "modal") closeModal(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("#modal").hidden) closeModal(); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refresh(); });
  setInterval(() => { if (document.visibilityState === "visible") refresh(); }, 60000);
}

async function refresh() {
  if ($("#app").hidden) return;
  const busy = !$("#modal").hidden || (document.activeElement && document.activeElement.matches("select,input"));
  try { await reload(); if (!busy) render(); sync(false); }
  catch (e) { if (isAuthError(e)) showLogin(); }
}

/* ---------- Start ---------- */
function showLogin() {
  $("#app").hidden = true; $("#login").hidden = false;
  $("#pw").value = ""; $("#pw").focus();
}
async function startApp() {
  $("#login").hidden = true; $("#app").hidden = false;
  try { await reload(); }
  catch (e) { if (isAuthError(e)) return showLogin(); toast("Daten konnten nicht geladen werden"); console.error(e); }
  render();
  sync(false);
  if (!state.me) openWhoModal();
}

async function boot() {
  state.season = currentSeason();
  store = DEMO ? localStore() : supabaseStore();
  bind();
  $("#login-form").addEventListener("submit", async e => {
    e.preventDefault();
    const err = $("#login-err"); err.textContent = "";
    try { await store.login($("#pw").value); startApp(); }
    catch (x) { err.textContent = /invalid/i.test(x.message || "") ? "Passwort falsch." : "Anmeldung fehlgeschlagen."; }
  });
  try { await store.init(); }
  catch (e) { document.body.innerHTML = `<p class="empty">Verbindung zur Datenbank nicht möglich. Bitte später erneut versuchen.</p>`; return; }
  if (DEMO) { $("#demo-banner").hidden = false; return startApp(); }
  (await store.session()) ? startApp() : showLogin();
}

if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
boot();
}
