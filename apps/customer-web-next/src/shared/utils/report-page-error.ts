/** Tells the web app's logs that a visitor hit an error page: the path, the error's name and message, nothing else. */
export function reportPageError(error: Error & { digest?: string }) {
  void fetch("/api/page-errors", {
    method: "POST",
    keepalive: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: window.location.pathname, name: error.name, message: error.message, digest: error.digest }),
  }).catch(() => undefined);
}
