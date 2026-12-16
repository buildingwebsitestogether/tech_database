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
  FUNCTION_NAME: "court-conditions",// Supabase project connection.
// This publishable key is intended for browser use.
// Keep database and Storage Row-Level Security policies enabled.

const SUPABASE_URL = "https://djquzzjyzbbqjokabjpl.supabase.co";

const SUPABASE_ANON_KEY = "sb_publishable_KbTg3Cm2UZrO7Moq6nkRvg_0Y5zC7ZC";

// OPTIONAL - Playbook Intelligence. Leave empty to use the standard address
//   <SUPABASE_URL>/functions/v1/identity-playbook-intelligence
// Only fill this in if Supabase gave your function a different web address.
const INTELLIGENCE_FUNCTION_URL = "";
  // Paste the function's Endpoint URL here (Supabase > Edge Functions > your function > Endpoint URL).
  // When this is filled in it is used instead of SUPABASE_URL + FUNCTION_NAME. It fixes a function
  // whose URL name differs from "court-conditions", or one deployed in another Supabase project.
  FUNCTION_URL: "https://pjdgobwoopykgpfkgdhy.supabase.co/functions/v1/bright-action",
  HOME: { name: "Dhahran", country: "Saudi Arabia", lat: 26.2886, lon: 50.1139 },
  REFRESH_MINUTES: 15
};
