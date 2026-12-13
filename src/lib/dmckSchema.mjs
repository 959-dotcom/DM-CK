/** Current Singapore Hub Supabase project. Not a secret. */
export const HUB_PROJECT_REF = "ugtwqpfqnvbdcgvkftht";

/**
 * Hub projects whose DM-CK tables live in schema dmck.
 * The previous hub stays listed so a leftover URL is never migrated in public.
 */
export const HUB_PROJECT_REFS = Object.freeze([
  "ugtwqpfqnvbdcgvkftht",
  "aozoakeghslgnhdegdyr",
]);

/** DM-CK tables live here. Hub tables stay in public. */
export const DMCK_SCHEMA = "dmck";

/**
 * True when a Postgres URL is a Hub project.
 * The ref is in the direct host (db.<ref>.supabase.co) or the pooler user
 * (postgres.<ref>). Other databases, including the previous DM-CK database, stay false.
 * @param {string | null | undefined} url
 */
export function isHubProjectDatabaseUrl(url) {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  if (trimmed === "") return false;
  return HUB_PROJECT_REFS.some((ref) => trimmed.includes(ref));
}

/**
 * Schema for this connection. Hub projects always use dmck.
 * @param {string | null | undefined} url
 * @returns {"dmck" | "public"}
 */
export function schemaForDatabaseUrl(url) {
  return isHubProjectDatabaseUrl(url) ? DMCK_SCHEMA : "public";
}
