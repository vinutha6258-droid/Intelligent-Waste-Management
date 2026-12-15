
const $ = (id) => document.getElementById(id);

const titles = {
  dashboard: "Dashboard Overview",
  bins: "Bin Monitoring",
  collections: "Collection Management",
  workers: "Worker Management",
  history: "Collection History",
  alerts: "Alerts & Priorities"
};

let toastTimer;

// ================= AUTHENTICATION =================

function getToken() {
  return sessionStorage.getItem("ecoTrackToken");
}

function clearTabLogin() {
  sessionStorage.removeItem("ecoTrackToken");
  sessionStorage.removeItem("ecoTrackRole");
  sessionStorage.removeItem("ecoTrackUsername");
}

function requireAdmin() {
  const token = getToken();
  const role = sessionStorage.getItem("ecoTrackRole");

  if (!token) {
    window.location.href = "/login";
    return false;
  }

  if (role !== "admin") {
    window.location.href = role === "worker" ? "/worker" : "/login";
    return false;
  }

  return true;
}

async function logoutTab() {
  const token = getToken();

  try {
    if (token) {
      await fetch("/api/logout", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${token}`
        }
      });
    }
  } catch (error) {
    console.error("Logout error:", error);
  }

  clearTabLogin();
  window.location.href = "/login";
}

// ================= TOAST =================

function toast(message, isError = false) {
  const el = $("toast");

  el.textContent = message;
  el.style.background = isError ? "#8f3434" : "#173f2e";
  el.classList.add("show");

  clearTimeout(toastTimer);

  toastTimer = setTimeout(
    () => el.classList.remove("show"),
    3000
  );
}

// ================= API FUNCTION =================

async function api(url, options = {}) {
  const token = getToken();

  if (!token) {
    clearTabLogin();
    window.location.href = "/login";
    throw new Error("Please log in first.");
  }

  const response = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
      "Authorization": `Bearer ${token}`
    }
  });

  const data = await response.json().catch(() => ({}));

  if (response.status === 401) {
    clearTabLogin();
    window.location.href = "/login";

    throw new Error("Your login session has expired.");
  }

  if (response.status === 403) {
    throw new Error(data.error || "Admin access required.");
  }

  if (!response.ok) {
    throw new Error(
      data.error || "Request failed. Please try again."
    );
  }

  return data;
}

// ================= STATUS HELPERS =================

function statusClass(level) {
  return level >= 90 ? "full" : level >= 70 ? "almost" : "normal";
}

function statusText(level) {
  return level >= 90 ? "Full" : level >= 70 ? "Almost Full" : "Normal";
}

function barClass(level) {
  return level >= 90 ? "danger" : level >= 70 ? "warning" : "";
}

function emptyRow(cols, msg) {
  return `<tr><td colspan="${cols}" class="empty">${msg}</td></tr>`;
}

// ================= NAVIGATION =================

function showPage(page) {
  document.querySelectorAll(".page").forEach(p =>
    p.classList.toggle("active", p.id === `page-${page}`)
  );

  document.querySelectorAll(".nav-link").forEach(b =>
    b.classList.toggle("active", b.dataset.page === page)
  );

  $("pageTitle").textContent = titles[page] || "Dashboard";

  refreshAll();
}

document.querySelectorAll(".nav-link").forEach(b =>
  b.addEventListener("click", () => showPage(b.dataset.page))
);

document.querySelectorAll("[data-goto]").forEach(b =>
  b.addEventListener("click", () => showPage(b.dataset.goto))
);

$("todayLabel").textContent = new Date().toLocaleDateString(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric"
});

// ================= SUMMARY =================

async function loadSummary() {
  const s = await api("/api/summary");

  $("totalBins").textContent = s.total_bins;
  $("fullBins").textContent = s.full_bins;
  $("pendingCount").textContent = s.pending_collections;
  $("completedCount").textContent = s.completed_collections;
}

// ================= BIN MANAGEMENT =================

async function loadBins() {
  const bins = await api("/api/bins");

  $("overviewBins").innerHTML = bins.map(b => `
    <div>
      <div class="overview-item-top">
        <span>${escapeHtml(b.location)}</span>
        <span>${b.fill_level}% · ${escapeHtml(b.status)}</span>
      </div>

      <div class="progress">
        <div class="progress-fill ${barClass(b.fill_level)}"
             style="width:${b.fill_level}%"></div>
      </div>
    </div>
  `).join("");

  $("binsGrid").innerHTML = bins.map(b => `
    <article class="bin-card">
      <div class="bin-card-head">
        <div>
          <h3>${escapeHtml(b.location)}</h3>
          <small>
            Bin ID: ${b.id} · Updated: ${escapeHtml(b.updated_at || "—")}
          </small>
        </div>

        <span class="status ${statusClass(b.fill_level)}">
          ${escapeHtml(b.status)}
        </span>
      </div>

      <div class="level-number">${b.fill_level}%</div>

      <div class="progress">
        <div class="progress-fill ${barClass(b.fill_level)}"
             style="width:${b.fill_level}%"></div>
      </div>

      <div class="bin-actions">
        <label>
          Manual fill level (%)
          <input type="number" min="0" max="100"
                 id="level-${b.id}" value="${b.fill_level}">
        </label>

        <button class="btn btn-primary"
                onclick="saveReading(${b.id})">
          Save reading
        </button>
      </div>
    </article>
  `).join("");

  $("manualBin").innerHTML = bins.map(b => `
    <option value="${b.id}">
      ${escapeHtml(b.location)}
    </option>
  `).join("");

  const eligible = bins.filter(b => b.fill_level >= 70);

  $("assignBin").innerHTML = eligible.length
    ? eligible.map(b => `
        <option value="${b.id}">
          ${escapeHtml(b.location)} (${b.fill_level}%)
        </option>
      `).join("")
    : `<option value="">No bins eligible</option>`;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

async function saveReading(id) {
  const value = $(`level-${id}`).value;

  try {
    await api(`/api/bins/${id}/reading`, {
      method: "PUT",
      body: JSON.stringify({ fill_level: value })
    });

    toast("Simulated sensor reading updated.");
    await refreshAll();

  } catch (e) {
    toast(e.message, true);
  }
}

window.saveReading = saveReading;

// ================= WORKER MANAGEMENT =================

async function loadWorkers() {
  const workers = await api("/api/workers");

  $("workersGrid").innerHTML = workers.length
    ? workers.map(w => `
        <article class="worker-card">
          <div class="worker-avatar">
            ${escapeHtml(w.name.charAt(0).toUpperCase())}
          </div>

          <strong>${escapeHtml(w.name)}</strong>

          <small>${escapeHtml(w.phone || "No phone provided")}</small>
          <small>Worker ID: ${w.id}</small>

          <button class="table-action"
                  onclick="removeWorker(${w.id})">
            Remove worker
          </button>
        </article>
      `).join("")
    : `<p class="empty">No workers registered.</p>`;

  $("assignWorker").innerHTML = workers.map(w => `
    <option value="${w.id}">
      ${escapeHtml(w.name)}
    </option>
  `).join("");

  if (!workers.length) {
    $("assignWorker").innerHTML =
      '<option value="">Add a worker first</option>';
  }
}

window.removeWorker = async (id) => {
  if (!confirm("Remove this worker?")) return;

  try {
    await api(`/api/workers/${id}`, {
      method: "DELETE"
    });

    toast("Worker removed.");
    await refreshAll();

  } catch (e) {
    toast(e.message, true);
  }
};

// ================= COLLECTION MANAGEMENT =================

async function loadCollections() {
  const rows = await api("/api/collections");

  $("collectionsTable").innerHTML = rows.length
    ? rows.map(c => `
        <tr>
          <td>#${c.id}</td>
          <td>${escapeHtml(c.location)}</td>
          <td>${escapeHtml(c.worker_name)}</td>

          <td>
            <span class="status ${
              c.collection_status === "Completed" ? "normal" : "almost"
            }">
              ${escapeHtml(c.collection_status)}
            </span>
          </td>

          <td>${escapeHtml(c.assigned_date || "—")}</td>

          <td>
            ${c.collection_status === "Pending"
              ? `<button class="table-action"
                         onclick="completeTask(${c.id})">
                   Mark completed
                 </button>`
              : "—"}
          </td>
        </tr>
      `).join("")
    : emptyRow(
        6,
        "No collection tasks yet. Assign a worker to a bin above."
      );
}

window.completeTask = async (id) => {
  if (!confirm(
    "Confirm that this collection has been completed? The bin level will reset to 0%."
  )) {
    return;
  }

  try {
    const r = await api(`/api/collections/${id}/complete`, {
      method: "PUT"
    });

    toast(r.message);
    await refreshAll();

  } catch (e) {
    toast(e.message, true);
  }
};

// ================= COLLECTION HISTORY =================

async function loadHistory() {
  const rows = await api("/api/history");

  $("historyTable").innerHTML = rows.length
    ? rows.map(c => `
        <tr>
          <td>#${c.id}</td>
          <td>${escapeHtml(c.location)}</td>
          <td>${escapeHtml(c.worker_name)}</td>
          <td>${escapeHtml(c.assigned_date || "—")}</td>
          <td>${escapeHtml(c.completed_date || "—")}</td>
          <td><span class="status">Completed</span></td>
        </tr>
      `).join("")
    : emptyRow(6, "No completed collections yet.");
}

// ================= ALERTS =================

async function loadAlerts() {
  const rows = await api("/api/alerts");

  const html = rows.length
    ? rows.map(b => `
        <article class="alert-card ${b.fill_level >= 90 ? "critical" : ""}">
          <h3>${escapeHtml(b.location)}</h3>

          <p>${b.fill_level}% full · ${escapeHtml(b.status)}</p>

          <span class="status ${statusClass(b.fill_level)}">
            ${b.collection_assigned
              ? "Collection assigned"
              : "Collection needed"}
          </span>
        </article>
      `).join("")
    : `<div class="panel empty">
         No bins currently require collection.
         All monitored bins are below 70%.
       </div>`;

  $("alertsGrid").innerHTML = html;

  $("overviewAlerts").innerHTML = rows.length
    ? rows.slice(0, 4).map(b => `
        <div class="alert-item">
          <span class="alert-dot"></span>

          <div>
            <strong>
              ${escapeHtml(b.location)} · ${b.fill_level}%
            </strong>

            <small>
              ${b.collection_assigned
                ? "Worker assigned"
                : "Collection required"}
            </small>
          </div>
        </div>
      `).join("")
    : `<p class="empty">No active alerts.</p>`;
}

// ================= REFRESH DASHBOARD =================

async function refreshAll() {
  if (!requireAdmin()) return;

  try {
    await Promise.all([
      loadSummary(),
      loadBins(),
      loadWorkers(),
      loadCollections(),
      loadHistory(),
      loadAlerts()
    ]);

  } catch (e) {
    toast(e.message, true);
  }
}

// ================= BUTTON EVENTS =================

$("refreshBtn").addEventListener("click", () =>
  refreshAll().then(() => toast("Data refreshed."))
);

$("manualUpdate").addEventListener("click", async () => {
  try {
    await api(`/api/bins/${$("manualBin").value}/reading`, {
      method: "PUT",
      body: JSON.stringify({
        fill_level: $("manualLevel").value
      })
    });

    toast("Manual simulated reading saved.");
    await refreshAll();

  } catch (e) {
    toast(e.message, true);
  }
});

$("autoStep").addEventListener("click", async () => {
  try {
    await api("/api/simulation/step", {
      method: "POST"
    });

    toast("Automatic simulated readings generated.");
    await refreshAll();

  } catch (e) {
    toast(e.message, true);
  }
});

// ================= ADD WORKER WITH LOGIN =================

$("workerForm").addEventListener("submit", async e => {
  e.preventDefault();

  const workerData = {
    name: $("workerName").value.trim(),
    phone: $("workerPhone").value.trim(),
    username: $("workerUsername").value.trim(),
    password: $("workerPassword").value
  };

  try {
    const result = await api("/api/workers", {
      method: "POST",
      body: JSON.stringify(workerData)
    });

    $("workerForm").reset();

    toast(result.message || "Worker added successfully.");

    await refreshAll();

  } catch (err) {
    toast(err.message, true);
  }
});

// ================= ASSIGN COLLECTION =================

$("assignForm").addEventListener("submit", async e => {
  e.preventDefault();

  try {
    await api("/api/collections", {
      method: "POST",
      body: JSON.stringify({
        bin_id: $("assignBin").value,
        worker_id: $("assignWorker").value
      })
    });

    toast("Collection assigned successfully.");
    await refreshAll();

  } catch (err) {
    toast(err.message, true);
  }
});

// ================= INITIALIZATION =================

async function initializeAdmin() {
  if (!requireAdmin()) return;

  try {
    const user = await api("/api/me");

    const usernameElement = $("adminUsername");

    if (usernameElement) {
      usernameElement.textContent = "Admin: " + user.username;
    }

    await refreshAll();

  } catch (error) {
    console.error(error);
  }
}

// ================= LOGOUT BUTTON =================

const logoutButton = $("logoutBtn");

if (logoutButton) {
  logoutButton.addEventListener("click", logoutTab);
}

initializeAdmin();
