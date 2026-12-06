/* ============================================================
   COURT CONDITIONS: dashboard logic
   - Calls the Supabase Edge Function "court-conditions" (the only place Open-Meteo is called).
   - Refreshes every 15 minutes, shows when data was last updated.
   - Scores come from scoring.js (window.CourtScoring).
   ============================================================ */
(function () {
  "use strict";

  const CFG = window.COURT_CONFIG;
  const Scoring = window.CourtScoring;
  const REFRESH_MS = (CFG.REFRESH_MINUTES || 15) * 60 * 1000;
  const SPORT_KEYS = ["basketball", "football", "tennis"];
  const QUICK_PICKS = [
    { name: "Riyadh", country: "Saudi Arabia", lat: 24.7136, lon: 46.6753 },
    { name: "Doha", country: "Qatar", lat: 25.2854, lon: 51.531 },
    { name: "Dubai", country: "United Arab Emirates", lat: 25.2048, lon: 55.2708 },
    { name: "London", country: "United Kingdom", lat: 51.5074, lon: -0.1278 },
    { name: "New York", country: "United States", lat: 40.7128, lon: -74.006 }
  ];

  const ICONS = {
    temp: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0z"/><path d="M12 9v7"/></svg>',
    feels: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    humidity: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3s6 6.2 6 10.5a6 6 0 0 1-12 0C6 9.2 12 3 12 3z"/></svg>',
    wind: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8h10a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h7a2.5 2.5 0 1 1-2.5 2.5"/></svg>',
    precip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 15a4.5 4.5 0 0 1-.5-9A6 6 0 0 1 18 7.5a3.8 3.8 0 0 1-.5 7.5"/><path d="M8 19l-1 2M12 18l-1 3M16 19l-1 2"/></svg>'
  };

  /* what each card shows: label, value, unit, matching factor key */
  const METRICS = [
    { key: "temp", factor: "temp", label: "Temperature", field: "temperature", unit: "°C", decimals: 1, sub: () => "Air temperature at 2 m" },
    { key: "feels", factor: "feels", label: "Feels like", field: "feels_like", unit: "°C", decimals: 1,
      sub: r => { const d = Math.round((r.feels_like - r.temperature) * 10) / 10; return d === 0 ? "Same as the air temperature" : `${Math.abs(d)}°C ${d > 0 ? "warmer" : "cooler"} than the air`; } },
    { key: "humidity", factor: "humidity", label: "Humidity", field: "humidity", unit: "%", decimals: 0, sub: () => "Relative humidity at 2 m" },
    { key: "wind", factor: "wind", label: "Wind speed", field: "wind_speed", unit: "km/h", decimals: 1, sub: () => "Measured at 10 m" },
    { key: "precip", factor: "precip", label: "Precipitation", field: "precipitation", unit: "mm", decimals: 1, sub: () => "Current rain, showers or snow" }
  ];

  const state = {
    sport: "basketball",
    home: { reading: null, error: "", stale: false },
    other: { place: null, reading: null, error: "", loading: false },
    lastFetched: null,   // Date: when the dashboard last received data
    nextAt: 0,           // ms timestamp of the next automatic refresh
    loading: false,
    everLoaded: false
  };

  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const placeLabel = p => [p.name, p.admin1 && p.admin1 !== p.name ? p.admin1 : "", p.country].filter(Boolean).join(", ");
  const fmt = (n, d) => Number(n).toFixed(d);

  function store(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* storage can be blocked */ } }
  function recall(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }

  /* ---------- talking to the Edge Function ---------- */
  // If config.js has FUNCTION_URL, use it exactly as pasted from Supabase; otherwise build it from the project URL and name.
  const FUNCTION_URL = (CFG.FUNCTION_URL && /^https:\/\//.test(CFG.FUNCTION_URL.trim()))
    ? CFG.FUNCTION_URL.trim().replace(/\/+$/, "")
    : `${CFG.SUPABASE_URL}/functions/v1/${CFG.FUNCTION_NAME}`;

  /* The browser reports every blocked request as the same vague "network error".
     This works out which of the usual causes it really is, so the message is useful. */
  async function explainNetworkFailure() {
    try {
      const r = await fetch(FUNCTION_URL, { method: "GET", cache: "no-store" });
      if (r.status === 405 || r.ok) {
        return "The function is deployed, but this request was blocked. In Supabase open the court-conditions function, turn Verify JWT off, then redeploy it.";
      }
      if (r.status === 401 || r.status === 403) {
        return "Supabase answered 401. In Supabase open the court-conditions function and turn Verify JWT off.";
      }
    } catch (e) { /* the browser could not read the reply; keep diagnosing */ }
    try {
      await fetch(FUNCTION_URL, { method: "GET", mode: "no-cors", cache: "no-store" });
      return "Supabase is reachable, but the court-conditions function did not answer with the right permissions. Check that the function is deployed with exactly that name and that Verify JWT is turned off.";
    } catch (e) {
      return `Could not reach ${FUNCTION_URL}. Check your internet connection and the address in config.js.`;
    }
  }

  async function callFunction(body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(FUNCTION_URL, {
        method: "POST",
        headers: CFG.SUPABASE_KEY
          ? { "Content-Type": "application/json", apikey: CFG.SUPABASE_KEY, Authorization: `Bearer ${CFG.SUPABASE_KEY}` }
          : { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      let data = null;
      try { data = await response.json(); } catch (e) { /* not JSON */ }
      if (!response.ok && !(data && Array.isArray(data.results))) {
        if (response.status === 404) throw new Error("The court-conditions function was not found. Check that it is deployed with exactly that name.");
        if (response.status === 401 || response.status === 403) throw new Error("Supabase refused the request. Turn off “Verify JWT” for the function (see the setup guide).");
        throw new Error((data && data.error) || `The service answered with status ${response.status}.`);
      }
      return data;
    } catch (error) {
      if (error.name === "AbortError") throw new Error("The weather service took too long to answer.");
      if (error instanceof TypeError) throw new Error(await explainNetworkFailure());
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  /* ---------- loading data ---------- */
  async function loadAll(manual) {
    if (state.loading) return;
    state.loading = true;
    state.nextAt = Date.now() + REFRESH_MS;
    renderStatus();
    const locations = [{ lat: CFG.HOME.lat, lon: CFG.HOME.lon }];
    if (state.other.place) locations.push({ lat: state.other.place.lat, lon: state.other.place.lon });
    try {
      const data = await callFunction({ action: "weather", locations });
      const results = Array.isArray(data.results) ? data.results : [];
      const home = results[0];
      if (home && home.ok && Scoring.validReading(home)) {
        state.home = { reading: home, error: "", stale: false };
        state.lastFetched = new Date();
        state.everLoaded = true;
      } else {
        throw new Error((home && home.error) || "The weather service did not return the five measurements.");
      }
      if (state.other.place) {
        const other = results[1];
        if (other && other.ok && Scoring.validReading(other)) { state.other.reading = other; state.other.error = ""; }
        else { state.other.error = `Could not load live weather for ${state.other.place.name}.`; }
      }
    } catch (error) {
      state.home.error = error.message;
      state.home.stale = !!state.home.reading;
    } finally {
      state.loading = false;
      renderAll();
    }
  }

  async function loadOther() {
    if (!state.other.place) return;
    state.other.loading = true; state.other.error = ""; state.other.reading = null;
    renderCompare();
    try {
      const data = await callFunction({ action: "weather", locations: [{ lat: state.other.place.lat, lon: state.other.place.lon }] });
      const r = data.results && data.results[0];
      if (r && r.ok && Scoring.validReading(r)) state.other.reading = r;
      else state.other.error = `Could not load live weather for ${state.other.place.name}.`;
    } catch (error) {
      state.other.error = error.message;
    } finally {
      state.other.loading = false;
      renderCompare();
    }
  }

  /* ---------- rendering ---------- */
  function renderAll() {
    renderStatus(); renderSports(); renderMetrics(); renderScore(); renderCompare();
  }

  function formatLocal(date, timeZone) {
    try {
      return new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone }).format(date);
    } catch (e) {
      return date.toLocaleString();
    }
  }

  function renderStatus() {
    const dot = $("liveDot"), last = $("lastUpdated"), next = $("nextUpdate"), btn = $("refreshButton"), loading = $("loadingBar");
    const box = $("errorBox");
    btn.disabled = state.loading;
    btn.classList.toggle("spinning", state.loading);
    btn.querySelector("span").textContent = state.loading ? "Updating…" : "Refresh now";
    loading.hidden = !(state.loading && !state.everLoaded);

    if (state.lastFetched) {
      const reading = state.home.reading;
      const obs = reading && reading.observed_at ? ` · measured ${formatLocal(new Date(reading.observed_at), reading.timezone)} Dhahran time` : "";
      last.textContent = `${formatLocal(state.lastFetched)}${obs}`;
    } else {
      last.textContent = state.loading ? "loading…" : "no data yet";
    }
    dot.className = "dot" + (state.home.error ? " stale" : state.lastFetched ? " live" : "");

    if (state.loading) next.textContent = "Updating now…";
    else {
      const secs = Math.max(0, Math.round((state.nextAt - Date.now()) / 1000));
      next.textContent = state.nextAt ? `Next automatic update in ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` : "Updates automatically every 15 minutes";
    }

    if (state.home.error) {
      box.hidden = false;
      box.classList.toggle("warn", state.home.stale);
      $("errorTitle").textContent = state.home.stale ? "Couldn't refresh. Showing the last data we received." : "We couldn't load the weather.";
      $("errorText").textContent = state.home.error;
    } else {
      box.hidden = true;
    }
  }

  function evaluateHome(sport) {
    return state.home.reading ? Scoring.evaluate(sport, state.home.reading) : null;
  }

  function renderSports() {
    $("sportPills").innerHTML = SPORT_KEYS.map(key => {
      const s = Scoring.SPORTS[key], ev = evaluateHome(key);
      return `<button type="button" class="pill" data-sport="${key}" aria-pressed="${key === state.sport}" aria-label="${esc(s.label)}${ev ? `, score ${ev.score} out of 100` : ""}">
        <span class="pill-icon" aria-hidden="true">${s.icon}</span><span>${esc(s.label)}</span>
        <span class="pill-score ${ev ? ev.rating.tone : ""}">${ev ? ev.score : "–"}</span></button>`;
    }).join("");
  }

  function renderMetrics() {
    const r = state.home.reading, ev = evaluateHome(state.sport);
    $("metrics").innerHTML = METRICS.map(m => {
      if (!r) {
        return `<article class="metric skeleton" aria-hidden="true"><div class="metric-head"><span class="metric-icon">${ICONS[m.key]}</span>${m.label}</div>
          <div class="metric-value">0</div><span class="chip">Loading</span><p class="metric-sub">Loading</p></article>`;
      }
      const f = ev.factors.find(x => x.key === m.factor);
      return `<article class="metric" aria-label="${m.label}: ${fmt(r[m.field], m.decimals)} ${m.unit}, ${f.status} for ${Scoring.SPORTS[state.sport].label}">
        <div class="metric-head"><span class="metric-icon">${ICONS[m.key]}</span>${m.label}</div>
        <div class="metric-value">${fmt(r[m.field], m.decimals)}<small>${m.unit}</small></div>
        <span class="chip ${f.tone}">${f.status} for ${esc(Scoring.SPORTS[state.sport].label.toLowerCase())}</span>
        <p class="metric-sub">${esc(m.sub(r))}</p></article>`;
    }).join("");
  }

  function renderScore() {
    const sport = Scoring.SPORTS[state.sport];
    $("scoreSportBadge").textContent = `${sport.icon} ${sport.label}`;
    const body = $("scoreBody"), ev = evaluateHome(state.sport);
    if (!ev) {
      body.innerHTML = `<div class="empty" style="grid-column:1/-1">${state.loading ? "Calculating once the live weather arrives…" : "The score appears as soon as live weather has loaded."}</div>`;
      return;
    }
    const C = 2 * Math.PI * 90;
    const prevArc = body.querySelector(".arc");
    body.innerHTML = `
      <div class="gauge-wrap">
        <div class="gauge ${ev.rating.tone}" role="img" aria-label="Playing Conditions Score ${ev.score} out of 100, ${esc(ev.rating.label)}">
          <svg viewBox="0 0 220 220" aria-hidden="true"><circle class="track" cx="110" cy="110" r="90" fill="none" stroke-width="18"/>
            <circle class="arc" cx="110" cy="110" r="90" fill="none" stroke-width="18" stroke-dasharray="${C}" stroke-dashoffset="${prevArc ? C * (1 - ev.score / 100) : C}"/></svg>
          <div class="gauge-num"><strong>${ev.score}</strong><span>out of 100</span></div>
        </div>
        <span class="rating ${ev.rating.tone}">${esc(ev.rating.label)}</span>
      </div>
      <div>
        <p class="headline ${ev.rating.tone}">${esc(ev.headline)}</p>
        <p class="summary">${esc(ev.summary)}</p>
        ${ev.capNote ? `<p class="cap-note">${esc(ev.capNote)}</p>` : ""}
        ${ev.tips.length ? `<ul class="tips">${ev.tips.map(t => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
        <div class="factors" aria-label="What affects the score">
          ${ev.factors.map(f => `<div class="factor">
            <span class="factor-name">${esc(f.label)}<small>${Math.round(f.weight * 100)}% of score</small></span>
            <span class="factor-score">${f.score}/100<span class="lost">${f.lost > 0 ? `−${fmt(f.lost, 1)} pts` : "no penalty"}</span></span>
            <div class="bar" role="presentation"><span class="${f.tone}" style="width:${f.score}%"></span></div>
            <p class="factor-note">${esc(f.note)}</p></div>`).join("")}
        </div>
      </div>`;
    if (!prevArc) {
      const arc = body.querySelector(".arc");
      requestAnimationFrame(() => requestAnimationFrame(() => { arc.style.strokeDashoffset = String(C * (1 - ev.score / 100)); }));
    }
  }

  function renderCompare() {
    const body = $("compareBody"), clear = $("clearCompare");
    const o = state.other;
    clear.hidden = !o.place;
    $("compareTitle").textContent = o.place ? `${CFG.HOME.name} vs ${o.place.name}` : `${CFG.HOME.name} vs another city`;
    if (!o.place) {
      body.innerHTML = `<div class="empty">Pick a quick city above, or search for any city, to compare live playing conditions with ${esc(CFG.HOME.name)}.</div>`;
      return;
    }
    if (o.loading || (!o.reading && !o.error)) { body.innerHTML = `<div class="loading" style="margin-top:18px"><span class="spinner" aria-hidden="true"></span><span>Loading live weather for ${esc(o.place.name)}…</span></div>`; return; }
    if (o.error || !o.reading) {
      body.innerHTML = `<div class="error-box" style="margin-top:18px"><div><strong>Comparison unavailable</strong><p>${esc(o.error || "No data yet.")}</p></div><button type="button" class="btn" id="retryOther">Try again</button></div>`;
      return;
    }
    if (!state.home.reading) { body.innerHTML = `<div class="empty">Waiting for ${esc(CFG.HOME.name)} data…</div>`; return; }

    const a = Scoring.evaluate(state.sport, state.home.reading), b = Scoring.evaluate(state.sport, o.reading);
    const cmp = Scoring.compare(a, b), sportLabel = Scoring.SPORTS[state.sport].label;
    const homeName = CFG.HOME.name, otherName = o.place.name;
    const winnerName = cmp.winner === "a" ? homeName : otherName;
    const banner = cmp.winner === "tie"
      ? `<div class="winner tie"><div><h3>Too close to call</h3><p>${esc(homeName)} (${a.score}) and ${esc(otherName)} (${b.score}) have almost identical conditions for ${esc(sportLabel.toLowerCase())}.</p></div></div>`
      : `<div class="winner"><div><h3>🏆 ${esc(winnerName)} has better playing conditions</h3><p>${cmp.diff} points higher for ${esc(sportLabel.toLowerCase())}: ${esc(homeName)} ${a.score}, ${esc(otherName)} ${b.score}.</p></div></div>`;
    const card = (name, sub, ev, win) => `<div class="city-card ${win ? "win" : ""}"><h3>${esc(name)}</h3><p class="sub">${esc(sub)}</p>
      <p class="big ${ev.rating.tone}">${ev.score}</p><span class="rating ${ev.rating.tone}">${esc(ev.rating.label)}</span><p class="sub" style="margin-top:8px">${esc(ev.headline)}</p></div>`;

    const rows = METRICS.map(m => {
      const fa = a.factors.find(x => x.key === m.factor), fb = b.factors.find(x => x.key === m.factor);
      const better = Math.abs(fa.score - fb.score) < 5 ? "" : fa.score > fb.score ? "a" : "b";
      const cell = (r, f, mark) => `<td class="${mark ? "better" : ""}">${fmt(r[m.field], m.decimals)} ${m.unit}<span class="mini">${f.status}${mark ? " · better" : ""}</span></td>`;
      return `<tr><th scope="row">${m.label}</th>${cell(state.home.reading, fa, better === "a")}${cell(o.reading, fb, better === "b")}</tr>`;
    }).join("");

    body.innerHTML = `${banner}
      <div class="vs">${card(homeName, placeSub(CFG.HOME), a, cmp.winner === "a")}${card(otherName, placeSub(o.place), b, cmp.winner === "b")}</div>
      <div class="table-wrap"><table class="cmp"><caption class="sr-only">Weather measurements compared for ${esc(homeName)} and ${esc(otherName)}</caption>
        <thead><tr><th scope="col">Measurement</th><th scope="col">${esc(homeName)}</th><th scope="col">${esc(otherName)}</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  const placeSub = p => [p.admin1 && p.admin1 !== p.name ? p.admin1 : "", p.country].filter(Boolean).join(", ");

  /* ---------- events ---------- */
  function chooseSport(key) {
    if (!Scoring.SPORTS[key]) return;
    state.sport = key; store("courtSport", key);
    renderSports(); renderMetrics(); renderScore(); renderCompare();
    const pill = document.querySelector(`.pill[data-sport="${key}"]`);
    if (pill) pill.focus({ preventScroll: true });
  }

  function chooseCity(place) {
    state.other.place = { name: place.name, admin1: place.admin1 || "", country: place.country || "", lat: place.lat, lon: place.lon };
    store("courtCompare", JSON.stringify(state.other.place));
    $("searchResults").hidden = true; $("searchResults").innerHTML = "";
    setMessage("");
    loadOther();
    const panel = $("comparePanel"); if (panel && panel.scrollIntoView) panel.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function setMessage(text, isError) {
    const m = $("searchMessage"); m.textContent = text; m.classList.toggle("err", !!isError);
  }

  async function search(event) {
    event.preventDefault();
    const query = $("cityInput").value.trim();
    const list = $("searchResults");
    list.hidden = true; list.innerHTML = "";
    if (query.length < 2) { setMessage("Type at least 2 letters of a city name.", true); return; }
    const button = $("searchButton");
    button.disabled = true; button.textContent = "Searching…"; setMessage("Searching…");
    try {
      const data = await callFunction({ action: "search", query });
      const results = Array.isArray(data.results) ? data.results : [];
      if (!results.length) { setMessage(`No cities found for “${query}”. Check the spelling or try a larger nearby city.`, true); return; }
      setMessage(`${results.length} result${results.length === 1 ? "" : "s"}. Choose a city to compare:`);
      list.innerHTML = results.map((p, i) => `<li><button type="button" data-result="${i}"><span>${esc(p.name)}</span><small>${esc(placeSub(p))}</small></button></li>`).join("");
      list.hidden = false;
      list._results = results;
    } catch (error) {
      setMessage(error.message, true);
    } finally {
      button.disabled = false; button.textContent = "Search";
    }
  }

  function startTicker() {
    setInterval(() => {
      if (!state.loading && state.nextAt && Date.now() >= state.nextAt) loadAll(false);
      else renderStatus();
    }, 1000);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && !state.loading && state.nextAt && Date.now() >= state.nextAt) loadAll(false);
    });
  }

  function init() {
    const saved = recall("courtSport");
    if (SPORT_KEYS.includes(saved)) state.sport = saved;     // basketball is the default
    try {
      const place = JSON.parse(recall("courtCompare") || "null");
      if (place && typeof place.name === "string" && Number.isFinite(place.lat) && Number.isFinite(place.lon)) state.other.place = place;
    } catch (e) { /* ignore */ }

    $("homeName").textContent = `${CFG.HOME.name}, ${CFG.HOME.country}`;
    $("quickPicks").innerHTML = QUICK_PICKS.map((p, i) => `<button type="button" class="chip-btn" data-quick="${i}">${esc(p.name)}</button>`).join("");

    $("sportPills").addEventListener("click", e => { const b = e.target.closest("[data-sport]"); if (b) chooseSport(b.dataset.sport); });
    $("refreshButton").addEventListener("click", () => loadAll(true));
    $("retryButton").addEventListener("click", () => loadAll(true));
    $("searchForm").addEventListener("submit", search);
    $("quickPicks").addEventListener("click", e => { const b = e.target.closest("[data-quick]"); if (b) chooseCity(QUICK_PICKS[Number(b.dataset.quick)]); });
    $("searchResults").addEventListener("click", e => {
      const b = e.target.closest("[data-result]"); const list = $("searchResults");
      if (b && list._results) chooseCity(list._results[Number(b.dataset.result)]);
    });
    $("clearCompare").addEventListener("click", () => {
      state.other = { place: null, reading: null, error: "", loading: false };
      store("courtCompare", "null"); $("searchResults").hidden = true; setMessage("");
      renderCompare();
    });
    $("compareBody").addEventListener("click", e => { if (e.target.id === "retryOther") loadOther(); });

    renderAll();
    startTicker();
    loadAll(false);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
