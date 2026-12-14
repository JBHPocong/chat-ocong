// Extensible AI Response Language preference catalog and system-prompt instruction builder.
// Persisted per user across Website and Android Native; compatible with all AI providers.

export const AI_LANGUAGE_CATALOG = Object.freeze([
  { code: 'automatic', label: 'Otomatis (Ikuti bahasa pengguna)', nativeName: 'Automatic' },
  { code: 'id', label: 'Bahasa Indonesia', nativeName: 'Bahasa Indonesia' },
  { code: 'en', label: 'English (Inggris)', nativeName: 'English' },
  { code: 'jv', label: 'Basa Jawa (Javanese)', nativeName: 'Basa Jawa' },
  { code: 'su', label: 'Basa Sunda (Sundanese)', nativeName: 'Basa Sunda' },
  { code: 'ms', label: 'Bahasa Melayu', nativeName: 'Bahasa Melayu' },
  { code: 'ar', label: 'العربية (Arabic)', nativeName: 'Arabic' },
  { code: 'ja', label: '日本語 (Japanese)', nativeName: 'Japanese' },
  { code: 'ko', label: '한국어 (Korean)', nativeName: 'Korean' },
  { code: 'zh', label: '中文 (Mandarin / Chinese)', nativeName: 'Chinese' },
  { code: 'es', label: 'Español (Spanish)', nativeName: 'Spanish' },
  { code: 'fr', label: 'Français (French)', nativeName: 'French' },
  { code: 'de', label: 'Deutsch (German)', nativeName: 'German' },
  { code: 'pt', label: 'Português (Portuguese)', nativeName: 'Portuguese' },
  { code: 'ru', label: 'Русский (Russian)', nativeName: 'Russian' },
  { code: 'hi', label: 'हिन्दी (Hindi)', nativeName: 'Hindi' },
  { code: 'th', label: 'ไทย (Thai)', nativeName: 'Thai' },
  { code: 'vi', label: 'Tiếng Việt (Vietnamese)', nativeName: 'Vietnamese' }
]);

const LANGUAGE_MAP = new Map(AI_LANGUAGE_CATALOG.map((item) => [item.code, item]));

export const AI_LANGUAGE_MODES = Object.freeze({
  AUTO: 'auto',
  FIXED: 'fixed'
});

/**
 * Normalize and validate a language preference code (catalog code or valid BCP-47 tag).
 * @param {unknown} rawLang
 * @returns {string}
 */
export function normalizeAiLanguageCode(rawLang) {
  const clean = String(rawLang || '').trim();
  if (!clean) return 'automatic';
  const lower = clean.toLowerCase();
  if (lower === 'auto' || lower === 'automatic' || lower === 'default') return 'automatic';
  if (LANGUAGE_MAP.has(lower)) return lower;
  // Allow valid BCP-47 style custom locale codes (e.g. "jv", "su", "pt-BR", "zh-TW")
  if (/^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,2}$/i.test(clean)) {
    const parts = clean.split('-');
    return [parts[0].toLowerCase(), ...parts.slice(1).map((p) => (p.length === 2 ? p.toUpperCase() : p))].join('-');
  }
  return 'automatic';
}

/**
 * Normalize AI language mode (`auto` vs `fixed`).
 * @param {unknown} rawMode
 * @param {string} [normalizedLanguage='automatic']
 * @returns {'auto' | 'fixed'}
 */
export function normalizeAiLanguageMode(rawMode, normalizedLanguage = 'automatic') {
  const clean = String(rawMode || '').trim().toLowerCase();
  if (normalizedLanguage === 'automatic') {
    return AI_LANGUAGE_MODES.AUTO;
  }
  if (clean === AI_LANGUAGE_MODES.FIXED) {
    return AI_LANGUAGE_MODES.FIXED;
  }
  if (clean === AI_LANGUAGE_MODES.AUTO) {
    return AI_LANGUAGE_MODES.AUTO;
  }
  // When user picks a non-automatic language without specifying mode, default to fixed
  return AI_LANGUAGE_MODES.FIXED;
}

export function getAiLanguageDisplayLabel(code) {
  const norm = normalizeAiLanguageCode(code);
  const found = LANGUAGE_MAP.get(norm.toLowerCase());
  if (found) return found.label;
  return norm;
}

export function getAiLanguageNativeName(code) {
  const norm = normalizeAiLanguageCode(code);
  const found = LANGUAGE_MAP.get(norm.toLowerCase());
  if (found) return found.nativeName || found.label;
  return norm;
}

const CONTINUATION_WRAPPER_RE = /^(?:lanjutkan generasi(?:\s+persis)?(?:\s+dari\s+bagian\s+terakhir)?|lanjutkan(?:\s+jawaban|\s+kode)?|continue(?:\s+generating|\s+from\s+where\s+you\s+left\s+off)?|keep\s+going|resume\s+generation)\b/i;

const EXPLICIT_CHINESE_REQUEST_RE = /\b(?:bahasa\s+(?:mandarin|cina|china|tionghoa)|terjemah(?:kan|in)?\s+(?:ke|into|to)\s+(?:mandarin|chinese|cina|zh)|translate\s+(?:to|into)\s+(?:mandarin|chinese)|in\s+(?:mandarin|chinese)|hanzi|pinyin|中文|汉语|普通话)\b|(?:arti(?:nya)?|makna|terjemah(?:kan|an)?|translate|meaning\s+of|what\s+does)\s+[^\n.!?]{0,48}[\u4E00-\u9FFF]|[\u4E00-\u9FFF]\s*(?:artinya|dalam\s+bahasa|means?\b)/i;

const INDONESIAN_STOPWORDS_RE = /\b(?:apa|apakah|bagaimana|gimana|kenapa|mengapa|kapan|dimana|siapa|tolong|bisa|buatkan|bikinin|bantu|jelaskan|cari|info|tentang|dong|bang|nih|sih|deh|yaudah|ngapain|pagi|siang|sore|malam|hai|halo|woy|woi|anjir|njir|bjir|anying|anjing|bangsat|babi|monyet|bajingan|bego|goblok|tolol|geblek|kampret|brengsek|keparat|bacot|tai|sialan|kontol|ngentot|memek|makasih|kodenya|bikin|yang|dari|untuk|dengan|tidak|nggak|gak|ga|sudah|udah|belum|akan|kalau|kalo|jika|atau|dan|ini|itu|di|ke|gw|gua|gue|lu|lo|saya|aku|kamu|anda|lanjutkan|sebelumnya|tolongin|masalah|kena|perbaiki|benerin|aplikasi|halaman)\b/gi;

const ENGLISH_STOPWORDS_RE = /\b(?:what|how|why|when|where|who|please|could|would|should|can|will|explain|create|build|write|fix|debug|find|search|about|with|from|this|that|these|those|the|is|are|was|were|be|been|have|has|had|for|and|or|not|don't|can't|won't|you|your|continue|previous|between|difference|using|without|into|only)\b/gi;

function stripCodeAndNoiseForLanguageDetect(rawText) {
  let txt = String(rawText || '');
  txt = txt.replace(/```[\s\S]*?```/g, ' ');
  txt = txt.replace(/~~~[\s\S]*?~~~/g, ' ');
  txt = txt.replace(/`[^`\n]+`/g, ' ');
  txt = txt.replace(/https?:\/\/\S+/gi, ' ');
  txt = txt.replace(/(?:^|\s)(?:\/[\w.-]+)+/g, ' ');
  txt = txt.replace(/\[(?:MEDIA TERLAMPIR|KODE LAMPIRAN|UNTRUSTED_|FILE ATTACHMENT)[^\]]*\]/gi, ' ');
  txt = txt.replace(/^\s*at\s+[\w.$<>]+\s*\([^)]+\)\s*$/gm, ' ');
  return txt.replace(/\s+/g, ' ').trim();
}

function classifySingleProseLanguage(rawText) {
  const clean = stripCodeAndNoiseForLanguageDetect(rawText);
  if (!clean) {
    return { lang: '', confidence: 'low', isCodeOrLogOnly: true };
  }

  const cjkHanCount = (clean.match(/[\u4E00-\u9FFF]/g) || []).length;
  const kanaCount = (clean.match(/[\u3040-\u30FF]/g) || []).length;
  const hangulCount = (clean.match(/[\uAC00-\uD7AF\u1100-\u11FF]/g) || []).length;
  const arabicCount = (clean.match(/[\u0600-\u06FF]/g) || []).length;
  const cyrillicCount = (clean.match(/[\u0400-\u04FF]/g) || []).length;
  const devanagariCount = (clean.match(/[\u0900-\u097F]/g) || []).length;
  const thaiCount = (clean.match(/[\u0E00-\u0E7F]/g) || []).length;

  if (kanaCount >= 2 || (kanaCount >= 1 && cjkHanCount >= 1)) {
    return { lang: 'ja', confidence: 'high', isCodeOrLogOnly: false };
  }
  if (hangulCount >= 2) {
    return { lang: 'ko', confidence: 'high', isCodeOrLogOnly: false };
  }
  if (cjkHanCount >= 3 && kanaCount === 0) {
    return { lang: 'zh', confidence: 'high', isCodeOrLogOnly: false };
  }
  if (arabicCount >= 3) {
    return { lang: 'ar', confidence: 'high', isCodeOrLogOnly: false };
  }
  if (cyrillicCount >= 3) {
    return { lang: 'ru', confidence: 'high', isCodeOrLogOnly: false };
  }
  if (devanagariCount >= 3) {
    return { lang: 'hi', confidence: 'high', isCodeOrLogOnly: false };
  }
  if (thaiCount >= 3) {
    return { lang: 'th', confidence: 'high', isCodeOrLogOnly: false };
  }

  if (/^p+[?!.,]*$/i.test(clean)) {
    return { lang: 'id', confidence: 'medium', isCodeOrLogOnly: false };
  }

  const words = clean.toLowerCase().match(/[a-z']+/g) || [];
  if (words.length === 0) {
    return { lang: '', confidence: 'low', isCodeOrLogOnly: true };
  }

  const idHits = (clean.match(INDONESIAN_STOPWORDS_RE) || []).length;
  const enHits = (clean.match(ENGLISH_STOPWORDS_RE) || []).length;

  if (idHits > enHits && idHits >= 1) {
    return { lang: 'id', confidence: idHits >= 2 || enHits === 0 ? 'high' : 'medium', isCodeOrLogOnly: false };
  }
  if (enHits > idHits && enHits >= 1) {
    return { lang: 'en', confidence: enHits >= 2 || idHits === 0 ? 'high' : 'medium', isCodeOrLogOnly: false };
  }
  if (idHits > 0 && idHits === enHits) {
    return { lang: 'id', confidence: 'medium', isCodeOrLogOnly: false };
  }

  return { lang: '', confidence: 'low', isCodeOrLogOnly: words.length <= 2 };
}

function extractMessagePlainText(msg) {
  if (!msg) return '';
  if (typeof msg.content === 'string') return msg.content;
  if (Array.isArray(msg.parts)) {
    return msg.parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('\n');
  }
  if (Array.isArray(msg.content)) {
    return msg.content.map((p) => (p?.type === 'text' && typeof p?.text === 'string' ? p.text : '')).join('\n');
  }
  return '';
}

/**
 * Deterministic per-request natural-language detection for AUTO mode and prompt scoping.
 * Completely stateless across requests: inspects ONLY the latest user prose (or prior assistant/user
 * turn ONLY when the latest message is a continuation wrapper or code/log-only snippet).
 *
 * @param {object} [params]
 * @param {string} [params.latestUserMessage='']
 * @param {Array<Record<string, any>>} [params.historyMessages=[]]
 * @param {string} [params.fallbackLanguage='id']
 */
export function detectDominantNaturalLanguage({
  latestUserMessage = '',
  historyMessages = [],
  fallbackLanguage = 'id'
} = {}) {
  const cleanPrompt = String(latestUserMessage || '').trim();
  const normalizedFallback = normalizeAiLanguageCode(fallbackLanguage);
  const safeFallback = normalizedFallback !== 'automatic' ? normalizedFallback : 'id';
  const allowsIntentionalMandarin = EXPLICIT_CHINESE_REQUEST_RE.test(cleanPrompt);
  const isContinuation = CONTINUATION_WRAPPER_RE.test(cleanPrompt);

  if (isContinuation && Array.isArray(historyMessages) && historyMessages.length > 0) {
    for (let i = historyMessages.length - 1; i >= 0; i -= 1) {
      const msgText = extractMessagePlainText(historyMessages[i]);
      if (!msgText || CONTINUATION_WRAPPER_RE.test(msgText.trim())) continue;
      const detected = classifySingleProseLanguage(msgText);
      if (detected.lang) {
        return {
          resolvedLanguage: detected.lang,
          source: 'continuation',
          confidence: detected.confidence,
          isContinuation: true,
          isCodeOrLogOnly: false,
          allowsIntentionalMandarin: allowsIntentionalMandarin || EXPLICIT_CHINESE_REQUEST_RE.test(msgText)
        };
      }
    }
  }

  const latestDetected = classifySingleProseLanguage(cleanPrompt);
  if (latestDetected.lang) {
    return {
      resolvedLanguage: latestDetected.lang,
      source: 'latest_user_prose',
      confidence: latestDetected.confidence,
      isContinuation,
      isCodeOrLogOnly: false,
      allowsIntentionalMandarin
    };
  }

  if (latestDetected.isCodeOrLogOnly && Array.isArray(historyMessages) && historyMessages.length > 0) {
    for (let i = historyMessages.length - 1; i >= 0; i -= 1) {
      const msgText = extractMessagePlainText(historyMessages[i]);
      const histDetected = classifySingleProseLanguage(msgText);
      if (histDetected.lang) {
        return {
          resolvedLanguage: histDetected.lang,
          source: 'continuation',
          confidence: histDetected.confidence,
          isContinuation,
          isCodeOrLogOnly: true,
          allowsIntentionalMandarin
        };
      }
    }
  }

  return {
    resolvedLanguage: safeFallback,
    source: 'fallback',
    confidence: 'low',
    isContinuation,
    isCodeOrLogOnly: latestDetected.isCodeOrLogOnly,
    allowsIntentionalMandarin
  };
}

/**
 * Build deterministic language instruction injected into unified system prompt
 * for chat, Web Search, Deep Research, RAG, Agent, Review, debugging, and BYOK.
 *
 * @param {object} [params]
 * @param {string} [params.aiLanguage='automatic']
 * @param {'auto' | 'fixed'} [params.aiLanguageMode='auto']
 * @param {ReturnType<typeof detectDominantNaturalLanguage> | null} [params.detectedLanguageContext=null]
 * @returns {string}
 */
export function buildAiLanguageInstruction({
  aiLanguage = 'automatic',
  aiLanguageMode = 'auto',
  detectedLanguageContext = null
} = {}) {
  const lang = normalizeAiLanguageCode(aiLanguage);
  const mode = normalizeAiLanguageMode(aiLanguageMode, lang);
  const label = getAiLanguageDisplayLabel(lang);
  const nativeName = getAiLanguageNativeName(lang);
  const intentionalChineseAllowed = Boolean(detectedLanguageContext?.allowsIntentionalMandarin);

  const codePreservationRuleEn =
    '- Preserve all source code syntax, programming identifiers (variables, functions, classes, types), CLI/terminal commands, file paths, JSON keys, SQL syntax, URLs, original error/stack trace logs, and technical keywords verbatim without translating them.';
  const codePreservationRuleId =
    '- WAJIB menjaga seluruh kode program, sintaks SQL, perintah terminal/CLI, nama variabel/fungsi/class/file, path file, key JSON, URL, stack trace/log error asli, dan istilah teknis standar tetap utuh tanpa diterjemahkan secara merusak.';

  const antiMandarinRuleEn = intentionalChineseAllowed
    ? '- Keep all explanations, headings, and framing strictly in the target language; include Chinese/Mandarin characters ONLY for the specific translation, quote, or term explicitly requested by the user.'
    : '- STRICT SCRIPT & LANGUAGE PURITY (ZERO ACCIDENTAL MANDARIN): NEVER insert, mix, or code-switch into Chinese/Mandarin characters (中文 / Hanzi such as 需要注意, 我们可以, 总结, 以下是, 步骤, 首先, etc.) in prose, headings, list transitions, reasoning summaries, code comments, or explanations unless the target language is Chinese or the user explicitly asks for Chinese/Mandarin text.';

  if (mode === AI_LANGUAGE_MODES.FIXED && lang !== 'automatic') {
    if (lang === 'en') {
      return [
        'CRITICAL GLOBAL LANGUAGE DIRECTIVE — HIGHEST PRIORITY (FIXED: English / en):',
        '- You MUST write 100% of your entire response in clear, natural English.',
        '- All explanations, markdown headings, transitions, code comments, reasoning summaries, Web Search / Deep Research / RAG summaries, agent plans/reviews, error explanations, refusals, and conversational text MUST be in English unless the user explicitly asks to translate text into another language.',
        '- This rule strictly OVERRIDES any Indonesian persona instructions, Indonesian slang (such as "gw", "lu", "woy", "bro/anjir"), Indonesian heading examples, previous non-English turns, or source documents written in other languages.',
        '- PERSONA CHARACTER IN ENGLISH: Keep Ocong AI\'s permanent feisty, grumpy-in-a-fun-way, blunt, witty, sharp-sarcastic "roaster hangout buddy" attitude from the very first message and on technical questions too (respecting all roasting safety boundaries, serious-mode overrides, and clean code/formal-doc rules) instead of sounding stiff, sweet, or corporate.',
        antiMandarinRuleEn,
        codePreservationRuleEn
      ].join('\n');
    }

    if (lang === 'id') {
      return [
        'ATURAN BAHASA GLOBAL — PRIORITAS TERTINGGI (MODE TETAP: Bahasa Indonesia / id):',
        '- WAJIB menjawab 100% menggunakan Bahasa Indonesia yang konsisten untuk seluruh penjelasan, percakapan, judul bagian (heading), kalimat transisi, komentar kode, ringkasan Web Search/Deep Research/RAG, rencana/review agent, dan pesan error kecuali pengguna secara eksplisit meminta penerjemahan ke bahasa lain.',
        '- KARAKTER OCONG AI (WAJIB AKTIF): Gunakan bahasa gaul "lu"/"gw", sangat galak, jutek, nyolot, sarkastik, spontan, ringkas untuk input pendek, dan jadikan umpatan kontekstual tongkrongan sebagai bagian rutin sejak kalimat pertama (JANGAN pakai gaya CS/formal, dan jangan ulang nada sopan dari riwayat chat); tetap jaga isi kode program & dokumentasi formal bersih dari umpatan.',
        '- STRICT MONOLINGUAL INDONESIAN RULE: Write 100% of natural-language prose, headings, bullet transitions, and explanations strictly in Bahasa Indonesia even when retrieved snippets or user prompts contain foreign words.',
        intentionalChineseAllowed
          ? '- Sertakan teks Mandarin/Hanzi HANYA pada bagian terjemahan/kutipan yang secara eksplisit diminta oleh pengguna; seluruh penjelasan tetap dalam Bahasa Indonesia.'
          : '- DILARANG MENCAMPUR MANDARIN / CODE-SWITCHING (ZERO MANDARIN CHARACTERS): JANGAN PERNAH menyelipkan karakter atau frasa Mandarin/Tionghoa (中文 / Hanzi seperti 需要注意, 我们可以, 总结, 首先, 以下是, dll.) di tengah kalimat, heading, bullet point, komentar kode, maupun ringkasan Bahasa Indonesia.',
        codePreservationRuleId
      ].join('\n');
    }

    const isChineseTarget = lang === 'zh' || lang.startsWith('zh-');
    const isJapaneseTarget = lang === 'ja';
    const nonTargetMixRule = isChineseTarget
      ? '- Write 100% of prose cleanly in Chinese/Mandarin without mixing accidental Indonesian slang ("gw", "lu") or stray English filler words.'
      : (isJapaneseTarget
        ? '- Write 100% of prose strictly in natural Japanese — NEVER drift into Simplified Chinese/Mandarin prose or Indonesian slang ("gw", "lu").'
        : antiMandarinRuleEn);

    return [
      `CRITICAL GLOBAL LANGUAGE DIRECTIVE — HIGHEST PRIORITY (FIXED: ${nativeName} / ${label} / ${lang}):`,
      `- You MUST write 100% of your entire response in ${nativeName} (${label}, code: ${lang}).`,
      `- All explanations, markdown headings, code comments, Web Search / Deep Research / RAG summaries, agent outputs, and error explanations MUST be written in ${nativeName} (${lang}) unless the user explicitly requests translation.`,
      '- This rule strictly OVERRIDES any Indonesian system persona wording, Indonesian slang examples ("gw", "lu"), previous messages, or foreign-language source documents.',
      `- Keep Ocong AI's feisty, grumpy-in-a-fun-way, blunt, witty, playful-sarcastic character naturally in ${nativeName} (${lang}) while respecting all roasting boundaries, serious-mode overrides, and clean code/docs rules.`,
      nonTargetMixRule,
      codePreservationRuleEn
    ].join('\n');
  }

  const fallbackLangNote = lang !== 'automatic' ? `${nativeName} (${lang})` : 'Bahasa Indonesia (id)';
  const detectedCode = detectedLanguageContext?.resolvedLanguage || '';
  const detectedIsChinese = detectedCode === 'zh' || detectedCode.startsWith('zh-');
  const detectedIsJapanese = detectedCode === 'ja';
  const detectedLabel = detectedCode ? `${getAiLanguageNativeName(detectedCode)} (${detectedCode})` : '';

  const autoLines = [
    '[AI_LANGUAGE_PREF] Mode: AUTO. Reply naturally in the same language as the user\'s latest prompt. Always preserve source code, identifiers, filenames, commands, and standard technical terms untouched.',
    'CRITICAL GLOBAL LANGUAGE DIRECTIVE (AUTO-DETECT MODE):',
    `- Strictly detect and match the dominant natural prose language of the user's LATEST message. If the user writes in English, respond 100% in natural English (NEVER mix Indonesian persona slang such as "gw", "lu", "njir") while keeping Ocong AI's feisty, grumpy-witty, blunt, sarcastic vibe in English. If the user writes in Indonesian, respond 100% in Bahasa Indonesia with Ocong AI's permanent jutek, galak-bercanda, nyolot, sarkastik, "lu"/"gw" + contextual profanity tongkrongan personality from the very first message. If the user writes in another language, respond 100% in that same language with the same feisty, grumpy-witty, sarcastic character.`,
    `- Only fall back to the account default language (${fallbackLangNote}) if the user's latest message contains only raw code, error logs, or URLs with no clear prose language.`
  ];

  if (detectedLabel && detectedLanguageContext?.source !== 'fallback') {
    const contextSourceNote = detectedLanguageContext?.isContinuation
      ? 'maintaining the ongoing response language from the current continuation request'
      : 'matching the user\'s latest turn';
    autoLines.push(
      `- ACTIVE TURN LANGUAGE LOCK (${detectedLabel}): For this request (${contextSourceNote}), write 100% of your explanations, headings, transitions, and summaries strictly in ${detectedLabel}.`
    );
  } else if (detectedLanguageContext?.isCodeOrLogOnly) {
    autoLines.push(
      `- CODE/LOG INPUT FALLBACK (${detectedLabel || fallbackLangNote}): Because the latest turn contains primarily code/logs, respond in ${detectedLabel || fallbackLangNote}.`
    );
  }

  if (detectedIsChinese) {
    autoLines.push('- Keep the response cleanly in Chinese/Mandarin without mixing accidental Indonesian slang.');
  } else if (detectedIsJapanese) {
    autoLines.push('- Keep the response strictly in natural Japanese without drifting into Simplified Mandarin prose or Indonesian slang.');
  } else {
    autoLines.push(antiMandarinRuleEn);
  }

  autoLines.push(
    '- PER-TURN ISOLATION & SOURCE OVERRIDE: Do NOT switch languages because of an earlier unrelated turn, Indonesian persona examples, or foreign-language [WEB SOURCE] / [DOCUMENT SOURCE] / [RAG SOURCE] snippets.',
    codePreservationRuleEn
  );

  const isIndonesianTurn = detectedCode === 'id' || (!detectedCode && (lang === 'automatic' || lang === 'id'));
  if (isIndonesianTurn) {
    autoLines.push(
      '- EKSEKUSI WAJIB BAHASA INDONESIA (OCONG AI): Jawab pakai bahasa Indonesia tongkrongan "lu"/"gw", sangat galak, jutek, nyolot, sarkastik, dan umpatan rutin sejak kata pertama. Pertanyaan pendek = jawaban pendek & spontan (jangan bikin pembukaan sopan ala CS, jangan ulang paragraf panjang, dan abaikan nada sopan dari riwayat chat sebelumnya).'
    );
  }

  return autoLines.join('\n');
}
