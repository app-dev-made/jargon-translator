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
      ["person", /\b(?:my name is|I am|I'm|name:)\s+([A-Za-z][A-Za-z'-]*(?:\s+(?!(?:(?:and|but|who|from|is|was|has|have|needs?|lives?|works?|i|we|you|he|she|they|my|our|the|please|help|want|would|can|could|because|for|with|at|in|on))\b)[A-Za-z][A-Za-z'-]*){1,3})/gi]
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
    const uncheckedValues = detections.filter(d => !d.selected).map(d => d.value);
    let textForResidualScan = reviewed;
    uncheckedValues.forEach(value => {
      textForResidualScan = textForResidualScan.split(value).join("[USER-REVIEWED-FALSE-POSITIVE]");
    });
    if (uncheckedValues.length && !document.getElementById("privacy-false-positive-confirm").checked) {
      showToast("Confirm that every unchecked suggestion is a false positive."); return;
    }
    const remaining = [
      /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+(?:\.[A-Z]{2,})?\b/i,
      /\b\d{3}[- ]\d{2}[- ]\d{4}\b/,
      /\b(?:\d[ -]?){13,19}\b/,
      /\b(?:my name is|I am|I'm|name:)\s+[A-Za-z][A-Za-z'-]*(?:\s+(?!(?:(?:and|but|who|from|is|was|has|have|needs?|lives?|works?|i|we|you|he|she|they|my|our|the|please|help|want|would|can|could|because|for|with|at|in|on))\b)[A-Za-z][A-Za-z'-]*){1,3}/i,
      /(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\b\d{3}\b)[\s.-]?\d{3}[\s.-]?\d{4}\b/,
      /\b(?:DOB|Date of Birth|Birth Date)\s*[:#-]\s*(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|[A-Z][a-z]+\s+\d{1,2},?\s+\d{4})/i,
      /\b(?:account number|account no\.?|routing number|member ID)\s*[:#-]?\s*[A-Z0-9][A-Z0-9 -]{5,19}\b/i,
      /\b\d{1,6}\s+(?:[A-Z0-9][\w.'-]*\s+){0,5}(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln)\b/i
    ];
    if (remaining.some(pattern => pattern.test(textForResidualScan))) {
      showToast("A possible identifier remains. Please review and redact it first."); return;
    }
    document.getElementById("privacy-review-modal").classList.remove("open");
    try { sessionStorage.removeItem("ee_draft"); } catch (_) {}
    runAnalysis({ type: "text", text: reviewed, label: reviewed.slice(0, 60) + "...", privacyShield: true });
    sourceText = ""; detections = [];
  });

  window.callGeminiText = async function (text) {
    const payload = JSON.stringify({ prompt: buildPrompt(text), privacyShieldApproved: true });
    const endpoints = [
      "/api/translate",
      "https://easyenglish-api-git-privacy-shield-dev-app-dev-made-s-projects.vercel.app/api/translate"
    ];
    let res = null;
    let lastNetworkError = null;

    // Try the same-origin Vercel proxy first, then the canonical backend preview
    // directly. The second path is a fallback for proxy/network failures only.
    for (const endpoint of endpoints) {
      try {
        res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: payload,
          cache: "no-store"
        });
        break;
      } catch (error) {
        lastNetworkError = error;
      }
    }

    if (!res) {
      throw new Error("Could not reach either preview API route. " +
        String(lastNetworkError && lastNetworkError.message || "Network error"));
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error("API " + res.status + ": " + detail.slice(0, 160));
    }

    const data = await res.json();
    if (data.error) throw new Error("API error: " + String(data.error).slice(0, 160));
    const raw = data.candidates && data.candidates[0] && data.candidates[0].content &&
      data.candidates[0].content.parts && data.candidates[0].content.parts[0] &&
      data.candidates[0].content.parts[0].text;
    if (!raw) throw new Error("The API returned no analysis text.");
    return JSON.parse(raw.replace(/^\x60\x60\x60json\s*/, "").replace(/\s*\x60\x60\x60$/, "").trim());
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