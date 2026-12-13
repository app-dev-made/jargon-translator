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

  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  if (body.imageData) {
    return res.status(403).json({ error: "Image analysis is disabled until image redaction is supported." });
  }
  const handwritingImage = body.handwritingImage;
  const isHandwriting = body.handwritingOcrApproved === true &&
    handwritingImage && typeof handwritingImage === "object" &&
    ["image/jpeg", "image/png", "image/webp"].includes(handwritingImage.mimeType) &&
    typeof handwritingImage.data === "string" &&
    handwritingImage.data.length > 100 && handwritingImage.data.length <= 3200000 &&
    handwritingImage.data.length % 4 === 0 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(handwritingImage.data);

  const allowedLanguages = ["Spanish", "Chinese", "Simplified Chinese", "Hindi", "Telugu", "Korean", "Japanese"];
  const isUiTranslation = body.uiTranslation === true &&
    allowedLanguages.includes(body.language) &&
    Array.isArray(body.strings) && body.strings.length >= 1 && body.strings.length <= 40 &&
    body.strings.every(value => typeof value === "string" && value.length <= 500);
  const isSavedResultTranslation = body.savedResultTranslation === true &&
    body.privacyShieldApproved === true &&
    ["English", ...allowedLanguages].includes(body.language) &&
    Array.isArray(body.strings) && body.strings.length >= 1 && body.strings.length <= 100 &&
    body.strings.every(value => typeof value === "string" && value.trim() && value.length <= 3000) &&
    (body.confirmedFalsePositives === undefined || (Array.isArray(body.confirmedFalsePositives) &&
      body.confirmedFalsePositives.length <= 30 && body.confirmedFalsePositives.every(value => typeof value === "string" && value.trim() && value.length <= 120)));
  const isDocumentQuestion = body.documentQuestion === true &&
    body.privacyShieldApproved === true &&
    typeof body.question === "string" && body.question.trim().length > 0 && body.question.length <= 2000 &&
    typeof body.documentText === "string" && body.documentText.trim().length >= 5 &&
    Buffer.byteLength(body.documentText, "utf8") <= 85000 &&
    (body.confirmedFalsePositives === undefined || (Array.isArray(body.confirmedFalsePositives) &&
      body.confirmedFalsePositives.length <= 30 && body.confirmedFalsePositives.every(value => typeof value === "string" && value.trim() && value.length <= 120)));
  const isDocumentAnalysis = body.documentAnalysis === true &&
    body.privacyShieldApproved === true &&
    typeof body.documentText === "string" && body.documentText.trim().length >= 5 &&
    Buffer.byteLength(body.documentText, "utf8") <= 85000 &&
    typeof body.language === "string" && body.language.length <= 40 &&
    (body.confirmedFalsePositives === undefined || (Array.isArray(body.confirmedFalsePositives) &&
      body.confirmedFalsePositives.length <= 30 && body.confirmedFalsePositives.every(value => typeof value === "string" && value.trim() && value.length <= 120)));
  const isDocumentComparison = body.documentComparison === true &&
    body.privacyShieldApproved === true &&
    typeof body.olderDocumentText === "string" && body.olderDocumentText.trim().length >= 5 &&
    typeof body.newerDocumentText === "string" && body.newerDocumentText.trim().length >= 5 &&
    Buffer.byteLength(body.olderDocumentText, "utf8") + Buffer.byteLength(body.newerDocumentText, "utf8") <= 85000 &&
    typeof body.language === "string" && body.language.length <= 40 &&
    [body.olderConfirmedFalsePositives, body.newerConfirmedFalsePositives].every(values =>
      values === undefined || (Array.isArray(values) && values.length <= 30 &&
        values.every(value => typeof value === "string" && value.trim() && value.length <= 120)));
  const isLegacyAnalysis = typeof body.prompt === "string" &&
    body.prompt.trim().length > 0 && Buffer.byteLength(body.prompt, "utf8") <= 95000 &&
    body.privacyShieldApproved === true;

  if (!isUiTranslation && !isSavedResultTranslation && !isLegacyAnalysis && !isDocumentAnalysis &&
      !isDocumentComparison && !isHandwriting && !isDocumentQuestion) {
    return res.status(400).json({ error: "Invalid translation request." });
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
