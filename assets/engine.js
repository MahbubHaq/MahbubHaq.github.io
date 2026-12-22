"use strict";
// AppSecPrune browser edition: checks that read project files. Runs in the visitor's browser. No file content is ever sent.
// files: [{ path: "app/app.py", text: "..." , bytes: Uint8Array (certificates only) }]
(function (root) {
  const CODE = /\.(py|js|ts|mjs|cjs|jsx|tsx|java|kt|cs|go|rb|php)$/i;
  const YAML = /\.ya?ml$/i;
  const TESTFILE = /(^|\/)(tests?|__tests__|spec)\/|(^|\/)test_[^/]*$|(_test|\.test|\.spec)\.\w+$/i;
  const COMMENT = /^\s*(#|\/\/|\*|\/\*|<!--|;)/;
  const base = (p) => p.split("/").pop();
  const isDocker = (f) => /^(dockerfile|containerfile)(\..*)?$/i.test(base(f.path));
  const isCompose = (f) => /^(docker-)?compose.*\.ya?ml$/i.test(base(f.path));
  const isTf = (f) => /\.tf$/i.test(f.path);
  const isPy = (f) => /\.py$/i.test(f.path);
  const lineOf = (text, i) => text.slice(0, i).split("\n").length;
  const s = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;

  class Out {
    constructor() { this.checks = []; }
    pass(title) { this.checks.push({ status: "PASS", title }); }
    fail(severity, title, where, fix) { this.checks.push({ status: "FAIL", severity, title, where: where || "", fix: fix || "" }); }
    skip(title) { this.checks.push({ status: "SKIP", title }); }
    info(title) { this.checks.push({ status: "INFO", title }); }
    // one FAIL per hit, or one PASS when there is none
    each(hits, severity, title, fix, good) {
      hits.forEach((h) => this.fail(severity, title, h, fix));
      if (!hits.length && good) this.pass(good);
    }
  }

  function hits(files, rx, comments) {
    const out = [];
    for (const f of files) {
      if (!f.text) continue;
      f.lines = f.lines || f.text.split(/\r?\n/);
      f.lines.forEach((ln, i) => {
        if (ln.length <= 2000 && (comments || !COMMENT.test(ln)) && rx.test(ln)) out.push(`${f.path}:${i + 1}`);
      });
    }
    return out;
  }
  const blocks = (f, kind) => {
    const out = [];
    const rx = new RegExp(`^resource\\s+"(${kind})"\\s+"([^"]+)"\\s*\\{([\\s\\S]*?)^\\}`, "gm");
    let m;
    while ((m = rx.exec(f.text))) out.push({ type: m[1], name: m[2], body: m[3], where: `${f.path}:${lineOf(f.text, m.index)}` });
    return out;
  };

  // ---------------------------------------------------------------- databases
  const DB = {
    PostgreSQL: [5432, /postgres(ql)?(\+\w+)?:\/\/|jdbc:postgresql:|backends\.postgresql|\b(import|from)\s.*\b(psycopg2?|asyncpg)\b|['"]pg['"]|image:\s*\S*(postgres|postgis)\b|engine\s*=\s*"(aurora-)?postgres|UseNpgsql|lib\/pq|jackc\/pgx/i, /psycopg|asyncpg|pg8000|"pg"|org\.postgresql|Npgsql/i],
    "MySQL / MariaDB": [3306, /(mysql|mariadb)(\+\w+)?:\/\/|jdbc:(mysql|mariadb):|backends\.mysql|\b(import|from)\s.*\b(pymysql|MySQLdb|aiomysql)\b|require\(['"]mysql2?['"]|image:\s*\S*(mysql|mariadb)\b|engine\s*=\s*"(aurora-mysql|mysql|mariadb)"|UseMySql|new mysqli\(/i, /pymysql|mysqlclient|mysql-connector|"mysql2?"|mariadb/i],
    "SQL Server": [1433, /mssql(\+\w+)?:\/\/|jdbc:sqlserver:|\bimport\s+pymssql|SQL Server\}|require\(['"]mssql['"]|mcr\.microsoft\.com\/(mssql|azure-sql)|engine\s*=\s*"sqlserver|UseSqlServer/i, /pymssql|mssql|tedious|SqlClient/i],
    Oracle: [1521, /oracle(\+\w+)?:\/\/|jdbc:oracle:|backends\.oracle|\bimport\s+(cx_Oracle|oracledb)|require\(['"]oracledb['"]|engine\s*=\s*"oracle-/i, /cx_Oracle|oracledb|ojdbc/i],
    SQLite: [0, /sqlite(\+\w+)?:\/|jdbc:sqlite:|backends\.sqlite3|\b(import|from)\s.*\b(sqlite3|aiosqlite)\b|require\(['"](better-)?sqlite3['"]|UseSqlite/i, /aiosqlite|"(better-)?sqlite3"|sqlite-jdbc|go-sqlite3/i],
    MongoDB: [27017, /mongodb(\+srv)?:\/\/|\b(import|from)\s.*\b(pymongo|motor|mongoengine)\b|['"](mongodb|mongoose)['"]\)|image:\s*\S*mongo\b|aws_docdb/i, /pymongo|mongoengine|"mongoose"|"mongodb"/i],
    Redis: [6379, /rediss?:\/\/|\b(import|from)\s+redis\b|['"](io)?redis['"]\)|image:\s*\S*(redis|valkey)\b|aws_elasticache/i, /^\s*redis\b|django-redis|"(io)?redis"|jedis/i],
    DynamoDB: [0, /(resource|client)\(\s*['"]dynamodb['"]|aws_dynamodb_table|DynamoDBClient/i, /pynamodb|client-dynamodb/i],
    Cassandra: [9042, /^\s*from\s+cassandra\b|image:\s*\S*(cassandra|scylla)\b|cassandra-driver['"]\)/i, /cassandra-driver|gocql/i],
    "Elasticsearch / OpenSearch": [9200, /^\s*from\s+(elasticsearch|opensearchpy)\b|image:\s*\S*(elasticsearch|opensearch)[:/]|aws_(opensearch|elasticsearch)_domain/i, /^\s*elasticsearch|opensearch-py|@elastic\/elasticsearch/i],
  };
  const MANIFEST = /^(requirements.*\.(txt|in)|pyproject\.toml|pipfile|package\.json|pom\.xml|build\.gradle(\.kts)?|go\.mod|gemfile|composer\.json|.*\.csproj)$/i;
  function databases(files) {
    const found = [];
    const live = files.filter((f) => f.text && !TESTFILE.test(f.path) && !/\.(md|txt|rst|html?|lock|json)$/i.test(f.path));
    const man = files.filter((f) => f.text && MANIFEST.test(base(f.path)));
    for (const [type, [port, used, pack]] of Object.entries(DB)) {
      const strong = hits(live.filter((f) => !MANIFEST.test(base(f.path))), used);
      const weak = hits(man, pack);
      if (strong.length || weak.length) found.push({ type, port, used: strong.length > 0, where: [...strong, ...weak].slice(0, 3) });
    }
    return found.sort((a, b) => b.used - a.used);
  }

  const SQL = "(?:SELECT\\s[^\\n]*?\\sFROM\\s|INSERT\\s+INTO\\s|UPDATE\\s+\\S+\\s+SET\\s|DELETE\\s+FROM\\s)";
  const SQLI = [SQL, SQL.replace(/[A-Z]{2,}/g, (w) => w.toLowerCase())].flatMap((q) => [
    `\\b[fF]"\\s*${q}[^"\\n]*\\{`, `\\b[fF]'\\s*${q}[^'\\n]*\\{`, `\\b[fF]"""\\s*${q}[^"]*\\{`,
    `"\\s*${q}[^"\\n]*"\\s*(?:\\+|%\\s*[\\w(]|\\.format\\()`, `'\\s*${q}[^'\\n]*'\\s*(?:\\+|%\\s*[\\w(]|\\.format\\()`, "`\\s*" + q + "[^`]*\\$\\{",
  ]);
  function builtSql(files) {
    const out = new Set();
    for (const f of files.filter((x) => x.text && CODE.test(x.path) && !TESTFILE.test(x.path))) {
      const lines = f.text.split("\n");
      for (const src of SQLI) {
        const rx = new RegExp(src, "g");
        let m;
        while ((m = rx.exec(f.text))) {
          const n = lineOf(f.text, m.index);
          if (!COMMENT.test(lines[n - 1]) && !/noqa: S608|nosec/.test(lines[n - 1])) out.add(`${f.path}:${n}`);
        }
      }
    }
    return [...out];
  }

  // ---------------------------------------------------------------- X.509
  const OID = { "1.2.840.113549.1.1.5": "SHA-1", "1.2.840.113549.1.1.4": "MD5", "1.2.840.10045.4.1": "SHA-1" };
  function der(b, p, end) {
    if (p + 2 > end) throw new Error("short");
    const tag = b[p];
    let len = b[p + 1];
    let h = 2;
    if (len & 0x80) {
      const n = len & 0x7f;
      if (!n || n > 4) throw new Error("length");
      len = 0;
      for (let i = 0; i < n; i++) len = len * 256 + b[p + 2 + i];
      h += n;
    }
    if (p + h + len > end) throw new Error("range");
    return { tag, start: p + h, end: p + h + len };
  }
  const kids = (b, n) => { const out = []; for (let p = n.start; p < n.end;) { const k = der(b, p, n.end); out.push(k); p = k.end; } return out; };
  const oid = (b, n) => {
    const out = [Math.floor(b[n.start] / 40), b[n.start] % 40];
    for (let p = n.start + 1, v = 0; p < n.end; p++) { v = v * 128 + (b[p] & 0x7f); if (!(b[p] & 0x80)) { out.push(v); v = 0; } }
    return out.join(".");
  };
  const when = (b, n) => {
    let t = String.fromCharCode(...b.slice(n.start, n.end));
    if (n.tag === 0x17) t = (+t.slice(0, 2) < 50 ? "20" : "19") + t;
    return new Date(Date.UTC(+t.slice(0, 4), t.slice(4, 6) - 1, +t.slice(6, 8), +t.slice(8, 10), +t.slice(10, 12)));
  };
  function x509(b) {
    const [tbs, alg] = kids(b, der(b, 0, b.length));
    let k = kids(b, tbs);
    if (k[0].tag === 0xa0) k = k.slice(1);
    const [from, to] = kids(b, k[3]);
    const [ka, bits] = kids(b, k[5]);
    let rsa = 0;
    if (oid(b, kids(b, ka)[0]) === "1.2.840.113549.1.1.1") {
      const mod = kids(b, der(b, bits.start + 1, bits.end))[0];
      rsa = (mod.end - mod.start - (b[mod.start] === 0 ? 1 : 0)) * 8;
    }
    return { from: when(b, from), to: when(b, to), weak: OID[oid(b, kids(b, alg)[0])] || "", rsa };
  }
  function certificates(f) {
    const text = f.text || "";
    const list = [...text.matchAll(/-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/g)].map((m) => {
      const bin = atob(m[1].replace(/\s+/g, ""));
      return Uint8Array.from(bin, (c) => c.charCodeAt(0));
    });
    if (!list.length && f.bytes && f.bytes[0] === 0x30 && /\.(cer|der|crt)$/i.test(f.path)) list.push(f.bytes);
    return list;
  }

  // ---------------------------------------------------------------- the 12 features
  function dockerChecks(files, o) {
    for (const f of files.filter(isDocker)) {
      const t = f.text || "";
      const from = [...t.matchAll(/^\s*FROM\s+(?:--\S+\s+)?(\S+)/gim)].map((m) => m[1]);
      const stages = new Set([...t.matchAll(/^\s*FROM\s+.*\sAS\s+(\S+)/gim)].map((m) => m[1].toLowerCase()));
      const loose = from.filter((i) => !stages.has(i.toLowerCase()) && i !== "scratch" && !i.includes("$") && (!/[:@]/.test(base(i)) || /:latest$/.test(i)));
      loose.length ? o.fail("Medium", `image version is not fixed: ${loose.join(", ")}`, f.path, "Name an exact version, or better a digest (@sha256:...).") : o.pass(`image versions are fixed (${f.path})`);
      const users = [...t.matchAll(/^\s*USER\s+(\S+)/gim)].map((m) => m[1]);
      const last = users[users.length - 1];
      !last || /^(root|0)(:|$)/.test(last) ? o.fail("High", "container runs as root", f.path, "Create a user and add a USER line before CMD.") : o.pass(`container does not run as root (${f.path})`);
      /^\s*HEALTHCHECK\s/im.test(t) ? o.pass(`health check is defined (${f.path})`) : o.fail("Minor", "no HEALTHCHECK", f.path, "Add a HEALTHCHECK so a failed container is noticed.");
      o.each(hits([f], /^\s*(ENV|ARG)\s+\S*(PASSWORD|SECRET|TOKEN|API_?KEY)\S*[ =]\S+/i), "Critical", "secret written into the image", "Pass secrets at run time, not in the Dockerfile.");
      o.each(hits([f], /^\s*ADD\s+https?:/i), "Medium", "ADD downloads a file without checking it", "Use curl with a checksum, or COPY.");
    }
    const c = files.filter(isCompose);
    o.each(hits(c, /^\s*privileged:\s*true/i), "High", "container is privileged", "Remove privileged: true and add only the capabilities it needs.");
    o.each(hits(c, /docker\.sock/), "High", "container can control Docker (docker.sock is mounted)", "Remove the docker.sock mount.");
    o.each(hits(c, /network_mode:\s*['"]?host/i), "Medium", "container uses the host network", "Use a normal network and publish only the needed ports.");
  }

  const TASKS = {
    "Unit Tests": (files, o) => {
      const tests = files.filter((f) => isPy(f) && /^test_|_test\.py$/i.test(base(f.path)));
      const cases = tests.flatMap((f) => [...(f.text || "").matchAll(/^([ \t]*)(?:async\s+)?def\s+(test\w*)\s*\([\s\S]*?(?=^\1\S|(?![\s\S]))/gm)].map((m) => ({ name: m[2], body: m[0], where: `${f.path}:${lineOf(f.text, m.index)}` })));
      if (tests.length) {
        o.info(`${s(cases.length, "test case")} found in ${s(tests.length, "file")}`);
        o.each(cases.filter((c) => !/\bassert|raises|warns|\.fail\(|self\.assert/.test(c.body)).map((c) => c.where), "Minor", "test checks nothing (no assert)", "Add an assert, or remove the test.", "every test case checks something");
        o.each(hits(tests, /@pytest\.mark\.skip\b|@unittest\.skip\b/), "Warning", "test is switched off", "Fix the test or remove it.");
        o.skip("running the test cases needs the AppSecPrune program");
      }
      if (files.some((f) => isDocker(f) || isCompose(f))) dockerChecks(files, o);
      else if (!tests.length && files.some((f) => CODE.test(f.path))) o.fail("Medium", "the project has no unit tests", "", "Add test_*.py files that check the main functions.");
    },
    "API Test": (files, o) => {
      const colls = files.filter((f) => /\.json$/i.test(f.path) && (/(^|\/)(api-tests|collections|postman)\//i.test(f.path) || /collection/i.test(base(f.path))));
      let routes = [];
      for (const f of files.filter((x) => x.text && CODE.test(x.path) && !TESTFILE.test(x.path))) {
        const pre = (/Blueprint\([^)]*url_prefix\s*=\s*['"](\/[^'"]*)['"]/.exec(f.text) || ["", ""])[1].replace(/\/$/, "");
        for (const m of f.text.matchAll(/(?:@\w+\.(route|get|post|put|patch|delete)|\b(?:app|router)\.(get|post|put|patch|delete))\(\s*['"`](\/[^'"`]*)['"`]/g)) routes.push([pre + m[3], `${f.path}:${lineOf(f.text, m.index)}`]);
      }
      if (routes.some(([p]) => /^\/api(\/|$)/.test(p))) routes = routes.filter(([p]) => /^\/api(\/|$)/.test(p)); // the others are web pages
      if (!colls.length && !routes.length) return;
      o.info(`${s(routes.length, "API route")} found in the code`);
      const reqs = [];
      for (const f of colls) {
        let j;
        try { j = JSON.parse(f.text); } catch (e) { o.fail("High", "API collection is not valid JSON", f.path, "Export the collection again."); continue; }
        const walk = (n) => {
          if (Array.isArray(n)) return n.forEach(walk);
          if (!n || typeof n !== "object") return;
          const r = n.request || n;
          const url = typeof r.url === "string" ? r.url : r.url && r.url.raw ? r.url.raw : typeof n.path === "string" ? n.path : "";
          if (url && (r.method || n.method)) reqs.push([url, JSON.stringify(n), f.path, n.name || url]);
          else Object.values(n).forEach(walk);
        };
        walk(j);
        o.pass(`API collection is valid JSON (${f.path})`);
      }
      if (!colls.length) o.fail("Medium", "no API collection in the project", "", "Export one (JSON) to an api-tests folder.");
      else {
        o.info(`${s(reqs.length, "request")} in the collection`);
        const norm = (p) => p.replace(/^https?:\/\/[^/]+|^\{\{[^}]+\}\}/, "").split("?")[0].replace(/<[^>]+>|:\w+|\{\{?[^}]+\}?\}/g, "*").replace(/\/$/, "");
        const same = (a, b) => { const x = a.split("/"); const y = b.split("/"); return x.length === y.length && x.every((v, i) => v === y[i] || v === "*" || y[i] === "*"); };
        o.each(routes.filter(([p]) => !reqs.some(([u]) => same(norm(p), norm(u)))).map(([p, w]) => `${w} ${p}`), "Minor", "API route has no request in the collection", "Add a request for this route.", routes.length ? "every API route has a request" : "");
        o.each(reqs.filter(([u]) => /^http:\/\/(?!localhost|127\.)/i.test(u)).map(([, , p, n]) => `${p} (${n})`), "High", "request uses plain HTTP", "Use https.");
      }
      o.skip("sending the requests needs the AppSecPrune program");
    },
    "DB Test": (files, o) => {
      const dbs = databases(files);
      if (!dbs.length) return;
      dbs.forEach((d) => o.pass(`database identified: ${d.type} - ${d.used ? "in use" : "listed as a dependency only"} (${d.where.join(", ")})`));
      o.each(builtSql(files), "Critical", "SQL injection: a query is built from text", "Use query parameters (? or %s) instead of adding values to the text.", "no SQL query built from text was found");
      const cfg = files.filter((f) => !TESTFILE.test(f.path) && !/\.(md|rst)$|\.env\.example$/i.test(f.path));
      o.each(hits(cfg, /\b(postgres(ql)?|mysql|mariadb|mssql|mongodb(\+srv)?|rediss?|oracle)(\+\w+)?:\/\/[^\s:/@'"]*:(?![[<{$%]|change|example|your|xxx|\*)[^\s@'"]+@/i), "Critical", "database password written in a file", "Move it to a secret store or environment variable, then change the password.", "no database password in a connection address");
      const ports = dbs.filter((d) => d.port).map((d) => d.port).join("|");
      if (ports) {
        o.each(hits(files.filter((f) => YAML.test(f.path)), new RegExp(`^\\s*-\\s*['"]?(?!127\\.0\\.0\\.1)(?:[\\d.]+:)?\\d+:(${ports})(/tcp)?['"]?\\s*$`)), "High", "database port is open to the network", "Publish it as 127.0.0.1:PORT:PORT, or do not publish it.");
        o.each(hits(files, /POSTGRES_HOST_AUTH_METHOD\W+trust|ALLOW_EMPTY_PASSWORD\W+(yes|true|1)/i), "Critical", "database accepts connections without a password", "Set a password.");
      }
      for (const f of files.filter(isTf)) for (const b of blocks(f, "aws_db_instance|aws_rds_cluster|aws_docdb_cluster")) {
        /storage_encrypted\s*=\s*true/.test(b.body) ? o.pass(`storage is encrypted: ${b.name}`) : o.fail("High", `database storage is not encrypted: ${b.name}`, b.where, "Set storage_encrypted = true.");
        if (/publicly_accessible\s*=\s*true/.test(b.body)) o.fail("Critical", `database is reachable from the internet: ${b.name}`, b.where, "Set publicly_accessible = false.");
      }
      o.each(files.filter((f) => /\.(db|sqlite3?)$/i.test(f.path)).map((f) => f.path), "Medium", "SQLite database file is inside the project folder", "Keep data files outside the source folder and out of git.");
      o.skip("live tests (create, read, brute force, latency) need the AppSecPrune program");
    },
    "Certificate-Check": (files, o, opt) => {
      const list = files.filter((f) => /\.(crt|cer|pem|der|key|p12|pfx)$/i.test(f.path));
      if (!list.length) return;
      const days = opt.minDays || 30;
      for (const f of list) {
        if (/\.(p12|pfx)$/i.test(f.path)) { o.skip(`${f.path}: password-protected store, needs the AppSecPrune program`); continue; }
        if (/-----BEGIN (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/.test(f.text || "") && !/Proc-Type: 4,ENCRYPTED/.test(f.text)) o.fail("Critical", "private key is stored without encryption", f.path, "Encrypt the key or keep it in an HSM or secret store.");
        let found = [];
        try { found = certificates(f).map(x509); } catch (e) { o.fail("Medium", "certificate cannot be read", f.path, "Export it again as PEM or DER."); continue; }
        for (const c of found) {
          const left = Math.floor((c.to - (opt.now || Date.now())) / 864e5);
          if (left < 0) o.fail("Critical", `certificate expired ${-left} day(s) ago`, f.path, "Renew it.");
          else if (left < days) o.fail("High", `certificate expires in ${left} day(s)`, f.path, "Renew it now.");
          else o.pass(`certificate is valid for ${left} more days (${f.path})`);
          if (c.weak) o.fail("High", `certificate is signed with ${c.weak}`, f.path, "Issue it again with SHA-256 or stronger.");
          if (c.rsa && c.rsa < 2048) o.fail("High", `RSA key is only ${c.rsa} bits`, f.path, "Use at least 2048 bits (3072 for new keys).");
        }
      }
    },
    "Secrets, Certificate & Token Management": (files, o) => {
      const src = files.filter((f) => f.text && !/(package-lock\.json|yarn\.lock|\.lock|\.min\.js|\.svg)$/i.test(f.path));
      const rules = [
        [/\bAKIA[0-9A-Z]{16}\b/, "Critical", "AWS access key"], [/\bgh[pousr]_[A-Za-z0-9]{36,}/, "Critical", "GitHub token"],
        [/\bsk_live_[0-9A-Za-z]{16,}/, "Critical", "Stripe live key"], [/\bxox[baprs]-[0-9A-Za-z-]{10,}/, "Critical", "Slack token"],
        [/\bAIza[0-9A-Za-z_-]{35}\b/, "High", "Google API key"], [/-----BEGIN (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/, "Critical", "private key"],
        [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, "High", "JWT token"],
        [/^\s*SECRET_KEY\s*=\s*['"][^'"{$<]{8,}['"]/, "Critical", "framework SECRET_KEY"],
        [/(password|passwd|api_?key|secret|token)(?!\s+:')['"]?\s*[:=]\s*['"](?!change|example|your|xxx|test|dummy|placeholder|password|\*|<|\$|\{|%)[^'"\s]{8,}['"]/i, "High", "password or key"],
      ];
      const seen = new Set();
      let n = 0;
      for (const [rx, sev, name] of rules) for (const h of hits(src.filter((f) => !(TESTFILE.test(f.path) && sev === "High")), rx, true)) {
        if (seen.has(h)) continue;
        seen.add(h);
        n++;
        o.fail(sev, `${name} is written in a file`, h, "Remove it, change the secret, and load it from a secret store at run time.");
      }
      if (!n) o.pass("no secrets found in the files");
      const env = files.filter((f) => /^\.env(\.(local|prod|production))?$/i.test(base(f.path)));
      o.each(env.map((f) => f.path), "Medium", ".env file is in the project folder", "Keep it out of git (.gitignore) and out of images (.dockerignore).");
      if (files.some(isDocker) && !files.some((f) => base(f.path) === ".dockerignore")) o.fail("High", "no .dockerignore: secrets can be copied into the image", "", "Add .dockerignore with .env, .git and key files.");
      o.skip("git history and live session checks need the AppSecPrune program");
    },
    "TLS Handshake Test": (files, o) => {
      const conf = files.filter((f) => f.text && /\.(conf|cfg|tftpl|ini|ya?ml|tf|properties)$/i.test(f.path));
      const code = files.filter((f) => f.text && CODE.test(f.path) && !TESTFILE.test(f.path));
      const proto = hits(conf, /ssl_protocols|SSLProtocol|ssl-min-ver|minimum_protocol_version|ssl_policy/i);
      const old = [...hits(conf, /(ssl_protocols|SSLProtocol|minimum_protocol_version)(?!.*-TLSv1\.1).*(SSLv[23]|TLSv1(\.1)?(?![.\d])|TLSv1_2016)/i), ...hits(code, /PROTOCOL_(SSLv\w+|TLSv1(_1)?)\b|TLSVersion\.TLSv1(_1)?\b|minVersion:\s*['"]TLSv1(\.1)?['"]/)];
      const off = hits(code, /verify\s*=\s*False|CERT_NONE|check_hostname\s*=\s*False|rejectUnauthorized:\s*false|InsecureSkipVerify:\s*true|_create_unverified_context/);
      const weak = hits(conf, /ssl_ciphers?.*(?<![!-])\b(RC4|3DES|DES-CBC|NULL|EXPORT|MD5)\b/i);
      if (!proto.length && !old.length && !off.length && !weak.length && !code.length && !conf.length) return;
      o.each(old, "High", "old TLS or SSL version is allowed", "Allow only TLS 1.2 and TLS 1.3.", "no old TLS or SSL version is allowed");
      o.each(off, "High", "certificate checking is switched off", "Remove it and trust the right CA instead.", "certificate checking is not switched off in the code");
      o.each(weak, "High", "weak cipher is allowed", "Use AEAD ciphers only (AES-GCM, ChaCha20).", "no weak cipher is allowed");
      if (!proto.length) o.info("no TLS server settings found in the files");
      o.skip("a real handshake with your certificate and key needs the AppSecPrune program");
    },
    "Python Lint": (files, o) => {
      const py = files.filter((f) => f.text && isPy(f));
      if (!py.length) return;
      const code = py.filter((f) => !TESTFILE.test(f.path));
      const R = [
        [code, /(?<![.\w])(eval|exec)\s*\(/, "High", "eval or exec runs text as code", "Use a parser such as ast.literal_eval or json."],
        [code, /shell\s*=\s*True|\bos\.(system|popen)\s*\(/, "High", "command runs through the shell", "Pass a list of arguments without shell=True."],
        [code, /\bpickle\.loads?\s*\(|\byaml\.load\s*\((?!.*Safe)/, "High", "unsafe loading of data", "Use json, or yaml.safe_load."],
        [code, /hashlib\.(md5|sha1)\s*\((?!.*usedforsecurity\s*=\s*False)/, "Medium", "weak hash (MD5 or SHA-1)", "Use SHA-256, or a password hash such as Argon2."],
        [code, /\brandom\.(random|randint|choice)\s*\(.*|(?<=token.*)random\./i, "Minor", "random is not safe for secrets", "Use the secrets module for tokens and passwords."],
        [py, /^\s*except\s*:/, "Minor", "except without a type hides errors", "Name the exception."],
        [py, /def\s+\w+\([^)]*=\s*(\[\]|\{\})/, "Medium", "changeable default argument", "Use None and create the list inside."],
        [py, /[^=!<>]==\s*None\b|!=\s*None\b/, "Minor", "comparison with None", "Use 'is None' or 'is not None'."],
        [py, /^\s*from\s+\S+\s+import\s+\*/, "Minor", "import *", "Import only the names you use."],
      ];
      R.forEach(([fs, rx, sev, t, fix]) => o.each(hits(fs, rx), sev, t, fix, `none found: ${t}`));
      const unused = [];
      for (const f of py.filter((x) => base(x.path) !== "__init__.py")) for (const m of f.text.matchAll(/^import[ \t]+(\w+)(?:[ \t]+as[ \t]+(\w+))?[ \t]*(?:#.*)?$/gm)) {
        const n = m[2] || m[1];
        if ((f.text.match(new RegExp(`\\b${n}\\b`, "g")) || []).length <= (m[2] === m[1] ? 2 : 1)) unused.push(`${f.path}:${lineOf(f.text, m.index)} (${n})`);
      }
      o.each(unused, "Minor", "import is not used", "Remove it.", "no unused imports");
    },
    "SAST IaC": (files, o) => {
      const tf = files.filter((f) => f.text && isTf(f));
      if (!tf.length) return;
      const open = [];
      for (const f of tf) for (const m of f.text.matchAll(/ingress\s*\{([^}]*)\}/g)) {
        const port = +(/from_port\s*=\s*(\d+)/.exec(m[1]) || [])[1];
        if (/0\.0\.0\.0\/0|::\/0/.test(m[1]) && ![80, 443].includes(port)) open.push(`${f.path}:${lineOf(f.text, m.index)} (port ${port || "all"})`);
      }
      o.each(open, "High", "port is open to the whole internet", "Limit cidr_blocks to the addresses that need it.", "only web ports are open to the internet");
      const all = tf.flatMap((f) => blocks(f, "aws_\\w+"));
      const text = tf.map((f) => f.text).join("\n");
      const need = (type, rx, sev, t, fix) => all.filter((b) => b.type === type).forEach((b) => (rx.test(b.body) ? o.pass(`${t}: ${b.name}`) : o.fail(sev, `missing: ${t}: ${b.name}`, b.where, fix)));
      need("aws_instance", /http_tokens\s*=\s*"required"/, "High", "server requires IMDSv2", 'Add metadata_options { http_tokens = "required" }.');
      need("aws_instance", /encrypted\s*=\s*true/, "High", "server disk is encrypted", "Set encrypted = true in root_block_device.");
      need("aws_ebs_volume", /encrypted\s*=\s*true/, "High", "volume is encrypted", "Set encrypted = true.");
      need("aws_kms_key", /enable_key_rotation\s*=\s*true/, "Medium", "KMS key rotates", "Set enable_key_rotation = true.");
      if (all.some((b) => b.type === "aws_s3_bucket")) {
        /aws_s3_bucket_public_access_block/.test(text) ? o.pass("S3 public access is blocked") : o.fail("High", "S3 public access is not blocked", "", "Add aws_s3_bucket_public_access_block.");
        /aws_s3_bucket_server_side_encryption_configuration/.test(text) ? o.pass("S3 encryption is set") : o.fail("Medium", "S3 encryption is not set", "", "Add aws_s3_bucket_server_side_encryption_configuration.");
      }
      o.each(hits(tf, /acl\s*=\s*"public-read/), "Critical", "S3 bucket is public", "Remove the public ACL.");
      o.each(hits(tf, /["']?Action["']?\s*[=:]\s*\[?\s*"\*"|actions\s*=\s*\[\s*"\*"/), "High", "policy allows every action", "List only the needed actions.", "no policy allows every action");
      o.skip("terraform validate needs the AppSecPrune program");
    },
    "Code Quality (SonarQube-style)": (files, o) => {
      const code = files.filter((f) => f.text && CODE.test(f.path) && !/\.min\.js$/i.test(f.path));
      if (!code.length) return;
      const long = [];
      const complex = [];
      for (const f of code.filter(isPy)) for (const m of f.text.matchAll(/^([ \t]*)(?:async\s+)?def\s+(\w+)\s*\([\s\S]*?(?=^\1\S|(?![\s\S]))/gm)) {
        const w = `${f.path}:${lineOf(f.text, m.index)} (${m[2]})`;
        const n = m[0].trimEnd().split("\n").length;
        const c = 1 + (m[0].match(/^\s*(if|elif|for|while|except|case)\b|\b(and|or)\b/gm) || []).length;
        if (n > 80) long.push(`${w}, ${n} lines`);
        if (c > 15) complex.push(`${w}, complexity about ${c}`);
      }
      o.each(long, "Minor", "function is very long", "Split it into smaller functions.", "no Python function is longer than 80 lines");
      o.each(complex, "Medium", "function is complex", "Split it, or return early.", "no Python function is too complex");
      o.each(hits(code, /\b(TODO|FIXME|HACK)\b/, true), "Minor", "unfinished work is marked in the code", "Finish it or open a ticket.");
      o.each(code.filter((f) => f.text.split("\n").length > 1000).map((f) => f.path), "Minor", "file has more than 1,000 lines", "Split it.", "no file has more than 1,000 lines");
      const seen = new Map();
      const dup = new Set();
      for (const f of code) {
        const ls = f.text.split("\n").map((x, i) => [x.trim(), i + 1]).filter(([x]) => x.length > 3 && !COMMENT.test(x) && !/^(import|from|using)\b/.test(x));
        for (let i = 0; i + 12 <= ls.length; i++) {
          const k = ls.slice(i, i + 12).map((x) => x[0]).join("\n");
          const at = seen.get(k);
          if (at) { dup.add(`${f.path}:${ls[i][1]} is the same as ${at}`); i += 11; } else seen.set(k, `${f.path}:${ls[i][1]}`);
        }
      }
      o.each([...dup].slice(0, 50), "Minor", "copied code (12 lines or more)", "Move it into one shared function.", "no copied blocks of 12 lines or more");
    },
    "Dependency & Container Scan (Snyk-style)": (files, o, opt) => {
      const p = packages(files);
      if (!p.list.length && !p.loose.length && !files.some(isDocker)) return;
      o.info(`${s(p.list.length, "package")} with an exact version`);
      o.each(p.loose, "Minor", "package version is not exact", "Pin an exact version so every build is the same.", p.list.length ? "every package has an exact version" : "");
      if (!p.list.length) o.info("no exact versions to look up");
      else if (!opt.vulns) o.skip("known vulnerabilities were not looked up (the OSV.dev option is off or not reachable)");
      else {
        opt.vulns.forEach((v) => o.fail(v.severity, `${v.name} ${v.version}: ${v.id}`, v.where, v.fixed ? `Upgrade to ${v.fixed} or later.` : "Upgrade to a version without this problem."));
        if (!opt.vulns.length) o.pass("no known vulnerabilities in these versions (OSV.dev)");
      }
      dockerChecks(files, o);
    },
    "Resilience & DR Test": (files, o) => {
      const tf = files.filter((f) => f.text && isTf(f));
      const comp = files.filter((f) => f.text && isCompose(f));
      const code = files.filter((f) => f.text && CODE.test(f.path) && !TESTFILE.test(f.path));
      if (!tf.length && !comp.length && !code.length) return;
      for (const f of tf) for (const b of blocks(f, "aws_db_instance")) {
        /multi_az\s*=\s*true/.test(b.body) ? o.pass(`database has a standby: ${b.name}`) : o.fail("High", `database has no standby: ${b.name}`, b.where, "Set multi_az = true.");
        +(/backup_retention_period\s*=\s*(\d+)/.exec(b.body) || [0, 0])[1] > 0 ? o.pass(`database is backed up: ${b.name}`) : o.fail("High", `database has no automatic backup: ${b.name}`, b.where, "Set backup_retention_period to 7 or more.");
      }
      const text = tf.map((f) => f.text).join("\n");
      if (/resource\s+"aws_instance"/.test(text)) /aws_autoscaling_group/.test(text) ? o.pass("servers are replaced automatically") : o.fail("Medium", "single server: nothing replaces it if it fails", "", "Use an Auto Scaling group across two zones.");
      for (const f of comp) /^\s*restart:\s*['"]?(always|unless-stopped|on-failure)/m.test(f.text) ? o.pass(`containers restart after a failure (${f.path})`) : o.fail("Medium", "containers do not restart after a failure", f.path, "Add restart: unless-stopped.");
      o.each(hits(code, /\brequests\.(get|post|put|delete|patch)\((?!.*timeout)(?=.*\)\s*$)/), "Medium", "outside call has no time limit", "Add timeout=10.", code.some(isPy) ? "every one-line outside call has a time limit" : "");
      if (code.length) hits(code, /['"`]\/(\w+\/)*(health|healthz|ready|livez|status)\b/i).length ? o.pass("the application has a health address") : o.fail("Minor", "no health address (such as /health) found", "", "Add one so a load balancer can detect a failure.");
      o.skip("load, failover and recovery drills need the AppSecPrune program");
    },
    "Security Scanner": (files, o) => {
      const code = files.filter((f) => f.text && (CODE.test(f.path) || /\.html?$/i.test(f.path)) && !TESTFILE.test(f.path));
      if (!code.length) return;
      const R = [
        [/debug\s*=\s*True\b|^\s*DEBUG\s*=\s*True\b/, "High", "debug mode is on", "Turn it off outside development."],
        [/\|\s*safe\b|mark_safe\(|autoescape\s*(off|=\s*False)|dangerouslySetInnerHTML|\.innerHTML\s*=(?!\s*['"`]\s*['"`])/, "High", "text can be shown as HTML (cross-site scripting)", "Escape it, or clean it with a trusted library."],
        [/@csrf_exempt|csrf_enabled\s*=\s*False|WTF_CSRF_ENABLED\s*=\s*False/, "High", "protection against forged requests is off", "Turn CSRF protection on."],
        [/Access-Control-Allow-Origin['"]?\s*[,:\]=]+\s*['"]\*|CORS_ALLOW_ALL_ORIGINS\s*=\s*True|origins\s*=\s*['"]\*/i, "Medium", "any website may call the application", "List the allowed websites."],
        [/ALLOWED_HOSTS\s*=\s*\[\s*['"]\*/, "Medium", "any host name is accepted", "List your host names."],
        [/(SESSION|CSRF)_COOKIE_(SECURE|HTTPONLY)\s*=\s*False/, "High", "cookie is not protected", "Set it to True."],
        [/render_template_string\([^)]*(request|\+|%|format|f['"])/, "Critical", "user input can run as a template", "Use render_template with a file."],
        [/(requests\.\w+|urlopen)\(\s*request\.(args|form|GET|POST|json)/, "High", "user chooses which address the server calls (SSRF)", "Allow only known addresses."],
      ];
      R.forEach(([rx, sev, t, fix]) => o.each(hits(code, rx), sev, t, fix, `none found: ${t}`));
      o.skip("attacking the running web application needs the AppSecPrune program and written permission");
    },
  };

  // ---------------------------------------------------------------- packages (names and versions only)
  function packages(files) {
    const list = [];
    const loose = [];
    const add = (eco, name, version, where) => list.push({ eco, name, version, where });
    for (const f of files.filter((x) => x.text)) {
      const b = base(f.path);
      if (/^requirements.*\.txt$/i.test(b)) f.text.split(/\r?\n/).forEach((ln, i) => {
        const l = ln.replace(/\s+#.*|^#.*/, "").trim();
        let m;
        if ((m = /^([A-Za-z0-9._-]+)(?:\[[^\]]*\])?\s*===?\s*([A-Za-z0-9.+!_-]+)/.exec(l))) add("PyPI", m[1], m[2], `${f.path}:${i + 1}`);
        else if ((m = /^([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(l)) && !/:\/\//.test(l)) loose.push(`${f.path}:${i + 1} (${m[1]})`);
      });
      if (b === "package.json" && !files.some((x) => x.path === f.path.replace("package.json", "package-lock.json"))) {
        try {
          const j = JSON.parse(f.text);
          for (const [n, v] of Object.entries({ ...j.dependencies, ...j.devDependencies })) (/^\d+\.\d+\.\d+[\w.-]*$/.test(v) ? add("npm", n, v, f.path) : loose.push(`${f.path} (${n})`));
        } catch (e) { /* not valid JSON */ }
      }
      if (b === "package-lock.json") {
        try {
          for (const [k, v] of Object.entries(JSON.parse(f.text).packages || {})) if (k.includes("node_modules/") && v.version && !v.link) add("npm", v.name || k.split("node_modules/").pop(), v.version, f.path);
        } catch (e) { /* not valid JSON */ }
      }
    }
    const seen = new Set();
    return { list: list.filter((p) => { const k = `${p.eco}|${p.name.toLowerCase()}|${p.version}`; return !seen.has(k) && seen.add(k); }).slice(0, 1000), loose };
  }

  function run(task, files, opt) {
    const o = new Out();
    TASKS[task](files, o, opt || {});
    const n = (st) => o.checks.filter((c) => c.status === st).length;
    const fail = n("FAIL");
    return { task, state: !o.checks.length ? "na" : fail ? "fail" : n("PASS") ? "pass" : "info", pass: n("PASS"), fail, skip: n("SKIP"), checks: o.checks };
  }

  root.APSPEngine = { names: Object.keys(TASKS), run, packages, databases, x509, LEVELS: ["Critical", "High", "Medium", "Minor", "Warning"] };
})(typeof window === "undefined" ? globalThis : window);
