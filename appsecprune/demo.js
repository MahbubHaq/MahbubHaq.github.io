"use strict";
// AppSecPrune demo: replays recorded results from data.json. No scanning. The only outside call checks the visitor's registration issue.
(function () {
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  let DATA = null;
  let running = false;
  const S = window.APSPSession;
  let verified = false;
  const REPO = "MahbubHaq/MahbubHaq.github.io";

  async function verify() {
    const user = $("user").value.trim().replace(/^@/, "");
    const msg = $("vmsg");
    verified = false;
    refresh();
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(user)) {
      msg.textContent = "GitHub usernames have no spaces. Yours is the last part of your profile address: github.com/username";
      return;
    }
    msg.textContent = "Checking\u2026";
    try {
      const r = await fetch(`https://api.github.com/repos/${REPO}/issues?state=all&per_page=20&creator=${encodeURIComponent(user)}`, { cache: "no-store" });
      if (r.status === 403 || r.status === 429) throw new Error("GitHub's hourly limit was reached. Try again later.");
      const list = r.ok ? await r.json() : [];
      verified = list.some((i) => !i.pull_request && (i.labels || []).some((l) => l.name === "demo-access"));
      if (verified) S.log(`GitHub registration verified: ${user}`);
      msg.textContent = verified ? `Registered as ${user}. You can run the checks.` : "No registration found for that username. Submit the form first, then verify again.";
    } catch (e) {
      msg.textContent = e.message || "GitHub could not be reached. Try again.";
    }
    refresh();
  }

  function line(text, cls) {
    const log = $("log");
    const d = el("div", cls || "", text);
    log.appendChild(d);
    log.scrollTop = log.scrollHeight;
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const chosen = () => [...document.querySelectorAll("#tasks input:checked")].map((i) => DATA.tasks[+i.value]);

  function refresh() {
    $("launch").disabled = running || !S.get() || !verified || !$("agree").checked || chosen().length === 0;
    const m = missing();
    $("runall").disabled = running || !DATA;
    $("need").textContent = running ? "Running\u2026" : m ? m[0] : "Ready to run.";
    if (!m || !m[1].classList.contains("todo")) document.querySelectorAll(".todo").forEach((e) => e.classList.remove("todo"));
  }

  // What still has to be done before a run: [message, element to go to], or null when ready.
  function missing() {
    if (!S.get()) return ["Next: enter your name and start a session.", document.querySelector("[data-session-gate]")];
    if (!$("agree").checked) return ["Next: accept the terms.", $("agree").closest("label")];
    if (!verified) return ["Next: register with GitHub, then verify your username.", $("user").closest(".verify")];
    return null;
  }

  function runAll() {
    const m = missing();
    if (m) {
      document.querySelectorAll(".todo").forEach((e) => e.classList.remove("todo"));
      m[1].classList.add("todo");
      m[1].scrollIntoView({ behavior: "smooth", block: "center" });
      const f = m[1].querySelector("input");
      if (f) f.focus({ preventScroll: true });
      return;
    }
    $("tasks").querySelectorAll("input:not(:disabled)").forEach((c) => (c.checked = true));
    run();
  }

  function buildSetup() {
    $("tname").textContent = DATA.target.name;
    $("when").textContent = DATA.generated;
    const box = $("tasks");
    DATA.tasks.forEach((t, i) => {
      const lab = el("label");
      const cb = el("input");
      cb.type = "checkbox";
      cb.value = String(i);
      cb.checked = t.state === "ready";
      cb.disabled = t.state !== "ready";
      cb.addEventListener("change", refresh);
      const word = { ready: "READY", input: "NEEDS INPUT", na: "NOT APPLICABLE" }[t.state];
      const txt = el("span", "tk");
      txt.append(el("b", "", t.task), el("em", "st " + t.state, word), el("small", "", t.input));
      lab.append(cb, txt);
      box.appendChild(lab);
    });
    $("all").addEventListener("click", () => { box.querySelectorAll("input:not(:disabled)").forEach((c) => (c.checked = true)); refresh(); });
    $("none").addEventListener("click", () => { box.querySelectorAll("input").forEach((c) => (c.checked = false)); refresh(); });
    $("agree").addEventListener("change", refresh);
    $("check").addEventListener("click", verify);
    $("user").addEventListener("keydown", (e) => { if (e.key === "Enter") verify(); });
    $("launch").addEventListener("click", run);
    $("runall").addEventListener("click", runAll);
    $("again").addEventListener("click", () => { $("results").classList.add("hidden"); run(); });
    S.onChange(refresh);
    refresh();
  }

  async function run() {
    const tasks = chosen();
    if (!tasks.length || !S.get() || !verified || !$("agree").checked) return;
    running = true;
    refresh();
    $("results").classList.add("hidden");
    $("log").textContent = "";
    $("progress").style.width = "0%";
    $("status").textContent = "Running…";
    line(`AppSecPrune · target: ${DATA.target.name} · ${tasks.length} Feature Task(s)`, "info");
    line(`Session: ${S.get().name} \u00b7 ${S.get().id}`, "info");
    S.log(`Demo started: ${tasks.length} Feature Task(s) on the recorded ${DATA.target.name} scan`);
    line("[GATE] Malware scan (ClamAV) of the target … clean", "ok");
    await wait(500);
    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i];
      line(`[RUN ] ${t.task} …`, "muted");
      await wait(350 + Math.min(900, t.seconds * 8));
      const res = t.ok ? "PASS" : "FAIL";
      const sev = DATA.levels.filter((l) => t.levels[l]).map((l) => `${t.levels[l]} ${l}`).join(", ");
      line(`[${res}] ${t.task}: ${t.pass} passed, ${t.fail} unique failure(s)${sev ? " · " + sev : ""}`, t.ok ? "ok" : "bad");
      $("progress").style.width = `${Math.round(((i + 1) / tasks.length) * 100)}%`;
    }
    line("[DONE] Summary report written", "info");
    $("status").textContent = S.get() ? `Scan complete for ${S.get().name}` : "Scan complete";
    S.log(`Demo finished: ${tasks.filter((t) => t.ok).length} of ${tasks.length} task(s) passed`);
    show(tasks);
    running = false;
    refresh();
  }

  function show(tasks) {
    const sum = (f) => tasks.reduce((a, t) => a + f(t), 0);
    const lv = {};
    DATA.levels.forEach((l) => (lv[l] = sum((t) => t.levels[l] || 0)));
    const fails = sum((t) => t.fail);
    const kp = $("kpis");
    kp.textContent = "";
    [
      ["Passed", sum((t) => t.pass), "ok"],
      ["Unique failures", fails, ""],
      ["Occurrences", sum((t) => t.occurrences), ""],
      ["Critical", lv.Critical, "crit"],
      ["High", lv.High, "high"],
    ].forEach(([label, n, cls]) => {
      const k = el("div", "kpi " + cls);
      k.append(el("b", "", String(n)), el("span", "", label));
      kp.appendChild(k);
    });
    const bar = $("sevbar");
    const leg = $("legend");
    bar.textContent = "";
    leg.textContent = "";
    const total = DATA.levels.reduce((a, l) => a + lv[l], 0) || 1;
    DATA.levels.forEach((l) => {
      if (lv[l]) {
        const seg = el("div", "c-" + l);
        seg.style.width = `${(lv[l] / total) * 100}%`;
        seg.title = `${lv[l]} ${l}`;
        bar.appendChild(seg);
      }
      const s = el("span");
      s.append(el("i", "c-" + l), document.createTextNode(`${l} ${lv[l]}`));
      leg.appendChild(s);
    });
    const tb = $("table").querySelector("tbody");
    tb.textContent = "";
    tasks.forEach((t) => {
      const tr = el("tr");
      tr.appendChild(el("td", "", t.task));
      const st = el("td");
      st.appendChild(el("span", "pill " + (t.ok ? "PASS" : "FAIL"), t.ok ? "PASS" : "FAIL"));
      tr.appendChild(st);
      tr.append(el("td", "num", String(t.pass)), el("td", "num", String(t.fail)), el("td", "num", String(t.occurrences)));
      const rc = el("td");
      const a = el("a", "", "Open");
      a.href = t.report;
      a.target = "_blank";
      a.rel = "noopener";
      rc.appendChild(a);
      tr.appendChild(rc);
      tb.appendChild(tr);
    });
    const top = $("top");
    top.textContent = "";
    const items = tasks
      .flatMap((t) => t.top.filter((f) => f.severity === "Critical" || f.severity === "High").map((f) => [t.task, f]))
      .sort((a, b) => DATA.levels.indexOf(a[1].severity) - DATA.levels.indexOf(b[1].severity) || b[1].count - a[1].count)
      .slice(0, 10);
    if (!items.length) top.appendChild(el("li", "", "No Critical or High findings in the selected tasks."));
    items.forEach(([task, f]) => {
      const li = el("li");
      li.append(el("span", "sev t-" + f.severity, `[${f.severity}] `), el("b", "", task + ": "),
        document.createTextNode(f.case + (f.count > 1 ? ` (x${f.count})` : "")), el("br"),
        el("span", "fix", "How to correct: " + f.fix));
      top.appendChild(li);
    });
    $("results").classList.remove("hidden");
  }

  fetch("data.json", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
    .then((d) => { DATA = d; buildSetup(); })
    .catch(() => { $("status").textContent = "Demo data could not be loaded. Please reload the page."; });
})();
