"use strict";
// Run all checks on the visitor's own folder. Files are read in the browser. The only outside calls are the GitHub
// registration check, the files of a public GitHub project if its address is given and, if switched on, package names and versions to OSV.dev.
(function () {
  const $ = (id) => document.getElementById(id);
  const E = window.APSPEngine;
  const S = window.APSPSession;
  const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x !== undefined) e.textContent = x; return e; };
  const SKIP = new Set([".git", ".venv", "venv", "env", "node_modules", ".terraform", "__pycache__", "dist", "build", ".next", "vendor"]);
  const TEXT = /\.(py|js|ts|mjs|cjs|jsx|tsx|java|kt|cs|go|rb|php|tf|tfvars|ya?ml|json|toml|ini|cfg|conf|tftpl|properties|txt|in|xml|gradle|html?|sh|ps1|env|pem|crt|cer|key|csproj|prisma)$|(^|\/)(dockerfile|containerfile|pipfile|gemfile|go\.mod|\.env|\.dockerignore|\.gitignore)[^/]*$/i;
  const NAMEONLY = /\.(der|p12|pfx|db|sqlite3?)$/i;
  const DATA = /\.(db|sqlite3?|p12|pfx)$/i;
  const MAX = 1e6;
  const LIMIT = 6000;
  let files = null;
  let folder = "";
  let verified = false;
  let running = false;
  let loading = false;
  let results = [];

  E.names.forEach((n) => {
    const l = el("label");
    const c = el("input");
    c.type = "checkbox";
    c.value = n;
    c.checked = true;
    c.addEventListener("change", refresh);
    l.append(c, el("span", "tk", n));
    $("tasks").appendChild(l);
  });
  const STEPS = ["Read files", "Find input", "Run checks", "Rate findings", "Report"];
  const cell = {};
  E.names.forEach((n) => {
    const b = el("button", "st-row");
    b.type = "button";
    cell[n] = el("span", "pill NA", "WAITING");
    b.append(el("span", "", n), cell[n]);
    b.addEventListener("click", () => {
      const d = [...document.querySelectorAll("#details details")].find((x) => x.dataset.task === n);
      if (d) { d.open = true; d.scrollIntoView({ behavior: "smooth", block: "start" }); }
    });
    $("states").appendChild(b);
  });
  const state = (n, word, cls) => { cell[n].textContent = word; cell[n].className = `pill ${cls}`; };
  // done: how many steps are finished; bad: the feature found problems
  function flow(name, done, bad) {
    $("wfname").textContent = name || "Shows the steps of the feature that is running.";
    $("wf").textContent = "";
    STEPS.forEach((t, i) => $("wf").appendChild(el("li", i < done ? (bad && i >= 2 ? "bad" : "ok") : i === done && name ? "now" : "", t)));
  }
  flow("", 0);
  let first = true;
  async function net(url, init) {
    if (first) { $("net").textContent = ""; first = false; }
    const t = performance.now();
    const u = new URL(url);
    const row = el("div", "", `${new Date().toLocaleTimeString()}  ${(init && init.method) || "GET"} https://${u.host}${u.pathname.slice(0, 60)}`);
    $("net").appendChild(row);
    try {
      const r = await fetch(url, init);
      const size = (await r.clone().arrayBuffer()).byteLength;
      row.textContent += `  ${r.status}  ${size.toLocaleString()} bytes  ${Math.round(performance.now() - t)} ms`;
      row.className = r.ok ? "ok" : "bad";
      return r;
    } catch (e) { row.textContent += "  no answer"; row.className = "bad"; throw e; } finally { $("net").scrollTop = $("net").scrollHeight; }
  }
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const chosen = () => [...$("tasks").querySelectorAll("input:checked")].map((c) => c.value);
  const setAll = (v) => { $("tasks").querySelectorAll("input").forEach((c) => (c.checked = v)); refresh(); };

  function missing() {
    if (!S.get()) return ["Next: enter your name.", document.querySelector("[data-session-gate]")];
    if (!files) return ["Next: give a GitHub address or choose your project folder.", $("pickbox")];
    if (!$("agree").checked) return ["Next: accept the terms.", $("agree").closest("label")];
    if (!verified) return ["Next: register with GitHub, then verify your username.", $("user").closest(".verify")];
    return null;
  }
  function refresh() {
    const m = missing();
    $("pick").disabled = $("getrepo").disabled = !S.get() || running || loading;
    $("runall").disabled = running || loading;
    $("runsel").disabled = running || loading || !!m || !chosen().length;
    $("need").textContent = running ? "Running\u2026" : m ? m[0] : "Ready to run.";
    if (!m || !m[1].classList.contains("todo")) document.querySelectorAll(".todo").forEach((e) => e.classList.remove("todo"));
  }
  function start(all) {
    const m = missing();
    if (m) {
      document.querySelectorAll(".todo").forEach((e) => e.classList.remove("todo"));
      m[1].classList.add("todo");
      m[1].scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    if (all) setAll(true);
    run();
  }

  async function load(list, name, limit) {
    $("picked").textContent = "Reading\u2026";
    const out = [];
    let big = 0;
    const use = list.filter(([p]) => TEXT.test(p) || NAMEONLY.test(p));
    if (use.length > (limit || LIMIT)) { $("picked").textContent = `More than ${limit || LIMIT} files. Choose one project's folder.`; files = null; refresh(); return; }
    for (let i = 0; i < use.length; i += 8) {
      if (i) $("picked").textContent = `Reading\u2026 ${i} of ${use.length} files`;
      const got = await Promise.all(use.slice(i, i + 8).map(([p, get]) => (DATA.test(p) ? null : get())));
      for (const [k, f] of got.entries()) await keep(use[i + k][0], f);
    }
    async function keep(path, f) {
      if (DATA.test(path)) out.push({ path });
      else if (f.size > MAX) big++;
      else {
        const bytes = new Uint8Array(await f.arrayBuffer());
        out.push({ path, text: new TextDecoder().decode(bytes), bytes: /\.(crt|cer|der)$/i.test(path) ? bytes : undefined });
      }
    }
    files = out.length ? out : null;
    folder = name;
    $("picked").textContent = out.length ? `${name}: ${out.length} files to check${big ? `, ${big} skipped (larger than 1 MB)` : ""}.` : `${name}: no files to check. Choose the folder with the source code.`;
    if (files) S.log(`Folder chosen: ${name} (${out.length} files)`);
    refresh();
  }
  // A public GitHub project: one request for the list of files, then one for each file that the checks read.
  async function openRepo() {
    const m = /^(?:https:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([\w.-]{1,100})(?:\/(.*))?$/.exec($("repo").value.trim().replace(/[?#].*$/, "").replace(/\/+$/, ""));
    const name = m && m[2].replace(/\.git$/, "");
    if (!m || /^\.*$/.test(name)) { $("picked").textContent = "Enter an address such as https://github.com/owner/project"; return; }
    const tail = (m[3] || "").split("/").map((x) => { try { return decodeURIComponent(x); } catch (e) { return x; } });
    const ref = tail[0] === "tree" && tail[1] ? tail[1] : "HEAD";
    const sub = tail[0] === "tree" && tail.length > 2 ? `${tail.slice(2).join("/")}/` : "";
    const enc = (p) => p.split("/").map(encodeURIComponent).join("/");
    files = null;
    loading = true;
    refresh();
    $("picked").textContent = "Reading the list of files from GitHub\u2026";
    try {
      const r = await net(`https://api.github.com/repos/${m[1]}/${enc(name)}/git/trees/${encodeURIComponent(ref)}?recursive=1`);
      if (r.status === 403 || r.status === 429) throw new Error("GitHub's hourly limit was reached. Try again later, or choose a folder.");
      if (!r.ok) throw new Error("GitHub did not find that project or branch, or it is private. For a private project, choose its folder on your computer.");
      const tree = await r.json();
      if (tree.truncated) throw new Error("This project is too large to read from GitHub. Choose its folder on your computer.");
      const list = tree.tree.filter((f) => f.type === "blob" && f.mode !== "120000" && f.path.startsWith(sub) && !f.path.split("/").slice(0, -1).some((x) => SKIP.has(x)));
      await load(list.map((f) => [f.path.slice(sub.length), async () => {
        if (f.size > MAX) return { size: f.size };
        const g = await net(`https://raw.githubusercontent.com/${m[1]}/${enc(name)}/${tree.sha}/${enc(f.path)}`);
        if (!g.ok) throw new Error("GitHub did not send every file. Try again.");
        return g.blob();
      }]), `${m[1]}/${name}${sub ? `/${sub.slice(0, -1)}` : ""}`, 1500);
    } catch (e) { files = null; $("picked").textContent = e instanceof TypeError ? "GitHub could not be reached." : e.message; }
    loading = false;
    refresh();
  }
  $("getrepo").addEventListener("click", openRepo);
  $("repo").addEventListener("keydown", (e) => { if (e.key === "Enter" && !$("getrepo").disabled) openRepo(); });
  async function walk(dir, prefix, out) {
    for await (const [n, h] of dir.entries()) {
      if (h.kind === "file") out.push([prefix + n, () => h.getFile()]);
      else if (!SKIP.has(n)) await walk(h, `${prefix}${n}/`, out);
    }
    return out;
  }
  $("pick").addEventListener("click", async () => {
    if (!window.showDirectoryPicker) { $("dir").click(); return; }
    try {
      const d = await window.showDirectoryPicker({ mode: "read" });
      await load(await walk(d, "", []), d.name);
    } catch (e) { if (e.name !== "AbortError") $("picked").textContent = "That folder could not be read. Choose another one."; }
  });
  $("dir").addEventListener("change", (ev) => {
    const l = [...ev.target.files].map((f) => [f.webkitRelativePath.split("/").slice(1).join("/"), async () => f]).filter(([p]) => !p.split("/").slice(0, -1).some((x) => SKIP.has(x)));
    const n = ev.target.files.length ? ev.target.files[0].webkitRelativePath.split("/")[0] : "Folder";
    load(l, n);
    ev.target.value = "";
  });

  async function verify() {
    const u = $("user").value.trim().replace(/^@/, "");
    verified = false;
    if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(u)) $("vmsg").textContent = "GitHub usernames have no spaces. Yours is the last part of your profile address: github.com/username";
    else {
      $("vmsg").textContent = "Checking\u2026";
      try {
        const r = await net(`https://api.github.com/repos/MahbubHaq/MahbubHaq.github.io/issues?state=all&per_page=20&creator=${encodeURIComponent(u)}`, { cache: "no-store" });
        if (r.status === 403 || r.status === 429) throw new Error("GitHub's hourly limit was reached. Try again later.");
        verified = r.ok && (await r.json()).some((i) => !i.pull_request && (i.labels || []).some((l) => l.name === "demo-access"));
        $("vmsg").textContent = verified ? `Registered as ${u}.` : "No registration found. Submit the form first, then verify again.";
        if (verified) S.log(`GitHub registration verified: ${u}`);
      } catch (e) { $("vmsg").textContent = e.message || "GitHub could not be reached."; }
    }
    refresh();
  }

  async function lookup() {
    const p = E.packages(files).list;
    if (!p.length) return [];
    const post = await net("https://api.osv.dev/v1/querybatch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ queries: p.map((x) => ({ package: { name: x.name, ecosystem: x.eco }, version: x.version })) }) });
    if (!post.ok) throw new Error("OSV");
    const hits = (await post.json()).results.flatMap((r, i) => (r.vulns || []).map((v) => ({ ...p[i], id: v.id })));
    const ids = [...new Set(hits.map((h) => h.id))].sort((a, b) => b.startsWith("GHSA") - a.startsWith("GHSA")).slice(0, 150);
    const info = {};
    for (let i = 0; i < ids.length; i += 10) await Promise.all(ids.slice(i, i + 10).map(async (id) => {
      try { info[id] = await (await net(`https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`)).json(); } catch (e) { /* keep the id only */ }
    }));
    const LV = { CRITICAL: "Critical", HIGH: "High", MODERATE: "Medium", MEDIUM: "Medium", LOW: "Minor" };
    const seen = new Set();
    return hits.map((h) => {
      const v = info[h.id] || {};
      const cve = (v.aliases || []).find((a) => a.startsWith("CVE")) || h.id;
      const fixed = (v.affected || []).filter((a) => a.package && a.package.name.toLowerCase() === h.name.toLowerCase()).flatMap((a) => (a.ranges || []).filter((r) => r.type !== "GIT").flatMap((r) => r.events.filter((e) => e.fixed).map((e) => e.fixed)));
      return { ...h, id: cve, severity: LV[((v.database_specific || {}).severity || "").toUpperCase()] || "Medium", fixed: [...new Set(fixed)].join(", ") };
    }).filter((h) => { const k = `${h.name}|${h.version}|${h.id}`; return !seen.has(k) && seen.add(k); });
  }

  function line(t, c) { const d = el("div", c, t); $("log").appendChild(d); $("log").scrollTop = $("log").scrollHeight; }
  async function run() {
    running = true;
    refresh();
    results = [];
    const names = chosen();
    $("results").classList.add("hidden");
    $("log").textContent = "";
    $("status").textContent = "Running\u2026";
    line(`Session: ${S.get().name} \u00b7 ${S.get().id} \u00b7 folder: ${folder}`, "info");
    S.log(`Run started on ${folder}: ${names.length} feature(s)`);
    E.names.forEach((n) => state(n, names.includes(n) ? "WAITING" : "NOT SELECTED", "NA"));
    const opt = { minDays: Math.max(0, parseInt($("days").value, 10) || 30) };
    for (let i = 0; i < names.length; i++) {
      line(`[RUN ] ${names[i]} \u2026`, "muted");
      state(names[i], "RUNNING", "RUN");
      flow(names[i], 1);
      await pause(90);
      flow(names[i], 2);
      await pause(90);
      let r;
      try {
        if (names[i].startsWith("Dependency") && $("osv").checked) { try { opt.vulns = await lookup(); } catch (e) { line("       OSV.dev could not be reached", "muted"); } }
        r = E.run(names[i], files, opt);
      } catch (e) { r = { task: names[i], state: "error", pass: 0, fail: 0, skip: 0, checks: [{ status: "INFO", title: `This feature stopped with an error: ${e.message}` }] }; }
      results.push(r);
      const bad = r.state === "fail" || r.state === "error";
      flow(names[i], STEPS.length, bad);
      state(names[i], { pass: "PASS", fail: `${r.fail} FAILED`, na: "NOTHING TO TEST", info: "INFO", error: "ERROR" }[r.state], bad ? "FAIL" : r.state === "pass" ? "PASS" : "NA");
      await pause(90);
      const w = { pass: "PASS", fail: "FAIL", na: "N/A ", info: "INFO", error: "ERR " }[r.state];
      line(`[${w}] ${r.task}: ${r.state === "na" ? "nothing in this folder for this feature" : `${r.pass} passed, ${r.fail} failed${r.skip ? `, ${r.skip} need the program` : ""}`}`, r.state === "pass" ? "ok" : r.state === "fail" || r.state === "error" ? "bad" : "info");
      $("progress").style.width = `${Math.round(((i + 1) / names.length) * 100)}%`;
    }
    running = false;
    $("status").textContent = S.get() ? `Checks complete for ${S.get().name}` : "Checks complete";
    const f = results.reduce((a, r) => a + r.fail, 0);
    S.log(`Run finished on ${folder}: ${f} failed check(s)`);
    show();
    refresh();
  }

  function show() {
    const fails = results.flatMap((r) => r.checks.filter((c) => c.status === "FAIL").map((c) => ({ task: r.task, ...c })));
    const count = (l) => fails.filter((c) => c.severity === l).length;
    $("kpis").textContent = "";
    [["Passed", results.reduce((a, r) => a + r.pass, 0), "ok"], ["Failed", fails.length, ""], ["Critical", count("Critical"), "crit"], ["High", count("High"), "high"], ["Medium", count("Medium"), ""]].forEach(([l, n, c]) => { const k = el("div", `kpi ${c}`); k.append(el("b", "", String(n)), el("span", "", l)); $("kpis").appendChild(k); });
    $("details").textContent = "";
    const W = { pass: "PASS", fail: "FAIL", na: "NOTHING TO TEST", info: "INFO", error: "ERROR" };
    results.forEach((r) => {
      const d = el("details", "res");
      d.dataset.task = r.task;
      const sm = el("summary");
      sm.append(el("b", "", r.task), el("span", `pill ${r.state === "fail" || r.state === "error" ? "FAIL" : r.state === "pass" ? "PASS" : "NA"}`, W[r.state]), el("span", "cnt", r.state === "na" ? "" : `${r.pass} passed, ${r.fail} failed`));
      d.appendChild(sm);
      const ul = el("ul");
      if (r.state === "na") ul.appendChild(el("li", "", "This folder has no files for this feature."));
      const order = (c) => (c.status === "FAIL" ? E.LEVELS.indexOf(c.severity) : { INFO: 6, SKIP: 7, PASS: 8 }[c.status]);
      const sorted = [...r.checks].sort((a, b) => order(a) - order(b));
      sorted.slice(0, 200).forEach((c) => {
        const li = el("li");
        li.append(el("span", c.status === "FAIL" ? `sev t-${c.severity}` : `sev s-${c.status}`, c.status === "FAIL" ? `[${c.severity}] ` : c.status === "SKIP" ? "[Needs program] " : `[${c.status}] `), document.createTextNode(c.title));
        if (c.where) li.append(" ", el("code", "", c.where));
        if (c.fix) li.append(el("br"), el("span", "fix", `How to correct: ${c.fix}`));
        ul.appendChild(li);
      });
      if (sorted.length > 200) ul.appendChild(el("li", "", `${sorted.length - 200} more in the downloaded report.`));
      d.appendChild(ul);
      $("details").appendChild(d);
    });
    $("results").classList.remove("hidden");
  }

  function save() {
    const who = S.get();
    const doc = document.implementation.createHTMLDocument("AppSecPrune browser edition report");
    const b = doc.body;
    const add = (t, x) => { const e = doc.createElement(t); e.textContent = x; b.appendChild(e); return e; };
    const st = doc.createElement("style");
    st.textContent = "body{font:15px Segoe UI,Arial,sans-serif;max-width:1000px;margin:30px auto;padding:0 16px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccd;padding:6px 8px;text-align:left;vertical-align:top;overflow-wrap:anywhere}";
    doc.head.appendChild(st);
    add("h1", "AppSecPrune browser edition report");
    add("p", `Visitor: ${who ? who.name : "-"} | Folder: ${folder} | ${new Date().toLocaleString()}`);
    add("p", "File checks only. The application was not started. Provided as is, without warranty; not a certification or audit.");
    results.forEach((r) => {
      add("h2", `${r.task}: ${r.pass} passed, ${r.fail} failed`);
      const t = doc.createElement("table");
      [["Result", "Check", "Where", "How to correct"], ...(r.checks.length ? r.checks.map((c) => [c.status === "FAIL" ? c.severity : c.status === "SKIP" ? "Needs program" : c.status, c.title, c.where || "", c.fix || ""]) : [["N/A", "No files for this feature", "", ""]])].forEach((row, i) => { const tr = doc.createElement("tr"); row.forEach((x) => { const c = doc.createElement(i ? "td" : "th"); c.textContent = x; tr.appendChild(c); }); t.appendChild(tr); });
      b.appendChild(t);
    });
    const a = el("a");
    a.href = URL.createObjectURL(new Blob([`<!doctype html>${doc.documentElement.outerHTML}`], { type: "text/html" }));
    a.download = `AppSecPrune-${folder.replace(/[^\w.-]+/g, "_")}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function saveLog() {
    const who = S.get();
    const lines = (id) => [...$(id).children].map((e) => e.textContent);
    const text = ["AppSecPrune browser edition log", `Visitor : ${who ? who.name : "-"}`, `Project : ${folder}`, `Saved   : ${new Date().toLocaleString()}`, "", "=== Output ===", ...lines("log")];
    results.forEach((r) => {
      text.push("", `=== ${r.task}: ${r.pass} passed, ${r.fail} failed ===`);
      r.checks.forEach((c) => {
        text.push(`${c.status === "FAIL" ? `FAIL [${c.severity}]` : c.status === "SKIP" ? "NEEDS PROGRAM" : c.status}  ${c.title}${c.where ? `  (${c.where})` : ""}`);
        if (c.fix) text.push(`      How to correct: ${c.fix}`);
      });
    });
    text.push("", "=== This page's web requests (not a packet capture) ===", ...lines("net"));
    const a = el("a");
    a.href = URL.createObjectURL(new Blob([text.join("\r\n")], { type: "text/plain" }));
    a.download = `AppSecPrune-${folder.replace(/[^\w.-]+/g, "_")}-log.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  $("all").addEventListener("click", () => setAll(true));
  $("none").addEventListener("click", () => setAll(false));
  $("agree").addEventListener("change", refresh);
  $("check").addEventListener("click", verify);
  $("runall").addEventListener("click", () => start(true));
  $("runsel").addEventListener("click", () => start(false));
  $("save").addEventListener("click", save);
  $("savelog").addEventListener("click", saveLog);
  S.onChange(refresh);
  refresh();
})();
