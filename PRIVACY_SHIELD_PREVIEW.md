# EasyEnglish Privacy Shield — Development Preview

This document describes the `privacy-shield-dev` preview. The public GitHub Pages site and the Android app currently continue to use `main`.

## What this preview includes

- Privacy Shield review for pasted text and locally extracted document text.
- Local text extraction for supported images, PDFs, DOCX files, and plain-text files. The original file is not sent to the analysis API.
- Image OCR and PDF OCR run in the browser. Handwriting recognition is less reliable; users must check the extracted text.
- Users can review suggested redactions, add their own phrases, and check the complete text before confirming analysis.
- Only the reviewed text is submitted to the API. Redacted content is replaced with placeholders; the redaction key remains in on-device history.
- PDF uploads are limited to 20 pages and files to 15 MB.
- The API performs additional server-side checks and uses the Gemini key stored in Vercel, not in frontend source.

## Release blockers to clear before production

- The old public `main` page contains a hard-coded Gemini API key. Treat it as compromised and rotate it in Google AI Studio. Update the production `GEMINI_API_KEY` in Vercel directly; never paste the key into source code or chat.
- The separate `easyenglish-api` repository must have its Privacy Shield backend deployed to its production domain before the Android app points to it.
- Production rate limiting must be configured and verified. Do not rely on preview-only environment variables.
- Verify the live GitHub Pages origin, API CORS behavior, Android Trusted Web Activity association, and the complete upload-to-review-to-analysis flow before release.

## Preview routing and verification

- The Vercel preview uses the same-origin `/api/translate` proxy, which forwards to the protected development API.
- The GitHub Pages production origin uses `https://easyenglish-api.vercel.app/api/translate`; GitHub Pages cannot execute the app repository's Vercel serverless functions.
- Use fictional test documents only.
- Confirm that no original image, PDF, or DOCX bytes are sent to the analysis API.
- Verify that unchecked suggestions remain visible in the approved text and that server-side checks reject detected identifiers.
- Test API failures, OCR failures, oversized files, multi-page PDFs, and all supported UI languages.

Privacy Shield is a best-effort safeguard, not a guarantee that every identifier will be detected. Do not describe it as making confidential records safe to submit.
