// ===== EDIT THESE VALUES =====
const CONFIG = {
  email: "raiyanurrehmankhan@gmail.com",           // replace with hello@yourdomain once you have it
  linkedin: "https://www.linkedin.com/company/monolve/",
  caresyncUrl: "https://caresync-frontend-six.vercel.app/",
  focusnestUrl: "https://focus-nestt-red.vercel.app/",
  gymUrl: ""                                         // paste gym system demo link when ready
};
// =============================

const services = [
  ["Web apps", "Fast, secure web applications built around how your team actually works."],
  ["Progressive web apps", "Installable apps that work on any phone and keep working with a weak connection."],
  ["Management systems", "One platform for records, scheduling, billing and reporting instead of many tools."],
  ["Custom software", "Tailored builds when an off-the-shelf product does not fit."]
];

const products = [
  ["FocusNest", "A progressive web app that helps people recover their focus and manage screen time.", CONFIG.focusnestUrl, "Live demo"],
  ["CareSync", "Hospital and pharmacy management combined in one system, so patients and staff deal with one flow instead of two.", CONFIG.caresyncUrl, "Demo link coming soon"],
  ["Gym Management System", "A feature-rich platform for running a gym: members, plans, attendance and more, in a single place.", CONFIG.gymUrl, "Demo coming soon"]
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

el("products-list").innerHTML = products.map(([name, desc, url, label]) => `
  <article class="product">
    <div><h3>${name}</h3><span class="tag ${url ? "" : "soon"}">${url ? "Live" : "In progress"}</span></div>
    <p>${desc}</p>
    ${url ? `<a class="link" href="${url}" target="_blank" rel="noopener">View demo</a>` : `<span class="note">${label}</span>`}
  </article>`).join("");

el("steps-list").innerHTML = steps.map(([t, d]) =>
  `<li><h3>${t}</h3><p>${d}</p></li>`).join("");

el("mail-btn").href = "mailto:" + CONFIG.email + "?subject=Project%20enquiry%20for%20Monolve";
el("li-btn").href = CONFIG.linkedin;
el("year").textContent = new Date().getFullYear();
