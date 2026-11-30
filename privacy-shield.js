/* Privacy Shield client flow */
(function () {
  const originalOpen = window.openPasteModal;
  let sourceText = "";
  let detections = [];
  const types = {
    email: "Email address", phone: "Phone number", ssn: "Social Security number",
    payment: "Payment card number", person: "Person name", address: "Street address",
    dob: "Date of birth", account: "Account or routing number"
  };

  function scan(text) {
    const found = [];
    const patterns = [
      ["email", /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+(?:\.[A-Z]{2,})?\b/gi],
      ["ssn", /\b\d{3}[- ]\d{2}[- ]\d{4}\b/g],
      ["phone", /(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\b\d{3}\b)[\s.-]?\d{3}[\s.-]?\d{4}\b/g],
      ["address", /\b\d{1,6}\s+(?:[A-Z0-9][\w.'-]*\s+){0,5}(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln)\b/gi],
      ["dob", /\b(?:DOB|Date of Birth|Birth Date)\s*[:#-]\s*(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|[A-Z][a-z]+\s+\d{1,2},?\s+\d{4})/gi],
      ["account", /\b(?:account number|account no\.?|routing number|member ID)\s*[:#-]?\s*[A-Z0-9][A-Z0-9 -]{5,19}\b/gi],
      ["person", /\b(?:my name is|I am|I'm|name:|my (?:friend|colleague|coworker|teacher|doctor|manager|parent|brother|sister|son|daughter|husband|wife|partner) is|(?:friend|colleague|coworker|teacher|doctor|manager|parent|brother|sister|son|daughter|husband|wife|partner):)\s+([A-Za-z][A-Za-z'-]*(?:\s+(?!(?:(?:and|but|who|from|is|was|has|have|needs?|lives?|works?|i|we|you|he|she|they|my|our|the|please|help|want|would|can|could|because|for|with|at|in|on))\b)[A-Za-z][A-Za-z'-]*){1,3})/gi]
    ];
    patterns.forEach(function (pair) {
      let m;
      while ((m = pair[1].exec(text)) !== null) {
        const value = m[1] || m[0];
        const start = m[1] ? m.index + m[0].lastIndexOf(value) : m.index;
        found.push({ type: pair[0], value, start, end: start + value.length, selected: true });
      }
    });
    const cardPattern = /\b(?:\d[ -]?){13,19}\b/g;
    let cardMatch;
    while ((cardMatch = cardPattern.exec(text)) !== null) {
      const digits = cardMatch[0].replace(/\D/g, "");
      let sum = 0, doubleDigit = false;
      for (let i = digits.length - 1; i >= 0; i--) {
        let n = Number(digits[i]);
        if (doubleDigit) { n *= 2; if (n > 9) n -= 9; }
        sum += n; doubleDigit = !doubleDigit;
      }
      if (digits.length >= 13 && digits.length <= 19 && sum % 10 === 0) {
        found.push({ type: "payment", value: cardMatch[0], start: cardMatch.index, end: cardMatch.index + cardMatch[0].length, selected: true });
      }
    }
    found.filter(m => m.type === "person").slice().forEach(function (named) {
      let at = 0;
      while ((at = text.indexOf(named.value, at)) !== -1) {
        if (at !== named.start) found.push({ type: "person", value: named.value, start: at, end: at + named.value.length, selected: true });
        at += named.value.length;
      }
    });
    found.sort((a,b) => a.start - b.start || b.end - a.end);
    return found.filter((item, i, all) =>
      !all.slice(0, i).some(prior => item.start < prior.end && item.end > prior.start)
    );
  }

  function maskUncheckedSuggestions(text, values) {
    let result = text;
    values.forEach(function (value) {
      if (!value) return;
      const at = result.indexOf(value);
      if (at !== -1) {
        result = result.slice(0, at) + "[USER-REVIEWED-FALSE-POSITIVE]" + result.slice(at + value.length);
      }
    });
    return result;
  }

  function redact(text) {
    const counts = {}, placeholders = {};
    let out = text;
    detections.filter(d => d.selected).slice().sort((a,b) => b.start - a.start).forEach(function (d) {
      const key = d.type + ":" + d.value.toLowerCase();
      if (!placeholders[key]) {
        counts[d.type] = (counts[d.type] || 0) + 1;
        placeholders[key] = "[" + types[d.type].toUpperCase().replace(/[^A-Z]+/g, "_") + " " + counts[d.type] + "]";
      }
      out = out.slice(0, d.start) + placeholders[key] + out.slice(d.end);
    });
    return out;
  }

  function getResidualMatch(text, detectedItems) {
    const patterns = [
      { type: "email", regex: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+(?:\.[A-Z]{2,})?\b/i },
      { type: "ssn", regex: /\b\d{3}[- ]\d{2}[- ]\d{4}\b/ },
      { type: "payment", regex: /\b(?:\d[ -]?){13,19}\b/ },
      { type: "person", regex: /\b(?:my name is|I am|I'm|name:|my (?:friend|colleague|coworker|teacher|doctor|manager|parent|brother|sister|son|daughter|husband|wife|partner) is|(?:friend|colleague|coworker|teacher|doctor|manager|parent|brother|sister|son|daughter|husband|wife|partner):)\s+([A-Za-z][A-Za-z'-]*(?:\s+(?!(?:(?:and|but|who|from|is|was|has|have|needs?|lives?|works?|i|we|you|he|she|they|my|our|the|please|help|want|would|can|could|because|for|with|at|in|on))\b)[A-Za-z][A-Za-z'-]*){1,3})/i, capture: 1 },
      { type: "phone", regex: /(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\b\d{3}\b)[\s.-]?\d{3}[\s.-]?\d{4}\b/ },
      { type: "dob", regex: /\b(?:DOB|Date of Birth|Birth Date)\s*[:#-]\s*(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|[A-Z][a-z]+\s+\d{1,2},?\s+\d{4})/i },
      { type: "account", regex: /\b(?:account number|account no\.?|routing number|member ID)\s*[:#-]?\s*[A-Z0-9][A-Z0-9 -]{5,19}\b/i },
      { type: "address", regex: /\b\d{1,6}\s+(?:[A-Z0-9][\w.'-]*\s+){0,5}(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln)\b/i }
    ];
    const grouped = new Map();
    for (const item of (detectedItems || [])) {
      if (!item.value) continue;
      const key = String(item.type || "unknown") + ":" + item.value.toLocaleLowerCase();
      const current = grouped.get(key) || { value: item.value, type: item.type || "unknown", allowed: 0 };
      if (!item.selected) current.allowed += 1;
      grouped.set(key, current);
    }
    for (const item of grouped.values()) {
      const lower = text.toLocaleLowerCase();
      const needle = item.value.toLocaleLowerCase();
      let at = 0, count = 0;
      while ((at = lower.indexOf(needle, at)) !== -1) {
        count += 1;
        if (count > item.allowed) return { start: at, end: at + item.value.length, type: item.type };
        at += Math.max(1, needle.length);
      }
    }
    for (const item of patterns) {
      const match = item.regex.exec(text);
      if (match) {
        const value = item.capture ? match[item.capture] : match[0];
        const offset = item.capture ? match[0].indexOf(value) : 0;
        return { start: match.index + offset, end: match.index + offset + value.length, type: item.type };
      }
    }
    return null;
  }

  function placeholderForType(type, text) {
    const labels = {
      person: "NAME", email: "EMAIL", phone: "PHONE", address: "ADDRESS",
      ssn: "SSN", payment: "CARD", dob: "DATE", account: "ACCOUNT"
    };
    const label = labels[type] || "PERSONAL_INFO";
    const pattern = new RegExp("\\\\[" + label + "_(\\\\d+)\\\\]", "gi");
    let highest = 0;
    let found;
    while ((found = pattern.exec(text)) !== null) highest = Math.max(highest, Number(found[1]));
    return "[" + label + "_" + (highest + 1) + "]";
  }

  function replaceResidualWithPlaceholder(preview, match) {
    const value = preview.value.slice(match.start, match.end);
    if (!value) return null;
    const placeholder = placeholderForType(match.type, preview.value);
    const escaped = value.replace(/[.*+?^\${}()|[\]\\]/g, "\\$&");
    const occurrences = preview.value.match(new RegExp(escaped, "gi")) || [];
    const replacement = preview.value.replace(new RegExp(escaped, "gi"), placeholder);
    preview.value = replacement;
    return { placeholder, count: occurrences.length };
  }

  function showInlineReviewError(match) {
    const preview = document.getElementById("privacy-redacted-preview");
    let panel = document.getElementById("privacy-inline-error");
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "privacy-inline-error";
      panel.className = "privacy-inline-error";
      panel.setAttribute("role", "status");
      panel.setAttribute("aria-live", "polite");
      preview.parentNode.insertBefore(panel, preview);
    }
    const result = replaceResidualWithPlaceholder(preview, match);
    panel.replaceChildren();
    const message = document.createElement("p");
    message.className = "privacy-inline-error-message";
    message.textContent = result
      ? "We replaced the information below with " + result.placeholder + (result.count > 1 ? " in " + result.count + " places" : "") + ". Please check the text. If it looks right, tap Submit again."
      : "We found information that may identify someone. Please review your text before submitting again.";
    panel.appendChild(message);
    preview.focus();
    preview.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function clearInlineReviewError() {
    const panel = document.getElementById("privacy-inline-error");
    if (panel) panel.remove();
  }

  // Expose pure helpers only when an explicit test harness enables the flag.
  if (window.__PRIVACY_SHIELD_TEST__ === true) {
    window.__privacyShieldTest = { scan, maskUncheckedSuggestions, getResidualMatch };
  }

  function showReview() {
    const list = document.getElementById("privacy-detections");
    list.replaceChildren();
    detections.forEach(function (d, i) {
      const label = document.createElement("label");
      label.className = "privacy-detection";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = true;
      cb.addEventListener("change", function () {
        detections[i].selected = cb.checked;
        const override = document.getElementById("privacy-false-positive-confirm");
        override.checked = false;
        override.closest(".privacy-override").hidden = !detections.some(item => !item.selected);
        document.getElementById("privacy-redacted-preview").value = redact(sourceText);
      });
      const text = document.createElement("span");
      text.className = "privacy-detection-value";
      text.textContent = types[d.type] + ": " + d.value;
      label.append(cb, text);
      list.append(label);
    });
    document.getElementById("privacy-scan-summary").textContent =
      detections.length + " possible item(s) detected. Review carefully; detection is not guaranteed.";
    const override = document.getElementById("privacy-false-positive-confirm");
    override.checked = false;
    override.closest(".privacy-override").hidden = !detections.some(d => !d.selected);
    document.getElementById("privacy-redacted-preview").value = redact(sourceText);
    document.getElementById("privacy-review-modal").classList.add("open");
  }

  window.updateWordCount = function (el) {
    const n = el.value.trim().split(/\s+/).filter(Boolean).length;
    document.getElementById("word-count").textContent = n + " words";
  };
  window.openPasteModal = function () {
    try { sessionStorage.removeItem("ee_draft"); } catch (_) {}
    originalOpen();
  };
  window.analyzeText = function () {
    const text = document.getElementById("paste-text").value.trim();
    if (text.split(/\s+/).filter(Boolean).length < 5) {
      showToast("Please enter at least 5 words."); return;
    }
    sourceText = text;
    detections = scan(text);
    document.getElementById("paste-modal").classList.remove("open");
    showReview();
  };
  document.getElementById("privacy-cancel").addEventListener("click", function () {
    document.getElementById("privacy-review-modal").classList.remove("open");
    originalOpen();
    document.getElementById("paste-text").value = sourceText;
  });
  document.getElementById("privacy-approve").addEventListener("click", function () {
    const reviewed = document.getElementById("privacy-redacted-preview").value.trim();
    if (!reviewed) return;
    const uncheckedValues = detections.filter(d => !d.selected).map(d => ({ value: d.value, type: d.type }));
    
    if (uncheckedValues.length && !document.getElementById("privacy-false-positive-confirm").checked) {
      showToast("Confirm that every unchecked suggestion is a false positive."); return;
    }
    const match = getResidualMatch(reviewed, detections);
    if (match) {
      showInlineReviewError(match);
      return;
    }
    document.getElementById("privacy-review-modal").classList.remove("open");
    try { sessionStorage.removeItem("ee_draft"); } catch (_) {}
    runAnalysis({ type: "text", text: reviewed, label: reviewed.slice(0, 60) + "...", privacyShield: true });
    sourceText = ""; detections = [];
  });

  window.callGeminiText = async function (text) {
    const response = await fetch("/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: buildPrompt(text), privacyShieldApproved: true }),
      cache: "no-store"
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error("API " + response.status + ": " + detail.slice(0, 160));
    }

    const data = await response.json();
    if (data.error) throw new Error("API error: " + String(data.error).slice(0, 160));
    const raw = data.candidates && data.candidates[0] && data.candidates[0].content &&
      data.candidates[0].content.parts && data.candidates[0].content.parts[0] &&
      data.candidates[0].content.parts[0].text;
    if (!raw) throw new Error("The API returned no analysis text.");
    return JSON.parse(raw.replace(/^```json\\s*/, "").replace(/\\s*```$/, "").trim());
  };

  // Image OCR and irreversible image redaction are not implemented yet.
  // Fail closed: never send an original image through this prototype.
  document.getElementById("privacy-image-dismiss").addEventListener("click", function () {
    document.getElementById("privacy-image-modal").classList.remove("open");
  });
  window.processImageFile = function () {
    document.getElementById("privacy-image-modal").classList.add("open");
  };
})();