// Konfiguration der Dauerkarten-App
// Solange supabaseUrl leer ist, läuft die App im Demo-Modus (Daten nur im eigenen Browser).
window.APP_CONFIG = {
  // Aus Supabase: Project Settings → API (bzw. "Connect")
  supabaseUrl: "https://lgjdlqmmcbmogswpwyqd.supabase.co",
  supabaseKey: "sb_publishable_Ngq-zbtoHrUSrYDOGVUeUg_aasNvYnd", // Publishable key (öffentlich, unkritisch)

  // E-Mail des gemeinsamen Gruppen-Logins (in Supabase unter Authentication → Users angelegt)
  loginEmail: "gruppe@dauerkarten.app",

  // OpenLigaDB: Team-ID von Borussia Dortmund und Kürzel der Wettbewerbe
  teamId: 7,
  teamName: "Dortmund",
  leagues: { BL: "bl1", DFB: "dfb", CL: "ucl" },

  // Wie oft der Spielplan automatisch abgeglichen wird (Stunden)
  syncHours: 3,

  // Mindestnutzung laut BVB (Bundesliga-Heimspiele pro Saison)
  sollBundesliga: 14
};
