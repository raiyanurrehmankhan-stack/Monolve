const el = id => document.getElementById(id);
const LABELS = { new: "New", replied: "Replied", closed: "Closed" };
const view = { status: "", page: 1 };

async function api(path, options = {}) {
  let res;
  try {
    res = await fetch("/api" + path, {
      ...options,
      headers: options.body ? { "Content-Type": "application/json" } : {}
    });
  } catch {
    throw new Error("Could not reach the server. Check your connection and try again.");
  }
  if (res.status === 204) return null;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || "Something went wrong."), { status: res.status, retryAfter: body.retryAfter });
  return body;
}

// Visitors write this content, so it only ever goes in as text, never as HTML.
function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showLogin() {
  el("inbox").hidden = el("logout").hidden = true;
  el("list").replaceChildren();
  el("login").hidden = false;
}

// Runs an action, showing any failure and returning to sign-in if the session ended.
async function run(action) {
  el("notice").textContent = "";
  try {
    await action();
  } catch (error) {
    if (error.status === 401 && el("login").hidden) showLogin();
    el("notice").textContent = error.message;
  }
}

function renderEnquiry(item) {
  const article = make("article", "enquiry");
  article.append(make("h2", "", item.name));

  const meta = make("p", "meta");
  const mail = make("a", "", item.email);
  mail.href = "mailto:" + encodeURIComponent(item.email) + "?subject=" + encodeURIComponent("Your enquiry to Monolve");
  meta.append(mail, (item.company ? " · " + item.company : "") + " · " + new Date(item.createdAt).toLocaleString());
  article.append(meta, make("p", "body", item.message));

  const row = make("div", "row");
  const select = make("select");
  select.setAttribute("aria-label", "Status of enquiry from " + item.name);
  for (const [value, label] of Object.entries(LABELS)) select.add(new Option(label, value, false, value === item.status));
  select.addEventListener("change", () => run(async () => {
    try {
      await api("/admin/enquiries/" + item.id, { method: "PATCH", body: JSON.stringify({ status: select.value }) });
    } catch (error) {
      select.value = item.status;
      throw error;
    }
    await load();
  }));
  const remove = make("button", "plain danger", "Delete");
  remove.addEventListener("click", () => {
    if (!confirm(`Delete the enquiry from ${item.name}? This cannot be undone.`)) return;
    run(async () => {
      await api("/admin/enquiries/" + item.id, { method: "DELETE" });
      await load();
    });
  });
  row.append(select, remove);
  article.append(row);
  return article;
}

async function load() {
  const query = new URLSearchParams({ page: view.page });
  if (view.status) query.set("status", view.status);
  const data = await api("/admin/enquiries?" + query);
  if (view.page > data.pages) {
    view.page = data.pages;
    return load();
  }
  const total = Object.values(data.counts).reduce((a, b) => a + b, 0);
  el("filters").replaceChildren(...[["", "All", total], ...Object.entries(LABELS).map(([k, v]) => [k, v, data.counts[k]])]
    .map(([value, label, count]) => {
      const button = make("button", "plain", `${label} (${count})`);
      button.setAttribute("aria-pressed", String(view.status === value));
      button.addEventListener("click", () => run(() => {
        view.status = value;
        view.page = 1;
        return load();
      }));
      return button;
    }));
  el("list").replaceChildren(...(data.enquiries.length
    ? data.enquiries.map(renderEnquiry)
    : [make("p", "empty", view.status ? "No enquiries with this status." : "No enquiries yet. Messages from the contact form will appear here.")]));
  el("pager").hidden = data.pages === 1;
  el("page-label").textContent = `Page ${data.page} of ${data.pages}`;
  el("prev").disabled = data.page === 1;
  el("next").disabled = data.page === data.pages;
  el("login").hidden = true;
  el("inbox").hidden = el("logout").hidden = false;
}

el("prev").addEventListener("click", () => run(() => { view.page--; return load(); }));
el("next").addEventListener("click", () => run(() => { view.page++; return load(); }));

// Keeps the sign-in button off, counting down, until the server will accept another try.
function holdLogin(seconds) {
  const button = el("login").querySelector("button");
  const until = Date.now() + seconds * 1000;
  button.disabled = true;
  const tick = () => {
    const left = Math.ceil((until - Date.now()) / 1000);
    if (left <= 0) {
      clearInterval(timer);
      button.disabled = false;
      button.textContent = "Sign in";
      return;
    }
    button.textContent = "Try again in " + (left < 60 ? `${left}s` : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`);
  };
  const timer = setInterval(tick, 250);
  tick();
}

el("login").addEventListener("submit", event => {
  event.preventDefault();
  const form = event.target;
  const button = form.querySelector("button");
  if (button.disabled) return;
  button.disabled = true;
  run(async () => {
    let wait;
    try {
      await api("/auth/login", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) });
    } catch (error) {
      wait = error.retryAfter;
      throw error;
    } finally {
      button.disabled = false;
      if (wait) holdLogin(wait);
    }
    form.reset();
    await load();
  });
});

el("logout").addEventListener("click", () => run(async () => {
  await api("/auth/logout", { method: "POST" });
  showLogin();
}));

load().catch(error => {
  showLogin();
  if (error.status !== 401) el("notice").textContent = error.message;
});
