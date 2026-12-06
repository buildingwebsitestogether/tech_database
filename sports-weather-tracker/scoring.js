/* ============================================================
   COURT CONDITIONS: Playing Conditions Score
   A transparent, custom 0-100 score built only from the five Open-Meteo
   measurements. It is NOT an official sports-safety or medical rating.

   How it works
   1. Each measurement gets its own 0-100 sub-score for the chosen sport
      (100 = ideal, 0 = very unsuitable).
   2. The sub-scores are combined with sport-specific weights.
   3. "Weakest link" rule: one terrible factor drags the total down. The
      total can never be higher than (worst sub-score + 35).
   Pure functions only, no DOM, so it can be unit tested.
   ============================================================ */
(function (root) {
  "use strict";

  /* Ideal ranges (inclusive) and the point where the sub-score reaches 0. */
  const SPORTS = {
    basketball: {
      label: "Basketball", icon: "🏀", short: "Outdoor court",
      temp:  { ideal: [15, 24], zero: [0, 38] },
      feels: { ideal: [14, 26], zero: [-2, 42] },
      humidity: { ideal: [30, 60] },
      wind: { ideal: 10, zero: 45 },
      precip: { zero: 2 },
      weights: { temp: 0.15, feels: 0.25, humidity: 0.15, wind: 0.15, precip: 0.30 }
    },
    football: {
      label: "Football", icon: "⚽", short: "Soccer pitch",
      temp:  { ideal: [8, 20], zero: [-5, 36] },
      feels: { ideal: [7, 21], zero: [-8, 38] },
      humidity: { ideal: [30, 65] },
      wind: { ideal: 15, zero: 55 },
      precip: { zero: 4 },
      weights: { temp: 0.20, feels: 0.20, humidity: 0.15, wind: 0.15, precip: 0.30 }
    },
    tennis: {
      label: "Tennis", icon: "🎾", short: "Outdoor court",
      temp:  { ideal: [15, 27], zero: [2, 38] },
      feels: { ideal: [14, 28], zero: [0, 42] },
      humidity: { ideal: [30, 60] },
      wind: { ideal: 8, zero: 35 },
      precip: { zero: 1 },
      weights: { temp: 0.15, feels: 0.20, humidity: 0.10, wind: 0.25, precip: 0.30 }
    }
  };

  const FACTOR_LABELS = {
    temp: "Temperature", feels: "Feels-like temperature", humidity: "Humidity", wind: "Wind speed", precip: "Precipitation"
  };

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const round1 = v => Math.round(v * 10) / 10;

  /* 100 inside [idealLo, idealHi], falling in a straight line to 0 at zeroLo / zeroHi. */
  function band(value, idealLo, idealHi, zeroLo, zeroHi) {
    if (value >= idealLo && value <= idealHi) return 100;
    if (value < idealLo) return clamp(100 * (value - zeroLo) / (idealLo - zeroLo), 0, 100);
    return clamp(100 * (zeroHi - value) / (zeroHi - idealHi), 0, 100);
  }

  function toneFor(score) { return score >= 65 ? "good" : score >= 40 ? "warn" : "bad"; }
  function statusFor(score) { return score >= 85 ? "Ideal" : score >= 65 ? "Good" : score >= 40 ? "Fair" : score >= 15 ? "Poor" : "Unsuitable"; }

  function validReading(r) {
    return !!r && ["temperature", "feels_like", "humidity", "wind_speed", "precipitation"].every(k => typeof r[k] === "number" && isFinite(r[k]));
  }

  function evaluate(sportKey, reading) {
    const sport = SPORTS[sportKey];
    if (!sport) throw new Error("Unknown sport: " + sportKey);
    if (!validReading(reading)) throw new Error("The reading is missing one of the five measurements.");
    const { temperature: t, feels_like: f, humidity: h, wind_speed: w, precipitation: p } = reading;

    /* How much humidity matters depends on heat: muggy air is a problem when it is warm,
       much less so when it is cold. */
    const heat = clamp((f - 12) / 12, 0.3, 1);
    let humScore;
    if (h < sport.humidity.ideal[0]) humScore = 100 - (sport.humidity.ideal[0] - h) / sport.humidity.ideal[0] * 40; // very dry: mild penalty
    else if (h <= sport.humidity.ideal[1]) humScore = 100;
    else humScore = 100 - (h - sport.humidity.ideal[1]) / (100 - sport.humidity.ideal[1]) * 100 * heat;

    const scores = {
      temp: band(t, sport.temp.ideal[0], sport.temp.ideal[1], sport.temp.zero[0], sport.temp.zero[1]),
      feels: band(f, sport.feels.ideal[0], sport.feels.ideal[1], sport.feels.zero[0], sport.feels.zero[1]),
      humidity: clamp(humScore, 0, 100),
      wind: clamp(100 * (sport.wind.zero - w) / (sport.wind.zero - sport.wind.ideal), 0, 100),
      precip: clamp(100 * (1 - p / sport.precip.zero), 0, 100)
    };

    const notes = {
      temp: describeRange(t, "°C", sport.temp.ideal, "air temperature"),
      feels: describeRange(f, "°C", sport.feels.ideal, "feels-like temperature"),
      humidity: h < sport.humidity.ideal[0]
        ? `${Math.round(h)}% is dry (ideal ${sport.humidity.ideal[0]}-${sport.humidity.ideal[1]}%).`
        : h <= sport.humidity.ideal[1]
          ? `${Math.round(h)}% is comfortable (ideal ${sport.humidity.ideal[0]}-${sport.humidity.ideal[1]}%).`
          : `${Math.round(h)}% is humid${heat < 0.6 ? ", but it matters less because it is cool" : heat >= 1 ? " and it is warm, so sweat evaporates slowly" : ""} (ideal ${sport.humidity.ideal[0]}-${sport.humidity.ideal[1]}%).`,
      wind: w <= sport.wind.ideal
        ? `${round1(w)} km/h is calm enough (up to ${sport.wind.ideal} km/h is ideal).`
        : `${round1(w)} km/h can affect ${sportKey === "tennis" ? "serves and lobs" : sportKey === "football" ? "long passes and shots" : "shooting and passing"} (ideal up to ${sport.wind.ideal} km/h).`,
      precip: p <= 0
        ? "No rain right now."
        : `${round1(p)} mm of precipitation: ${p >= sport.precip.zero ? "the surface will be wet and slippery" : "light, but the surface may be damp"}.`
    };

    const order = ["temp", "feels", "humidity", "wind", "precip"];
    const display = {
      temp: `${round1(t)}°C`, feels: `${round1(f)}°C`, humidity: `${Math.round(h)}%`, wind: `${round1(w)} km/h`, precip: `${round1(p)} mm`
    };
    const factors = order.map(key => {
      const score = Math.round(scores[key]);
      return {
        key, label: FACTOR_LABELS[key], display: display[key], score,
        weight: sport.weights[key],
        lost: Math.round(sport.weights[key] * (100 - scores[key]) * 10) / 10,
        status: statusFor(scores[key]), tone: toneFor(scores[key]), note: notes[key]
      };
    });

    const weighted = order.reduce((s, k) => s + scores[k] * sport.weights[k], 0);
    const worst = Math.min(...order.map(k => scores[k]));
    const cap = worst + 35;
    const capped = cap < weighted;
    const total = Math.round(clamp(Math.min(weighted, cap), 0, 100));
    const worstFactor = factors.reduce((a, b) => (b.score < a.score ? b : a));

    const rating = total >= 80 ? { key: "excellent", label: "Excellent", tone: "good" }
      : total >= 65 ? { key: "good", label: "Good", tone: "good" }
      : total >= 50 ? { key: "fair", label: "Fair", tone: "warn" }
      : total >= 35 ? { key: "poor", label: "Poor", tone: "bad" }
      : { key: "bad", label: "Not recommended", tone: "bad" };

    const headline = total >= 80 ? `Excellent conditions for outdoor ${sport.label.toLowerCase()}!`
      : total >= 65 ? "Good conditions for outdoor sports!"
      : total >= 50 ? "Playable, but conditions are only fair."
      : total >= 35 ? "Challenging conditions. Consider adjusting your plans."
      : "Poor conditions. Consider waiting or moving indoors.";

    const tips = [];
    if (f >= 33) tips.push("It is very hot: drink water often, rest in the shade and avoid midday play.");
    else if (f >= 28 && scores.feels < 85) tips.push("It is warm: bring extra water and take breaks.");
    if (f <= 5) tips.push("It is cold: warm up well and wear layers.");
    if (p > 0) tips.push("Wet surfaces are slippery: take care when cutting and stopping.");
    if (w > sport.wind.ideal * 1.6) tips.push("Strong wind will change how the ball travels.");
    if (h > sport.humidity.ideal[1] + 15 && f >= 24) tips.push("High humidity makes hot weather feel harder on the body.");

    const summary = total >= 80
      ? "Every measurement is close to ideal, so nothing is holding this score back."
      : `The biggest drag is ${worstFactor.label.toLowerCase()} (${worstFactor.display}), which scores ${worstFactor.score}/100 for ${sport.label.toLowerCase()}.`;

    return {
      sport: sportKey, sportLabel: sport.label, score: total, rating, headline, summary, tips, factors,
      capped, capNote: capped ? `Weakest-link rule applied: ${worstFactor.label.toLowerCase()} is so unsuitable that it limits the total to ${total}.` : "",
      weightedRaw: Math.round(weighted)
    };
  }

  function describeRange(value, unit, ideal, name) {
    const v = round1(value);
    if (value < ideal[0] - 0.5) return `${v}${unit} is colder than ideal (${ideal[0]}-${ideal[1]}${unit}).`;
    if (value > ideal[1] + 0.5) return `${v}${unit} is hotter than ideal (${ideal[0]}-${ideal[1]}${unit}).`;
    return `${v}${unit} is ${value >= ideal[0] && value <= ideal[1] ? "in" : "right at the edge of"} the ideal range (${ideal[0]}-${ideal[1]}${unit}).`;
  }

  /* Compare two evaluations. A gap under 3 points is called a tie. */
  function compare(a, b) {
    const diff = a.score - b.score;
    return { winner: Math.abs(diff) < 3 ? "tie" : diff > 0 ? "a" : "b", diff: Math.abs(diff) };
  }

  const api = { SPORTS, evaluate, compare, validReading, toneFor, statusFor };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.CourtScoring = api;
})(typeof window !== "undefined" ? window : globalThis);
