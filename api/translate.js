// Preview-only server-side proxy for the Privacy Shield translation endpoint.
// The browser calls this same-origin function. The function forwards Vercel's
// short-lived OIDC identity to the protected backend; no bypass secret is exposed.
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  // Never enable this proxy for the live main branch or other branches.
  if (process.env.VERCEL_GIT_COMMIT_REF !== "privacy-shield-dev") {
    return res.status(404).json({ error: "Not found" });
  }

  const oidcToken = req.headers["x-vercel-oidc-token"];
  if (typeof oidcToken !== "string" || !oidcToken) {
    return res.status(503).json({
      error: "Preview identity token unavailable. Enable Vercel Secure Backend Access for this project."
    });
  }

  const body = req.body && typeof req.body === "object" ? req.body : {};
  if (typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 30000) {
    return res.status(400).json({ error: "Invalid translation request." });
  }
  if (body.imageData) {
    return res.status(403).json({ error: "Image analysis is disabled until image redaction is supported." });
  }

  try {
    const upstream = await fetch(
      "https://easyenglish-api-git-privacy-shield-dev-app-dev-made-s-projects.vercel.app/api/translate",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-vercel-trusted-oidc-idp-token": oidcToken
        },
        body: JSON.stringify(body),
        cache: "no-store"
      }
    );

    const responseText = await upstream.text();
    res.status(upstream.status);
    res.setHeader("Content-Type", upstream.headers.get("content-type") || "application/json");
    return res.send(responseText);
  } catch (_) {
    return res.status(502).json({ error: "The protected translation service could not be reached." });
  }
}
