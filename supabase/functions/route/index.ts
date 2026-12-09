// ============================================================
//  Supabase Edge Function "route"
//  Zet klantadressen om in coordinaten, haalt de rijtijdmatrix op
//  en berekent de kortste rit van Q-Food Lokeren langs alle klanten
//  naar het wagenpark in Waasmunster.
//
//  Vereist een secret:  ORS_API_KEY  (gratis via openrouteservice.org)
// ============================================================

const START = { naam: "Q-Food",     adres: "Moortelstraat 21, 9160 Lokeren",      lat: 51.083252, lon: 4.000717 };
const EINDE = { naam: "Wagenpark",  adres: "Hollandsemolen 6, 9250 Waasmunster",  lat: 51.112536, lon: 4.090652 };

const MAX_STOPS   = 20;   // matrixgrootte blijft zo ruim binnen de gratis limieten
const MAX_EXACT   = 13;   // tot hier wordt de volgorde exact berekend

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function antwoord(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

// ---------- coordinaten uit een antwoord vissen, hoe het ook heet ----------

function haalLatLon(obj: Record<string, unknown> | undefined | null): { lat: number; lon: number } | null {
  if (!obj) return null;
  const latKey = Object.keys(obj).find((k) => /^lat/i.test(k));
  const lonKey = Object.keys(obj).find((k) => /^(lon|lng)/i.test(k));
  if (!latKey || !lonKey) return null;
  const lat = Number(obj[latKey]);
  const lon = Number(obj[lonKey]);
  if (!isFinite(lat) || !isFinite(lon)) return null;
  // Ruwe controle: ligt het punt in of rond Belgie?
  if (lat < 49 || lat > 52 || lon < 2 || lon > 7) return null;
  return { lat, lon };
}

// ---------- 1. Vlaams adressenregister (gratis, geen sleutel) ----------

async function geocodeVlaanderen(adres: string) {
  const url = "https://geo.api.vlaanderen.be/geolocation/v4/Location?q=" + encodeURIComponent(adres);
  const r = await fetch(url, { headers: { Accept: "application/json" } });
  if (!r.ok) return null;
  const j = await r.json();
  const hit = j?.LocationResult?.[0];
  if (!hit) return null;
  const punt = haalLatLon(hit.Location) ?? haalLatLon(hit);
  if (!punt) return null;
  return {
    ...punt,
    gevonden: hit.FormattedAddress ?? hit.formattedAddress ??
      [hit.Thoroughfarename, hit.Housenumber, hit.Zipcode, hit.Municipality].filter(Boolean).join(" "),
    bron: "adressenregister" as const,
  };
}

// ---------- 2. Terugval voor Brussel en Wallonie ----------

async function geocodeOrs(adres: string, key: string) {
  const url = "https://api.openrouteservice.org/geocode/search?api_key=" + encodeURIComponent(key) +
    "&boundary.country=BE&size=1&text=" + encodeURIComponent(adres);
  const r = await fetch(url);
  if (!r.ok) return null;
  const j = await r.json();
  const f = j?.features?.[0];
  const c = f?.geometry?.coordinates;
  if (!Array.isArray(c) || c.length < 2) return null;
  const lat = Number(c[1]), lon = Number(c[0]);
  if (!isFinite(lat) || !isFinite(lon)) return null;
  return { lat, lon, gevonden: f?.properties?.label ?? adres, bron: "openrouteservice" as const };
}

// ---------- 3. Rijtijd- en afstandsmatrix ----------

async function matrix(punten: { lat: number; lon: number }[], key: string) {
  const r = await fetch("https://api.openrouteservice.org/v2/matrix/driving-car", {
    method: "POST",
    headers: { Authorization: key, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      locations: punten.map((p) => [p.lon, p.lat]),
      metrics: ["duration", "distance"],
      units: "m",
    }),
  });
  if (!r.ok) {
    const tekst = await r.text();
    throw new Error("Routeservice gaf een fout (" + r.status + "): " + tekst.slice(0, 200));
  }
  const j = await r.json();
  if (!j?.durations) throw new Error("Routeservice gaf geen rijtijden terug.");
  return { duur: j.durations as number[][], afstand: (j.distances ?? null) as number[][] | null };
}

// ---------- 4. Kortste volgorde ----------
//  Knoop 0 = Q-Food, 1..n = klanten, n+1 = wagenpark.
//  Tot MAX_EXACT klanten exact (Held-Karp), daarboven dichtstbijzijnde buur + 2-opt.

function exacteVolgorde(d: number[][], n: number): number[] {
  const einde = n + 1;
  const volle = 1 << n;
  const dp: Float64Array[] = [];
  const vorige: Int8Array[] = [];
  for (let s = 0; s < volle; s++) {
    dp.push(new Float64Array(n).fill(Infinity));
    vorige.push(new Int8Array(n).fill(-1));
  }
  for (let j = 0; j < n; j++) dp[1 << j][j] = d[0][j + 1];

  for (let s = 1; s < volle; s++) {
    for (let j = 0; j < n; j++) {
      if (!(s & (1 << j)) || dp[s][j] === Infinity) continue;
      const basis = dp[s][j];
      for (let k = 0; k < n; k++) {
        if (s & (1 << k)) continue;
        const ns = s | (1 << k);
        const kost = basis + d[j + 1][k + 1];
        if (kost < dp[ns][k]) { dp[ns][k] = kost; vorige[ns][k] = j; }
      }
    }
  }
  let beste = Infinity, laatste = 0;
  for (let j = 0; j < n; j++) {
    const kost = dp[volle - 1][j] + d[j + 1][einde];
    if (kost < beste) { beste = kost; laatste = j; }
  }
  const orde: number[] = [];
  let s = volle - 1, j = laatste;
  while (j >= 0) { orde.push(j); const p = vorige[s][j]; s ^= (1 << j); j = p; }
  return orde.reverse();
}

function benaderdeVolgorde(d: number[][], n: number): number[] {
  const einde = n + 1;
  const over = new Set<number>();
  for (let i = 0; i < n; i++) over.add(i);
  const orde: number[] = [];
  let hier = 0;
  while (over.size) {
    let beste = -1, kort = Infinity;
    for (const i of over) if (d[hier][i + 1] < kort) { kort = d[hier][i + 1]; beste = i; }
    orde.push(beste); over.delete(beste); hier = beste + 1;
  }
  const kost = (o: number[]) => {
    let t = d[0][o[0] + 1];
    for (let i = 0; i < o.length - 1; i++) t += d[o[i] + 1][o[i + 1] + 1];
    return t + d[o[o.length - 1] + 1][einde];
  };
  let verbeterd = true;
  while (verbeterd) {
    verbeterd = false;
    for (let a = 0; a < orde.length - 1; a++) {
      for (let b = a + 1; b < orde.length; b++) {
        const kandidaat = orde.slice(0, a).concat(orde.slice(a, b + 1).reverse(), orde.slice(b + 1));
        if (kost(kandidaat) < kost(orde) - 0.5) { orde.splice(0, orde.length, ...kandidaat); verbeterd = true; }
      }
    }
  }
  return orde;
}

// ---------- Verzoek ----------

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return antwoord({ fout: "Alleen POST." }, 405);

  const key = Deno.env.get("ORS_API_KEY");
  if (!key) return antwoord({ fout: "ORS_API_KEY ontbreekt in de instellingen van de functie." }, 500);

  let body: { stops?: { naam?: string; adres?: string }[] };
  try { body = await req.json(); } catch { return antwoord({ fout: "Ongeldige aanvraag." }, 400); }

  const ingave = (body.stops ?? [])
    .map((s) => ({ naam: (s.naam ?? "").trim(), adres: (s.adres ?? "").trim() }))
    .filter((s) => s.adres.length > 3);

  if (!ingave.length) return antwoord({ fout: "Geen adressen ontvangen." }, 400);
  if (ingave.length > MAX_STOPS) return antwoord({ fout: `Maximaal ${MAX_STOPS} klanten per rit.` }, 400);

  // Adressen omzetten naar coordinaten
  const gevonden: { naam: string; adres: string; gevonden: string; lat: number; lon: number; bron: string }[] = [];
  const mislukt: { naam: string; adres: string }[] = [];

  for (const s of ingave) {
    let p = null;
    try { p = await geocodeVlaanderen(s.adres); } catch { /* terugval hieronder */ }
    if (!p) { try { p = await geocodeOrs(s.adres, key); } catch { /* niets */ } }
    if (p) gevonden.push({ naam: s.naam, adres: s.adres, ...p });
    else mislukt.push(s);
  }

  if (!gevonden.length) {
    return antwoord({ fout: "Geen enkel adres kon teruggevonden worden.", mislukt }, 422);
  }

  // Matrix opvragen
  const punten = [START, ...gevonden, EINDE];
  let d: number[][], afstand: number[][] | null;
  try { const m = await matrix(punten, key); d = m.duur; afstand = m.afstand; }
  catch (e) { return antwoord({ fout: String((e as Error).message) }, 502); }

  const n = gevonden.length;
  const orde = n <= MAX_EXACT ? exacteVolgorde(d, n) : benaderdeVolgorde(d, n);
  const exact = n <= MAX_EXACT;

  // Rit samenstellen
  const rij = [0, ...orde.map((i) => i + 1), n + 1];
  const stops = [];
  let totMin = 0, totKm = 0;

  for (let k = 1; k < rij.length; k++) {
    const van = rij[k - 1], naar = rij[k];
    const sec = d[van][naar] ?? 0;
    const m = afstand ? (afstand[van][naar] ?? 0) : 0;
    totMin += sec / 60;
    totKm += m / 1000;
    const doel = punten[naar];
    stops.push({
      naam: doel.naam || null,
      adres: doel.adres,
      gevonden_adres: (doel as { gevonden?: string }).gevonden ?? doel.adres,
      lat: doel.lat,
      lon: doel.lon,
      bron: (doel as { bron?: string }).bron ?? "vast",
      min_vanaf_vorige: Math.round(sec / 60),
      km_vanaf_vorige: Math.round(m / 100) / 10,
      is_eindpunt: naar === n + 1,
    });
  }

  return antwoord({
    start: START,
    stops,
    totaal_min: Math.round(totMin),
    totaal_km: Math.round(totKm * 10) / 10,
    exact,
    mislukt,
  });
});
