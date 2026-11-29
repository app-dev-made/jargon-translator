# Privacy Shield Development Preview

This file documents the isolated Vercel preview deployment for the `privacy-shield-dev` branch.

## Preview scope

- This branch is for development and testing only.
- The public GitHub Pages site continues to publish from `main`.
- Do not merge this branch into `main` or change the live site's publishing source as part of preview testing.

## Current test limitations

- Test with fictional sample text only.
- Do not submit real personal, financial, medical, educational, or other confidential information.
- The current redaction patterns are best-effort safeguards, not a guarantee that all sensitive information will be detected.
- Image, PDF, and text-file uploads are blocked in this prototype; use the paste-text workflow only.
- The public frontend currently contains a previously exposed Gemini API key. It has intentionally not been modified in this development task and must be treated as compromised. Do not rely on client-side key secrecy.

## Preview verification checklist

1. Confirm the Vercel deployment source is `privacy-shield-dev`.
2. Confirm the page loads and the Privacy Shield review flow appears.
3. Use fictional sample text to verify scan, review, redaction, approval, and error handling.
4. Confirm requests go to the development API preview, not the production API.
5. Confirm unsupported file uploads are blocked before processing.
