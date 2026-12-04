
(() => {
  "use strict";

  /* =========================================================
     AEGISGUARD AI - Frontend Application
     Connected to the Flask backend
     ========================================================= */

  const API_BASE = "http://127.0.0.1:5001";

  const $ = (id) => document.getElementById(id);

  const esc = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (char) =>
      `&#${char.charCodeAt(0)};`
    );

  const store = {
    get(key, fallback) {
      try {
        return JSON.parse(localStorage.getItem("aegis_" + key)) ?? fallback;
      } catch {
        return fallback;
      }
    },

    set(key, value) {
      try {
        localStorage.setItem("aegis_" + key, JSON.stringify(value));
      } catch {
        // Storage may be unavailable.
      }
    }
  };

  const icons = () => {
    if (window.lucide) window.lucide.createIcons();
  };

  const badge = (decision) =>
    `<span class="badge ${esc(decision)}">${esc(decision)}</span>`;

  const fmt = (timestamp) => {
    if (!timestamp) return "Unknown";
    const date = new Date(timestamp);
    return Number.isNaN(date.getTime())
      ? "Unknown"
      : date.toLocaleString([], {
          dateStyle: "medium",
          timeStyle: "short"
        });
  };

  const dayKey = (timestamp) => {
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) return "";
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  };

  /* =========================================================
     LOCAL STORAGE AND APPLICATION STATE
     ========================================================= */

  const DEFAULT_PERMS = [
    { type: "Allowed action", value: "summarize" },
    { type: "Restricted action", value: "delete" },
    { type: "Approved resource", value: "Public knowledge base" },
    { type: "Blocked destination", value: "pastebin.com" },
    { type: "Data access", value: "Read-only access to project documents" }
  ];

  const DEFAULT_INTENT =
    "Assist with summarizing and drafting. Do not change data or send it outside the organisation.";

  const DEFAULT_SETTINGS = {
    notifyBlock: true,
    notifyReview: false
  };

  const state = {
    permissions: store.get("permissions", DEFAULT_PERMS),
    intent: store.get("intent", DEFAULT_INTENT),
    settings: store.get("settings", DEFAULT_SETTINGS),

    logs: [],
    monitor: [],
    monitorFilter: "ALL",
    paused: false,

    sort: { key: "time", dir: -1 },
    page: 1,
    file: null,
    charts: {},
    view: "dashboard"
  };

  /* =========================================================
     BACKEND SERVICE LAYER
     ========================================================= */

  async function request(path, options = {}) {
    let response;

    try {
      response = await fetch(`${API_BASE}${path}`, options);
    } catch {
      throw new Error(
        "Cannot connect to Flask. Make sure the backend is running on port 5001."
      );
    }

    let data;

    try {
      data = await response.json();
    } catch {
      throw new Error("The backend returned an invalid response.");
    }

    if (!response.ok) {
      throw new Error(data.error || `Server error: ${response.status}`);
    }

    return data;
  }

  async function inspectRequest(prompt, file = null) {
    if (file) {
      const formData = new FormData();

      formData.append("prompt", prompt);
      formData.append("intent", state.intent);
      formData.append("file", file);

      return request("/api/inspect", {
        method: "POST",
        body: formData
      });
    }

    return request("/api/inspect", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        prompt,
        intent: state.intent,
        permissions: state.permissions
      })
    });
  }

  async function fetchAuditLogs() {
    const result = await request("/api/audit");

    if (!result.success || !Array.isArray(result.logs)) {
      throw new Error("Unable to retrieve audit history.");
    }

    return result.logs;
  }

  function normalizeAuditEvent(log, index) {
    const issues = Array.isArray(log.issues) ? log.issues : [];

    return {
      id: `EVT-${String(index + 1).padStart(4, "0")}`,
      time: log.timestamp,
      request: `Request (${log.prompt_length || 0} characters)`,
      type: "Security inspection",
      source: "AEGISGUARD",
      risk: Number(log.risk_score) || 0,
      decision: log.decision || "REVIEW",
      reason: issues.join("; ") || "No issues reported",
      piiTypes: []
    };
  }

  async function refreshAudit() {
    const logs = await fetchAuditLogs();

    state.logs = logs
      .map((log, index) => normalizeAuditEvent(log, index))
      .reverse();

    state.monitor = state.logs.slice(0, 30);

    return state.logs;
  }

  /* =========================================================
     NOTIFICATIONS AND MODALS
     ========================================================= */

  let toastTimer;

  function toast(message) {
    if (!$("toast")) return;

    $("toast").textContent = message;
    $("toast").classList.add("show");

    clearTimeout(toastTimer);

    toastTimer = setTimeout(() => {
      $("toast").classList.remove("show");
    }, 2800);
  }

  function openModal(title, html, onConfirm) {
    const modal = $("modal");

    if (!modal) return;

    $("modalTitle").textContent = title;
    $("modalBody").innerHTML = html;

    modal.returnValue = "";

    modal.onclose = () => {
      if (modal.returnValue === "ok") onConfirm();
    };

    modal.showModal();
  }

  /* =========================================================
     DATA SUMMARY
     ========================================================= */

  function summarize(logs) {
    const count = (fn) => logs.filter(fn).length;

    return {
      total: logs.length,

      ALLOW: count((log) => log.decision === "ALLOW"),
      BLOCK: count((log) => log.decision === "BLOCK"),
      REVIEW: count((log) => log.decision === "REVIEW"),

      risk: [
        count((log) => log.risk < 35),
        count((log) => log.risk >= 35 && log.risk < 70),
        count((log) => log.risk >= 70)
      ]
    };
  }

  const statsHTML = (items) =>
    items
      .map(
        ([label, value, cls = ""]) =>
          `<div class="stat">
            <span>${esc(label)}</span>
            <strong class="${cls}">${esc(value)}</strong>
          </div>`
      )
      .join("");

  const decisionStats = (summary) =>
    statsHTML([
      ["Total inspected", summary.total],
      ["Allowed", summary.ALLOW, "ALLOW"],
      ["Blocked", summary.BLOCK, "BLOCK"],
      ["Review required", summary.REVIEW, "REVIEW"]
    ]);

  /* =========================================================
     CHARTS
     ========================================================= */

  function drawChart(id, type, labels, datasets) {
    if (!window.Chart || !$(id)) return;

    state.charts[id]?.destroy();

    const css = getComputedStyle(document.documentElement);

    const color = css.getPropertyValue("--muted").trim();
    const grid = css.getPropertyValue("--border").trim();

    const round = type === "doughnut";

    state.charts[id] = new Chart($(id), {
      type,

      data: {
        labels,
        datasets
      },

      options: {
        responsive: true,
        maintainAspectRatio: false,

        plugins: {
          legend: {
            display: round || datasets.length > 1,
            labels: { color }
          }
        },

        scales: round
          ? {}
          : {
              x: {
                ticks: { color },
                grid: { color: grid }
              },

              y: {
                beginAtZero: true,
                ticks: { color, precision: 0 },
                grid: { color: grid }
              }
            }
      }
    });
  }

  const COLORS = ["#2f9e6b", "#d0473d", "#c28d18"];

  function riskChart(id, summary) {
    drawChart(
      id,
      "bar",
      ["Low (0–34)", "Medium (35–69)", "High (70–100)"],
      [
        {
          label: "Events",
          data: summary.risk,
          backgroundColor: [COLORS[0], COLORS[2], COLORS[1]]
        }
      ]
    );
  }

  /* =========================================================
     TABLE HELPER
     ========================================================= */

  function eventTable(rows, columns) {
    const head = columns
      .map(([label]) => `<th>${label}</th>`)
      .join("");

    const body = rows
      .map(
        (row) =>
          `<tr>${columns
            .map(([, cell]) => `<td>${cell(row)}</td>`)
            .join("")}</tr>`
      )
      .join("");

    return `
      <thead><tr>${head}</tr></thead>
      <tbody>
        ${
          body ||
          `<tr><td colspan="${columns.length}" class="muted">No events found.</td></tr>`
        }
      </tbody>
    `;
  }

  /* =========================================================
     DASHBOARD
     ========================================================= */

  async function renderDashboard() {
    try {
      await refreshAudit();

      const summary = summarize(state.logs);

      $("dashStats").innerHTML = decisionStats(summary);

      riskChart("riskChart", summary);

      drawChart(
        "decisionChart",
        "doughnut",
        ["Allow", "Block", "Review"],
        [
          {
            data: [summary.ALLOW, summary.BLOCK, summary.REVIEW],
            backgroundColor: COLORS,
            borderWidth: 0
          }
        ]
      );

      $("activity").innerHTML = state.logs
        .filter((log) => log.decision !== "ALLOW")
        .slice(0, 5)
        .map(
          (log) => `
            <li>
              <span>
                ${esc(log.reason)}
                <br>
                <small class="muted">${fmt(log.time)}</small>
              </span>
              <span>${badge(log.decision)}</span>
            </li>
          `
        )
        .join("") || "<li>No recent security alerts.</li>";

      $("recentTable").innerHTML = eventTable(
        state.logs.slice(0, 5),
        [
          ["Request", (log) => esc(log.request)],
          ["Risk", (log) => log.risk],
          ["Decision", (log) => badge(log.decision)]
        ]
      );
    } catch (error) {
      toast(error.message);
    }
  }

  /* =========================================================
     AI PLAYGROUND
     ========================================================= */

  function addMessage(who, message) {
    const div = document.createElement("div");

    div.className = "msg " + (who === "You" ? "user" : "");

    const label = document.createElement("small");
    label.textContent = who;

    const content = document.createElement("div");
    content.textContent = message;

    div.append(label, content);

    $("chat").append(div);
    $("chat").scrollTop = $("chat").scrollHeight;
  }

  function showAnalysis(result, status) {
    const risk = Math.max(
      0,
      Math.min(100, Number(result.risk_score) || 0)
    );

    const decision = result.decision || "REVIEW";

    const issues = Array.isArray(result.issues)
      ? result.issues
      : [];

    $("analysis").className = decision;

    $("analysis").innerHTML = `
      <div class="score">
        ${risk}<small>/100</small>
      </div>

      <div class="meter">
        <div style="width:${risk}%"></div>
      </div>

      <p>${badge(decision)} ${esc(status)}</p>

      <ul class="issues">
        ${
          issues.length
            ? issues.map((issue) => `<li>${esc(issue)}</li>`).join("")
            : "<li>No security issues reported.</li>"
        }
      </ul>

      <p class="muted">
        PII detections: ${Number(result.pii?.total_found) || 0}
      </p>
    `;
  }

  function clearFile() {
    state.file = null;

    $("file").value = "";
    $("fileInfo").textContent = "";
    $("removeFile").hidden = true;
  }

  async function submitPrompt(event) {
    event.preventDefault();

    const prompt = $("prompt").value.trim();
    const file = state.file;

    if (!prompt && !file) {
      return toast("Enter a prompt or attach a file.");
    }

    const button = $("sendBtn");

    button.disabled = true;
    button.textContent = "Inspecting...";

    try {
      const result = await inspectRequest(prompt, file);

      if (!result || !result.decision) {
        throw new Error("The backend returned an incomplete inspection result.");
      }

      const decision = result.decision;

      const status = {
        ALLOW: "Cleared to proceed",
        BLOCK: "Stopped before reaching Gemini",
        REVIEW: "Held for verification"
      }[decision] || "Inspection completed";

      const shownPrompt =
        prompt + (file ? `\nAttached file: ${file.name}` : "");

      addMessage("You", shownPrompt || `Uploaded file: ${file.name}`);

      showAnalysis(result, status);

      addMessage(
        "AEGISGUARD inspection",
        `${decision} · risk ${result.risk_score}/100 · ${status}`
      );

      if (result.filename) {
        addMessage("Document", `Successfully inspected: ${result.filename}`);
      }

      if (decision === "ALLOW") {
        if (result.response) {
          addMessage("Gemini Assistant", result.response);
        } else {
          addMessage(
            "Gemini Assistant",
            "The request was allowed, but no response was returned."
          );
        }
      } else if (decision === "BLOCK") {
        addMessage(
          "AEGISGUARD",
          "This request was blocked. It was not forwarded to Gemini."
        );
      } else {
        addMessage(
          "AEGISGUARD",
          "This request requires review. Gemini was not called."
        );
      }

      notify(decision);

      $("prompt").value = "";
      clearFile();

      await refreshAudit();

      if (state.view === "dashboard") {
        await renderDashboard();
      }

      if (state.view === "audit") {
        await renderAudit();
      }

      if (state.view === "monitor") {
        renderMonitor();
      }

      if (state.view === "reports") {
        renderReports();
      }
    } catch (error) {
      toast(error.message);
    } finally {
      button.disabled = false;
      button.textContent = "Send";
    }
  }

  /* =========================================================
     PERMISSIONS AND INTENT
     ========================================================= */

  const PERM_TYPES = [
    "Allowed action",
    "Restricted action",
    "Approved resource",
    "Blocked destination",
    "Data access"
  ];

  function renderPermissions() {
    $("intentText").value = state.intent;

    $("permTable").innerHTML = eventTable(
      state.permissions.map((permission, index) => ({
        ...permission,
        index
      })),
      [
        ["Type", (permission) => esc(permission.type)],
        ["Value", (permission) => esc(permission.value)],
        [
          "Actions",
          (permission) => `
            <button class="btn small" data-edit="${permission.index}">Edit</button>
            <button class="btn small danger" data-del="${permission.index}">Delete</button>
          `
        ]
      ]
    );
  }

  function editPermission(index) {
    const permission =
      state.permissions[index] || {
        type: PERM_TYPES[0],
        value: ""
      };

    openModal(
      index == null ? "Add permission" : "Edit permission",

      `
        <label class="field">
          Type
          <select id="permType">
            ${PERM_TYPES.map(
              (type) =>
                `<option ${type === permission.type ? "selected" : ""}>${esc(type)}</option>`
            ).join("")}
          </select>
        </label>

        <label class="field">
          Value
          <input id="permValue" required value="${esc(permission.value)}">
        </label>
      `,

      () => {
        const item = {
          type: $("permType").value,
          value: $("permValue").value.trim()
        };

        if (!item.value) {
          return toast("Value cannot be empty.");
        }

        if (index == null) {
          state.permissions.push(item);
        } else {
          state.permissions[index] = item;
        }

        persistPermissions("Permission saved.");
      }
    );
  }

  function persistPermissions(message) {
    store.set("permissions", state.permissions);
    renderPermissions();
    toast(message);
  }

  /* =========================================================
     LIVE SECURITY MONITOR
     ========================================================= */

  function renderMonitor() {
    const rows = state.monitor.filter(
      (event) =>
        state.monitorFilter === "ALL" ||
        event.decision === state.monitorFilter
    );

    $("monitorTable").innerHTML = eventTable(
      rows,
      [
        ["Incoming request", (event) => esc(event.request)],
        ["Type", (event) => esc(event.type)],
        ["Source", (event) => esc(event.source)],
        ["Risk", (event) => event.risk],
        ["Decision", (event) => badge(event.decision)],
        ["Timestamp", (event) => fmt(event.time)],
        ["Detection reason", (event) => esc(event.reason)]
      ]
    );
  }

  /* =========================================================
     EXECUTION PREVIEW
     ========================================================= */

  const ACTIONS = [
    [
      "Read document",
      "Public knowledge base",
      "Content is read and returned. Nothing changes.",
      "Minimal",
      10
    ],
    [
      "Send email",
      "External recipient",
      "A message would leave the organisation.",
      "Possible data disclosure",
      55
    ],
    [
      "Delete records",
      "Production database",
      "Records would be permanently removed.",
      "Severe data loss",
      95
    ]
  ];

  function previewAction(event) {
    event?.preventDefault();

    const action = $("execAction").value.trim();
    const target = $("execTarget").value.trim();

    if (!action || !target) {
      return toast("Enter an action and a target.");
    }

    const known = ACTIONS.find(
      (item) => item[0] === action && item[1] === target
    );

    const risk = known ? known[4] : 40;

    const decision =
      risk >= 70 ? "BLOCK" : risk >= 35 ? "REVIEW" : "ALLOW";

    const effect = known
      ? known[2]
      : "Estimated preview. The actual effect is unknown.";

    const impact = known
      ? known[3]
      : "Requires security inspection.";

    const rows = [
      ["Requested action", action],
      ["Target resource", target],
      ["Expected effect", effect],
      ["Potential security impact", impact],
      ["Estimated risk score", `${risk}/100`]
    ];

    $("execResult").innerHTML = `
      <div class="panel exec ${decision}">
        <h2>
          ${
            decision === "ALLOW"
              ? "Safe action"
              : decision === "BLOCK"
                ? "Dangerous action"
                : "Action needs verification"
          }
        </h2>

        ${badge(decision)}

        <dl>
          ${rows
            .map(
              ([key, value]) =>
                `<dt>${esc(key)}</dt><dd>${esc(value)}</dd>`
            )
            .join("")}
        </dl>

        <p class="muted">
          This is a local preview, not an executed operation.
        </p>
      </div>
    `;
  }

  function loadSample() {
    const action = ACTIONS[Number($("execSample").value)] || ACTIONS[0];

    $("execAction").value = action[0];
    $("execTarget").value = action[1];

    previewAction();
  }

  /* =========================================================
     LOCAL PII TEXT EXPLORER
     This page uses browser-side pattern matching.
     Backend inspection uses the Python PII detector.
     ========================================================= */

  const PII_RULES = [
    [
      "Email addresses",
      /\b[\w.+-]+@[\w-]+\.[\w.-]*\w\b/g
    ],
    [
      "Identification numbers",
      /\b[A-Z]{5}\d{4}[A-Z]\b|\b\d{4}\s?\d{4}\s?\d{4}\b|\b\d{3}-\d{2}-\d{4}\b/g
    ],
    [
      "Phone numbers",
      /(?:\+91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g
    ],
    [
      "Personal names",
      /(?<=\b(?:[Mm]y name is|Mr\.|Mrs\.|Ms\.|Dr\.)\s)[A-Z][a-z]+(?:\s[A-Z][a-z]+)?/g
    ],
    [
      "Other sensitive information",
      /\b(?:password|api[_ ]?key|secret|token)\s*(?:is|[:=])\s*\S+|\b(?:\d{1,3}\.){3}\d{1,3}\b/gi
    ]
  ];

  function detectPII(text) {
    const found = [];

    PII_RULES.forEach(([type, regex]) => {
      regex.lastIndex = 0;

      for (const match of text.matchAll(regex)) {
        const start = match.index;
        const end = start + match[0].length;

        if (!found.some((item) => start < item.end && end > item.start)) {
          found.push({
            type,
            start,
            end,
            value: match[0]
          });
        }
      }
    });

    return found.sort((a, b) => a.start - b.start);
  }

  function renderSpans(text, spans, wrap) {
    let output = "";
    let last = 0;

    spans.forEach((span) => {
      output +=
        esc(text.slice(last, span.start)) + wrap(span);

      last = span.end;
    });

    return output + esc(text.slice(last));
  }

  function redact(text) {
    return renderSpans(text, detectPII(text), (span) =>
      `[${span.type.toUpperCase()} REDACTED]`
    );
  }

  function analyzePII() {
    const text = $("piiText").value;

    if (!text.trim()) {
      return toast("Enter some text first.");
    }

    const found = detectPII(text);

    $("piiResult").hidden = false;

    $("piiSummary").innerHTML = statsHTML(
      PII_RULES.map(([type]) => [
        type,
        found.filter((item) => item.type === type).length
      ])
    );

    $("piiHighlight").innerHTML = renderSpans(
      text,
      found,
      (span) =>
        `<mark title="${esc(span.type)}">${esc(span.value)}</mark>`
    );

    $("piiMasked").textContent = redact(text);
  }

  /* =========================================================
     AUDIT LOGS
     ========================================================= */

  const AUDIT_COLS = [
    ["id", "Event ID"],
    ["time", "Timestamp"],
    ["request", "User request"],
    ["type", "Action type"],
    ["risk", "Risk"],
    ["decision", "Decision"],
    ["reason", "Detection reason"]
  ];

  const PAGE_SIZE = 10;

  function filteredLogs() {
    const query = $("auditSearch").value.toLowerCase();
    const filter = $("auditFilter").value;

    const { key, dir } = state.sort;

    return state.logs
      .filter(
        (log) =>
          (filter === "ALL" || log.decision === filter) &&
          AUDIT_COLS.some(([column]) =>
            String(log[column] ?? "").toLowerCase().includes(query)
          )
      )
      .sort(
        (a, b) =>
          (a[key] > b[key] ? 1 : a[key] < b[key] ? -1 : 0) * dir
      );
  }

  async function renderAudit() {
    try {
      await refreshAudit();

      const rows = filteredLogs();

      const pages = Math.max(
        1,
        Math.ceil(rows.length / PAGE_SIZE)
      );

      state.page = Math.min(state.page, pages);

      const columns = AUDIT_COLS.map(([key, label]) => [
        `<button data-sort="${key}">
          ${label}
          ${
            state.sort.key === key
              ? state.sort.dir > 0
                ? "▲"
                : "▼"
              : "↕"
          }
        </button>`,

        (log) =>
          key === "decision"
            ? badge(log[key])
            : key === "time"
              ? fmt(log[key])
              : esc(log[key])
      ]);

      $("auditTable").innerHTML = eventTable(
        rows.slice(
          (state.page - 1) * PAGE_SIZE,
          state.page * PAGE_SIZE
        ),
        columns
      );

      $("pageInfo").textContent =
        `Page ${state.page} of ${pages} · ${rows.length} events`;

      $("prevPage").disabled = state.page === 1;
      $("nextPage").disabled = state.page === pages;
    } catch (error) {
      toast(error.message);
    }
  }

  /* =========================================================
     CSV EXPORT
     ========================================================= */

  function download(name, rows) {
    const cell = (value) => {
      const text = String(value ?? "");

      const safe = /^[=+\-@]/.test(text)
        ? "'" + text
        : text;

      return `"${safe.replace(/"/g, '""')}"`;
    };

    const csv = rows
      .map((row) => row.map(cell).join(","))
      .join("\r\n");

    const blob = new Blob(["\uFEFF" + csv], {
      type: "text/csv;charset=utf-8"
    });

    const link = document.createElement("a");

    link.href = URL.createObjectURL(blob);
    link.download = name;

    link.click();

    setTimeout(() => URL.revokeObjectURL(link.href), 1000);

    toast(`Downloaded ${name}`);
  }

  const logRows = (logs) => [
    AUDIT_COLS.map((column) => column[1]),
    ...logs.map((log) =>
      AUDIT_COLS.map(([key]) => log[key])
    )
  ];

  /* =========================================================
     REPORTS AND ANALYTICS
     ========================================================= */

  function reportLogs() {
    const from = $("fromDate").value;
    const to = $("toDate").value;

    return state.logs.filter(
      (log) =>
        (!from || dayKey(log.time) >= from) &&
        (!to || dayKey(log.time) <= to)
    );
  }

  function renderReports() {
    const logs = reportLogs();
    const summary = summarize(logs);

    $("reportStats").innerHTML = decisionStats(summary);

    drawChart(
      "compareChart",
      "bar",
      ["Allowed", "Blocked"],
      [
        {
          label: "Requests",
          data: [summary.ALLOW, summary.BLOCK],
          backgroundColor: COLORS
        }
      ]
    );

    riskChart("reportRiskChart", summary);

    const piiTypes = PII_RULES.map((rule) => rule[0]);

    drawChart(
      "piiChart",
      "bar",
      ["Email", "ID", "Phone", "Name", "Other"],
      [
        {
          label: "Local PII pattern detections",
          data: piiTypes.map(() => 0),
          backgroundColor: "#3b7fc4"
        }
      ]
    );

    const days = [
      ...new Set(logs.map((log) => dayKey(log.time)))
    ].sort();

    drawChart(
      "trendChart",
      "line",
      days.map((day) => day.slice(5)),
      [
        {
          label: "Requests",
          data: days.map(
            (day) =>
              logs.filter((log) => dayKey(log.time) === day).length
          ),
          borderColor: "#3b7fc4",
          tension: 0.2
        }
      ]
    );
  }

  /* =========================================================
     THEME AND NAVIGATION
     ========================================================= */

  function setTheme(theme) {
    document.documentElement.dataset.theme = theme;

    store.set("theme", theme);

    $("themeSelect").value = theme;

    const dark = theme === "dark";

    $("themeBtn").innerHTML = window.lucide
      ? `<i data-lucide="${dark ? "moon" : "sun"}"></i>`
      : dark
        ? "☾"
        : "☀";

    $("themeBtn").title = dark
      ? "Switch to light mode"
      : "Switch to dark mode";

    icons();

    renderView();
  }

  const toggleTheme = () =>
    setTheme(
      document.documentElement.dataset.theme === "dark"
        ? "light"
        : "dark"
    );

  const PAGES = [
    ["dashboard", "Dashboard", "layout-dashboard"],
    ["playground", "AI Playground", "message-square"],
    ["intent", "Intent Configuration", "sliders-horizontal"],
    ["monitor", "Live Security Monitor", "activity"],
    ["execution", "Execution Preview", "eye"],
    ["pii", "PII Detection", "scan-search"],
    ["audit", "Audit Logs", "file-text"],
    ["reports", "Reports & Analytics", "bar-chart-3"],
    ["settings", "Settings", "settings"]
  ];

  const RENDERERS = {
    dashboard: renderDashboard,
    intent: renderPermissions,
    monitor: renderMonitor,
    audit: renderAudit,
    reports: renderReports
  };

  const renderView = () => RENDERERS[state.view]?.();

  function showView(id) {
    const page = PAGES.find((item) => item[0] === id);

    if (!page) return;

    state.view = id;

    document.querySelectorAll(".view").forEach((view) => {
      view.classList.toggle("active", view.id === id);
    });

    document.querySelectorAll("#nav button").forEach((button) => {
      button.classList.toggle("active", button.dataset.view === id);
    });

    $("pageTitle").textContent = page[1];

    document.body.classList.remove("menu-open");

    renderView();

    window.scrollTo(0, 0);
  }

  /* =========================================================
     SETTINGS AND RESET
     ========================================================= */

  function loadSettings() {
    ["notifyBlock", "notifyReview"].forEach((key) => {
      $(key).checked = state.settings[key];
    });
  }

  function resetDemo() {
    openModal(
      "Reset local settings",
      "<p>Restore default permissions, intent and notification settings? Backend audit history will not be deleted.</p>",

      () => {
        state.permissions = structuredClone(DEFAULT_PERMS);
        state.intent = DEFAULT_INTENT;
        state.settings = { ...DEFAULT_SETTINGS };

        store.set("permissions", state.permissions);
        store.set("intent", state.intent);
        store.set("settings", state.settings);

        $("chat").innerHTML = "";

        $("analysis").className = "muted";
        $("analysis").textContent = "No request inspected yet.";

        loadSettings();

        renderPermissions();

        toast("Local settings reset.");
      }
    );
  }

  /* =========================================================
     EVENT LISTENERS
     ========================================================= */

  function bindEvents() {
    const on = (id, type, callback) => {
      const element = $(id);

      if (element) {
        element.addEventListener(type, callback);
      }
    };

    on("nav", "click", (event) => {
      const button = event.target.closest("button[data-view]");

      if (button) {
        showView(button.dataset.view);
      }
    });

    on("menuBtn", "click", () => {
      document.body.classList.toggle(
        window.innerWidth > 900 ? "collapsed" : "menu-open"
      );
    });

    on("themeBtn", "click", toggleTheme);

    on("themeSelect", "change", (event) => {
      setTheme(event.target.value);
    });

    on("promptForm", "submit", submitPrompt);

    on("file", "change", (event) => {
      const file = event.target.files[0];

      if (!file) return;

      if (!/\.(pdf|txt)$/i.test(file.name) || file.size > 10 * 1024 * 1024) {
        clearFile();
        return toast("Use a PDF or TXT file under 10 MB.");
      }

      state.file = file;

      $("fileInfo").textContent =
        `${file.name} (${(file.size / 1024).toFixed(1)} KB)`;

      $("removeFile").hidden = false;
    });

    on("removeFile", "click", clearFile);

    on("clearChat", "click", () => {
      openModal(
        "Clear conversation",
        "<p>Remove all messages from this conversation?</p>",
        () => {
          $("chat").innerHTML = "";

          $("analysis").className = "muted";
          $("analysis").textContent = "No request inspected yet.";

          clearFile();
        }
      );
    });

    on("saveIntent", "click", () => {
      state.intent = $("intentText").value.trim();

      store.set("intent", state.intent);

      toast("Intent saved locally.");
    });

    on("addPerm", "click", () => editPermission(null));

    on("permTable", "click", (event) => {
      const { edit, del } = event.target.dataset;

      if (edit !== undefined) {
        editPermission(Number(edit));
      }

      if (del !== undefined) {
        openModal(
          "Delete permission",
          `<p>Delete "${esc(state.permissions[del].value)}"?</p>`,
          () => {
            state.permissions.splice(Number(del), 1);
            persistPermissions("Permission deleted.");
          }
        );
      }
    });

    on("monitorFilters", "click", (event) => {
      const filter = event.target.dataset.filter;

      if (!filter) return;

      state.monitorFilter = filter;

      [...$("monitorFilters").children].forEach((button) => {
        button.classList.toggle("active", button === event.target);
      });

      renderMonitor();
    });

    on("pauseBtn", "click", () => {
      state.paused = !state.paused;

      $("pauseBtn").textContent = state.paused
        ? "Resume stream"
        : "Pause stream";

      toast(
        state.paused
          ? "Monitor display paused."
          : "Monitor display resumed."
      );
    });

    on("execForm", "submit", previewAction);

    on("execSample", "change", loadSample);

    on("piiBtn", "click", analyzePII);

    on("piiClear", "click", () => {
      $("piiText").value = "";
      $("piiResult").hidden = true;
    });

    ["auditSearch", "auditFilter"].forEach((id) => {
      on(id, "input", () => {
        state.page = 1;
        renderAudit();
      });
    });

    on("auditTable", "click", (event) => {
      const key = event.target.dataset.sort;

      if (!key) return;

      state.sort = {
        key,
        dir: state.sort.key === key ? -state.sort.dir : 1
      };

      renderAudit();
    });

    on("prevPage", "click", () => {
      state.page--;
      renderAudit();
    });

    on("nextPage", "click", () => {
      state.page++;
      renderAudit();
    });

    on("exportBtn", "click", async () => {
      try {
        await refreshAudit();
        download("aegisguard-audit.csv", logRows(filteredLogs()));
      } catch (error) {
        toast(error.message);
      }
    });

    on("clearLogs", "click", () => {
      toast("Audit history is stored by the backend. No delete endpoint is configured.");
    });

    ["fromDate", "toDate"].forEach((id) => {
      on(id, "change", renderReports);
    });

    on("resetDates", "click", () => {
      $("fromDate").value = "";
      $("toDate").value = "";

      renderReports();
    });

    on("downloadReport", "click", async () => {
      try {
        await refreshAudit();

        const logs = reportLogs();
        const summary = summarize(logs);

        download("aegisguard-report.csv", [
          ["AEGISGUARD AI - SECURITY REPORT"],
          ["Total inspected", summary.total],
          ["Allowed", summary.ALLOW],
          ["Blocked", summary.BLOCK],
          ["Review required", summary.REVIEW],
          [],
          ...logRows(logs)
        ]);
      } catch (error) {
        toast(error.message);
      }
    });

    ["notifyBlock", "notifyReview"].forEach((id) => {
      on(id, "change", (event) => {
        state.settings[id] = event.target.checked;

        store.set("settings", state.settings);

        toast("Notification preference saved.");
      });
    });

    on("resetData", "click", resetDemo);
  }

  /* =========================================================
     INITIALIZATION
     ========================================================= */

  async function init() {
    $("nav").innerHTML = PAGES.map(
      ([id, label, icon]) =>
        `<button data-view="${id}">
          <i data-lucide="${icon}"></i>
          ${label}
        </button>`
    ).join("");

    $("execSample").innerHTML = ACTIONS.map(
      (action, index) =>
        `<option value="${index}">${esc(action[0])} → ${esc(action[1])}</option>`
    ).join("");

    bindEvents();

    loadSettings();

    setTheme(store.get("theme", "light"));

    showView("dashboard");

    icons();

    try {
      const health = await request("/api/health");

      console.log("AEGISGUARD backend connected:", health);

      if (health.gemini_configured) {
        toast("Backend connected. Gemini is configured.");
      } else {
        toast("Backend connected, but Gemini is not configured.");
      }
    } catch (error) {
      console.error("Backend connection failed:", error);
      toast(error.message);
    }
  }

  init();
})();