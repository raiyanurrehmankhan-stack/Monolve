// The demo sleeps when nobody uses it. Waking it now makes it open faster when the visitor selects "Try the live demo".
fetch("https://syntriq-demo.onrender.com/healthz", { mode: "no-cors" }).catch(() => {});
