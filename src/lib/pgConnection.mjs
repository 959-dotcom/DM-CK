/**
 * Config for `pg.Pool` / `pg.Client`.
 *
 * pg 8.23 parses `sslmode=require` (also `prefer` and `verify-ca`) as verify-full.
 * `ConnectionParameters` then does `Object.assign({}, config, parse(connectionString))`,
 * so an `ssl` option is discarded while `sslmode` remains on the URL. The parsed
 * `ssl` value is `{}`, Node verifies the chain, and the Supabase pooler fails with
 * "self-signed certificate in certificate chain".
 *
 * Strip `sslmode` and pass `ssl: { rejectUnauthorized: false }` so the connection
 * stays encrypted and matches libpq `sslmode=require`.
 */

const RELAXED_SSL_MODES = new Set(["allow", "no-verify", "prefer", "require", "verify-ca"]);

/**
 * @param {string} connectionString
 * @param {string} name
 * @returns {string | undefined}
 */
function queryParam(connectionString, name) {
  const hash = connectionString.indexOf("#");
  const withoutHash = hash === -1 ? connectionString : connectionString.slice(0, hash);
  const queryAt = withoutHash.indexOf("?");
  if (queryAt === -1) return undefined;
  const wanted = name.toLowerCase();
  for (const part of withoutHash.slice(queryAt + 1).split("&")) {
    if (part === "") continue;
    const eq = part.indexOf("=");
    const key = (eq === -1 ? part : part.slice(0, eq)).toLowerCase();
    if (key === wanted) return eq === -1 ? "" : part.slice(eq + 1);
  }
  return undefined;
}

/**
 * @param {string} connectionString
 * @param {string} name
 */
function stripQueryParam(connectionString, name) {
  const hash = connectionString.indexOf("#");
  const fragment = hash === -1 ? "" : connectionString.slice(hash);
  const withoutHash = hash === -1 ? connectionString : connectionString.slice(0, hash);
  const queryAt = withoutHash.indexOf("?");
  if (queryAt === -1) return connectionString;
  const wanted = name.toLowerCase();
  const parts = withoutHash
    .slice(queryAt + 1)
    .split("&")
    .filter((part) => {
      if (part === "") return false;
      const eq = part.indexOf("=");
      const key = (eq === -1 ? part : part.slice(0, eq)).toLowerCase();
      return key !== wanted;
    });
  const base = withoutHash.slice(0, queryAt);
  if (parts.length === 0) return `${base}${fragment}`;
  return `${base}?${parts.join("&")}${fragment}`;
}

/**
 * @param {string} connectionString
 */
function connectionHost(connectionString) {
  const hash = connectionString.indexOf("#");
  const withoutHash = hash === -1 ? connectionString : connectionString.slice(0, hash);
  const queryAt = withoutHash.indexOf("?");
  const withoutQuery = queryAt === -1 ? withoutHash : withoutHash.slice(0, queryAt);
  const scheme = withoutQuery.indexOf("://");
  const afterScheme = scheme === -1 ? withoutQuery : withoutQuery.slice(scheme + 3);
  const at = afterScheme.lastIndexOf("@");
  const hostAndPath = at === -1 ? afterScheme : afterScheme.slice(at + 1);
  const slash = hostAndPath.indexOf("/");
  const hostport = slash === -1 ? hostAndPath : hostAndPath.slice(0, slash);
  if (hostport.startsWith("[")) {
    const end = hostport.indexOf("]");
    return (end === -1 ? hostport : hostport.slice(1, end)).toLowerCase();
  }
  return hostport.split(":")[0].toLowerCase();
}

/**
 * @param {string} host
 */
function isSupabaseHost(host) {
  return (
    host === "supabase.co" ||
    host.endsWith(".supabase.co") ||
    host === "pooler.supabase.com" ||
    host.endsWith(".pooler.supabase.com")
  );
}

/**
 * @param {string | null | undefined} connectionString
 * @returns {{ connectionString: string, ssl?: { rejectUnauthorized: false } }}
 */
export function pgConnectionConfig(connectionString) {
  if (typeof connectionString !== "string") {
    return { connectionString: "" };
  }
  const trimmed = connectionString.trim();
  if (trimmed === "") return { connectionString: "" };

  const sslmode = (queryParam(trimmed, "sslmode") ?? "").toLowerCase();
  if (sslmode === "disable") return { connectionString: trimmed };

  const relax = RELAXED_SSL_MODES.has(sslmode) || (sslmode === "" && isSupabaseHost(connectionHost(trimmed)));
  if (!relax) return { connectionString: trimmed };

  return {
    connectionString: sslmode === "" ? trimmed : stripQueryParam(trimmed, "sslmode"),
    ssl: { rejectUnauthorized: false },
  };
}
