"use strict";
// Project folder checker. Reads file NAMES only, in the browser. File contents are never opened and nothing is sent:
// this page's content-security policy blocks every outgoing request (connect-src 'none').
(function (root) {
  const SKIP = new Set([".git", ".venv", "venv", "node_modules", ".terraform", "__pycache__"]);

  // Same rules as detect() in AppSecPrune. paths: file paths relative to the chosen folder, with "/" separators.
  function detect(paths) {
    const files = paths.filter((p) => !p.split("/").slice(0, -1).some((d) => SKIP.has(d)));
    const name = (p) => p.split("/").pop();
    const count = (rx) => files.filter((p) => rx.test(name(p))).length;
    const n = (k, one, many) => `${k} ${k === 1 ? one : many || one + "s"}`;
    const py = count(/\.py$/i);
    const tf = count(/\.tf$/i);
    const tests = count(/^test_.*\.py$|_test\.py$/i);
    const docker = count(/^(dockerfile|containerfile)(\..*)?$|^(docker-)?compose.*\.ya?ml$/i);
    const certs = count(/\.(crt|cer|pem|der|p7b|p7c|csr|crl|key|p12|pfx)$/i);
    const app = files.some((p) => p.toLowerCase() === "app/app.py");
    const coll = files.find((p) => {
      const parts = p.split("/");
      const dir = parts.length > 1 ? parts[parts.length - 2].toLowerCase() : "";
      return /\.json$/i.test(p) && (["api-tests", "collections", "postman"].includes(dir) || /collection/i.test(name(p)));
    });
    const sqlite = files.find((p) => /\.(db|sqlite3?)$/i.test(p));
    const code = count(/\.(py|js|ts|mjs|cjs|jsx|tsx|java|kt|cs|go|rb|php|rs|scala|tf|ya?ml|toml|properties|prisma)$|^(package\.json|requirements.*\.txt|pom\.xml|\.env.*)$/i);
    const pyFiles = n(py, "Python file");
    const tfFiles = n(tf, "Terraform file");
    const has = [py && "packages", docker && "Dockerfile", tf && "Terraform"].filter(Boolean);
    const live = [app && "app/app.py", tf && tfFiles].filter(Boolean);
    const ready = (t) => ["ready", t];
    const na = (t) => ["na", t];
    return {
      "Unit Tests": tests || docker
        ? ready([tests && n(tests, "test file"), docker && "Docker files (container tests)"].filter(Boolean).join("; "))
        : na("No test_*.py files and no Dockerfile or compose file"),
      "API Test": !app ? na("No app/app.py in the chosen folder")
        : coll ? ready(`app/app.py and ${coll}`)
          : ["input", "Add an API collection (.json) to an api-tests, collections or postman folder"],
      "DB Test": sqlite ? ready(`SQLite file found: ${sqlite}`)
        : code ? ["auto", "AppSecPrune reads the project's settings and code to identify the database"]
          : na("No source code or settings files"),
      "Certificate-Check": ready(certs ? n(certs, "certificate or key file") : "No certificate files, so the check passes"),
      "Secrets, Certificate & Token Management": ready("Source code and configuration" + (app ? ", and app/app.py" : "")),
      "TLS Handshake Test": ["input", "Choose a certificate, its private key, the common name and the key password in AppSecPrune"],
      "Python Lint": py ? ready(pyFiles) : na("No Python files"),
      "SAST IaC": tf ? ready(tfFiles) : na("No Terraform (.tf) files"),
      "Code Quality (SonarQube-style)": py ? ready(pyFiles) : na("No Python files"),
      "Dependency & Container Scan (Snyk-style)": has.length ? ready(has.join(", ")) : na("No Python, Docker or Terraform files"),
      "Resilience & DR Test": live.length ? ready(live.join(", ")) : na("No app/app.py or Terraform files"),
      "Security Scanner": ["manual", "Enter the web address of the running application in AppSecPrune"],
    };
  }

  // A likely wrong folder level: app/app.py exists, but further down. Returns the folder to choose instead.
  function betterFolder(paths) {
    if (paths.some((p) => p.toLowerCase() === "app/app.py")) return "";
    if (paths.some((p) => p.toLowerCase() === "app.py")) return "..";
    const hit = paths.find((p) => /\/app\/app\.py$/i.test(p) && !p.split("/").some((d) => SKIP.has(d)));
    return hit ? hit.slice(0, -"/app/app.py".length) : "";
  }

  root.APSP = { detect, betterFolder };
  if (typeof document === "undefined") return;

  const $ = (id) => document.getElementById(id);
  const LIMIT = 200000;
  const WORD = { ready: "READY", input: "NEEDS INPUT", na: "NOT APPLICABLE", manual: "MANUAL", auto: "CHECKED AT RUN" };
  const BADGE = { ready: "r", input: "i", na: "n", manual: "m", auto: "m" };
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  function show(folder, paths) {
    const body = $("chk-table").querySelector("tbody");
    body.textContent = "";
    const result = detect(paths);
    const total = { ready: 0, input: 0, na: 0, manual: 0, auto: 0 };
    for (const [task, [state, why]] of Object.entries(result)) {
      total[state]++;
      const tr = el("tr");
      const st = el("td");
      st.appendChild(el("span", "badge " + BADGE[state], WORD[state]));
      const tn = el("td");
      tn.appendChild(el("b", "", task));
      tr.append(tn, st, el("td", "", why));
      body.appendChild(tr);
    }
    const who = window.APSPSession.get();
    window.APSPSession.log(`Folder checked: ${folder} (${total.ready} ready, ${total.input} need input)`);
    $("chk-msg").textContent = paths.length
      ? `${who ? who.name + " \u00b7 " : ""}${folder}: ${total.ready} ready, ${total.input} need input, ${total.manual} manual, ${total.auto ? total.auto + " checked at run, " : ""}${total.na} not applicable.`
      : `${folder} has no files to check. Choose the folder that holds the source code.`;
    const hint = betterFolder(paths);
    $("chk-hint").hidden = !hint;
    $("chk-hint").textContent = hint === ".."
      ? "This looks like the app folder itself. Choose the folder above it."
      : hint ? `This may be the wrong level. app/app.py was found further down: try choosing "${hint}".` : "";
    $("chk-result").hidden = !paths.length;
  }

  async function walk(dir, prefix, out) {
    for await (const [name, h] of dir.entries()) {
      if (out.length >= LIMIT) throw new Error("This folder has too many files. Choose one project's folder.");
      if (h.kind === "file") out.push(prefix + name);
      else if (!SKIP.has(name)) await walk(h, prefix + name + "/", out);
    }
  }

  async function pick() {
    if (!window.showDirectoryPicker) {
      $("chk-input").click(); // Firefox and Safari
      return;
    }
    let dir;
    try {
      dir = await window.showDirectoryPicker({ mode: "read" });
    } catch (e) {
      if (e.name !== "AbortError") $("chk-msg").textContent = "The browser did not allow access to that folder. Choose another one.";
      return;
    }
    $("chk-msg").textContent = "Checking\u2026";
    $("chk-btn").disabled = true;
    try {
      const out = [];
      await walk(dir, "", out);
      show(dir.name, out);
    } catch (e) {
      $("chk-result").hidden = true;
      $("chk-hint").hidden = true;
      $("chk-msg").textContent = e.name === "Error" ? e.message : "Part of that folder could not be read. Choose another one.";
    } finally {
      gate();
    }
  }

  function gate() {
    const s = window.APSPSession.get();
    $("chk-btn").disabled = !s;
    if (!s) {
      $("chk-result").hidden = true;
      $("chk-hint").hidden = true;
      $("chk-msg").textContent = "";
    }
  }
  window.APSPSession.onChange(gate);
  gate();
  $("chk-btn").addEventListener("click", pick);
  $("chk-input").addEventListener("change", (ev) => {
    const list = [...ev.target.files].map((f) => f.webkitRelativePath);
    show(list.length ? list[0].split("/")[0] : "The chosen folder", list.map((p) => p.split("/").slice(1).join("/")));
    ev.target.value = "";
  });
})(typeof window === "undefined" ? globalThis : window);
