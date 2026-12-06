// Court Conditions: connection settings.
// The publishable key below is meant for browsers. It is NOT a secret.
// The real secret (api_url) lives only in Supabase and is read by the Edge Function.
//
// If Court Conditions lives in a DIFFERENT Supabase project from your Identity Playbook,
// replace the two values with that project's URL and publishable key
// (Supabase > Project Settings > API Keys).

window.COURT_CONFIG = {
  SUPABASE_URL: "https://pjdgobwoopykgpfkgdhy.supabase.co",
  SUPABASE_KEY: "",
  FUNCTION_NAME: "court-conditions",
  // Paste the function's Endpoint URL here (Supabase > Edge Functions > your function > Endpoint URL).
  // When this is filled in it is used instead of SUPABASE_URL + FUNCTION_NAME. It fixes a function
  // whose URL name differs from "court-conditions", or one deployed in another Supabase project.
  FUNCTION_URL: "https://pjdgobwoopykgpfkgdhy.supabase.co/functions/v1/court-conditions",
  HOME: { name: "Dhahran", country: "Saudi Arabia", lat: 26.2886, lon: 50.1139 },
  REFRESH_MINUTES: 15
};
