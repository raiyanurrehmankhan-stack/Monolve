// ===== EDIT THESE VALUES =====
const CONFIG = {
  email: "raiyanurrehmankhan@gmail.com",           // replace with hello@yourdomain once you have it
  whatsapp: "923343625672",                        // country code first, digits only
  linkedin: "https://www.linkedin.com/company/monolve/",
  instagram: "https://www.instagram.com/monolve.pk/",
  caresyncUrl: "https://caresync-frontend-six.vercel.app/",
  focusnestUrl: "https://focus-nestt-red.vercel.app/",
  syntriqUrl: "/syntriq/"                            // demo page on this website
};
// =============================

const services = [
  ["Web apps", "Fast, secure web applications built around how your team actually works."],
  ["Progressive web apps", "Installable apps that work on any phone and keep working with a weak connection."],
  ["Management systems", "One platform for records, scheduling, billing and reporting instead of many tools."],
  ["Custom software", "Tailored builds when an off-the-shelf product does not fit."]
];

// Name, description, demo link ("" while in progress), text shown without a link, optional highlight
const products = [
  ["CareSync", "Hospital and pharmacy management combined in one system, so patients and staff deal with one flow instead of two.", CONFIG.caresyncUrl, "Demo coming soon", "Our first project"],
  ["FocusNest", "A progressive web app that helps people recover their focus and manage screen time.", CONFIG.focusnestUrl, "Live demo"],
  ["Syntriq", "Gym management for gym owners: members, plans, payments, attendance and reports in a single place.", CONFIG.syntriqUrl, "Demo coming soon", "For gyms"]
];

const steps = [
  ["Discuss", "We learn the problem and what is going wrong today."],
  ["Design", "We plan one clear system and show you how it will work."],
  ["Build", "We develop it in small steps and share progress as we go."],
  ["Support", "We launch, fix issues and improve it as your needs change."]
];

const el = id => document.getElementById(id);

el("services-list").innerHTML = services.map(([t, d]) =>
  `<div><h3>${t}</h3><p>${d}</p></div>`).join("");

el("products-list").innerHTML = products.map(([name, desc, url, label, highlight]) => `
  <article class="product">
    <div><h3>${name}</h3><span class="tag ${url ? "" : "soon"}">${url ? "Live" : "In progress"}${highlight ? " · " + highlight : ""}</span></div>
    <p>${desc}</p>
    ${url ? `<a class="link" href="${url}" ${url.startsWith("/") ? "" : `target="_blank" rel="noopener"`} aria-label="View demo of ${name}">${url.startsWith("/") ? "Try the demo" : "View live demo"}</a>` : `<span class="note">${label}</span>`}
  </article>`).join("");

el("steps-list").innerHTML = steps.map(([t, d]) =>
  `<li><h3>${t}</h3><p>${d}</p></li>`).join("");

el("mail-btn").href = "mailto:" + CONFIG.email + "?subject=Project%20enquiry%20for%20Monolve";
el("li-btn").href = CONFIG.linkedin;
el("ig-btn").href = CONFIG.instagram;
el("wa-btn").href = `https://wa.me/${CONFIG.whatsapp}?text=${encodeURIComponent("Hi Monolve, I'd like to talk about a project.")}`;
el("year").textContent = new Date().getFullYear();

// Replay the drawing at the top each time it comes back into view, and rest it while it is out of view.
const heroArt = document.querySelector(".hero-art");
new IntersectionObserver(([entry]) => heroArt.classList.toggle("off", !entry.isIntersecting)).observe(heroArt);

// Contact form
const form = el("enquiry-form");
const formStatus = el("form-status");

// Links such as /?about=Syntriq#contact start the message for the visitor.
if (new URLSearchParams(location.search).get("about") === "Syntriq") {
  form.elements.message.value = "I run a gym and am interested in Syntriq.";
}

const showErrors = (fields = {}) => {
  for (const name of ["name", "email", "company", "message"]) {
    el("e-" + name).textContent = fields[name] || "";
    form.elements[name].removeAttribute("aria-invalid");
    if (fields[name]) form.elements[name].setAttribute("aria-invalid", "true");
  }
};

const showStatus = (text, kind) => {
  formStatus.textContent = text;
  formStatus.className = "form-status full " + kind;
};

form.addEventListener("submit", async event => {
  event.preventDefault();
  const button = form.querySelector("button");
  if (button.disabled) return;
  button.disabled = true;
  button.textContent = "Sending…";
  showErrors();
  showStatus("", "");
  try {
    const res = await fetch("/api/enquiries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(form)))
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 201) {
      form.reset();
      showStatus("Thank you. Your message has been received and we will reply by email.", "ok");
    } else if (body.fields) {
      showErrors(body.fields);
      showStatus(body.error, "bad");
      form.querySelector("[aria-invalid=true]").focus();
    } else {
      throw new Error(body.error || "Your message could not be sent.");
    }
  } catch (error) {
    // fetch reports a lost connection as a TypeError
    const reason = error instanceof TypeError ? "We could not reach the server." : error.message;
    showStatus(`${reason} You can also email us at ${CONFIG.email}.`, "bad");
  } finally {
    button.disabled = false;
    button.textContent = "Send message";
  }
});
