
function getToken() {
    return sessionStorage.getItem("ecoTrackToken");
}

function clearTabLogin() {
    sessionStorage.removeItem("ecoTrackToken");
    sessionStorage.removeItem("ecoTrackRole");
    sessionStorage.removeItem("ecoTrackUsername");
}

function requireWorker() {
    const token = getToken();
    const role = sessionStorage.getItem("ecoTrackRole");

    if (!token || role !== "worker") {
        clearTabLogin();
        window.location.href = "/login";
        return false;
    }

    return true;
}

async function api(url, options = {}) {
    const token = getToken();

    if (!token) {
        clearTabLogin();
        window.location.href = "/login";
        throw new Error("Please log in again.");
    }

    const response = await fetch(url, {
        ...options,
        headers: {
            "Content-Type": "application/json",
            ...(options.headers || {}),
            "Authorization": `Bearer ${token}`
        }
    });

    const data = await response.json();

    if (response.status === 401) {
        clearTabLogin();
        window.location.href = "/login";
        throw new Error("Your login session has expired.");
    }

    if (response.status === 403) {
        throw new Error(data.error || "You do not have permission.");
    }

    if (!response.ok) {
        throw new Error(data.error || "Something went wrong.");
    }

    return data;
}

function showToast(message) {
    const toast = document.getElementById("toast");

    toast.textContent = message;
    toast.classList.add("show");

    setTimeout(() => {
        toast.classList.remove("show");
    }, 3000);
}

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[character]);
}

function formatDate(value) {
    if (!value) return "Not available";

    const date = new Date(value.replace(" ", "T") + "Z");

    if (Number.isNaN(date.getTime())) {
        return escapeHTML(value);
    }

    return date.toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
    });
}

async function loadTasks() {
    const table = document.getElementById("taskTable");

    try {
        const tasks = await api("/api/my-tasks");

        const total = tasks.length;

        const pending = tasks.filter(
            task => task.collection_status === "Pending"
        ).length;

        const completed = tasks.filter(
            task => task.collection_status === "Completed"
        ).length;

        document.getElementById("totalTasks").textContent = total;
        document.getElementById("pendingTasks").textContent = pending;
        document.getElementById("completedTasks").textContent = completed;

        if (total === 0) {
            table.innerHTML = `
                <tr>
                    <td colspan="6">No collection tasks assigned yet.</td>
                </tr>
            `;
            return;
        }

        table.innerHTML = tasks.map(task => {
            const isCompleted =
                task.collection_status === "Completed";

            const statusClass = isCompleted
                ? "status-completed"
                : "status-pending";

            return `
                <tr>
                    <td>#${task.id}</td>

                    <td>${escapeHTML(task.location)}</td>

                    <td>${escapeHTML(task.fill_level)}%</td>

                    <td>
                        <span class="${statusClass}">
                            ${escapeHTML(task.collection_status)}
                        </span>
                    </td>

                    <td>${formatDate(task.assigned_date)}</td>

                    <td>
                        ${
                            !isCompleted
                            ? `<button class="btn btn-primary"
                                onclick="completeTask(${task.id})">
                                Mark Completed
                               </button>`
                            : `<span>✓ Completed</span>`
                        }
                    </td>
                </tr>
            `;
        }).join("");

    } catch (error) {
        table.innerHTML = `
            <tr>
                <td colspan="6">${escapeHTML(error.message)}</td>
            </tr>
        `;
    }
}

async function completeTask(taskId) {
    if (!confirm("Are you sure you have completed this collection?")) {
        return;
    }

    try {
        const result = await api(
            `/api/my-tasks/${taskId}/complete`,
            { method: "PUT" }
        );

        showToast(result.message || "Task completed successfully.");

        await loadTasks();

    } catch (error) {
        showToast(error.message);
    }
}

window.completeTask = completeTask;
window.loadTasks = loadTasks;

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
        console.error("Logout request failed:", error);
    } finally {
        clearTabLogin();
        window.location.href = "/login";
    }
}

async function initializeWorker() {
    if (!requireWorker()) return;

    try {
        const user = await api("/api/me");

        if (user.role !== "worker") {
            clearTabLogin();
            window.location.href =
                user.role === "admin" ? "/admin" : "/login";
            return;
        }

        document.getElementById("workerUsername").textContent =
            `Welcome, ${user.username}`;

        await loadTasks();

    } catch (error) {
        console.error("Worker initialization failed:", error);
    }
}

document.addEventListener("DOMContentLoaded", () => {
    const logoutButton = document.getElementById("logoutBtn");
    const refreshButton = document.getElementById("workerRefreshBtn");

    if (logoutButton) {
        logoutButton.addEventListener("click", logoutTab);
    }

    if (refreshButton) {
        refreshButton.addEventListener("click", loadTasks);
    }

    initializeWorker();
});
