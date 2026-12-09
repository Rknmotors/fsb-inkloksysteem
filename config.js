// ============================================================
//  Vul hier de twee waarden van je Supabase-project in.
//  Project settings -> API -> Project URL en anon public key.
//  Deze anon-sleutel mag publiek staan: de rechten liggen in de database.
// ============================================================
window.CONFIG = {
  SUPABASE_URL: "https://JOUWPROJECT.supabase.co",
  SUPABASE_ANON_KEY: "JOUW-ANON-KEY",

  // Vaste punten van de rit — hoeven niet gewijzigd te worden.
  START: { naam: "Q-Food",    adres: "Moortelstraat 21, 9160 Lokeren",     lat: 51.083252, lon: 4.000717 },
  EINDE: { naam: "Wagenpark", adres: "Hollandsemolen 6, 9250 Waasmunster", lat: 51.112536, lon: 4.090652 },

  // Binnen hoeveel meter van Q-Food mag automatisch ingeklokt worden.
  ZONE_METER: 150,

  // Chauffeurs melden aan met hun voornaam; de app plakt dit er intern achter.
  // Heb je later echte e-mailadressen, dan vervang je dit door "" en typen ze hun adres.
  DOMEIN: "@fsb.local",
};
