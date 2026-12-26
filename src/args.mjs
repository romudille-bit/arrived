// Command-line arguments, and the shape of a buyer's own request.

const VALUE_FLAGS = new Set(["--out", "--method", "--data"]);

/**
 * A request as the buyer wants it made: { method, query, body, headers }.
 * Returns null when nothing was asked for, which means "use the seller's own
 * example call". A body given as JSON text is parsed; other text is sent as it is.
 */
export function toCall(init = {}) {
  if (!init.method && init.body == null && !init.query && !init.headers) return null;
  let body = init.body ?? null;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { /* not JSON: sent as text */ }
  }
  const method = (init.method || (body != null ? "POST" : "GET")).toUpperCase();
  return { method, query: init.query ?? {}, body, headers: init.headers ?? {} };
}

/** `arrived <command> [url] [--flag [value]]`, in any order after the command. */
export function parseArgs(argv) {
  const [command = null, ...rest] = argv;
  const flags = {};
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (VALUE_FLAGS.has(arg)) {
      if (i + 1 >= rest.length) throw new Error(`${arg} needs a value`);
      flags[arg.slice(2)] = rest[++i];
    } else if (arg.startsWith("--")) {
      flags[arg.slice(2)] = true;
    } else {
      positional.push(arg);
    }
  }
  return { command, url: positional[0] ?? null, flags, call: toCall({ method: flags.method, body: flags.data }) };
}
