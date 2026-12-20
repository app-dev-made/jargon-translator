/* Privacy Shield client flow */
(function () {
  const originalOpen = window.openPasteModal;
  let sourceText = "";
  let detections = [];
  let customPhrases = [];
  let manualRedactions = [];
  let readyToSend = false;

  const privacyStatusTranslations = {
    "{count} possible item(s) detected in the text currently shown. Review carefully; detection is not guaranteed.": {
      hi: "{count} संभावित आइटम मिले। ध्यान से जाँचें; पहचान की गारंटी नहीं है।",
      zh: "当前文本中检测到 {count} 个可能项目。请仔细检查；检测结果并非保证。",
      te: "ప్రస్తుతం చూపిన వచనంలో {count} అంశాలు ఉండవచ్చని గుర్తించాం. జాగ్రత్తగా సమీక్షించండి; గుర్తింపు హామీ కాదు.",
      ko: "현재 표시된 텍스트에서 항목 {count}개가 감지되었습니다. 주의 깊게 검토하세요. 감지가 항상 정확한 것은 아닙니다.",
      es: "Se detectaron {count} posibles elementos en el texto mostrado. Revísalos con cuidado; la detección no está garantizada.",
      ja: "表示中の文章から {count} 件の候補が検出されました。検出は保証されないため、注意して確認してください."
    },
    "{count} possible personal-information item(s) found so far. Review them before sending.": {
      hi: "अब तक व्यक्तिगत जानकारी के {count} संभावित आइटम मिले हैं। भेजने से पहले उनकी जाँच करें。",
      zh: "目前发现 {count} 项可能的个人信息。发送前请检查。",
      te: "ఇప్పటివరకు {count} వ్యక్తిగత సమాచారం అంశాలు ఉండవచ్చు. పంపే ముందు వాటిని పరిశీలించండి.",
      ko: "현재까지 개인 정보로 보이는 항목 {count}개가 발견되었습니다. 보내기 전에 확인하세요.",
      es: "Se encontraron {count} posibles elementos de información personal. Revísalos antes de enviar.",
      ja: "個人情報の可能性がある項目が {count} 件見つかりました。送信前に確認してください."
    }
  };
  function translatePrivacyStatus(template, count) {
    const lang = typeof getLang === "function" ? getLang() : "en";
    const translated = privacyStatusTranslations[template]?.[lang] || (typeof tx === "function" ? tx(template) : template);
    return translated.replace("{count}", String(count));
  }

  const types = {
    email: "Email address", phone: "Phone number", ssn: "Social Security number",
    payment: "Payment card number", person: "Person name", address: "Street address",
    dob: "Date of birth", account: "Account or routing number", id: "Identification number", location: "City, state, or country", custom: "Custom phrase"
  };

  function normalizeEvidenceText(value) {
    return String(value || "")
      .replace(/\[PAGE\s+\d+\]\s*/gi, " ")
      .replace(/\s+/g, " ").trim().toLocaleLowerCase();
  }
  function verifySourceQuote(quote, sourceText, pageNumber) {
    const normalizedQuote = normalizeEvidenceText(quote);
    if (normalizedQuote.length < 12 || !String(sourceText || "").trim()) return false;
    const chunks = [...String(sourceText).matchAll(/\[PAGE\s+(\d+)\]\s*([\s\S]*?)(?=\[PAGE\s+\d+\]|$)/gi)];
    if (chunks.length) {
      // If page markers exist, a finding must name a real page. Falling back
      // to whole-document matching can make an incorrect page label look valid.
      if (!Number.isInteger(pageNumber) || pageNumber <= 0) return false;
      const page = chunks.find(match => Number(match[1]) === pageNumber);
      return !!page && normalizeEvidenceText(page[2]).includes(normalizedQuote);
    }
    return normalizeEvidenceText(sourceText).includes(normalizedQuote);
  }
  function verifyComparisonQuote(quote, source) {
    const normalizedQuote = normalizeEvidenceText(quote);
    if (normalizedQuote.length < 12 || !String(source || "").trim()) return false;
    const chunks = [...String(source).matchAll(/\[PAGE\s+(\d+)\]\s*([\s\S]*?)(?=\[PAGE\s+\d+\]|$)/gi)];
    if (chunks.length) {
      return chunks.some(match => normalizeEvidenceText(match[2]).includes(normalizedQuote));
    }
    return normalizeEvidenceText(source).includes(normalizedQuote);
  }

  function mergePrivacyPdfOcrText(selectableText, ocrText) {
    const base = String(selectableText || "").trim();
    const ocr = String(ocrText || "").trim();
    if (!base) return ocr;
    if (!ocr) return base;

    const normalize = value => String(value || "").toLocaleLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const baseLines = base.split(/\r?\n/).map(normalize).filter(Boolean);
    const baseTokenLines = baseLines.map(line => line.split(/\s+/).filter(Boolean));
    const baseTokens = baseTokenLines.flat();
    const containsSequence = (haystack, needle) => {
      if (!needle.length || needle.length > haystack.length) return false;
      for (let i = 0; i <= haystack.length - needle.length; i++) {
        let same = true;
        for (let j = 0; j < needle.length; j++) {
          if (haystack[i + j] !== needle[j]) { same = false; break; }
        }
        if (same) return true;
      }
      return false;
    };
    const isDuplicateLine = line => {
      const normalized = normalize(line);
      if (!normalized) return true;
      if (baseLines.includes(normalized)) return true;
      const tokens = normalized.split(/\s+/).filter(Boolean);
      if (tokens.length >= 2 && containsSequence(baseTokens, tokens)) return true;
      // OCR and selectable text may differ slightly in punctuation or spacing.
      // For longer lines, suppress only when nearly all OCR words already occur
      // together in one similarly sized selectable-text line; short labels
      // require exact matches so a repeated word elsewhere is not discarded.
      if (tokens.length >= 4) {
        return baseTokenLines.some(existing => {
          if (existing.length < tokens.length || existing.length > tokens.length * 1.5) return false;
          // Compare words in order. A bag-of-words overlap can incorrectly
          // discard OCR text that changes meaning when word order differs.
          let existingIndex = 0;
          let matchedInOrder = 0;
          for (const token of tokens) {
            const foundAt = existing.indexOf(token, existingIndex);
            if (foundAt === -1) continue;
            matchedInOrder++;
            existingIndex = foundAt + 1;
          }
          return matchedInOrder / tokens.length >= 0.9;
        });
      }
      return false;
    };
    const seenOcrLines = new Set();
    const uniqueOcrLines = ocr.split(/\r?\n/)
      .map(line => line.trim())
      .filter(line => {
        const normalized = normalize(line);
        if (!normalized || seenOcrLines.has(normalized) || isDuplicateLine(line)) return false;
        seenOcrLines.add(normalized);
        return true;
      });
    return uniqueOcrLines.length ? [base, uniqueOcrLines.join("\n")].join("\n") : base;
  }

  function countWords(text) {
    const value = String(text || "").trim();
    if (!value) return 0;
    const cjkCharacters = value.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu) || [];
    if (cjkCharacters.length) {
      const tokens = value.match(/[\p{L}\p{M}\p{N}]+/gu) || [];
      const nonCjkWords = tokens.filter(token =>
        !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(token)
      );
      return cjkCharacters.length + nonCjkWords.length;
    }
    if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
      const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
      let count = 0;
      for (const segment of segmenter.segment(value)) {
        if (segment.isWordLike) count++;
      }
      return count;
    }
    return (value.match(/[\p{L}\p{M}\p{N}]+/gu) || []).length;
  }

  function scan(text, phraseRules) {
    const found = [];
    const patterns = [
      ["email", /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+(?:\.[A-Z]{2,})?\b/gi],
      ["ssn", /\b\d{3}[- ]\d{2}[- ]\d{4}\b/g],
      ["phone", /(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\b\d{3}\b)[\s.-]?\d{3}[\s.-]?\d{4}\b/g],
      // Explicit international dialing prefixes: catch non-US formats without
      // treating arbitrary unprefixed number groups as phone numbers.
      ["phone", /\+(?=(?:[\s().-]*\d){8,15}(?:\D|$))\d(?:[\s().-]*\d){7,14}(?!\d)/g],
      ["address", /\b\d{1,6}\s+(?:[A-Z0-9][\w.'-]*\s+){0,5}(?:Street|Stree|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln)\b/gi],
      // Detect street names when a sentence explicitly describes where someone lives, works, or is located, even without a street number.
      ["address", /\b(?:live|lives|living|reside|resides|residing|located|work|works|working|stay|staying|office\s+is|home\s+is)\s+(?:right\s+)?(?:on|near|at)\s+(?:the\s+)?((?:[A-Z0-9][\w.'-]*\s+){0,4}(?:Street|Stree|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln))\b/gi],
      // Contextual geographic detection: deliberately limited to a maintained list
      // of common place names to avoid treating every capitalized phrase as a location.
      ["location", /\b(?:live|lives|living|reside|resides|residing|grew\s+up|born|based|located|work|works|working|study|studies|studying|attend|attends|attending|travel(?:ed|ling)?|moved|move|moving|am|was|were)\s+(?:in|at|to|from)\s+(?:the\s+)?(San\s+Jose|San\s+Francisco|Los\s+Angeles|New\s+York(?:\s+City)?|Chicago|Houston|Phoenix|Philadelphia|San\s+Diego|Dallas|Austin|San\s+Antonio|San\s+Mateo|Oakland|Seattle|Portland|Boston|Miami|Atlanta|Denver|Las\s+Vegas|Washington(?:,\s*D\.?C\.?)?|London|Paris|Tokyo|Beijing|Shanghai|Hong\s+Kong|Mumbai|Delhi|Bengaluru|Hyderabad|Singapore|Toronto|Vancouver|Montreal|Sydney|Melbourne|Auckland|Dublin|Berlin|Rome|Madrid|Barcelona|Amsterdam|Seoul|Mexico\s+City|Dubai|Cairo|Johannesburg|California|Texas|New\s+York|Florida|Illinois|Washington|Oregon|Arizona|Nevada|Colorado|Massachusetts|Georgia|Alaska|Hawaii|United\s+States|United\s+Kingdom|Canada|Mexico|India|China|Japan|South\s+Korea|Australia|New\s+Zealand|France|Germany|Italy|Spain|Ireland|Singapore|Brazil|South\s+Africa)\b/gi],
      // Detect the destination separately when a movement sentence names both places.
      ["location", /\b(?:moved|move|moving|relocated|travel(?:ed|ling)?)\s+from\s+(?:the\s+)?(?:San\s+Jose|San\s+Francisco|Los\s+Angeles|New\s+York(?:\s+City)?|Chicago|Houston|Phoenix|Philadelphia|San\s+Diego|Dallas|Austin|San\s+Antonio|San\s+Mateo|Oakland|Seattle|Portland|Boston|Miami|Atlanta|Denver|Las\s+Vegas|Washington(?:,\s*D\.?C\.?)?|London|Paris|Tokyo|Beijing|Shanghai|Hong\s+Kong|Mumbai|Delhi|Bengaluru|Hyderabad|Singapore|Toronto|Vancouver|Montreal|Sydney|Melbourne|Auckland|Dublin|Berlin|Rome|Madrid|Barcelona|Amsterdam|Seoul|Mexico\s+City|Dubai|Cairo|Johannesburg|California|Texas|New\s+York|Florida|Illinois|Washington|Oregon|Arizona|Nevada|Colorado|Massachusetts|Georgia|Alaska|Hawaii|United\s+States|United\s+Kingdom|Canada|Mexico|India|China|Japan|South\s+Korea|Australia|New\s+Zealand|France|Germany|Italy|Spain|Ireland|Singapore|Brazil|South\s+Africa)\s+to\s+(?:the\s+)?(San\s+Jose|San\s+Francisco|Los\s+Angeles|New\s+York(?:\s+City)?|Chicago|Houston|Phoenix|Philadelphia|San\s+Diego|Dallas|Austin|San\s+Antonio|San\s+Mateo|Oakland|Seattle|Portland|Boston|Miami|Atlanta|Denver|Las\s+Vegas|Washington(?:,\s*D\.?C\.?)?|London|Paris|Tokyo|Beijing|Shanghai|Hong\s+Kong|Mumbai|Delhi|Bengaluru|Hyderabad|Singapore|Toronto|Vancouver|Montreal|Sydney|Melbourne|Auckland|Dublin|Berlin|Rome|Madrid|Barcelona|Amsterdam|Seoul|Mexico\s+City|Dubai|Cairo|Johannesburg|California|Texas|New\s+York|Florida|Illinois|Washington|Oregon|Arizona|Nevada|Colorado|Massachusetts|Georgia|Alaska|Hawaii|United\s+States|United\s+Kingdom|Canada|Mexico|India|China|Japan|South\s+Korea|Australia|New\s+Zealand|France|Germany|Italy|Spain|Ireland|Singapore|Brazil|South\s+Africa)\b/gi],
      ["dob", /\b(?:DOB|Date of Birth|Birth Date)[ \t]*[:#-][ \t]*(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|[A-Z][a-z]+\s+\d{1,2},?\s+\d{4})/gi],
      ["account", /(?<!patient )\b(?:account number|account no\.?|routing number|member ID)\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{5,19})\b/gi],
      ["account", /\bpatient account number\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{5,19})\b/gi],
      ["account", /\bIBAN\s*[:#-]?\s*([A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){11,30})\b/gi],
      ["id", /\b(?:medical record(?:s)? number|medical record no\.?|MRN|patient ID|patient number|beneficiary ID|beneficiary number|member number|subscriber ID|policy ID|claim ID|case number|reference number|file number)\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{3,24})\b/gi],
      ["id", /\b(?:tax ID|taxpayer identification number|TIN|EIN)\s*[:#-]?\s*(\d{2}[- ]?\d{7})\b/gi],
      ["id", /\b(?:passport(?: number)?|passport no\.?|driver'?s license(?: number| no\.?)?|state ID(?: number| no\.?)?|national ID(?: number| no\.?)?|government ID(?: number| no\.?)?|employee ID|customer ID|policy number|claim number)\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{4,19})\b/gi],
      ["address", /\b(?:P\.?O\.?\s*Box|Post Office Box)\s*#?\s*\d{1,8}\b/gi],
      ["dob", /\b(?:born on|date of birth|birth date)\s*[:#-]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/gi],
      ["dob", /\b(?:DOB|date of birth|birth date|born on)\s*[:#-]?\s*(\d{4}[-/]\d{1,2}[-/]\d{1,2})/gi],
      // Person-name detection is handled separately below. Never infer a name
      // merely because two adjacent words are capitalized.

    ];
    // Context-led name patterns for the app's non-Latin OCR languages.
    patterns.push(
      ["person", /(?:मेरा नाम(?: है)?)\s+([\p{Script=Devanagari}]{2,20}(?:\s+(?!है(?:\s|[।,.]|$)|हूँ(?:\s|[।,.]|$)|हैं(?:\s|[।,.]|$)|और(?:\s|[।,.]|$)|को(?:\s|[।,.]|$)|से(?:\s|[।,.]|$))[\p{Script=Devanagari}]{2,20}){0,2})/gu],
      ["person", /(?:me llamo|mi nombre es)\s+([\p{L}][\p{L}'-]*(?:\s+(?!y\b|pero\b|que\b|vivo\b|trabajo\b|necesito\b)[\p{L}][\p{L}'-]*){0,2})/giu],
      ["person", /నా పేరు\s+([\p{Script=Telugu}]{2,20}(?:\s+(?!అని(?:\s|[।,.]|$)|మరియు(?:\s|[।,.]|$))[\p{Script=Telugu}]{2,20}){0,2})/gu],
      ["person", /(?:我的名字是|我叫)\s*([\p{Script=Han}]{2,4})(?=[，。,.、\s]|$)/gu],
      ["person", /(?:私の名前は|名前は)\s*([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{2,6}?)(?=(?:です|だ|[。,.，、\s]|$))/gu],
      ["person", /(?:제 이름은|이름은)\s*([\p{Script=Hangul}]{2,4})(?=(?:입니다|이에요|예요|[.!?。,\s]|$))/gu]
    );
    // Explicit name fields used on localized forms. Keep these tied to
    // field labels to avoid treating ordinary headings as names.
    const localizedFieldPatterns = [
      ["person", /(?:Nombre(?:\s+completo)?|Nombre\s+del\s+paciente)[ \t]*[:：][ \t]*([\p{Script=Latin}][\p{Script=Latin}'’-]*(?:[ \t]+[\p{Script=Latin}][\p{Script=Latin}'’-]*){1,3})/giu],
      ["person", /(?:रोगी\s+का\s+नाम|पूरा\s+नाम|नाम)[ \t]*[:：][ \t]*([\p{Script=Devanagari}]{2,20}(?:[ \t]+[\p{Script=Devanagari}]{2,20}){1,2})/gu],
      ["person", /(?:రోగి\s+పేరు|పూర్తి\s+పేరు|పేరు)[ \t]*[:：][ \t]*([\p{Script=Telugu}]{2,20}(?:[ \t]+[\p{Script=Telugu}]{2,20}){1,2})/gu],
      ["person", /(?:患者姓名|姓名|名字)[ \t]*[:：][ \t]*([\p{Script=Han}]{2,4})/gu],
      ["person", /(?:患者氏名|氏名|名前)[ \t]*[:：][ \t]*([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{2,6})/gu],
      ["person", /(?:환자명|성명|이름)[ \t]*[:：][ \t]*([\p{Script=Hangul}]{2,4})/gu],
      // Major additional locales: field labels are explicit to avoid guessing
      // from arbitrary capitalized text. Names stay in their native scripts.
      ["person", /(?:Nom du patient|Nom complet|Nom)[ \t]*[:：][ \t]*([\p{Script=Latin}][\p{Script=Latin}'’-]*(?:[ \t]+[\p{Script=Latin}][\p{Script=Latin}'’-]*){1,3})/giu],
      ["person", /(?:Nome do paciente|Nome completo|Nome)[ \t]*[:：][ \t]*([\p{Script=Latin}][\p{Script=Latin}'’-]*(?:[ \t]+[\p{Script=Latin}][\p{Script=Latin}'’-]*){1,3})/giu],
      ["person", /(?:Patientenname|Vollständiger Name)[ \t]*[:：][ \t]*([\p{Script=Latin}][\p{Script=Latin}'’-]*(?:[ \t]+[\p{Script=Latin}][\p{Script=Latin}'’-]*){1,3})/giu],
      ["person", /(?:اسم المريض|الاسم الكامل|الاسم)[ \t]*[:：][ \t]*([\p{Script=Arabic}]{2,20}(?:[ \t]+[\p{Script=Arabic}]{2,20}){0,2})/gu],
      ["person", /(?:ФИО|Фамилия и имя|Имя пациента|Имя)[ \t]*[:：][ \t]*([\p{Script=Cyrillic}]{2,24}(?:[ \t]+[\p{Script=Cyrillic}]{2,24}){0,2})/giu],
      ["person", /(?:রোগীর নাম|পূর্ণ নাম|নাম)[ \t]*[:：][ \t]*([\p{Script=Bengali}]{2,20}(?:[ \t]+[\p{Script=Bengali}]{2,20}){0,2})/gu],
      ["person", /(?:مریض کا نام|مکمل نام|نام)[ \t]*[:：][ \t]*([\p{L}]{2,20}(?:[ \t]+[\p{L}]{2,20}){0,2})/gu],
      ["person", /(?:Tên bệnh nhân|Họ và tên|Tên)[ \t]*[:：][ \t]*([\p{Script=Latin}][\p{Script=Latin}'’-]*(?:[ \t]+[\p{Script=Latin}][\p{Script=Latin}'’-]*){1,3})/giu],
      ["person", /(?:Nama pasien|Nama lengkap|Nama)[ \t]*[:：][ \t]*([\p{Script=Latin}][\p{Script=Latin}'’-]*(?:[ \t]+[\p{Script=Latin}][\p{Script=Latin}'’-]*){1,3})/giu],
      ["phone", /(?:Téléphone|Portable|Numéro de téléphone|Telefone|Celular|Número de telefone|Telefon|Телефон|Handy|Telefonnummer|هاتف|رقم الهاتف|मोबाइल|ফোন|ফোন নম্বর|فون|فون نمبر|Điện thoại|Số điện thoại|Telepon|Nomor telepon)[ \t]*[:：#-][ \t]*(\+?[0-9][0-9 ()-]{5,24}[0-9])/giu],
      ["dob", /(?:Date de naissance|Data de nascimento|Geburtsdatum|تاريخ الميلاد|Дата рождения|জন্ম তারিখ|تاریخ پیدائش|Ngày sinh|Tanggal lahir)[ \t]*[:：#-][ \t]*(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/giu],
      // Unprefixed international numbers are only accepted when a phone
      // field label explicitly establishes their meaning.
      ["phone", /(?:Phone|Mobile|Telephone|Tel[eé]fono|Celular|N[uú]mero de tel[eé]fono|फोन|मोबाइल|ఫోన్|మొబైల్|電話番号|携帯電話|전화번호|휴대전화|手机号码|电话号码|手机号)[ \t]*[:：#-][ \t]*(\+?[0-9][0-9 ()-]{5,24}[0-9])/giu],
      ["dob", /(?:Fecha de nacimiento|जन्म\s*तिथि|పుట్టిన\s*తేదీ|生年月日|出生日期|생년월일)[ \t]*[:：#-][ \t]*(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/giu]
    ];
    patterns.push(...localizedFieldPatterns);
    (phraseRules || customPhrases).forEach(function (phrase) {
      if (!phrase) return;
      const lowerText = text.toLocaleLowerCase();
      const lowerPhrase = phrase.toLocaleLowerCase();
      let cursor = 0, at;
      const isWordChar = character => !!character && /[\p{L}\p{N}_]/u.test(character);
      while ((at = lowerText.indexOf(lowerPhrase, cursor)) !== -1) {
        const before = at > 0 ? text[at - 1] : "";
        const after = text[at + phrase.length] || "";
        const phraseHasCjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(phrase);
        if (phraseHasCjk || (!isWordChar(before) && !isWordChar(after))) {
          found.push({ type: "custom", value: text.slice(at, at + phrase.length), start: at, end: at + phrase.length, selected: true });
        }
        cursor = at + Math.max(1, phrase.length);
      }
    });
    patterns.forEach(function (pair) {
      let m;
      while ((m = pair[1].exec(text)) !== null) {
        const value = m[1] || m[0];
        const start = m[1] ? m.index + m[0].lastIndexOf(value) : m.index;
        const prefix = m[0].slice(0, Math.max(0, m[0].lastIndexOf(value))).toLocaleLowerCase();
        if (pair[0] === "phone" && /phone|mobile|telephone|teléfono|celular|número de teléfono|फोन|मोबाइल|ఫోన్|మొబైల్|電話番号|携帯電話|전화번호|휴대전화|手机号码|电话号码|手机号/u.test(prefix)) {
          const digitCount = (value.match(/\d/g) || []).length;
          if (digitCount < 7 || digitCount > 15) continue;
        }
        let typeLabel;
        if (pair[0] === "id") {
          if (/medical record|\bmrn\b/.test(prefix)) typeLabel = "Medical record number";
          else if (/patient id/.test(prefix)) typeLabel = "Patient ID";
          else if (/patient number/.test(prefix)) typeLabel = "Patient number";
          else if (/beneficiary/.test(prefix)) typeLabel = "Beneficiary number";
          else if (/member number/.test(prefix)) typeLabel = "Member number";
          else if (/subscriber id/.test(prefix)) typeLabel = "Subscriber ID";
          else if (/policy id/.test(prefix)) typeLabel = "Policy ID";
          else if (/claim id/.test(prefix)) typeLabel = "Claim ID";
          else if (/case number/.test(prefix)) typeLabel = "Case number";
          else if (/reference number/.test(prefix)) typeLabel = "Reference number";
          else if (/file number/.test(prefix)) typeLabel = "File number";
          else if (/tax id|taxpayer identification|\btin\b|\bein\b/.test(prefix)) typeLabel = "Tax ID";
          else if (/passport/.test(prefix)) typeLabel = "Passport number";
          else if (/driver/.test(prefix)) typeLabel = "Driver's license number";
          else if (/state id/.test(prefix)) typeLabel = "State ID";
          else if (/national id/.test(prefix)) typeLabel = "National ID";
          else if (/government id/.test(prefix)) typeLabel = "Government ID";
          else if (/employee id/.test(prefix)) typeLabel = "Employee ID";
          else if (/customer id/.test(prefix)) typeLabel = "Customer ID";
          else if (/policy number/.test(prefix)) typeLabel = "Policy number";
          else if (/claim number/.test(prefix)) typeLabel = "Claim number";
        } else if (pair[0] === "account") {
          if (/\biban\b/.test(prefix)) typeLabel = "International Bank Account Number";
          else if (/patient account number/.test(prefix)) typeLabel = "Patient account number";
        }
        found.push({ type: pair[0], value, start, end: start + value.length, selected: true, ...(typeLabel ? { typeLabel } : {}) });
      }
    });
    // Names need linguistic or document-field evidence. Capitalization alone
    // is not evidence: headings, section labels, diagnoses, and OCR line joins
    // are commonly Title Case.
    const personPatterns = [
      // Explicit name fields: stay on one physical text line so OCR/PDF line
      // breaks cannot join a field label to the next section heading.
      ["person", /\b(?:patient[ \t]+name|full[ \t]+name|name[ \t]+of[ \t]+patient|member[ \t]+name|employee[ \t]+name|client[ \t]+name|student[ \t]+name)[ \t]*[:#-][ \t]*((?:[\p{Script=Latin}][\p{Script=Latin}'’-]*,[ \t]*[\p{Script=Latin}][\p{Script=Latin}'’-]*(?![ \t]+of\b)(?:[ \t]+(?!(?:Date|DOB|Birth|Age|Gender|Sex|Address|Phone|Email|Source|Department|Chief|Complaint|History|Examination|Problem|Diagnosis|Referral|Medical|Surgical|Social|Family|Vital|Blood|Data|Comments|Present|Emergency|Initial|Revised|ID|Number|Status|Type|Category|Company|Organization|Title|Role)\b)[\p{Script=Latin}][\p{Script=Latin}'’-]*){0,2})|(?:[\p{Script=Latin}][\p{Script=Latin}'’-]*[ \t]+[\p{Script=Latin}][\p{Script=Latin}'’-]*(?![ \t]+of\b)(?:[ \t]+(?!(?:Date|DOB|Birth|Age|Gender|Sex|Address|Phone|Email|Source|Department|Chief|Complaint|History|Examination|Problem|Diagnosis|Referral|Medical|Surgical|Social|Family|Vital|Blood|Data|Comments|Present|Emergency|Initial|Revised|ID|Number|Status|Type|Category|Company|Organization|Title|Role)\b)[\p{Script=Latin}][\p{Script=Latin}'’-]*){0,2}))/gimu],
      ["person", /^[ \t]*(?:person[ \t]+)?name[ \t]*:[ \t]*([\p{Script=Latin}][\p{Script=Latin}'’-]*[ \t]+[\p{Script=Latin}][\p{Script=Latin}'’-]*(?:[ \t]+[\p{Script=Latin}][\p{Script=Latin}'’-]*){0,2})/gimu],
      // Explicit self-identification and relationship introductions.
      ["person", /\b(?:my name is|name is|my (?:friend|colleague|coworker|teacher|doctor|manager|parent|brother|sister|son|daughter|husband|wife|partner) is|(?:friend|colleague|coworker|teacher|doctor|manager|parent|brother|sister|son|daughter|husband|wife|partner):)[ \t]+([\p{Script=Latin}][\p{Script=Latin}'’-]*(?:[ \t]+(?!(?:and|but|who|from|is|was|has|have|needs?|lives?|works?|I|we|you|he|she|they|my|our|the|please|help|want|would|can|could|because|for|with|at|in|on)\b)[\p{Script=Latin}][\p{Script=Latin}'’-]*){0,3})/giu],
      // "I am" is too broad on its own (e.g. "I am in San Jose"). Require a
      // two-token proper-name shape for this construction.
      ["person", /\b(?:I am|I'm)[ \t]+([\p{Lu}][\p{Script=Latin}'’-]*[ \t]+[\p{Lu}][\p{Script=Latin}'’-]*(?:[ \t]+[\p{Lu}][\p{Script=Latin}'’-]*)?)/gu],
      // Salutations, contact instructions, and authorship labels. Never cross
      // a physical line boundary.
      ["person", /\b(?:Dear|Hi|Hello|To|From|Contact|Call|Email|Ask|Signed by|Prepared by|Submitted by|Sent by|Attention:|Attn:)[ \t]+((?!(?:Whom\s+It\s+May\s+Concern)\b)[\p{Lu}][\p{Script=Latin}'’-]*[ \t]+[\p{Lu}][\p{Script=Latin}'’-]*(?:[ \t]+[\p{Lu}][\p{Script=Latin}'’-]*){0,2})/gu],
      // Honorifics provide useful evidence even when only a surname is present.
      ["person", /\b(?:Mr\.?|Mrs\.?|Ms\.?|Miss|Dr\.?|Prof\.?|Professor)[ \t]+([\p{Lu}][\p{Script=Latin}'’-]*(?:[ \t]+[\p{Lu}][\p{Script=Latin}'’-]*){0,2})/gu],
      // A full name followed by a meaningful action is stronger evidence than
      // a bare capitalized pair. Generic "is/was" verbs are intentionally absent.
      ["person", /\b(?:send|forward|mail|address|deliver)\s+(?:this|it|the (?:letter|document|report|form))\s+to[ \t]+([\p{Lu}][\p{Script=Latin}'’-]*[ \t]+[\p{Lu}][\p{Script=Latin}'’-]*)(?=[,.!?;:]|$)/gu],
      ["person", /\b(?:attend|met|spoke|worked|travelled|traveled|joined)\s+with[ \t]+([\p{Lu}][\p{Script=Latin}'’-]*[ \t]+[\p{Lu}][\p{Script=Latin}'’-]*)(?=[,.!?;:]|$)/gu],
      ["person", /\b([\p{Lu}][\p{Script=Latin}'’-]*[ \t]+[\p{Lu}][\p{Script=Latin}'’-]*)(?=[ \t]+(?:will[ \t]+(?:attend|join|call|email|sign|submit|review|contact)|attended|joined|emailed|called|contacted|signed|submitted|reviewed|works|lives|needs|requested|received|filed)\b)/gu]
    ];
    // Common contract and application role fields explicitly identify a person.
    // Keep this tied to a labelled field rather than guessing from capitalization.
    personPatterns.push([
      "person",
      /^[ \t]*(?:tenant|landlord|guarantor|applicant|borrower|policyholder|insured|account holder|recipient|owner|buyer|seller|employer|employee|contractor|client|customer)[ \t]*:[ \t]*([\p{Script=Latin}][\p{Script=Latin}'’-]*[ \t]+[\p{Script=Latin}][\p{Script=Latin}'’-]*(?:[ \t]+(?!Address\b|Phone\b|Email\b|Date\b|DOB\b|Birth\b|ID\b|Number\b|Status\b|Role\b)[\p{Script=Latin}][\p{Script=Latin}'’-]*){0,2})/gimu
    ]);
    personPatterns.forEach(function (pair) {
      let m;
      while ((m = pair[1].exec(text)) !== null) {
        const value = m[1] || m[0];
        const start = m.index + m[0].lastIndexOf(value);
        found.push({ type: pair[0], value, start, end: start + value.length, selected: true, confidence: "contextual" });
      }
    });
    // In a coordinated attendee/participant sentence, the first name in the
    // list is also supported by the second name's action context.
    const coordinatedNames = /\b([\p{Lu}][\p{Script=Latin}'’-]*[ \t]+[\p{Lu}][\p{Script=Latin}'’-]*)[ \t]+(?:and|&)[ \t]+([\p{Lu}][\p{Script=Latin}'’-]*[ \t]+[\p{Lu}][\p{Script=Latin}'’-]*)(?=[ \t]+(?:will[ \t]+(?:attend|join)|attended|joined|signed|submitted|reviewed|emailed|called|contacted)\b)/gu;
    let coordinatedMatch;
    while ((coordinatedMatch = coordinatedNames.exec(text)) !== null) {
      for (let group = 1; group <= 2; group++) {
        const value = coordinatedMatch[group];
        const start = coordinatedMatch.index + coordinatedMatch[0].indexOf(value, group === 1 ? 0 : coordinatedMatch[0].indexOf(coordinatedMatch[1]) + coordinatedMatch[1].length);
        found.push({ type: "person", value, start, end: start + value.length, selected: true, confidence: "coordinated-name" });
      }
    }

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
    // Expand repeated multi-token names only. A one-word name can also be a
    // month, weekday, diagnosis, or ordinary word (e.g. April), so propagating
    // it across the document would create unrelated redactions.
    const isNameBoundaryChar = character => !!character && /[\p{L}\p{N}_]/u.test(character);
    // A one-word name is only repeated when the later occurrence has its own
    // person-like action context. This avoids redacting month/date vocabulary.
    const explicitSingleNames = new Map(found.filter(item => item.type === "person" && !/[ \t]/.test(item.value))
      .map(item => [item.value.toLocaleLowerCase(), item.value]));
    const singleNameReference = /\b([\p{Lu}][\p{Script=Latin}'’-]*)(?=[ \t]+(?:said|wrote|emailed|called|contacted|signed|submitted|reviewed|attended|joined|asked|reported|presented|requested|filed|will[ \t]+(?:attend|join))\b)/gu;
    let singleNameMatch;
    while ((singleNameMatch = singleNameReference.exec(text)) !== null) {
      const canonical = explicitSingleNames.get(singleNameMatch[1].toLocaleLowerCase());
      if (!canonical) continue;
      const value = text.slice(singleNameMatch.index, singleNameMatch.index + singleNameMatch[1].length);
      if (!found.some(item => item.type === "person" && item.start === singleNameMatch.index)) {
        found.push({ type: "person", value, start: singleNameMatch.index, end: singleNameMatch.index + value.length, selected: true, confidence: "contextual-repeat" });
      }
    }
    found.filter(item => item.type === "person" && /[ \t]/.test(item.value)).slice().forEach(function (named) {
      const lowerText = text.toLocaleLowerCase();
      const lowerName = named.value.toLocaleLowerCase();
      let cursor = 0, at;
      while ((at = lowerText.indexOf(lowerName, cursor)) !== -1) {
        const before = at > 0 ? text[at - 1] : "";
        const after = text[at + named.value.length] || "";
        if (!isNameBoundaryChar(before) && !isNameBoundaryChar(after) && at !== named.start) {
          found.push({ type: "person", value: text.slice(at, at + named.value.length), start: at, end: at + named.value.length, selected: true, confidence: "repeated-name" });
        }
        cursor = at + Math.max(1, named.value.length);
      }
    });
    // Street-name phrases are locations, not person names. Keep the address
    // rule responsible for them, and only when personal-location context exists.
    const streetSuffix = /\b(?:Street|Stree|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln)$/i;
    // A known place name should not be reclassified as a person merely because
    // it appears in title case (for example, "San Jose has great weather").
    const locationDetector = patterns.find(pair => pair[0] === "location")?.[1];
    const isKnownPlace = value => {
      if (!locationDetector) return false;
      locationDetector.lastIndex = 0;
      return locationDetector.test("I live in " + value);
    };
    const filtered = found.filter(item => !(item.type === "person" &&
      (streetSuffix.test(item.value.trim()) || isKnownPlace(item.value.trim()))));

    filtered.sort((a,b) => a.start - b.start || b.end - a.end);
    const unique = filtered.filter((item, i, all) =>
      !all.slice(0, i).some(prior => item.start < prior.end && item.end > prior.start)
    );
    const occurrenceCounts = new Map();
    return unique.map(item => {
      const key = String(item.type || "unknown") + ":" + String(item.value || "").toLocaleLowerCase();
      const occurrenceIndex = occurrenceCounts.get(key) || 0;
      occurrenceCounts.set(key, occurrenceIndex + 1);
      return {
        ...item,
        occurrenceIndex,
        prefix: text.slice(Math.max(0, item.start - 18), item.start),
        suffix: text.slice(item.end, Math.min(text.length, item.end + 18))
      };
    });
  }

  function redactCustomPhrase(text, phrase) {
    const target = String(phrase || "").trim();
    if (!target) return { text, count: 0, placeholder: "" };
    const lowerText = text.toLocaleLowerCase();
    const lowerTarget = target.toLocaleLowerCase();
    const isWordChar = character => !!character && /[\p{L}\p{N}_]/u.test(character);
    const phraseHasCjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(target);
    const positions = [];
    let cursor = 0, at;
    while ((at = lowerText.indexOf(lowerTarget, cursor)) !== -1) {
      const before = at > 0 ? text[at - 1] : "";
      const after = text[at + target.length] || "";
      if (phraseHasCjk || (!isWordChar(before) && !isWordChar(after))) positions.push(at);
      cursor = at + Math.max(1, target.length);
    }
    if (!positions.length) return { text, count: 0, placeholder: "" };
    const placeholder = placeholderForType("custom", text);
    let output = text;
    positions.slice().reverse().forEach(function (position) { output = output.slice(0, position) + placeholder + output.slice(position + target.length); });
    return { text: output, count: positions.length, placeholder };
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

  function redact(text, items = detections) {
    const original = String(text || "");
    (items || []).forEach(d => { if (d && Number.isInteger(d.start) && d.start >= 0) delete d.placeholder; });
    const selected = (items || []).filter(d => d && d.selected !== false &&
      Number.isInteger(d.start) && Number.isInteger(d.end) && d.start >= 0 &&
      d.end > d.start && d.end <= original.length && original.slice(d.start, d.end).toLocaleLowerCase() === String(d.value || "").toLocaleLowerCase()
    ).slice().sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
    // Resolve overlapping OCR/name detections deterministically: redact the
    // longest span at the earliest start, and never apply a stale overlapping
    // offset that could splice unrelated characters into the output.
    const nonOverlapping = [];
    let occupiedUntil = -1;
    selected.forEach(item => {
      if (item.start < occupiedUntil) return;
      nonOverlapping.push(item);
      occupiedUntil = item.end;
    });
    const placeholders = {};
    let reservedText = original;
    nonOverlapping.forEach(function (d) {
      const key = d.type + ":" + d.value.toLocaleLowerCase();
      if (!placeholders[key]) {
        placeholders[key] = placeholderForType(d.type, reservedText);
        reservedText += " " + placeholders[key];
      }
      d.placeholder = placeholders[key];
    });
    let out = original;
    nonOverlapping.slice().reverse().forEach(function (d) {
      const key = d.type + ":" + d.value.toLocaleLowerCase();
      out = out.slice(0, d.start) + placeholders[key] + out.slice(d.end);
    });
    return out;
  }

  function buildRedactionMap(items, reviewedText) {
    const labels = { person: "Person name", email: "Email address", phone: "Phone number", address: "Street address", location: "City, state, or country", ssn: "Social Security number", payment: "Payment card number", dob: "Date of birth", account: "Account or routing number", id: "Identification number", custom: "Custom phrase" };
    const result = [];
    (items || []).filter(item => item && item.selected !== false && item.placeholder && item.value &&
      (typeof reviewedText !== "string" || reviewedText.includes(item.placeholder))).forEach(item => {
      if (!result.some(entry => entry.placeholder === item.placeholder)) {
        result.push({ placeholder: String(item.placeholder), value: String(item.value), typeLabel: item.typeLabel || labels[item.type] || "Personal information" });
      }
    });
    return result;
  }

  function getResidualMatches(text, detectedItems) {
    const all = detectedItems || [];
    const allowed = all.filter(item => item && item.value && item.selected === false).map(item => {
      const key = String(item.type || "unknown") + ":" + String(item.value).toLocaleLowerCase();
      const selectedBefore = Number.isInteger(item.occurrenceIndex)
        ? all.filter(other => other && other.selected !== false &&
            String(other.type || "unknown") + ":" + String(other.value || "").toLocaleLowerCase() === key &&
            Number.isInteger(other.occurrenceIndex) && other.occurrenceIndex < item.occurrenceIndex).length
        : 0;
      return {
        key,
        occurrenceIndex: Number.isInteger(item.occurrenceIndex) ? Math.max(0, item.occurrenceIndex - selectedBefore) : null,
        prefix: item.prefix || "",
        suffix: item.suffix || ""
      };
    });
    return scan(text).filter(function (item) {
      const key = String(item.type || "unknown") + ":" + String(item.value || "").toLocaleLowerCase();
      const matchIndex = allowed.findIndex(function (candidate) {
        if (candidate.key !== key) return false;
        // The current preview no longer contains earlier checked occurrences:
        // adjust the original ordinal by the number of those occurrences redacted.
        if (candidate.occurrenceIndex !== null) return candidate.occurrenceIndex === item.occurrenceIndex;
        const originalContext = candidate.prefix + item.value + candidate.suffix;
        const contextStart = text.indexOf(originalContext);
        return contextStart !== -1 && contextStart + candidate.prefix.length === item.start;
      });
      if (matchIndex !== -1) {
        allowed.splice(matchIndex, 1);
        return false;
      }
      return true;
    });
  }

  function getResidualMatch(text, detectedItems) {
    return getResidualMatches(text, detectedItems)[0] || null;
  }

  // Keep the explanation metadata for selected redactions while their
  // placeholders remain visible after the user edits the reviewed text.
  function preserveUncheckedSelections(currentItems, previousItems) {
    const current = currentItems || [];
    const previous = previousItems || [];
    current.forEach(item => {
      const prior = previous.find(old => {
        if (old.selected !== false || old.type !== item.type ||
            String(old.value || "").toLocaleLowerCase() !== String(item.value || "").toLocaleLowerCase()) return false;
        if (Number.isInteger(old.occurrenceIndex) && Number.isInteger(item.occurrenceIndex)) {
          const key = String(old.type || "unknown") + ":" + String(old.value || "").toLocaleLowerCase();
          const redactedBefore = previous.filter(other => other && other.selected !== false &&
            String(other.type || "unknown") + ":" + String(other.value || "").toLocaleLowerCase() === key &&
            Number.isInteger(other.occurrenceIndex) && other.occurrenceIndex < old.occurrenceIndex).length;
          return Math.max(0, old.occurrenceIndex - redactedBefore) === item.occurrenceIndex;
        }
        return old.prefix === item.prefix && old.suffix === item.suffix;
      });
      if (prior) item.selected = false;
    });
    return current;
  }

  function retainVisibleRedactions(currentItems, previousItems, text) {
    const current = currentItems || [];
    const existingKeys = new Set(current.map(item =>
      String(item.type || "unknown") + ":" + String(item.value || "").toLocaleLowerCase()
    ));
    const retained = (previousItems || []).filter(item => {
      if (!item || item.selected === false || !item.placeholder || !item.value) return false;
      if (!String(text || "").includes(item.placeholder)) return false;
      const key = String(item.type || "unknown") + ":" + String(item.value).toLocaleLowerCase();
      if (existingKeys.has(key)) return false;
      existingKeys.add(key);
      return true;
    });
    return current.concat(retained);
  }

  function placeholderForType(type, text) {
    const labels = {
      person: "NAME", email: "EMAIL", phone: "PHONE", address: "ADDRESS",
      ssn: "SSN", payment: "CARD", dob: "DATE", account: "ACCOUNT", id: "ID", location: "LOCATION", custom: "CUSTOM"
    };
    const label = labels[type] || "PERSONAL_INFO";
    const pattern = new RegExp("\\[" + label + "_(\\d+)\\]", "gi");
    let highest = 0, found;
    while ((found = pattern.exec(text)) !== null) highest = Math.max(highest, Number(found[1]));
    return "[" + label + "_" + (highest + 1) + "]";
  }

  function replaceResidualsWithPlaceholders(preview, matches) {
    const original = preview.value;
    const placeholders = new Map();
    const counts = {};
    let output = original;
    matches.slice().sort((x, y) => y.start - x.start).forEach(function (match) {
      const raw = original.slice(match.start, match.end);
      if (!raw) return;
      const key = match.type + ":" + raw.toLocaleLowerCase();
      if (!placeholders.has(key)) placeholders.set(key, placeholderForType(match.type, output));
      output = output.slice(0, match.start) + placeholders.get(key) + output.slice(match.end);
      counts[match.type] = (counts[match.type] || 0) + 1;
    });
    preview.value = output;
    return { total: matches.length, counts };
  }

  function showInlineReviewError(matches) {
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
    const result = replaceResidualsWithPlaceholders(preview, matches);
    panel.replaceChildren();
    const message = document.createElement("p");
    message.className = "privacy-inline-error-message";
    message.textContent = tx("We found and replaced {count} possible personal-information item(s). Review every replacement and the full text, then select Check.").replace("{count}", result.total);
    panel.appendChild(message);
    preview.focus();
    preview.scrollIntoView({ behavior: "smooth", block: "center" });
    readyToSend = false;
    const button = document.getElementById("privacy-approve");
    if (button) button.textContent = tx("Check");
  }

  function clearInlineReviewError() {
    const panel = document.getElementById("privacy-inline-error");
    if (panel) panel.remove();
  }

  function setReviewStatus(message, isReady) {
    const status = document.getElementById("privacy-review-status");
    if (!status) return;
    status.textContent = message;
    status.className = isReady ? "privacy-review-status is-ready" : "privacy-review-status";
  }

  // The PDF intake pipeline uses this pure helper after the page loads.
  window.mergePrivacyPdfOcrText = mergePrivacyPdfOcrText;

  // Expose the remaining pure helpers only to the explicit test harness.
  if (window.__PRIVACY_SHIELD_TEST__ === true) {
    window.__privacyShieldTest = { scan, getDetectionGroups, maskUncheckedSuggestions, getResidualMatch, getResidualMatches, replaceResidualsWithPlaceholders, redact, redactCustomPhrase, replaceWholePhrase, buildRedactionMap, countWords, retainVisibleRedactions, preserveUncheckedSelections, mergePrivacyPdfOcrText, verifyComparisonQuote, verifySourceQuote };
  }

  function replaceWholePhrase(text, phrase, replacement) {
    const escaped = String(phrase || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (!escaped) return String(text || "");
    const hasCjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(String(phrase || ""));
    const pattern = hasCjk
      ? new RegExp(escaped, "giu")
      : new RegExp("(?<![\\p{L}\\p{N}_])" + escaped + "(?![\\p{L}\\p{N}_])", "giu");
    return String(text || "").replace(pattern, replacement);
  }

  function getDetectionGroups(items) {
    const grouped = new Map();
    (items || []).forEach(function (d, index) {
      if (!d || !d.value) return;
      const key = (d.manual ? "manual:" : String(d.type) + ":") + String(d.value).toLocaleLowerCase();
      if (!grouped.has(key)) grouped.set(key, { item: d, indices: [] });
      grouped.get(key).indices.push(index);
    });
    return grouped;
  }

  function renderDetectionChecklist() {
    const list = document.getElementById("privacy-detections");
    list.replaceChildren();
    const grouped = getDetectionGroups(detections);
    grouped.forEach(function (group) {
      const item = group.item;
      const label = document.createElement("label");
      label.className = "privacy-detection";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = group.indices.every(index => detections[index].selected !== false);
      cb.addEventListener("change", function () {
        group.indices.forEach(index => { detections[index].selected = cb.checked; });
        if (item.manual) {
          if (cb.checked) {
            const result = redactCustomPhrase(previewField.value, item.value);
            if (!result.count) {
              cb.checked = false;
              group.indices.forEach(index => { detections[index].selected = false; });
            } else {
              previewField.value = result.text;
              item.placeholder = result.placeholder;
              if (!customPhrases.some(value => value.toLocaleLowerCase() === item.value.toLocaleLowerCase())) customPhrases.push(item.value);
            }
          } else {
            previewField.value = previewField.value.split(item.placeholder).join(item.value);
            customPhrases = customPhrases.filter(value => value.toLocaleLowerCase() !== item.value.toLocaleLowerCase());
          }
        } else if (item.placeholder) {
          previewField.value = cb.checked
            ? replaceWholePhrase(previewField.value, item.value, item.placeholder)
            : previewField.value.split(item.placeholder).join(item.value);
        }
        readyToSend = false;
        const approveButton = document.getElementById("privacy-approve");
        if (approveButton) approveButton.textContent = tx("Check");
        clearInlineReviewError();
        setReviewStatus(tx("Your review selections changed. Review the full text, then select Check to run the final scan."), false);
      });
      const text = document.createElement("span");
      text.className = "privacy-detection-value";
      text.textContent = item.manual ? tx("Your requested redaction: ") + item.value : tx(types[item.type]) + ": " + item.value;
      label.append(cb, text);
      list.append(label);
    });
    document.getElementById("privacy-scan-summary").textContent =
      translatePrivacyStatus("{count} possible item(s) detected in the text currently shown. Review carefully; detection is not guaranteed.", grouped.size);
  }

  // The navigation uses inline !important styles, so CSS classes cannot hide it.
  // Override those exact inline properties while the review dialog is open.
  function setBottomNavForPrivacyReview(isOpen) {
    const nav = document.getElementById("bottom-nav");
    if (!nav) return;
    nav.style.setProperty("display", isOpen ? "none" : "flex", "important");
    nav.style.setProperty("visibility", isOpen ? "hidden" : "visible", "important");
    nav.style.setProperty("pointer-events", isOpen ? "none" : "auto", "important");
  }

  function showReview() {
    const preview = document.getElementById("privacy-redacted-preview");
    preview.value = redact(sourceText);
    readyToSend = false;
    clearInlineReviewError();
    const button = document.getElementById("privacy-approve");
    if (button) button.textContent = tx("Check");
    renderDetectionChecklist();
    setReviewStatus(
      detections.length
        ? tx("Review the suggestions and the complete text below. Detection can miss information, so check names and context yourself.")
        : tx("No common identifier patterns were detected. That looks good so far—review the full text below before sending."),
      false
    );
    document.body.classList.add("privacy-review-active");
    setBottomNavForPrivacyReview(true);
    document.getElementById("privacy-review-modal").classList.add("open");
  }

  window.updatePastePrivacyStatus = function (text) {
    const status = document.getElementById("paste-privacy-status");
    if (!status) return;
    if (!text.trim()) {
      status.hidden = true;
      status.textContent = "";
      status.className = "paste-privacy-status";
      return;
    }
    const found = scan(text);
    status.hidden = false;
    status.className = found.length ? "paste-privacy-status has-findings" : "paste-privacy-status is-ready";
    status.textContent = found.length
      ? translatePrivacyStatus("{count} possible personal-information item(s) found so far. Review them before sending.", found.length)
      : tx("Looks good so far: no common identifier patterns found. This is not a guarantee—review the text carefully.");
  }

  window.updateWordCount = function (el) {
    const n = countWords(el.value);
    document.getElementById("word-count").textContent = tx("{count} words").replace("{count}", n);
  };
  window.openPasteModal = function () {
    try { sessionStorage.removeItem("ee_draft"); } catch (_) {}
    detections = []; customPhrases = []; manualRedactions = []; sourceText = ""; readyToSend = false; reviewOrigin = "paste"; pendingFileLabel = "";
    const input = document.getElementById("paste-text");
    input.value = "";
    window.updateWordCount(input);
    updatePastePrivacyStatus("");
    originalOpen();
    input.focus();
  };
  window.analyzeText = function () {
    const text = document.getElementById("paste-text").value.trim();
    if (countWords(text) < 5) {
      showToast(tx("Please enter at least 5 words.")); return;
    }
    sourceText = text;
    customPhrases = []; manualRedactions = [];
    detections = scan(text);
    updatePastePrivacyStatus(text);
    document.getElementById("paste-modal").classList.remove("open");
    showReview();
  };
  document.getElementById("privacy-cancel").addEventListener("click", function () {
    // Backing out of Privacy Check discards pasted content rather than
    // carrying potentially sensitive text back into the paste screen.
    document.body.classList.remove("privacy-review-active");
    setBottomNavForPrivacyReview(false);
    setBottomNavForPrivacyReview(false);
    document.getElementById("privacy-review-modal").classList.remove("open");
    detections = [];
    customPhrases = [];
    manualRedactions = [];
    sourceText = "";
    readyToSend = false;
    previewField.value = "";
    clearInlineReviewError();
    if (reviewOrigin === "file") {
      pendingFileLabel = "";
      reviewOrigin = "paste";
      return;
    }
    const pasteInput = document.getElementById("paste-text");
    pasteInput.value = "";
    window.updateWordCount(pasteInput);
    updatePastePrivacyStatus("");
    originalOpen();
    pasteInput.focus();
  });
  const previewField = document.getElementById("privacy-redacted-preview");

  // Clear all transient Privacy Shield state and visible text when the user wipes data.
  window.clearPrivacyShieldState = function () {
    sourceText = "";
    detections = [];
    customPhrases = [];
    manualRedactions = [];
    readyToSend = false;
    reviewOrigin = "paste";
    pendingFileLabel = "";
    previewField.value = "";
    const pasteInput = document.getElementById("paste-text");
    if (pasteInput) {
      pasteInput.value = "";
      window.updateWordCount(pasteInput);
    }
    const phraseInput = document.getElementById("privacy-custom-phrase");
    if (phraseInput) phraseInput.value = "";
    const list = document.getElementById("privacy-detections");
    if (list) list.replaceChildren();
    const summary = document.getElementById("privacy-scan-summary");
    if (summary) summary.textContent = "";
    const status = document.getElementById("privacy-review-status");
    if (status) status.textContent = "";
    const pasteStatus = document.getElementById("paste-privacy-status");
    if (pasteStatus) {
      pasteStatus.textContent = "";
      pasteStatus.hidden = true;
      pasteStatus.className = "paste-privacy-status";
    }
    const customStatus = document.getElementById("privacy-custom-status");
    if (customStatus) { customStatus.textContent = ""; customStatus.hidden = true; }
    const reviewModal = document.getElementById("privacy-review-modal");
    document.body.classList.remove("privacy-review-active");
    setBottomNavForPrivacyReview(false);
    if (reviewModal) reviewModal.classList.remove("open");
    const pasteModal = document.getElementById("paste-modal");
    if (pasteModal) pasteModal.classList.remove("open");
    clearInlineReviewError();
  };
  window.restorePrivacyReviewAfterFailure = function () {
    readyToSend = false;
    const button = document.getElementById("privacy-approve");
    if (button) button.textContent = tx("Check");
    setReviewStatus(tx("Review the suggestions and the complete text below. Detection can miss information, so check names and context yourself."), false);
    const reviewModal = document.getElementById("privacy-review-modal");
    document.body.classList.add("privacy-review-active");
    setBottomNavForPrivacyReview(true);
    if (reviewModal) reviewModal.classList.add("open");
  };
  document.getElementById("privacy-custom-add").addEventListener("click", function () {
    const input = document.getElementById("privacy-custom-phrase");
    const status = document.getElementById("privacy-custom-status");
    const phrase = input.value.trim();
    status.hidden = false;
    if (!phrase) { status.textContent = tx("Enter a word or phrase first."); return; }
    if (countWords(previewField.value) < 5) { status.textContent = tx("The text must contain at least five words before you can add a redaction."); return; }
    if (manualRedactions.some(item => item.value.toLocaleLowerCase() === phrase.toLocaleLowerCase())) { status.textContent = tx("That phrase is already on the redaction checklist."); return; }
    const result = redactCustomPhrase(previewField.value, phrase);
    if (!result.count) { status.textContent = tx("That exact phrase was not found as a whole word or phrase. Nothing was changed."); return; }
    previewField.value = result.text;
    const manualItem = { type: "custom", value: phrase, selected: true, manual: true, placeholder: result.placeholder, occurrences: result.count, start: -1, end: -1 };
    manualRedactions.push(manualItem);
    detections.push(manualItem);
    if (!customPhrases.some(value => value.toLocaleLowerCase() === phrase.toLocaleLowerCase())) customPhrases.push(phrase);
    input.value = "";
    renderDetectionChecklist();
    readyToSend = false;
    const approveButton = document.getElementById("privacy-approve");
    if (approveButton) approveButton.textContent = tx("Check");
    clearInlineReviewError();
    status.textContent = tx("Added to the checklist and replaced {count} occurrence(s) with {placeholder}. Uncheck it to restore the original phrase.").replace("{count}", result.count).replace("{placeholder}", result.placeholder);
    setReviewStatus(tx("Your requested phrase is now on the checklist and has been replaced in the text below. Review the full passage, then select Check."), false);
  });
  previewField.addEventListener("input", function () {
    const previousItems = detections.slice();
    const current = scan(previewField.value);
    preserveUncheckedSelections(current, previousItems);
    detections = retainVisibleRedactions(current, detections, previewField.value);
    renderDetectionChecklist();
    readyToSend = false;
    const button = document.getElementById("privacy-approve");
    if (button) button.textContent = tx("Check");
    clearInlineReviewError();
    setReviewStatus(
      detections.length
        ? tx("The text changed. The checklist now reflects the current text. Review all suggestions and the full passage, then select Check.")
        : tx("No common identifier patterns were detected in the current text. That looks good so far—review the full passage before continuing."),
      false
    );
  });

  document.getElementById("privacy-approve").addEventListener("click", function () {
    const reviewed = previewField.value.trim();
    if (!reviewed) return;
    if (countWords(reviewed) < 5) {
      readyToSend = false;
      this.textContent = tx("Check");
      setReviewStatus(tx("Please keep at least five words in the text before sending it for analysis."), false);
      showToast(tx("Please enter at least 5 words."));
      return;
    }
    const matches = getResidualMatches(reviewed, detections);
    if (matches.length) {
      showInlineReviewError(matches);
      setReviewStatus(tx("We made additional replacements. Review the updated text and check it again."), false);
      return;
    }
    clearInlineReviewError();
    if (!readyToSend) {
      readyToSend = true;
      setReviewStatus(tx("Looks good: no remaining patterns from the current checks were found. Please review the full text once more, then select Confirm & send."), true);
      this.textContent = tx("Confirm & send");
      return;
    }
    if (getResidualMatches(previewField.value.trim(), detections).length) {
      readyToSend = false;
      this.textContent = tx("Check");
      setReviewStatus(tx("A possible identifier was found. Review the text before sending."), false);
      return;
    }
    document.getElementById("privacy-review-modal").classList.remove("open");
    try { sessionStorage.removeItem("ee_draft"); } catch (_) {}
    const redactionMap = buildRedactionMap(detections, reviewed);
    const privacyApprovedFalsePositives = [...new Set(detections
      .filter(item => item && item.selected === false && item.value)
      .map(item => String(item.value).trim()).filter(Boolean))].slice(0, 30);
    const analysisLabel = reviewOrigin === "file" ? (pendingFileLabel || "Uploaded document") : "Pasted text";
    // Keep the review state until analysis succeeds so a network/API failure
    // can return the user to the same reviewed text without losing their work.
    runAnalysis({ type: "text", text: reviewed, label: analysisLabel, privacyShield: true, redactionMap, privacyApprovedFalsePositives });
  });

  window.callGeminiText = async function (text, approvedFalsePositives) {
    const documentText = String(text || "");
    const requestBytes = new TextEncoder().encode(documentText).byteLength;
    const confirmedFalsePositives = [...new Set((Array.isArray(approvedFalsePositives) ? approvedFalsePositives : [])
      .filter(value => typeof value === "string" && value.trim() && value.length <= 120))].slice(0, 30);
    if (requestBytes > 85000) {
      throw new Error(tx("The document is too long to analyze safely. Split it into smaller sections."));
    }
    if (typeof window.hasPotentialPersonalInformation === "function" &&
        window.hasPotentialPersonalInformation(documentText, confirmedFalsePositives)) {
      throw new Error(tx("Potential personal information remains in the reviewed text. Redact it before sending."));
    }
    const response = await fetch(window.EASYENGLISH_API_ENDPOINT || "/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        documentAnalysis: true,
        documentText,
        confirmedFalsePositives,
        language: LANGUAGES[getLang()]?.name || "English",
        privacyShieldApproved: true
      }),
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
    return validateAnalysisResult(JSON.parse(raw.replace(/^```json\s*/, "").replace(/\s*```$/, "").trim()), text);
  };

  let reviewOrigin = "paste";
  let pendingFileLabel = "";
  function maskConfirmedFalsePositives(text, values) {
    let output = String(text || "");
    (Array.isArray(values) ? values : []).slice(0, 30).forEach(value => {
      if (typeof value !== "string" || !value.trim() || value.length > 120) return;
      output = replaceWholePhrase(output, value.trim(), "[USER_CONFIRMED_FALSE_POSITIVE]");
    });
    return output;
  }
  window.hasPotentialPersonalInformation = function (text, confirmedFalsePositives) {
    return scan(maskConfirmedFalsePositives(text, confirmedFalsePositives)).length > 0;
  };
  window.verifyDocumentComparisonQuote = verifyComparisonQuote;
  window.verifyDocumentSourceQuote = verifySourceQuote;
  window.beginPrivacyFileReview = function (text, label) {
    const cleaned = String(text || "").trim();
    if (countWords(cleaned) < 5) {
      showToast(tx("The extracted text is too short to analyze safely."));
      return;
    }
    sourceText = cleaned;
    pendingFileLabel = String(label || "Uploaded document").slice(0, 180);
    reviewOrigin = "file";
    customPhrases = [];
    manualRedactions = [];
    detections = scan(sourceText);
    readyToSend = false;
    showReview();
  };
  document.getElementById("privacy-image-dismiss").addEventListener("click", function () {
    document.getElementById("privacy-image-modal").classList.remove("open");
  });
})();