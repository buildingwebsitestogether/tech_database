/* ============================================================================
   PLAYBOOK INTELLIGENCE - the screen for the new "Intelligence" tab.
   This is a separate, additive file. It does nothing until app.js calls
   window.renderPlaybookIntelligence() when the signed-in user opens the tab.
   It never touches the database directly except to read the user's own plays
   (through the existing Supabase client, so Row Level Security applies).
   The AI itself runs in the Edge Function "identity-playbook-intelligence".
   ============================================================================ */
(function () {
  "use strict";

  const TYPE_ORDER = ["Offense", "Defense", "Inbound", "Transition", "Other"];
  const CARD_LABELS = [
    ["total", "Total plays"],
    ["Offense", "Offensive plays"],
    ["Defense", "Defensive plays"],
    ["Inbound", "Inbound plays"],
    ["Transition", "Transition plays"],
  ];

  let ctx = null;          // supplied by app.js on every render
  let root = null;         // the element we render into
  let data = null;         // last response from the Edge Function
  let busy = false;
  let notice = null;       // { kind: "error" | "info", text }
  let renderToken = 0;

  const esc = value => ctx.escapeHTML(value == null ? "" : String(value));
  const num = value => (Number.isFinite(value) ? value : 0);
  const fmtPct = value => `${Math.round(num(value) * 10) / 10}%`;

  function functionUrl() {
    if (ctx.functionUrl) return ctx.functionUrl;
    return `${ctx.supabaseUrl}/functions/v1/identity-playbook-intelligence`;
  }

  function formatWhen(iso) {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  }

  /* ------------------------------ talking to the function ------------------------------ */

  async function callFunction(action, force) {
    const { data: sessionData } = await ctx.client.auth.getSession();
    const token = sessionData && sessionData.session && sessionData.session.access_token;
    if (!token) throw new Error("Your session has expired. Please sign in again.");

    let response;
    try {
      response = await fetch(functionUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, apikey: ctx.anonKey },
        body: JSON.stringify(force ? { action, force: true } : { action }),
      });
    } catch (_error) {
      throw new Error("Could not reach Playbook Intelligence. Check your connection. If this keeps happening, the site owner may not have set up the function yet.");
    }

    let body = null;
    try { body = await response.json(); } catch (_error) { /* not JSON */ }

    if (response.status === 404 || (body && body.code === "NOT_FOUND")) {
      throw new Error("Playbook Intelligence is not set up yet (the function was not found). The site owner needs to deploy it.");
    }
    if (body && body.code === "UNAUTHORIZED_NO_AUTH_HEADER") {
      throw new Error("Playbook Intelligence is blocked by a Supabase setting (Verify JWT). The site owner needs to turn it off for this function.");
    }
    // 429 still carries useful data (stats + a clear message), so return it
    if (body && body.ok === true) return body;
    throw new Error((body && body.error) || `Playbook Intelligence returned an error (${response.status}).`);
  }

  async function loadPlayMap(ids) {
    const map = new Map();
    if (!ids.length) return map;
    const { data: rows, error } = await ctx.client.from("identity_plays").select("*")
      .eq("user_id", ctx.user.id).in("id", ids);
    if (error) return map;
    for (const row of rows || []) map.set(row.id, row);
    return map;
  }

  /* ----------------------------------- rendering ----------------------------------- */

  function bar(label, count, percent, extra) {
    const value = Math.max(0, Math.min(100, num(percent)));
    return `
      <div class="pi-bar">
        <div class="pi-bar-head"><span>${esc(label)}</span><span>${esc(count)}${extra ? " · " + esc(extra) : ""} · ${esc(fmtPct(value))}</span></div>
        <div class="pi-track" role="progressbar" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${esc(Math.round(value))}">
          <div class="pi-fill" style="width:${value}%"></div>
        </div>
      </div>`;
  }

  function statCards(stats) {
    const byType = Object.fromEntries(stats.by_type.map(t => [t.type, t]));
    return `
      <div class="pi-stats" role="list">
        ${CARD_LABELS.map(([key, label]) => {
          const value = key === "total" ? stats.total : num(byType[key] && byType[key].count);
          const sub = key === "total" ? `${stats.public_count} public · ${stats.private_count} private`
            : `${fmtPct(byType[key] && byType[key].pct)} of your playbook`;
          return `<div class="pi-stat" role="listitem">
            <div class="pi-stat-num">${esc(value)}</div>
            <div class="pi-stat-label">${esc(label)}</div>
            <div class="pi-stat-sub">${esc(sub)}</div>
          </div>`;
        }).join("")}
      </div>`;
  }

  function statsSection(stats) {
    if (!stats.total) return "";
    const typeBars = TYPE_ORDER.filter(t => t !== "Other" || stats.by_type.find(x => x.type === "Other").count > 0)
      .map(t => { const row = stats.by_type.find(x => x.type === t); return bar(t, row.count, row.pct); }).join("");
    const months = stats.over_time.available ? (() => {
      const max = Math.max(...stats.over_time.months.map(m => m.count), 1);
      return `<div class="pi-months" role="list" aria-label="Plays created per month">
        ${stats.over_time.months.map(m => `
          <div class="pi-month" role="listitem">
            <div class="pi-month-count">${esc(m.count)}</div>
            <div class="pi-month-bar" style="height:${Math.max(6, (m.count / max) * 70)}px" aria-hidden="true"></div>
            <div class="pi-month-label">${esc(m.month)}</div>
          </div>`).join("")}
      </div>`;
    })() : `<p class="muted">A trend is shown once you have at least 6 plays created across 2 or more months.</p>`;
    return `
      <section class="card pi-section" aria-labelledby="piDistTitle">
        <h3 id="piDistTitle" class="pi-h">Your playbook in numbers</h3>
        <div class="pi-cols">
          <div>
            <h4 class="pi-h4">Category distribution</h4>
            ${typeBars}
          </div>
          <div>
            <h4 class="pi-h4">Completeness</h4>
            ${bar("With a description", `${stats.with_description.count} of ${stats.total}`, stats.with_description.pct)}
            ${bar("With a detailed description (40+ characters)", `${stats.with_detailed_description.count} of ${stats.total}`, stats.with_detailed_description.pct)}
            ${bar("With routes drawn", `${stats.with_routes.count} of ${stats.total}`, stats.with_routes.pct)}
            <p class="muted pi-small">Similar plays: <strong>${esc(stats.similar_plays)}</strong> in <strong>${esc(stats.similar_groups)}</strong> group${stats.similar_groups === 1 ? "" : "s"}.</p>
          </div>
        </div>
        <h4 class="pi-h4">Plays created over time</h4>
        ${months}
      </section>`;
  }

  function list(items, emptyText) {
    if (!items || !items.length) return emptyText ? `<p class="muted">${esc(emptyText)}</p>` : "";
    return `<ul class="pi-list">${items.map(i => `<li>${esc(i)}</li>`).join("")}</ul>`;
  }

  function aiSection(d) {
    const ai = d.ai;
    let inner = "";
    const lim = d.limits || {};
    if (!ai) {
      inner = `<p class="muted">No AI analysis yet. Press <strong>Analyze My Playbook</strong> to add a written review. Everything else on this page already works without it.</p>`;
    } else if (ai.status === "ok") {
      inner = `
        ${ai.stale ? `<div class="pi-note warn" role="status">Your plays have changed since this analysis. The numbers on this page are current, but the written review below is from earlier.</div>` : ""}
        ${ai.summary ? `<p class="pi-summary">${esc(ai.summary)}</p>` : ""}
        ${ai.findings && ai.findings.length ? `<h4 class="pi-h4">Key findings</h4><ul class="pi-list">${ai.findings.map(f => `<li>${esc(f.text)}</li>`).join("")}</ul>` : ""}
        ${(ai.notes || []).map(n => `<p class="muted pi-small">${esc(n)}</p>`).join("")}
        <p class="muted pi-small">Written by AI from your data${ai.model ? " (" + esc(ai.model) + ")" : ""}${ai.cached ? " · reused from your last analysis" : ""}. Check important details yourself.</p>`;
    } else {
      inner = `<div class="pi-note ${ai.status === "no_data" ? "" : "warn"}" role="status">${esc(ai.message || "The AI review is not available right now.")}</div>
        ${ai.previous ? `<p class="muted pi-small">Your previous written analysis from ${esc(formatWhen(ai.previous.analyzed_at))} is still saved.</p>` : ""}`;
    }
    const dataFindings = `
      <h4 class="pi-h4">From your data</h4>
      ${list(d.findings, "Nothing to report yet.")}
      ${d.imbalances.length ? `<h4 class="pi-h4">Imbalances</h4>${list(d.imbalances)}` : ""}
      ${d.missing_info.length ? `<h4 class="pi-h4">Missing information</h4>${list(d.missing_info)}` : ""}`;
    return `
      <section class="card pi-section" aria-labelledby="piAiTitle">
        <div class="row"><h3 id="piAiTitle" class="pi-h">AI Analysis</h3>
          ${lim.ai_daily_limit ? `<span class="pill">${esc(lim.ai_remaining_today)} of ${esc(lim.ai_daily_limit)} AI analyses left today</span>` : ""}</div>
        ${inner}
        <div class="pi-divider"></div>
        ${dataFindings}
      </section>`;
  }

  function recommendationCards(d) {
    const cards = [];
    for (const r of d.recommendations) cards.push({ kind: "Data", title: r.title, text: r.explanation, evidence: r.evidence, next: r.next_step, priority: r.priority });
    const ai = d.ai && d.ai.status === "ok" ? d.ai : null;
    if (ai) for (const s of ai.suggestions || []) cards.push({ kind: "AI", title: s.title, text: s.explanation, evidence: [], next: "", priority: "low" });
    if (!cards.length) return "";
    const rank = { high: 0, medium: 1, low: 2 };
    cards.sort((a, b) => (rank[a.priority] ?? 3) - (rank[b.priority] ?? 3));
    return `
      <section class="pi-section" aria-labelledby="piRecTitle">
        <h3 id="piRecTitle" class="pi-h">Smart recommendations</h3>
        <div class="pi-recs">
          ${cards.map(c => `
            <article class="card pi-rec ${esc(c.priority)}">
              <div class="pi-rec-top">
                <span class="pill ${c.kind === "AI" ? "" : "private"}">${c.kind === "AI" ? "✨ AI suggestion" : "📊 From your data"}</span>
                ${c.kind === "Data" ? `<span class="pi-prio">${esc(c.priority)} priority</span>` : ""}
              </div>
              <h4>${esc(c.title)}</h4>
              <p>${esc(c.text)}</p>
              ${c.evidence && c.evidence.length ? `<p class="pi-evidence"><strong>Your data:</strong> ${esc(c.evidence.join(" "))}</p>` : ""}
              ${c.next ? `<p class="pi-next"><strong>Next step:</strong> ${esc(c.next)}</p>` : ""}
            </article>`).join("")}
        </div>
      </section>`;
  }

  async function similarSection(d, token) {
    const groups = d.similar_groups || [];
    if (!groups.length) {
      return d.stats.total
        ? `<section class="card pi-section"><h3 class="pi-h">Similar plays</h3><p class="muted">No similar plays found. Each of your plays looks distinct.</p></section>`
        : "";
    }
    const ids = [...new Set(groups.flatMap(g => g.play_ids))];
    const map = await loadPlayMap(ids);
    if (token !== renderToken) return "";
    const notes = new Map(((d.ai && d.ai.status === "ok" && d.ai.group_notes) || []).map(n => [n.group, n.note]));
    return `
      <section class="pi-section" aria-labelledby="piSimTitle">
        <h3 id="piSimTitle" class="pi-h">Similar plays</h3>
        <p class="muted">Compared side by side. Nothing is merged or deleted automatically. You decide what to do.</p>
        ${groups.map((g, i) => `
          <div class="card pi-group">
            <div class="row"><h4>Group ${i + 1}</h4><span class="pill">${esc(g.similarity_pct)}% similar</span></div>
            <p class="muted pi-small">${esc((g.reasons || []).join(" · "))}</p>
            ${notes.get(g.id) ? `<p class="pi-ainote">✨ ${esc(notes.get(g.id))}</p>` : ""}
            <div class="pi-compare">
              ${g.play_ids.map(id => {
                const p = map.get(id);
                if (!p) return `<div class="pi-compare-card"><p class="muted">This play is no longer available.</p></div>`;
                return `<article class="pi-compare-card">
                  <div class="card-court">${ctx.courtHTML(p.diagram, `Court diagram for ${p.title}`)}</div>
                  <h5>${esc(p.title)}</h5>
                  <div class="muted pi-small">${esc(p.play_type || "Other")}</div>
                  <p class="card-desc">${esc(p.description || "No description.")}</p>
                  <button type="button" class="btn sm secondary" data-pi-open="${esc(p.id)}">Open original</button>
                </article>`;
              }).join("")}
            </div>
          </div>`).join("")}
      </section>`;
  }

  async function paint() {
    const token = ++renderToken;
    if (!root) return;
    const d = data;
    const lastIso = d && d.ai ? (d.ai.analyzed_at || (d.ai.previous && d.ai.previous.analyzed_at)) : "";
    const last = lastIso ? formatWhen(lastIso) : "";
    const body = d ? [
      statCards(d.stats),
      !d.stats.total ? `<section class="card"><div class="empty"><span class="big" aria-hidden="true">🏀</span><h3>No plays to analyse yet</h3><p>Create and save a play, then come back for statistics and recommendations.</p><button type="button" class="btn" data-pi-create>Create a play</button></div></section>` : "",
      statsSection(d.stats),
      aiSection(d),
      recommendationCards(d),
      await similarSection(d, token),
      `<section class="card pi-section"><h3 class="pi-h">Data limitations</h3>${list(d.data_limitations)}</section>`,
    ].join("") : (notice && notice.kind === "error" ? "" : ctx.loadingHTML("Reading your playbook…"));
    if (token !== renderToken) return; // a newer render replaced this one

    root.innerHTML = `
      <section class="card pi-head">
        <div class="row">
          <div>
            <h2 class="section-title">PLAYBOOK INTELLIGENCE</h2>
            <p class="muted">Understand your game. Analyze your strategies. Build a smarter playbook.</p>
          </div>
          <div class="pi-actions">
            <button type="button" class="btn secondary" id="piRefresh" ${busy ? "disabled" : ""}>↻ Refresh Statistics</button>
            <button type="button" class="btn" id="piAnalyze" ${busy ? "disabled" : ""}>✨ Analyze My Playbook</button>
          </div>
        </div>
        <p class="muted pi-small" id="piLast">Last analysis: ${last ? esc(last) : "none yet"}</p>
        <p class="muted pi-small pi-privacy">
          🔒 <strong>Before you analyze:</strong> statistics are calculated privately. When you press <em>Analyze My Playbook</em>,
          the titles, types and descriptions of your plays (up to 60, without your name, email or account details) are sent to an AI provider
          to write the review. Nothing is sent when you just open this page.
        </p>
        <div id="piNotice" aria-live="polite">${notice ? `<div class="${notice.kind === "error" ? "field-error" : "pi-note"}" role="${notice.kind === "error" ? "alert" : "status"}">${esc(notice.text)}</div>` : ""}</div>
        ${notice && notice.kind === "error" && !d ? `<button type="button" class="btn secondary" id="piRetry">Try again</button>` : ""}
      </section>
      ${body}`;

    const on = (sel, fn) => { const el = root.querySelector(sel); if (el) el.onclick = fn; };
    on("#piRefresh", () => run("stats"));
    on("#piAnalyze", () => run("analyze"));
    on("#piRetry", () => run("stats"));
    on("[data-pi-create]", () => ctx.openTab("create"));
    root.querySelectorAll("[data-pi-open]").forEach(btn => {
      btn.onclick = async () => {
        btn.disabled = true;
        try { await ctx.openPlay(btn.dataset.piOpen); }
        catch (_error) { notice = { kind: "error", text: "That play could not be opened." }; paint(); }
        btn.disabled = false;
      };
    });
  }

  async function run(action) {
    if (busy) return;
    busy = true; notice = null;
    const analyzeBtn = root && root.querySelector("#piAnalyze");
    const refreshBtn = root && root.querySelector("#piRefresh");
    if (analyzeBtn) { analyzeBtn.disabled = true; if (action === "analyze") analyzeBtn.textContent = "Analyzing…"; }
    if (refreshBtn) { refreshBtn.disabled = true; if (action === "stats") refreshBtn.textContent = "Refreshing…"; }
    try {
      const result = await callFunction(action, false);
      data = result;
      if (action === "analyze" && result.ai && result.ai.rate_limited) {
        notice = { kind: "error", text: result.ai.message || "Please wait before running another analysis." };
      } else if (action === "analyze" && result.ai) {
        const s = result.ai.status;
        if (s === "ok") notice = { kind: "info", text: result.ai.cached ? "Your plays have not changed, so your recent analysis was reused (no new AI request)." : "Analysis complete." };
        else if (result.ai.message) notice = { kind: s === "no_data" ? "info" : "error", text: result.ai.message };
      } else if (action === "stats") notice = { kind: "info", text: "Statistics refreshed." };
    } catch (error) {
      notice = { kind: "error", text: error && error.message ? error.message : "Something went wrong." };
    } finally {
      busy = false;
    }
    await paint();
  }

  /* ----------------------------------- entry point ----------------------------------- */

  window.renderPlaybookIntelligence = async function (content, context) {
    ctx = context; root = content; data = null; notice = null; busy = false;
    await paint();           // shows the header + loading state
    try {
      data = await callFunction("stats", false);   // free: no AI call, nothing is sent to a provider
    } catch (error) {
      notice = { kind: "error", text: error && error.message ? error.message : "Something went wrong." };
    }
    await paint();
  };
})();
