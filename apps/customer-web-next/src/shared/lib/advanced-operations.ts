/**
 * The advanced-features calls (https://api.craves.in/api/v1/advanced/…) the website may make through
 * /api/advanced. Deny by default: a call that is not listed here is refused before it leaves the site.
 */
export type AdvancedOperation = {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Path segments after /advanced; ":id" stands for one UUID, ":token" for one share token. */
  pattern: readonly string[];
  /** public: sent without the person's token. user: needs a signed-in person. */
  auth: "public" | "user";
  body: "required" | "optional" | "none";
  /** How long the site waits for the service, when not the usual 10 s. */
  timeoutMs?: number;
  /** The query parameters that are passed on, each with the values it may have. Others are dropped. */
  query?: Readonly<Record<string, RegExp>>;
  /** The largest body, when not the usual 8 KB. */
  maxBytes?: number;
};

export const ADVANCED_OPERATIONS: readonly AdvancedOperation[] = [
  // M01 food lists. The reorder call (items-order) is not used by the website.
  { method: "GET", pattern: ["food-lists"], auth: "user", body: "none" },
  { method: "POST", pattern: ["food-lists"], auth: "user", body: "required" },
  { method: "GET", pattern: ["food-lists", ":id"], auth: "user", body: "none" },
  { method: "PATCH", pattern: ["food-lists", ":id"], auth: "user", body: "required" },
  { method: "DELETE", pattern: ["food-lists", ":id"], auth: "user", body: "none" },
  { method: "PUT", pattern: ["food-lists", ":id", "items", ":id"], auth: "user", body: "optional" },
  { method: "DELETE", pattern: ["food-lists", ":id", "items", ":id"], auth: "user", body: "none" },
  { method: "POST", pattern: ["food-lists", ":id", "share"], auth: "user", body: "optional" },
  { method: "DELETE", pattern: ["food-lists", ":id", "share"], auth: "user", body: "none" },
  { method: "GET", pattern: ["shared-food-lists", ":token"], auth: "public", body: "none" },
  { method: "POST", pattern: ["shared-food-lists", ":token", "copy"], auth: "user", body: "none" },
  // M02 group orders. Every call needs a signed-in person; If-Match is optional in the service and not sent.
  { method: "GET", pattern: ["group-orders"], auth: "user", body: "none" },
  { method: "POST", pattern: ["group-orders"], auth: "user", body: "required" },
  { method: "POST", pattern: ["group-orders", "join"], auth: "user", body: "required" },
  { method: "GET", pattern: ["group-orders", ":id"], auth: "user", body: "none" },
  { method: "PUT", pattern: ["group-orders", ":id", "my-items", ":id"], auth: "user", body: "required" },
  { method: "DELETE", pattern: ["group-orders", ":id", "my-items", ":id"], auth: "user", body: "none" },
  { method: "POST", pattern: ["group-orders", ":id", "leave"], auth: "user", body: "none" },
  { method: "DELETE", pattern: ["group-orders", ":id", "participants", ":id"], auth: "user", body: "none" },
  { method: "POST", pattern: ["group-orders", ":id", "lock"], auth: "user", body: "none" },
  { method: "POST", pattern: ["group-orders", ":id", "unlock"], auth: "user", body: "required" },
  { method: "POST", pattern: ["group-orders", ":id", "cancel"], auth: "user", body: "none" },
  // Checkout fills the host's cart one dish at a time; wait as long as the gateway does (30 s).
  { method: "POST", pattern: ["group-orders", ":id", "checkout"], auth: "user", body: "required", timeoutMs: 30_000 },
];

/**
 * The staff calls the admin portal may make through /api/admin/advanced, kept apart so the customer site can never send
 * them. That route also checks the person is staff; the service checks the role of each call.
 */
export const STAFF_OPERATIONS: readonly AdvancedOperation[] = [
  // Order problems (trust).
  { method: "GET", pattern: ["trust", "disputes", "policy"], auth: "user", body: "none" },
  { method: "PUT", pattern: ["trust", "admin", "disputes", "policy"], auth: "user", body: "required" },
  { method: "GET", pattern: ["trust", "admin", "disputes"], auth: "user", body: "none", query: { status: /^(OPEN|RESOLVED|REJECTED|WITHDRAWN)$/ } },
  { method: "POST", pattern: ["trust", "admin", "disputes", ":id", "decide"], auth: "user", body: "required" },
  // Partner offers. An offer's texts are up to 3,700 letters, which can be over 8 KB in Indian scripts.
  { method: "GET", pattern: ["partner-offers", "admin", "offers"], auth: "user", body: "none" },
  { method: "POST", pattern: ["partner-offers", "admin", "offers"], auth: "user", body: "required", maxBytes: 16_384 },
  { method: "PUT", pattern: ["partner-offers", "admin", "offers", ":id"], auth: "user", body: "required", maxBytes: 16_384 },
  { method: "POST", pattern: ["partner-offers", "admin", "offers", ":id", "activate"], auth: "user", body: "required" },
  { method: "POST", pattern: ["partner-offers", "admin", "offers", ":id", "pause"], auth: "user", body: "required" },
  { method: "POST", pattern: ["partner-offers", "admin", "offers", ":id", "end"], auth: "user", body: "required" },
  // Office meals (corporate-meals).
  { method: "GET", pattern: ["corporate-meals", "admin", "companies"], auth: "user", body: "none" },
  { method: "POST", pattern: ["corporate-meals", "admin", "companies"], auth: "user", body: "required" },
  { method: "PUT", pattern: ["corporate-meals", "admin", "companies", ":id"], auth: "user", body: "required" },
  { method: "PUT", pattern: ["corporate-meals", "admin", "companies", ":id", "terms"], auth: "user", body: "required" },
  { method: "PUT", pattern: ["corporate-meals", "admin", "companies", ":id", "members", ":id"], auth: "user", body: "required" },
  { method: "GET", pattern: ["corporate-meals", "admin", "companies", ":id", "statement"], auth: "user", body: "none", query: { month: /^\d{4}-(0[1-9]|1[0-2])$/ } },
  { method: "POST", pattern: ["corporate-meals", "admin", "charges", ":id", "void"], auth: "user", body: "required" },
  // Party order rules (bulk-orders).
  { method: "GET", pattern: ["bulk-orders", "policy"], auth: "user", body: "none" },
  { method: "PUT", pattern: ["bulk-orders", "admin", "policy"], auth: "user", body: "required" },
];

const PLACEHOLDERS: Record<string, RegExp> = {
  ":id": /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  ":token": /^[A-Za-z0-9_-]{43}$/,
};

/** The listed operation for this call, or null. Ids must be UUIDs and tokens share tokens before anything is sent. */
export function findAdvancedOperation(method: string, segments: readonly string[], operations = ADVANCED_OPERATIONS): AdvancedOperation | null {
  return (
    operations.find(
      (operation) =>
        operation.method === method &&
        operation.pattern.length === segments.length &&
        operation.pattern.every((part, index) => (PLACEHOLDERS[part] ? PLACEHOLDERS[part].test(segments[index]) : part === segments[index])),
    ) ?? null
  );
}
