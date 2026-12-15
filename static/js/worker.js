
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

// API request with authentication token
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
        throw new Error("Your login session has expired. Please log in again.");
    }

    if (response.status === 403) {
        throw new Error(data.error || "You do not have permission.");
    }

    if (!response.ok) {
        throw new Error(data.error || "Something went wrong.");
    }

    return data;
}

// Display notification
function showToast(message) {
    const toast = document.getElementById("toast");

    toast.textContent = message;
    toast.classList.add("show");

    setTimeout(() => {
        toast.classList.remove("show");
    }, 3000);
}

// Escape HTML content
function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[character]);
}

// Load worker's assigned tasks
async function loadTasks() {
    const table = document.getElementById("taskTable");

    try {
        const tasks = await api("/api/my-tasks");

        const total = tasks.length;
        const pending = tasks.filter(task => task.status === "Pending").length;
        const completed = tasks.filter(task => task.status === "Completed").length;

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
            const statusClass = task.status === "Completed"
                ? "status-completed"
                : "status-pending";

            return `
                <tr>
                    <td>#${task.id}</td>
                    <td>${escapeHTML(task.location)}</td>
                    <td>${task.fill_level}%</td>
                    <td>
                        <span class="${statusClass}">
                            ${escapeHTML(task.status)}
                        </span>
                    </td>
                    <td>${escapeHTML(task.assigned_at)}</td>
                    <td>
                        ${
                            task.status === "Pending"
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

// Complete an assigned collection task
async function completeTask(taskId) {
    if (!confirm("Are you sure you have completed this collection?")) {
        return;
    }

    try {
        const result = await api(`/api/my-tasks/${taskId}/complete`, {
            method: "PUT"
        });

        showToast(result.message || "Task completed successfully.");

        await loadTasks();

    } catch (error) {
        showToast(error.message);
    }
}

// Make function available to inline HTML onclick
window.completeTask = completeTask;
window.loadTasks = loadTasks;

// Logout only this tab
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

// Initialize worker dashboard
async function initializeWorker() {
    if (!requireWorker()) {
        return;
    }

    try {
        const user = await api("/api/me");

        if (user.role !== "worker") {
            clearTabLogin();
            window.location.href = user.role === "admin" ? "/admin" : "/login";
            return;
        }

        document.getElementById("workerUsername").textContent =
            `Welcome, ${user.username}`;

        await loadTasks();

    } catch (error) {
        console.error("Worker initialization failed:", error);
    }
}

// Button events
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
