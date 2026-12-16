export async function parseJsonResponse<T = any>(res: Response): Promise<T> {
  const rawText = await res.text();
  const contentType = res.headers.get("content-type") || "";
  const looksLikeHtml =
    rawText.trimStart().startsWith("<") || contentType.includes("text/html");

  if (looksLikeHtml) {
    const titleMatch = rawText.match(/<title[^>]*>([^<]+)<\/title>/i);
    const htmlTitle = titleMatch ? titleMatch[1].trim() : "";

    if (
      res.url.includes("__cookie_check") ||
      res.url.includes("applet-auth-bridge") ||
      htmlTitle.toLowerCase().includes("cookie check")
    ) {
      throw new Error(
        "Browser iframe cookie session expired or blocked. Reload the preview frame (or open the app in a new tab) and try again."
      );
    }

    if (res.url.includes("warmup") || htmlTitle.toLowerCase().includes("warm")) {
      throw new Error("The backend server is warming up. Please wait a few seconds and retry.");
    }

    if (res.status === 413) {
      throw new Error(
        "The audio file exceeded the single-request size limit. Please retry so it uploads in chunks."
      );
    }

    if (res.status === 504 || res.status === 502) {
      throw new Error(
        `Request timed out on the server gateway (HTTP ${res.status}). Try a shorter clip or retry.`
      );
    }

    if (htmlTitle.includes("Proof-or-Silence")) {
      throw new Error(
        "The request hit the static frontend instead of the Express API server (HTTP 200 HTML). If using a shared/published link, re-publish so the Node server starts, or use the Dev App URL."
      );
    }

    throw new Error(
      `Server returned an unexpected HTML response (HTTP ${res.status}${htmlTitle ? `, "${htmlTitle}"` : ""}). Please reload the page and retry.`
    );
  }

  let parsed: any;
  try {
    parsed = rawText ? JSON.parse(rawText) : {};
  } catch {
    throw new Error(
      `Invalid response from server (HTTP ${res.status}): ${rawText.slice(0, 140)}`
    );
  }

  if (!res.ok) {
    throw new Error(parsed?.error || `Request failed with HTTP ${res.status}.`);
  }

  return parsed as T;
}
