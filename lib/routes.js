/**
 * 孔明 · 本地 HTTP 路由（同源面板 / 本机运维）
 * 所有 POST 要求 application/json + 同源；不受理跨站表单。
 */
const MAX_BODY = 64 * 1024;

function sendJson(res, status, payload) {
  try {
    const body = JSON.stringify(payload);
    res.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "content-length": Buffer.byteLength(body),
      "x-content-type-options": "nosniff",
    });
    res.end(body);
  } catch { /* ignore */ }
}

function isLoopback(addr) {
  const a = String(addr || "");
  return a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1";
}

function sameOrigin(req) {
  try {
    const host = String(req.headers?.host || "");
    const origin = String(req.headers?.origin || req.headers?.referer || "");
    if (!origin) return true; // 本机命令行/内部调用
    const m = /^https?:\/\/([^/]+)/i.exec(origin);
    return Boolean(m && host && m[1].toLowerCase() === host.toLowerCase());
  } catch { return false; }
}

function allow(req, res) {
  if (!isLoopback(req.socket?.remoteAddress)) { sendJson(res, 403, { ok: false, error: "local requests only" }); return false; }
  if (!sameOrigin(req)) { sendJson(res, 403, { ok: false, error: "cross-origin request rejected" }); return false; }
  return true;
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error("body too large")); try { req.destroy(); } catch { /* ignore */ } return; }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch (e) { reject(new Error("invalid json")); }
    });
    req.on("error", reject);
  });
}

/**
 * @param {object} host 带有 webServer.register 的宿主服务对象
 * @param {{ status:Function, selfcheck:Function, repair:Function, config:Function }} actions
 */
export function registerRoutes(host, actions) {
  const server = host?.webServer;
  if (!server || typeof server.register !== "function") return () => {};
  const disposers = [];
  const mount = (path, handler, label) => {
    try {
      const d = server.register({ kind: "exact", path, handler }, label);
      if (typeof d === "function") disposers.push(d);
    } catch { /* 单条路由失败不影响其它 */ }
  };

  mount("/kongming/status", async (req, res) => {
    if (!allow(req, res)) return;
    const method = String(req.method || "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") return sendJson(res, 405, { ok: false, error: "method not allowed" });
    try { sendJson(res, 200, { ok: true, snapshot: actions.status() }); } catch (e) { sendJson(res, 500, { ok: false, error: String(e?.message || e) }); }
  }, "kongming: status");

  mount("/kongming/config", async (req, res) => {
    if (!allow(req, res)) return;
    if (String(req.method || "").toUpperCase() !== "POST") return sendJson(res, 405, { ok: false, error: "method not allowed" });
    if (!/application\/json/i.test(String(req.headers?.["content-type"] || ""))) return sendJson(res, 415, { ok: false, error: "application/json required" });
    try {
      const body = await readJson(req);
      const snapshot = actions.config(body && typeof body === "object" ? body : {});
      sendJson(res, 200, { ok: true, snapshot });
    } catch (e) { sendJson(res, 400, { ok: false, error: String(e?.message || e) }); }
  }, "kongming: config");

  mount("/kongming/selfcheck", async (req, res) => {
    if (!allow(req, res)) return;
    if (String(req.method || "").toUpperCase() !== "POST") return sendJson(res, 405, { ok: false, error: "method not allowed" });
    try { sendJson(res, 200, { ok: true, report: actions.selfcheck(), snapshot: actions.status() }); } catch (e) { sendJson(res, 500, { ok: false, error: String(e?.message || e) }); }
  }, "kongming: selfcheck");

  mount("/kongming/repair", async (req, res) => {
    if (!allow(req, res)) return;
    if (String(req.method || "").toUpperCase() !== "POST") return sendJson(res, 405, { ok: false, error: "method not allowed" });
    try { sendJson(res, 200, { ok: true, result: actions.repair(), snapshot: actions.status() }); } catch (e) { sendJson(res, 500, { ok: false, error: String(e?.message || e) }); }
  }, "kongming: repair");

  mount("/kongming/evolution", async (req, res) => {
    if (!allow(req, res)) return;
    if (String(req.method || "").toUpperCase() !== "POST") return sendJson(res, 405, { ok: false, error: "method not allowed" });
    if (!/application\/json/i.test(String(req.headers?.["content-type"] || ""))) return sendJson(res, 415, { ok: false, error: "application/json required" });
    try {
      const body = await readJson(req);
      const result = actions.evolution(body && typeof body === "object" ? body : {});
      sendJson(res, 200, { ok: true, result, snapshot: actions.status() });
    } catch (e) { sendJson(res, 400, { ok: false, error: String(e?.message || e) }); }
  }, "kongming: evolution");

  mount("/kongming/playbooks", async (req, res) => {
    if (!allow(req, res)) return;
    const method = String(req.method || "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") return sendJson(res, 405, { ok: false, error: "method not allowed" });
    try {
      let id = "";
      try { id = new URL(String(req.url || "/"), "http://127.0.0.1").searchParams.get("id") || ""; } catch { /* ignore */ }
      sendJson(res, 200, { ok: true, result: actions.playbooks(id) });
    } catch (e) { sendJson(res, 500, { ok: false, error: String(e?.message || e) }); }
  }, "kongming: playbooks");

  mount("/kongming/poems", async (req, res) => {
    if (!allow(req, res)) return;
    const method = String(req.method || "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") return sendJson(res, 405, { ok: false, error: "method not allowed" });
    try {
      const result = await actions.poems();
      sendJson(res, 200, { ok: true, ...result });
    } catch (e) { sendJson(res, 500, { ok: false, error: String(e?.message || e) }); }
  }, "kongming: poems");

  return () => { for (const d of disposers.splice(0).reverse()) { try { d(); } catch { /* ignore */ } } };
}
