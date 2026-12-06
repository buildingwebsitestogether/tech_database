// Court Conditions: connection settings.
// The publishable key below is meant for browsers. It is NOT a secret.
// The real secret (api_url) lives only in Supabase and is read by the Edge Function.
//
// If Court Conditions lives in a DIFFERENT Supabase project from your Identity Playbook,
// replace the two values with that project's URL and publishable key
// (Supabase > Project Settings > API Keys).

window.COURT_CONFIG = {
  SUPABASE_URL: "https://djquzzjyzbbqjokabjpl.supabase.co",
  SUPABASE_KEY: "sb_publishable_KbTg3Cm2UZrO7Moq6nkRvg_0Y5zC7ZC",
  FUNCTION_NAME: "court-conditions",
  HOME: { name: "Dhahran", country: "Saudi Arabia", lat: 26.2886, lon: 50.1139 },
  REFRESH_MINUTES: 15
};
