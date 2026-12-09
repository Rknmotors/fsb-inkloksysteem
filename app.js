import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const C  = window.CONFIG;
const sb = createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY);

const $  = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

let ikben = null;        // { id, naam, rol }
let dagprik = null;      // rij uit "prikken" van vandaag
let kandidaten = [];     // na te kijken adressen

/* ---------------------------------------------------------- hulpjes */

const vandaagISO = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Brussels" }).format(new Date());

const uurTekst = (iso, leeg = "--:--") =>
  iso ? new Intl.DateTimeFormat("nl-BE", { timeZone: "Europe/Brussels", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : leeg;

const datumTekst = (iso) =>
  new Intl.DateTimeFormat("nl-BE", { weekday: "long", day: "numeric", month: "long" }).format(new Date(iso + "T12:00:00"));

const kmTekst = (k) => String(k ?? 0).replace(".", ",");
const minutenTekst = (m) => (m >= 60 ? `${Math.floor(m / 60)}u${String(m % 60).padStart(2, "0")}` : `${m} min`);

function afstandMeter(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const positie = () => new Promise((ja, nee) => {
  if (!navigator.geolocation) return nee(new Error("Dit toestel geeft geen locatie door."));
  navigator.geolocation.getCurrentPosition(ja, (e) => nee(new Error(
    e.code === 1 ? "Locatie is geweigerd in de browserinstellingen."
                 : "De locatie kon niet bepaald worden.")), { enableHighAccuracy: true, timeout: 12000, maximumAge: 20000 });
});

function toon(el, aan = true) { el.classList.toggle("verborgen", !aan); }
function melding(tekst, soort = "melding") {
  const p = $("#klok-melding");
  p.textContent = tekst; p.className = tekst ? soort : "melding verborgen";
}

/* ---------------------------------------------------------- aanmelden */

$("#loginformulier").addEventListener("submit", async (e) => {
  e.preventDefault();
  const fout = $("#login-fout"); toon(fout, false);
  const naam = $("#login-naam").value.trim().toLowerCase();
  const { error } = await sb.auth.signInWithPassword({
    email: naam.includes("@") ? naam : naam + (C.DOMEIN || ""),
    password: $("#login-ww").value,
  });
  if (error) { fout.textContent = "Aanmelden lukte niet. Kijk je gebruikersnaam en code na."; toon(fout, true); }
});

$("#uitloggen").addEventListener("click", async () => { await sb.auth.signOut(); location.reload(); });

sb.auth.onAuthStateChange((_e, sessie) => { if (sessie?.user) start(sessie.user); });
(async () => { const { data } = await sb.auth.getSession(); if (data.session?.user) start(data.session.user); })();

async function start(gebruiker) {
  if (ikben) return;
  const { data } = await sb.from("profielen").select("id,naam,rol,wachtwoord_gewijzigd").eq("id", gebruiker.id).single();
  ikben = data ?? { id: gebruiker.id, naam: gebruiker.email, rol: "chauffeur", wachtwoord_gewijzigd: true };

  $("#wie").textContent = ikben.naam;
  toon($("#uitloggen"), true);
  toon($("#wachtwoord-knop"), true);
  toon($("#scherm-login"), false);
  toon($("#tab-beheer"), ikben.rol === "beheerder");

  $("#klok-datum").textContent = datumTekst(vandaagISO());

  if (!ikben.wachtwoord_gewijzigd) { vraagWachtwoord(true); }
  else {
    toon($("#tabs"), true);
    naarScherm("vandaag");
    await laadDagprik();
    await laadRitVanVandaag();
  }
}

/* ---------------------------------------------------------- navigatie */

function naarScherm(naam) {
  ["vandaag", "beheer", "wachtwoord"].forEach((s) => toon($("#scherm-" + s), s === naam));
  $$("#tabs button").forEach((b) => b.classList.toggle("actief", b.dataset.scherm === naam));
  if (naam === "beheer") laadBeheer();
}
$$("#tabs button").forEach((b) => b.addEventListener("click", () => naarScherm(b.dataset.scherm)));

/* ---------------------------------------------------------- wachtwoord kiezen */

let wwVerplicht = false;

function vraagWachtwoord(verplicht) {
  wwVerplicht = verplicht;
  $("#ww-titel").textContent = verplicht ? "Kies je eigen wachtwoord" : "Wachtwoord wijzigen";
  $("#ww-uitleg").textContent = verplicht
    ? "Je bent aangemeld met je eenmalige code. Kies nu een eigen wachtwoord van minstens acht tekens."
    : "Kies een nieuw wachtwoord van minstens acht tekens.";
  $("#ww-1").value = ""; $("#ww-2").value = "";
  toon($("#ww-fout"), false);
  toon($("#ww-terug"), !verplicht);
  toon($("#tabs"), !verplicht);
  naarScherm("wachtwoord");
}

$("#wachtwoord-knop").addEventListener("click", () => vraagWachtwoord(false));
$("#ww-terug").addEventListener("click", () => { toon($("#tabs"), true); naarScherm("vandaag"); });

$("#wwformulier").addEventListener("submit", async (e) => {
  e.preventDefault();
  const fout = $("#ww-fout"); toon(fout, false);
  const een = $("#ww-1").value, twee = $("#ww-2").value;
  if (een.length < 8) { fout.textContent = "Het wachtwoord moet minstens acht tekens lang zijn."; toon(fout, true); return; }
  if (een !== twee)   { fout.textContent = "De twee wachtwoorden zijn niet hetzelfde."; toon(fout, true); return; }

  const knop = $("#wwformulier button[type=submit]");
  knop.disabled = true; knop.textContent = "Bewaren…";
  const { error } = await sb.auth.updateUser({ password: een });
  knop.disabled = false; knop.textContent = "Bewaren";
  if (error) {
    fout.textContent = "Het wachtwoord kon niet gewijzigd worden. Probeer een ander wachtwoord.";
    toon(fout, true); return;
  }
  await sb.from("profielen").update({ wachtwoord_gewijzigd: true }).eq("id", ikben.id);
  ikben.wachtwoord_gewijzigd = true;

  toon($("#tabs"), true);
  naarScherm("vandaag");
  if (wwVerplicht) { await laadDagprik(); await laadRitVanVandaag(); }
});

/* ---------------------------------------------------------- prikklok */

async function laadDagprik() {
  const { data } = await sb.from("prikken").select("*").eq("user_id", ikben.id).eq("datum", vandaagISO()).maybeSingle();
  dagprik = data ?? null;
  toonKlok();
}

function toonKlok() {
  const s = $("#uur-start"), e = $("#uur-eind");
  s.textContent = uurTekst(dagprik?.start_tijd);
  s.className = !dagprik?.start_tijd ? "rood" : dagprik.start_bron === "automatisch" ? "groen" : "oranje";
  $("#bron-start").textContent = !dagprik?.start_tijd ? "nog niet ingeklokt"
    : dagprik.start_bron === "automatisch" ? "automatisch op de parking" : "zelf ingevuld";

  e.textContent = uurTekst(dagprik?.eind_tijd);
  e.className = dagprik?.eind_tijd ? "oranje" : "rood";
  $("#bron-eind").textContent = dagprik?.eind_tijd ? "zelf ingevuld" : "nog niet uitgeklokt";

  const acties = $("#klok-acties"); acties.innerHTML = "";
  const knop = (tekst, stil, fn) => {
    const b = document.createElement("button");
    b.className = "knop" + (stil ? " stil" : "") + " groot"; b.textContent = tekst;
    b.addEventListener("click", fn); acties.appendChild(b); return b;
  };

  if (!dagprik?.start_tijd) {
    knop("Inklokken", false, inklokken);
    knop("Vergeten inklokken", true, () => tijdvraag("Startuur van vandaag", (dt) => bewaarStart(dt, "handmatig")));
  } else if (!dagprik.eind_tijd) {
    knop("Uitklokken", false, () => tijdvraag("Einduur van vandaag", bewaarEinde));
  } else {
    const uren = (new Date(dagprik.eind_tijd) - new Date(dagprik.start_tijd)) / 3600000;
    melding(`Dag afgesloten: ${uren.toFixed(2).replace(".", ",")} uur.`);
    knop("Einduur aanpassen", true, () => tijdvraag("Einduur van vandaag", bewaarEinde));
  }
}

function tijdvraag(titel, klaar) {
  const acties = $("#klok-acties"); acties.innerHTML = "";
  const nu = new Date();
  const doos = document.createElement("div");
  doos.style.cssText = "display:flex;flex-direction:column;gap:10px;width:100%";
  doos.innerHTML = `<label>${titel}<input type="time" id="tijdveld" step="60"></label>`;
  const rij = document.createElement("div"); rij.className = "knoppen";
  const ok = document.createElement("button"); ok.className = "knop groot"; ok.textContent = "Bewaren";
  const af = document.createElement("button"); af.className = "knop stil"; af.textContent = "Annuleren";
  rij.append(ok, af); doos.appendChild(rij); acties.appendChild(doos);

  const veld = $("#tijdveld");
  veld.value = `${String(nu.getHours()).padStart(2, "0")}:${String(nu.getMinutes()).padStart(2, "0")}`;
  af.addEventListener("click", toonKlok);
  ok.addEventListener("click", () => {
    if (!veld.value) return;
    const [u, m] = veld.value.split(":").map(Number);
    const dt = new Date(); dt.setHours(u, m, 0, 0);
    klaar(dt);
  });
}

async function inklokken() {
  melding("Locatie opvragen…");
  let pos;
  try { pos = await positie(); }
  catch (err) { melding(`${err.message} Gebruik "Vergeten inklokken" om je startuur zelf in te vullen.`, "fout"); return; }

  const hier = { lat: pos.coords.latitude, lon: pos.coords.longitude };
  const meter = afstandMeter(hier, C.START);
  const marge = Math.min(pos.coords.accuracy || 0, 100);

  if (meter - marge > C.ZONE_METER) {
    melding(`Je bent ongeveer ${Math.round(meter)} m van Q-Food. Automatisch inklokken werkt enkel op de parking — vul je startuur zelf in met "Vergeten inklokken".`, "fout");
    toonKlok();
    return;
  }
  const nu = new Date(); nu.setSeconds(0, 0);
  await bewaarStart(nu, "automatisch");
}

async function bewaarStart(dt, bron) {
  const rij = {
    user_id: ikben.id, datum: vandaagISO(),
    start_tijd: dt.toISOString(), start_bron: bron, start_ingevoerd_op: new Date().toISOString(),
  };
  const { error } = await sb.from("prikken").upsert(rij, { onConflict: "user_id,datum" });
  if (error) { melding("Het startuur kon niet bewaard worden. Probeer opnieuw.", "fout"); return; }
  melding(bron === "automatisch" ? "Ingeklokt op de parking van Q-Food." : "Startuur zelf ingevuld — dit komt in het oranje in het overzicht.");
  await laadDagprik();
}

async function bewaarEinde(dt) {
  if (dagprik?.start_tijd && dt < new Date(dagprik.start_tijd)) {
    melding("Het einduur kan niet vóór het startuur liggen.", "fout"); toonKlok(); return;
  }
  const { error } = await sb.from("prikken")
    .update({ eind_tijd: dt.toISOString(), eind_ingevoerd_op: new Date().toISOString() })
    .eq("user_id", ikben.id).eq("datum", vandaagISO());
  if (error) { melding("Het einduur kon niet bewaard worden.", "fout"); return; }
  melding(""); await laadDagprik();
}

/* ---------------------------------------------------------- adressen uit een foto */

const stap = (naam) => ["foto", "typen", "nakijken", "route"].forEach((s) => toon($("#stap-" + s), s === naam));

$("#zelf-typen").addEventListener("click", () => stap("typen"));
$("#typen-terug").addEventListener("click", () => stap("foto"));
$("#nakijken-terug").addEventListener("click", () => stap("foto"));
$("#nieuwe-rit").addEventListener("click", () => { kandidaten = []; stap("foto"); });

$("#typen-verder").addEventListener("click", () => {
  const gevonden = parseAdressen($("#zelf-tekst").value);
  kandidaten = gevonden.length ? gevonden : $("#zelf-tekst").value.split(/\r?\n/).map(schoon).filter(Boolean).map((a) => ({ naam: "", adres: a }));
  toonNakijken();
});

$("#foto").addEventListener("change", async (e) => {
  const bestand = e.target.files?.[0];
  e.target.value = "";
  if (!bestand) return;

  const balk = $("#ocr-voortgang");
  toon(balk, true);
  const zet = (p, t) => { balk.firstElementChild.style.setProperty("--p", p + "%"); balk.querySelector("span").textContent = t; };
  zet(5, "Foto inlezen…");

  try {
    const { data } = await Tesseract.recognize(bestand, "nld", {
      workerPath: "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/worker.min.js",
      corePath:   "https://cdn.jsdelivr.net/npm/tesseract.js-core@5",
      langPath:   "https://tessdata.projectnaptha.com/4.0.0",
      logger: (m) => { if (m.status === "recognizing text") zet(20 + Math.round(m.progress * 75), "Tekst herkennen…"); },
    });
    kandidaten = parseAdressen(data.text);
    toon(balk, false);
    if (!kandidaten.length) {
      $("#zelf-tekst").value = data.text.trim();
      stap("typen");
      return;
    }
    toonNakijken();
  } catch (err) {
    toon(balk, false);
    $("#zelf-tekst").value = "";
    stap("typen");
  }
});

const schoon = (r) => r.replace(/[|_•·]+/g, " ").replace(/\s{2,}/g, " ").trim();
const nrSchoon = (s) => s.replace(/\s+/g, " ").replace(/\s*\/\s*/g, "/").trim();
const naamSchoon = (s) => s.replace(/^\s*\d+\s*[.)\-:]\s*/, "").replace(/^[-–—•]\s*/, "").replace(/[,;]\s*$/, "").trim();

function parseAdressen(ruw) {
  const regels = (ruw || "").split(/\r?\n/).map(schoon).filter((r) => r.length > 1);
  const uit = [], gebruikt = new Set();
  const nummer = String.raw`\d+\s*[A-Za-z]?(?:\s*(?:bus|bus\.|b|\/)\s*\d+[A-Za-z]?)?`;
  const straatOpEind = new RegExp(String.raw`([A-Za-zÀ-ÿ'’.\- ]{3,45}?)\s+(${nummer})$`);

  for (let i = 0; i < regels.length; i++) {
    const r = regels[i];
    const pc = r.match(/\b([1-9]\d{3})\s+([A-Za-zÀ-ÿ'’.\- ]{2,40})/);
    if (!pc) continue;
    const gemeente = pc[2].replace(/[,;].*$/, "").trim();
    const voor = naamSchoon(r.slice(0, pc.index));
    let adres = null, naam = "", naamIndex = null;

    const zelfde = voor.match(straatOpEind);
    if (zelfde) {
      adres = `${zelfde[1].trim()} ${nrSchoon(zelfde[2])}, ${pc[1]} ${gemeente}`;
      const rest = naamSchoon(voor.slice(0, zelfde.index));
      if (rest.length > 1) naam = rest; else naamIndex = i - 1;
    } else if (i > 0 && !gebruikt.has(i - 1)) {
      const vorige = regels[i - 1].match(new RegExp(String.raw`^(.*?[A-Za-zÀ-ÿ.])\s*,?\s*(${nummer})$`));
      if (vorige) {
        adres = `${naamSchoon(vorige[1]).trim()} ${nrSchoon(vorige[2])}, ${pc[1]} ${gemeente}`;
        gebruikt.add(i - 1); naamIndex = i - 2;
      }
    }
    if (!adres) continue;

    if (!naam && naamIndex !== null && naamIndex >= 0 && !gebruikt.has(naamIndex)) {
      const kand = naamSchoon(regels[naamIndex]);
      if (kand && kand.length <= 45 && /[A-Za-zÀ-ÿ]{2}/.test(kand) && !/\b[1-9]\d{3}\b/.test(kand) && !straatOpEind.test(kand)) {
        naam = kand; gebruikt.add(naamIndex);
      }
    }
    gebruikt.add(i);
    uit.push({ naam, adres });
  }
  return uit;
}

/* ---------------------------------------------------------- nakijken */

function toonNakijken() {
  const lijst = $("#lijst"); lijst.innerHTML = "";
  kandidaten.forEach((k, i) => lijst.appendChild(regelVeld(k, i)));
  toon($("#bereken-fout"), false);
  stap("nakijken");
}

function regelVeld(k, i) {
  const rij = document.createElement("div"); rij.className = "regel";
  const velden = document.createElement("div"); velden.className = "velden";
  const naam = document.createElement("input");
  naam.type = "text"; naam.placeholder = "Naam (mag leeg)"; naam.value = k.naam || "";
  naam.addEventListener("input", () => { kandidaten[i].naam = naam.value; });
  const adres = document.createElement("input");
  adres.type = "text"; adres.placeholder = "Straat nummer, postcode gemeente"; adres.value = k.adres || "";
  adres.addEventListener("input", () => { kandidaten[i].adres = adres.value; });
  velden.append(naam, adres);
  const weg = document.createElement("button");
  weg.className = "weg"; weg.type = "button"; weg.textContent = "×"; weg.title = "Verwijderen";
  weg.addEventListener("click", () => { kandidaten.splice(i, 1); toonNakijken(); });
  rij.append(velden, weg);
  return rij;
}

$("#regel-bij").addEventListener("click", () => { kandidaten.push({ naam: "", adres: "" }); toonNakijken(); });

/* ---------------------------------------------------------- route */

$("#bereken").addEventListener("click", async () => {
  const stops = kandidaten.filter((k) => (k.adres || "").trim().length > 3);
  const fout = $("#bereken-fout"); toon(fout, false);
  if (!stops.length) { fout.textContent = "Vul minstens één adres in."; toon(fout, true); return; }

  const knop = $("#bereken"); knop.disabled = true; knop.textContent = "Berekenen…";
  try {
    const { data, error } = await sb.functions.invoke("route", { body: { stops } });
    if (error) throw new Error("De routeservice antwoordde niet.");
    if (data?.fout) throw new Error(data.fout);
    await bewaarRit(data);
    toonRoute(data);
  } catch (err) {
    fout.textContent = err.message || "De route kon niet berekend worden.";
    toon(fout, true);
  } finally {
    knop.disabled = false; knop.textContent = "Route berekenen";
  }
});

function wazeLink(lat, lon) {
  return `https://waze.com/ul?ll=${lat},${lon}&navigate=yes&utm_source=fsb-inkloksysteem`;
}

function toonRoute(r) {
  const klanten = r.stops.filter((s) => !s.is_eindpunt);
  $("#tot-stops").textContent = klanten.length;
  $("#tot-km").textContent = kmTekst(r.totaal_km);
  $("#tot-tijd").textContent = minutenTekst(r.totaal_min);

  const ol = $("#route"); ol.innerHTML = "";
  r.stops.forEach((s, i) => {
    const li = document.createElement("li");
    if (s.is_eindpunt) li.className = "eind";
    const nr = document.createElement("div");
    nr.className = "nummer" + (s.is_eindpunt ? " vlag" : "");
    nr.textContent = s.is_eindpunt ? "⚑" : String(i + 1);
    const info = document.createElement("div"); info.className = "stopinfo";
    const b = document.createElement("b"); b.textContent = s.naam || s.gevonden_adres || s.adres;
    const sp = document.createElement("span");
    sp.textContent = `${s.gevonden_adres || s.adres} · ${kmTekst(s.km_vanaf_vorige)} km · ${minutenTekst(s.min_vanaf_vorige)}`;
    info.append(b, sp);
    const a = document.createElement("a");
    a.className = "rijknop"; a.href = wazeLink(s.lat, s.lon); a.rel = "noopener"; a.textContent = "Rijden";
    li.append(nr, info, a);
    ol.appendChild(li);
  });

  const noten = [`Start: ${C.START.naam}, ${C.START.adres}.`];
  if (!r.exact) noten.push("Bij meer dan 13 klanten wordt de volgorde benaderd in plaats van exact berekend.");
  if (r.mislukt?.length) noten.push(`Niet teruggevonden en dus niet in de rit: ${r.mislukt.map((m) => m.adres).join("; ")}.`);
  $("#route-noot").textContent = noten.join(" ");
  stap("route");
}

async function bewaarRit(r) {
  const { data: rit, error } = await sb.from("ritten")
    .insert({ user_id: ikben.id, datum: vandaagISO(), totaal_km: r.totaal_km, totaal_min: r.totaal_min })
    .select("id").single();
  if (error || !rit) return;
  const rijen = r.stops.map((s, i) => ({
    rit_id: rit.id, volgorde: i + 1, naam: s.naam, adres: s.gevonden_adres || s.adres,
    lat: s.lat, lon: s.lon, km_vanaf_vorige: s.km_vanaf_vorige, min_vanaf_vorige: s.min_vanaf_vorige,
  }));
  await sb.from("stops").insert(rijen);
}

async function laadRitVanVandaag() {
  const { data: ritten } = await sb.from("ritten")
    .select("id,totaal_km,totaal_min").eq("user_id", ikben.id).eq("datum", vandaagISO())
    .order("aangemaakt_op", { ascending: false }).limit(1);
  const rit = ritten?.[0];
  if (!rit) return;
  const { data: stops } = await sb.from("stops").select("*").eq("rit_id", rit.id).order("volgorde");
  if (!stops?.length) return;
  toonRoute({
    totaal_km: rit.totaal_km, totaal_min: rit.totaal_min, exact: true, mislukt: [],
    stops: stops.map((s, i) => ({
      naam: s.naam, adres: s.adres, gevonden_adres: s.adres, lat: s.lat, lon: s.lon,
      km_vanaf_vorige: s.km_vanaf_vorige, min_vanaf_vorige: s.min_vanaf_vorige,
      is_eindpunt: i === stops.length - 1,
    })),
  });
}

/* ---------------------------------------------------------- beheer */

const maandVeld = $("#maand");
maandVeld.value = vandaagISO().slice(0, 7);
maandVeld.addEventListener("change", laadBeheer);

let beheerRijen = [];

async function laadBeheer() {
  if (ikben?.rol !== "beheerder") return;
  const [jaar, maand] = maandVeld.value.split("-").map(Number);
  const van = `${jaar}-${String(maand).padStart(2, "0")}-01`;
  const tot = new Date(Date.UTC(jaar, maand, 0)).toISOString().slice(0, 10);

  const [{ data: mensen }, { data: prikken }] = await Promise.all([
    sb.from("profielen").select("id,naam,rol"),
    sb.from("prikken").select("*").gte("datum", van).lte("datum", tot).order("datum", { ascending: false }),
  ]);

  const naamVan = Object.fromEntries((mensen ?? []).map((m) => [m.id, m.naam]));
  beheerRijen = (prikken ?? []).map((p) => ({ ...p, naam: naamVan[p.user_id] ?? "Onbekend" }));

  const open = beheerRijen.filter((p) => !p.start_tijd || !p.eind_tijd).length;
  const melder = $("#openstaand");
  melder.textContent = open ? `${open} ${open === 1 ? "dag" : "dagen"} nog niet volledig ingevuld.` : "";
  toon(melder, open > 0);

  const tb = $("#urentabel").querySelector("tbody"); tb.innerHTML = "";
  const kop = document.createElement("tr");
  kop.innerHTML = "<th>Naam</th><th>Start</th><th>Einde</th><th>Uren</th><th></th>";
  tb.appendChild(kop);

  let vorigeDatum = null;
  for (const p of beheerRijen) {
    if (p.datum !== vorigeDatum) {
      vorigeDatum = p.datum;
      const dag = document.createElement("tr"); dag.className = "dagkop";
      const td = document.createElement("td"); td.colSpan = 5; td.textContent = datumTekst(p.datum);
      dag.appendChild(td); tb.appendChild(dag);
    }

    const tr = document.createElement("tr");
    const uren = p.start_tijd && p.eind_tijd
      ? ((new Date(p.eind_tijd) - new Date(p.start_tijd)) / 3600000).toFixed(2).replace(".", ",")
      : "—";
    const cel = (tekst, klasse) => { const td = document.createElement("td"); td.textContent = tekst; if (klasse) td.className = klasse; return td; };

    tr.appendChild(cel(p.naam));
    tr.appendChild(cel(uurTekst(p.start_tijd), "tijd " + (!p.start_tijd ? "rood" : p.start_bron === "automatisch" ? "groen" : "oranje")));
    tr.appendChild(cel(uurTekst(p.eind_tijd), "tijd " + (p.eind_tijd ? "oranje" : "rood")));
    tr.appendChild(cel(uren, "tijd"));

    const td = document.createElement("td");
    if (!p.bevestigd_op && (p.start_bron === "handmatig" || !p.start_tijd || !p.eind_tijd)) {
      const b = document.createElement("button");
      b.className = "knop stil klein-knop"; b.textContent = "OK"; b.title = "Bevestigen";
      b.addEventListener("click", async () => {
        await sb.from("prikken").update({ bevestigd_door: ikben.id, bevestigd_op: new Date().toISOString() }).eq("id", p.id);
        laadBeheer();
      });
      td.appendChild(b);
    } else if (p.bevestigd_op) {
      td.textContent = "✓"; td.className = "klein";
    }
    tr.appendChild(td);
    tb.appendChild(tr);
  }
}

$("#export").addEventListener("click", () => {
  const kop = ["datum", "naam", "start", "bron start", "einde", "uren", "bevestigd"];
  const regels = beheerRijen.map((p) => [
    p.datum, p.naam, uurTekst(p.start_tijd, ""), p.start_bron ?? "ontbreekt", uurTekst(p.eind_tijd, ""),
    p.start_tijd && p.eind_tijd ? ((new Date(p.eind_tijd) - new Date(p.start_tijd)) / 3600000).toFixed(2).replace(".", ",") : "",
    p.bevestigd_op ? "ja" : "nee",
  ]);
  const csv = [kop, ...regels].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\r\n");
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `uren-${maandVeld.value}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});

/* ---------------------------------------------------------- app op startscherm */

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
