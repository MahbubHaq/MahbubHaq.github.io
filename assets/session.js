"use strict";
// Named visitor session. Kept in this browser tab only (sessionStorage); it ends when the tab closes. Never sent anywhere.
(function () {
  const KEY = "apsp-session";
  const MAX = 200;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const listeners = [];
  let memory = null; // used when the browser blocks storage

  function get() {
    try {
      const s = JSON.parse(sessionStorage.getItem(KEY));
      if (s && typeof s.name === "string" && Array.isArray(s.log)) return s;
    } catch (e) { /* storage blocked or damaged */ }
    return memory;
  }
  function put(s) {
    memory = s;
    try {
      if (s) sessionStorage.setItem(KEY, JSON.stringify(s));
      else sessionStorage.removeItem(KEY);
    } catch (e) { /* keep the in-memory copy */ }
    render();
    listeners.forEach((f) => f(s));
  }
  function log(text) {
    const s = get();
    if (!s) return;
    s.log.push([new Date().toISOString(), text]);
    s.log = s.log.slice(-MAX);
    put(s);
  }
  function start(name) {
    const id = [...crypto.getRandomValues(new Uint8Array(3))].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
    put({ name, id, started: new Date().toISOString(), log: [] });
    log("Session started");
  }
  const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  function download() {
    const s = get();
    const lines = ["AppSecPrune website - session record", `Visitor : ${s.name} (as entered by the visitor)`, `Session : ${s.id}`,
      `Started : ${new Date(s.started).toLocaleString()}`, "", ...s.log.map(([t, x]) => `${new Date(t).toLocaleString()}  ${x}`), "",
      "Folder checks read file names only. Demo results are recorded results of OWASP PyGoat, not of the visitor's project."];
    const a = el("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\r\n")], { type: "text/plain;charset=utf-8" }));
    a.download = `AppSecPrune-session-${s.id}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function render() {
    const s = get();
    let bar = document.getElementById("session-bar");
    const wasOpen = bar && bar.querySelector("details") && bar.querySelector("details").open;
    if (bar) bar.remove();
    if (s) {
      bar = el("div", "session-bar");
      bar.id = "session-bar";
      const w = el("div", "wrap");
      const who = el("span", "who");
      who.append("Session: ", el("b", "", s.name), ` \u00b7 ${s.id} \u00b7 started ${time(s.started)}`);
      const d = el("details");
      d.open = Boolean(wasOpen);
      d.appendChild(el("summary", "", `Activity (${s.log.length})`));
      const ol = el("ol");
      s.log.slice().reverse().forEach(([t, x]) => ol.appendChild(el("li", "", `${time(t)}  ${x}`)));
      d.appendChild(ol);
      const dl = el("button", "link", "Download record");
      dl.type = "button";
      dl.addEventListener("click", download);
      const end = el("button", "link", "End session");
      end.type = "button";
      end.addEventListener("click", () => put(null));
      w.append(who, d, dl, end);
      bar.appendChild(w);
      document.querySelector("header.top").after(bar);
    }
    document.querySelectorAll("[data-session-gate]").forEach((g) => {
      if (s) {
        g.textContent = "";
        const p = el("p", "session-ok");
        p.append("This session is in the name of ", el("b", "", s.name), ".");
        g.appendChild(p);
      } else if (!g.querySelector("form")) {
        g.textContent = "";
        const f = el("form", "session-form");
        const lab = el("label", "", "Your name");
        const inp = el("input");
        inp.type = "text";
        inp.maxLength = 60;
        inp.required = true;
        inp.autocomplete = "name";
        lab.appendChild(inp);
        const b = el("button", "btn light", "Start session");
        b.type = "submit";
        f.append(lab, b);
        f.addEventListener("submit", (e) => {
          e.preventDefault();
          const n = inp.value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim();
          if (n) start(n);
          else inp.focus();
        });
        g.append(f, el("p", "fine2", "Your name is shown with everything you do here. It stays in this browser tab and is not sent to anyone."));
      }
    });
  }

  window.APSPSession = { get, log, onChange: (f) => listeners.push(f) };
  render();
})();
