# Court Conditions: Setup Guide

Do the steps in order. About 20 minutes.

## Files and where they go

| File | Goes to | Notes |
|---|---|---|
| `index.html`, `styles.css`, `app.js`, `scoring.js`, `config.js` | GitHub repository (root) | The website |
| `supabase/functions/court-conditions/index.ts` | Pasted into Supabase (Step 3) | The Edge Function. Do not need it on GitHub, but keeping a copy there is fine |
| `court-conditions.sql` | Pasted into Supabase SQL Editor (Step 4) | Do not upload to GitHub |

`config.js` already holds the Supabase URL and publishable key from your Identity Playbook project. If Court Conditions uses a **different** Supabase project, open `config.js` and replace the two values (Supabase > Project Settings > API Keys > Publishable key; Project URL).

## Step 1: Create the secret (api_url)

1. Open your project at supabase.com.
2. Left menu: **Edge Functions**, then **Secrets** (or **Project Settings > Edge Functions > Secrets**).
3. Click **Add new secret**. Name: `api_url`  Value: `https://api.open-meteo.com/v1/forecast`
4. Save. (Exactly `api_url`, lower case.)

Optional: add `geocoding_url` = `https://geocoding-api.open-meteo.com/v1/search`. This is already the default, so you can skip it.

## Step 2: Run the SQL (optional but recommended)

SQL Editor > New query > paste all of `court-conditions.sql` > Run. It creates a locked-down cache table (no browser access). The check query at the bottom should show `rowsecurity = true`.

## Step 3: Deploy the Edge Function

Dashboard method:
1. Left menu **Edge Functions** > **Deploy a new function** > **Via Editor**.
2. Name it exactly `court-conditions`.
3. Delete the sample code, paste the whole of `index.ts`, click **Deploy**.
4. Open the function > **Details/Settings** and turn **off "Verify JWT"** (the site uses a publishable key, which is not a JWT). The function only reads public weather and validates every input. Save/redeploy if asked.

Command-line method (if you use the Supabase CLI):
```
supabase functions deploy court-conditions --no-verify-jwt
supabase secrets set api_url=https://api.open-meteo.com/v1/forecast
```

Quick test: Edge Functions > court-conditions > **Test**, method POST, body
```
{"action":"weather","locations":[{"lat":26.2886,"lon":50.1139}]}
```
You should see five measurements for Dhahran.

## Step 4: Upload the website to GitHub

1. Open your repository on github.com > **Add file > Upload files**.
2. Drag in `index.html`, `styles.css`, `app.js`, `scoring.js`, `config.js` > **Commit changes**.
   (Use a separate repository or a subfolder if this is a different project from Identity Playbook, so you do not overwrite its `index.html`, `app.js`, `styles.css` and `config.js`.)
3. Repository **Settings > Pages**: Source = Deploy from a branch, Branch = `main`, folder `/ (root)`, Save. Wait a minute.

## Step 5: Test the live site

1. Open your GitHub Pages address and hard refresh (Ctrl+Shift+R).
2. Check: five cards fill with Dhahran values, "Last updated" shows a time, the score ring appears.
3. Click Basketball, Football, Tennis: scores and wording change.
4. Click **Refresh now**: the time updates.
5. Click a Quick pick (Dubai) and search a city: both scores and a winner appear.

## If something goes wrong

| What you see | Fix |
|---|---|
| "function was not found" | The function name must be exactly `court-conditions` |
| "Supabase refused the request" | Turn off Verify JWT for the function |
| "The api_url secret is not set" | Redo Step 1, then redeploy |
| "weather service did not respond" | Open-Meteo may be briefly down. Press Try again |
| Nothing loads, console shows CORS | Redeploy the function with the exact code provided |

## What it does and how often

- Fetches live data on load, then every 15 minutes (countdown shown), plus the Refresh button and when you return to the tab after it is due.
- The function remembers a reading for 5 minutes so many visitors do not hammer Open-Meteo.
- Only the five measurements, a timestamp and a time-zone name reach the browser. The API address stays in Supabase.
- The score is a custom project score (explained on the page), not an official safety rating.
- Open-Meteo asks for attribution (done in the footer) and is free for non-commercial use.
