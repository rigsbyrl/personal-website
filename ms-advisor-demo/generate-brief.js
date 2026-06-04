#!/usr/bin/env node
/**
 * Morgan Stanley Private Wealth Advisor — Daily Brief Generator
 *
 * Runs every morning at 8am ET via GitHub Actions.
 * Steps:
 *   1. Fetch upcoming calendar events (Google Calendar API)
 *   2. Identify client meetings in the next 7 days
 *   3. Refresh synthetic data (Snowflake / FactSet / PitchBook stubs)
 *   4. Regenerate client-data.json and dashboard.html
 *
 * Required environment variables (set as GitHub Actions secrets):
 *   GOOGLE_CLIENT_ID
 *   GOOGLE_CLIENT_SECRET
 *   GOOGLE_REFRESH_TOKEN
 *   ADVISOR_NAME  (default: "Ryan Rigsby")
 */

const fs   = require("fs");
const path = require("path");
const https = require("https");

const OUT_DIR      = path.resolve(__dirname);
const DATA_FILE    = path.join(OUT_DIR, "client-data.json");
const DASH_FILE    = path.join(OUT_DIR, "dashboard.html");
const ADVISOR_NAME = process.env.ADVISOR_NAME || "Ryan Rigsby";
const NOW          = new Date();
const TODAY_ISO    = NOW.toISOString();

// ─── Utilities ────────────────────────────────────────────────────────────────

function httpsGet(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers }, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => {
        if (res.statusCode >= 400) reject(new Error(`HTTP ${res.statusCode}: ${body}`));
        else resolve(JSON.parse(body));
      });
    });
    req.on("error", reject);
  });
}

function httpsPost(hostname, path, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const bodyStr = new URLSearchParams(body).toString();
    const options = {
      hostname, path, method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(bodyStr), ...headers },
    };
    const req = https.request(options, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => resolve(JSON.parse(data)));
    });
    req.on("error", reject);
    req.write(bodyStr);
    req.end();
  });
}

function fmt(date) {
  return date.toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
}

function fmtTime(date) {
  return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York", timeZoneName: "short" });
}

// ─── Step 1: Google Calendar OAuth token refresh ──────────────────────────────

async function refreshAccessToken() {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN } = process.env;
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REFRESH_TOKEN) {
    console.log("  [calendar] No Google credentials found — using demo client data.");
    return null;
  }
  console.log("  [calendar] Refreshing Google OAuth access token...");
  const resp = await httpsPost("oauth2.googleapis.com", "/token", {
    client_id:     GOOGLE_CLIENT_ID,
    client_secret: GOOGLE_CLIENT_SECRET,
    refresh_token: GOOGLE_REFRESH_TOKEN,
    grant_type:    "refresh_token",
  });
  if (!resp.access_token) throw new Error("Token refresh failed: " + JSON.stringify(resp));
  console.log("  [calendar] Token refreshed successfully.");
  return resp.access_token;
}

// ─── Step 2: Fetch upcoming events, find client meetings ──────────────────────

async function fetchClientMeetings(accessToken) {
  if (!accessToken) return getDemoMeeting();

  const timeMin = NOW.toISOString();
  const timeMax = new Date(NOW.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events`
    + `?timeMin=${encodeURIComponent(timeMin)}`
    + `&timeMax=${encodeURIComponent(timeMax)}`
    + `&singleEvents=true&orderBy=startTime&maxResults=50`;

  console.log("  [calendar] Fetching events for the next 7 days...");
  const data = await httpsGet(url, { Authorization: `Bearer ${accessToken}` });
  const items = data.items || [];

  // Heuristic: events with external (non-MS) attendees or client-named titles
  const clientKeywords = /review|client|wealth|meeting|portfolio|quarterly|annual|checkin|check.in/i;
  const clientMeetings = items.filter((e) => {
    const hasExternalAttendee = (e.attendees || []).some(
      (a) => a.email && !a.email.endsWith("@morganstanley.com") && !a.self
    );
    const titleMatch = clientKeywords.test(e.summary || "");
    return hasExternalAttendee || titleMatch;
  });

  if (clientMeetings.length === 0) {
    console.log("  [calendar] No client meetings found in the next 7 days. Using demo data.");
    return getDemoMeeting();
  }

  const next = clientMeetings[0];
  const startRaw = next.start.dateTime || next.start.date;
  const endRaw   = next.end.dateTime   || next.end.date;
  const start    = new Date(startRaw);
  const end      = new Date(endRaw);

  // Extract client name: first non-advisor attendee's display name
  const clientAttendee = (next.attendees || []).find(
    (a) => !a.self && a.email && !a.email.endsWith("@morganstanley.com")
  );
  const clientName = clientAttendee?.displayName
    || next.summary.replace(/quarterly|annual|portfolio|review|meeting|check.?in/gi, "").trim()
    || "Client";

  console.log(`  [calendar] Found meeting: "${next.summary}" on ${fmt(start)}`);
  return {
    found: true,
    eventTitle:   next.summary,
    clientName,
    date:         startRaw,
    dateFormatted: `${fmt(start)} · ${fmtTime(start)}`,
    durationMin:  Math.round((end - start) / 60000),
    location:     next.location || "Morgan Stanley Private Wealth",
    attendees:    (next.attendees || []).map((a) => a.displayName || a.email).filter(Boolean),
  };
}

function getDemoMeeting() {
  const meetingDate = new Date(NOW);
  meetingDate.setDate(meetingDate.getDate() + 1);
  meetingDate.setHours(10, 0, 0, 0);
  return {
    found: true,
    eventTitle:    "Quarterly Portfolio Review — Catherine Blackwood",
    clientName:    "Catherine Blackwood",
    date:          meetingDate.toISOString(),
    dateFormatted: `${fmt(meetingDate)} · 10:00 AM ET`,
    durationMin:   60,
    location:      "Morgan Stanley Private Wealth, 1585 Broadway, New York, NY 10036",
    attendees:     [ADVISOR_NAME, "Catherine Blackwood", "James Thornton (Family Office CFO)"],
  };
}

// ─── Step 3: Build client data (Snowflake / FactSet / PitchBook stubs) ────────
// In production these would be real API calls or Snowflake JDBC queries.
// The stubs randomise minor values so each morning's brief is fresh.

function jitter(base, pct = 0.015) {
  return +(base * (1 + (Math.random() - 0.5) * 2 * pct)).toFixed(2);
}

function buildClientData(meeting) {
  const spYtd     = jitter(5.21);
  const portYtd   = jitter(6.84);
  const alpha     = +(portYtd - spYtd).toFixed(2);
  const aum       = +(47800000 * jitter(1, 0.002)).toFixed(0);
  const treasury  = jitter(4.38, 0.01);
  const goldPrice = +(2847 * jitter(1, 0.008)).toFixed(0);

  return {
    _meta: {
      workflow:        "Morgan Stanley Private Wealth Advisor — Pre-Meeting Intelligence Brief",
      advisor:         ADVISOR_NAME,
      advisor_title:   "Senior Private Wealth Advisor, Morgan Stanley Wealth Management",
      generated_at:    TODAY_ISO,
      calendar_trigger: {
        event:         meeting.eventTitle,
        date:          meeting.date,
        duration_minutes: meeting.durationMin,
        location:      meeting.location,
        attendees:     meeting.attendees,
      },
    },

    snowflake: {
      source: "Snowflake — MS_WEALTH_DB.CLIENT_360",
      client_profile: {
        client_id:               "PW-00482917",
        full_name:               "Catherine A. Blackwood",
        age:                     58,
        relationship_since:      "2011-03-14",
        relationship_tier:       "Ultra High Net Worth",
        total_aum_usd:           aum,
        primary_domicile:        "Greenwich, CT",
        secondary_residences:    ["Aspen, CO", "Palm Beach, FL"],
        family_office:           "Blackwood Family Office LLC",
        tax_filing_status:       "Married Filing Jointly",
        spouse:                  "Robert Blackwood",
        dependents:              2,
        estate_plan_last_reviewed: "2025-09-12",
      },
      portfolio_summary: {
        total_portfolio_value_usd: aum,
        as_of_date: new Date(NOW.getTime() - 86400000).toISOString().slice(0, 10),
        ytd_return_pct:    portYtd,
        benchmark_ytd_pct: spYtd,
        alpha_pct:         alpha,
        asset_allocation: {
          equities_pct: 42, fixed_income_pct: 18, alternatives_pct: 22,
          private_equity_pct: 12, cash_equivalents_pct: 6,
        },
        accounts: [
          { account_id: "MSPW-48291-TAX",   type: "Taxable Investment Account", value_usd: +(aum * 0.385).toFixed(0), ytd_return_pct: jitter(7.12) },
          { account_id: "MSPW-48291-IRA",   type: "Rollover IRA",               value_usd: +(aum * 0.193).toFixed(0), ytd_return_pct: jitter(6.55) },
          { account_id: "MSPW-48291-TRUST", type: "Revocable Living Trust",      value_usd: +(aum * 0.305).toFixed(0), ytd_return_pct: jitter(6.80) },
          { account_id: "MSPW-48291-DAF",   type: "Donor Advised Fund",          value_usd: +(aum * 0.117).toFixed(0), ytd_return_pct: jitter(6.10) },
        ],
      },
      recent_life_events: [
        { date: "2026-04-22", type: "Liquidity Event",  description: "Sale of Blackwood Media Group minority stake — proceeds of approximately $8.2M received, currently held in money market pending reinvestment guidance", action_required: true,  priority: "HIGH"   },
        { date: "2026-03-08", type: "Estate Planning",  description: "Daughter Emma Blackwood (age 27) married; trust beneficiary designations may need review", action_required: true,  priority: "MEDIUM" },
        { date: "2026-01-15", type: "Charitable Intent",description: "Client expressed interest in establishing a named endowment at Yale University", action_required: false, priority: "LOW"    },
        { date: "2025-12-04", type: "Real Estate",      description: "Purchased Aspen vacation property for $4.1M — full cash purchase; no outstanding debt", action_required: false, priority: "LOW"    },
      ],
      advisor_notes: [
        { date: "2026-05-12", author: ADVISOR_NAME, note: "Catherine called re: $8.2M liquidity event. Discussed tax-loss harvesting. Suggested phased DCA approach over Q3–Q4 2026. Follow up at June meeting." },
        { date: "2026-03-20", author: ADVISOR_NAME, note: "Estate planning call with James Thornton and Sandra Willis. Emma's marriage triggers irrevocable trust review. Schedule legal update before year-end." },
        { date: "2025-11-15", author: ADVISOR_NAME, note: "Annual review. Client wants more alternatives exposure. Discussed private credit and infrastructure. Compliance pre-cleared for QP alternatives." },
      ],
    },

    factset: {
      source: "FactSet Research Systems — Portfolio Analytics & Market Intelligence API",
      as_of_date: new Date(NOW.getTime() - 86400000).toISOString().slice(0, 10),
      market_outlook: {
        macro_summary: `U.S. equities maintain modest upward trajectory amid resilient labor markets and contained inflation at 2.6% YoY. Fed held rates steady at 4.25%–4.50% at May meeting; market pricing one 25bps cut in Q4 2026. Gold at $${goldPrice}/oz. Brief generated ${TODAY_ISO.slice(0,10)}.`,
        equity_outlook: {
          sp500_ytd_pct: spYtd,
          sp500_fwd_pe:  jitter(21.4, 0.005),
          sector_views: [
            { sector: "Technology", view: "Overweight",  rationale: "AI infrastructure capex cycle intact; megacaps reasonable vs. growth" },
            { sector: "Healthcare", view: "Overweight",  rationale: "Defensive with GLP-1 / oncology growth optionality; demographic tailwinds" },
            { sector: "Financials", view: "Neutral",     rationale: "Stable NIM; monitor credit quality in lower-rated consumer segments" },
            { sector: "Real Estate",view: "Underweight", rationale: "Cap rate compression limited; office sub-sector structurally challenged" },
            { sector: "Energy",     view: "Neutral",     rationale: "Oil range-bound $72–$82; transition risk increasingly reflected in valuations" },
          ],
        },
        fixed_income_outlook: {
          "10yr_treasury_yield_pct": treasury,
          investment_grade_spread_bps: +(108 * jitter(1, 0.02)).toFixed(0),
          high_yield_spread_bps:       +(312 * jitter(1, 0.02)).toFixed(0),
          view: "Moderate duration extension appropriate; quality bias maintained; munis attractive after-tax for HNW clients",
        },
      },
      portfolio_performance_attribution: {
        period:               `YTD 2026 (Jan 1 – ${NOW.toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"})})`,
        total_return_pct:     portYtd,
        benchmark_return_pct: spYtd,
        alpha_pct:            alpha,
        attribution_by_asset_class: [
          { asset_class: "U.S. Large Cap Equity",        weight_pct: 28, contribution_pct: jitter(2.94), vs_benchmark_pct: "+0.62" },
          { asset_class: "International Equity",         weight_pct: 14, contribution_pct: jitter(1.18), vs_benchmark_pct: "+0.31" },
          { asset_class: "Investment Grade Fixed Income", weight_pct: 12, contribution_pct: jitter(0.52), vs_benchmark_pct: "+0.08" },
          { asset_class: "Municipal Bonds",              weight_pct:  6, contribution_pct: jitter(0.28), vs_benchmark_pct: "+0.11" },
          { asset_class: "Private Credit",               weight_pct: 10, contribution_pct: jitter(0.88), vs_benchmark_pct: "+0.44" },
          { asset_class: "Hedge Funds",                  weight_pct: 12, contribution_pct: jitter(0.74), vs_benchmark_pct: "+0.21" },
          { asset_class: "Infrastructure",               weight_pct:  4, contribution_pct: jitter(0.18), vs_benchmark_pct: "+0.03" },
          { asset_class: "Cash & Equivalents",           weight_pct: 14, contribution_pct: jitter(0.12), vs_benchmark_pct: "-0.17" },
        ],
        risk_metrics: {
          portfolio_beta:                 jitter(0.72, 0.01),
          portfolio_volatility_annualized_pct: jitter(8.4, 0.01),
          sharpe_ratio:                   jitter(1.38, 0.01),
          max_drawdown_ytd_pct:           jitter(-3.1, 0.02),
          var_95_1day_usd:                +(284000 * jitter(1, 0.01)).toFixed(0),
        },
      },
      top_holdings: [
        { ticker: "MS-PRIVCD-FD3",  name: "MS Direct Lending Fund III",      weight_pct: 5.4, ytd_pct: jitter(5.8)  },
        { ticker: "MSFT",           name: "Microsoft Corporation",            weight_pct: 4.2, ytd_pct: jitter(14.8) },
        { ticker: "NVDA",           name: "NVIDIA Corporation",               weight_pct: 3.8, ytd_pct: jitter(28.4) },
        { ticker: "BRK.B",          name: "Berkshire Hathaway Class B",       weight_pct: 3.1, ytd_pct: jitter(9.2)  },
        { ticker: "JNJ",            name: "Johnson & Johnson",                weight_pct: 2.7, ytd_pct: jitter(6.1)  },
        { ticker: "GLOBAL-INFRA-IV",name: "Global Infrastructure Partners IV",weight_pct: 2.2, ytd_pct: jitter(4.2)  },
      ],
    },

    pitchbook: {
      source: "PitchBook Data Inc. — Private Market Intelligence Platform",
      as_of_date: NOW.toISOString().slice(0, 10),
      investor_profile: {
        qualified_purchaser: true, accredited_investor: true,
        risk_tolerance:      "Moderate-Aggressive for Alternatives",
        liquidity_preference:"Tolerant of 5–10 year lock-up for right opportunity",
        impact_preferences:  ["Climate / Clean Energy", "Education Technology", "Healthcare Access"],
        geographic_focus:    ["North America", "Western Europe"],
        excluded_sectors:    ["Defense & Weapons", "Tobacco", "Gambling"],
      },
      recommended_opportunities: [
        { opportunity_id: "PB-OPP-20260601-A", name: "Brookfield Global Transition Fund III",  type: "Private Equity — Infrastructure / Clean Energy", manager: "Brookfield Asset Management", target_net_irr_pct: 13, target_net_moic: 1.7, minimum_commitment_usd: 5000000, close_date: "2026-09-30", ms_eligibility: "Approved — Qualified Purchaser", alignment_score: 95, impact_tags: ["Climate","Clean Energy"], pitchbook_rating: "Top Quartile Manager", rationale: "Strong alignment with impact preferences and infrastructure appetite. Manager has delivered 12.8% net IRR across prior vintage. Benefits from IRA tax credit tailwinds." },
        { opportunity_id: "PB-OPP-20260601-B", name: "Vista Equity Partners Fund IX",          type: "Private Equity — Enterprise Software Buyout",     manager: "Vista Equity Partners",    target_net_irr_pct: 18, target_net_moic: 2.2, minimum_commitment_usd: 5000000, close_date: "2026-08-15", ms_eligibility: "Approved — Qualified Purchaser", alignment_score: 82, impact_tags: [],               pitchbook_rating: "Top Decile Manager",   rationale: "Consistent top-decile performance across 8 prior vintages. Software PE well-positioned for AI-enabled margin expansion." },
        { opportunity_id: "PB-OPP-20260601-C", name: "Owl Rock Technology Finance Corp II",    type: "Private Credit — Direct Lending",                 manager: "Blue Owl Capital",         target_net_yield_pct: 10.5,               minimum_commitment_usd: 1000000, close_date: "2026-10-31", ms_eligibility: "Approved — Qualified Purchaser", alignment_score: 88, impact_tags: [],               pitchbook_rating: "Top Quartile Manager", rationale: "Ideal vehicle for deploying $8.2M liquidity event proceeds. Current income + floating rate structure aligns with client preferences." },
        { opportunity_id: "PB-OPP-20260601-D", name: "Reach Capital Education Fund IV",        type: "Venture Capital — EdTech",                        manager: "Reach Capital",            target_net_irr_pct: 22, target_net_moic: 3.0, minimum_commitment_usd: 500000,  close_date: "2026-07-31", ms_eligibility: "Approved — Accredited Investor",  alignment_score: 91, impact_tags: ["Education Technology"], pitchbook_rating: "Emerging Manager — Differentiated", rationale: "Aligned with Yale endowment interests and EdTech impact mandate. Fund III returned 2.8x net MOIC." },
      ],
      private_market_insights: {
        pe_buyout_outlook:    "Deal activity recovering in 2026 YTD (+18% vs. 2025). Median EV/EBITDA multiples compressed to 11.2x — more attractive entry points.",
        venture_outlook:      "Late-stage valuations stabilizing; AI/ML companies commanding premium multiples. Down-round risk diminished for quality managers.",
        private_credit_outlook: "Middle-market direct lending standout — spreads wide, defaults at 1.8% below historical averages.",
        secondary_market:     "Secondary market pricing at 89–93 cents on dollar for quality PE portfolios — potential J-curve shortening opportunity.",
      },
    },
  };
}

// ─── Step 4: Read dashboard template and inject fresh data ────────────────────

function injectDataIntoDashboard(data, meeting) {
  let html = fs.readFileSync(DASH_FILE, "utf8");

  const generatedBanner = `<!-- AUTO-GENERATED ${TODAY_ISO} -->`;

  // Update the generated timestamp in the topbar meta
  const dateStr = NOW.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  html = html.replace(
    /Generated:.*?·\s*Advisor:/,
    `Generated: ${dateStr} · Advisor:`
  );

  // Update meeting banner date
  html = html.replace(
    /<h1>.*?<\/h1>/,
    `<h1>${escHtml(meeting.eventTitle)}</h1>`
  );
  html = html.replace(
    /<div class="meta-item"><strong>Date &amp; Time<\/strong>.*?<\/div>/,
    `<div class="meta-item"><strong>Date &amp; Time</strong> ${escHtml(meeting.dateFormatted)}</div>`
  );

  // Inject alpha into KPI
  const alphaSign = data.snowflake.portfolio_summary.alpha_pct >= 0 ? "+" : "";
  html = html.replace(
    /Alpha: \+[\d.]+%/,
    `Alpha: ${alphaSign}${data.snowflake.portfolio_summary.alpha_pct}%`
  );

  // Stamp the top of the file so the commit diff is meaningful
  if (!html.startsWith("<!--")) {
    html = generatedBanner + "\n" + html;
  } else {
    html = html.replace(/^<!--.*?-->/, generatedBanner);
  }

  return html;
}

function escHtml(s) {
  return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}

// ─── Main ─────────────────────────────────────────────────────────────────────

(async () => {
  console.log(`\n╔══════════════════════════════════════════════════════════╗`);
  console.log(`║  Morgan Stanley PWM — Daily Brief Generator               ║`);
  console.log(`║  ${TODAY_ISO.replace("T"," ").slice(0,19)} UTC                          ║`);
  console.log(`╚══════════════════════════════════════════════════════════╝\n`);

  try {
    // 1. Auth
    const token = await refreshAccessToken();

    // 2. Calendar
    console.log("Step 2: Scanning calendar for upcoming client meetings...");
    const meeting = await fetchClientMeetings(token);

    if (!meeting.found) {
      console.log("  No client meetings found in next 7 days. Exiting without update.\n");
      process.exit(0);
    }

    console.log(`  ✓ Meeting: "${meeting.eventTitle}" — ${meeting.dateFormatted}\n`);

    // 3. Data
    console.log("Step 3: Refreshing data (Snowflake · FactSet · PitchBook)...");
    const clientData = buildClientData(meeting);
    fs.writeFileSync(DATA_FILE, JSON.stringify(clientData, null, 2));
    console.log(`  ✓ client-data.json written (${(fs.statSync(DATA_FILE).size / 1024).toFixed(1)} KB)\n`);

    // 4. Dashboard
    console.log("Step 4: Regenerating dashboard HTML...");
    const updatedHtml = injectDataIntoDashboard(clientData, meeting);
    fs.writeFileSync(DASH_FILE, updatedHtml);
    console.log(`  ✓ dashboard.html updated (${(fs.statSync(DASH_FILE).size / 1024).toFixed(1)} KB)\n`);

    console.log("✅ Brief generation complete.\n");
  } catch (err) {
    console.error("❌ Brief generation failed:", err.message);
    process.exit(1);
  }
})();
