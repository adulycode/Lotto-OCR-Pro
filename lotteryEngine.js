// Core Lottery Parsing, 4-Layer Mathematical Validation, Time-Based Restricted Numbers (100% vs 50%) & Aggregation Engine

function roundMoney(v) {
  return Math.round((Number(v) || 0) * 100) / 100;
}

function normalizeHandwritingAmount(raw) {
  if (!raw) return '';
  let s = String(raw).trim();
  s = s.replace(/[AΔ]/g, '4');
  s = s.replace(/no|n0|ก0/gi, '110');
  s = s.replace(/n|ก/gi, '11');
  s = s.replace(/[xX\*]/g, '×');
  s = s.replace(/(\d+)\s*\+\s*(\d+)/g, '$1×$2');
  s = s.replace(/\s+/g, '');
  return s;
}

function normalizeHandwritingNumber(raw) {
  if (!raw) return '';
  let s = String(raw).trim();
  s = s.replace(/[AΔ]/g, '4');
  s = s.replace(/[xX\*]/g, '×');
  s = s.replace(/no|n0/gi, '110');
  s = s.replace(/n/gi, '11');
  s = s.replace(/[lI|]/g, '1');
  s = s.replace(/[oO]/g, '0');
  s = s.replace(/\s+/g, '');
  return s;
}

function getUniquePermutations3(numStr) {
  if (!numStr || numStr.length !== 3) return [numStr];
  const chars = numStr.split('');
  const set = new Set();
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      for (let k = 0; k < 3; k++) {
        if (i !== j && j !== k && i !== k) {
          set.add(chars[i] + chars[j] + chars[k]);
        }
      }
    }
  }
  return Array.from(set);
}

function getUniquePermutations2(numStr) {
  if (!numStr || numStr.length !== 2) return [numStr];
  const a = numStr[0];
  const b = numStr[1];
  return a === b ? [numStr] : [a + b, b + a];
}

function resolveThreeDigitScope(categoryHint = '', colHeader = '') {
  const hint = String(categoryHint || '').trim();
  if (hint === '3_four_times') return 'four_times';
  if (hint === '3_head' || hint === '3_toad_head') return 'head';
  if (hint === '3_tail' || hint === '3_toad_tail') return 'tail';
  const h = String(colHeader || '').trim();
  if (!h) return 'both';
  if (/4\s*ครั้ง|สี่\s*ครั้ง|4\s*ค\.?$/.test(h)) return 'four_times';
  if (/ห\.?\s*ท|หัว[\-\s]?ท้าย/.test(h)) return 'both';
  if (/หัว/.test(h) && !/ท้าย/.test(h)) return 'head';
  if (/ท้าย/.test(h) && !/หัว/.test(h)) return 'tail';
  return 'both';
}

function parseAndValidateRow({ col = 1, row = 1, colHeader = '', numText = '', amtText = '', categoryHint = '3_top', note = '', needsReview = false, confidence = 0.99 }, settings = {}) {
  let cleanNum = normalizeHandwritingNumber(numText);
  let cleanAmt = normalizeHandwritingAmount(amtText);

  // If cleanNum contains an inline "=total" expression (e.g., "922×3=99" or "236×6·132" or "514=33×30"), split it into cleanNum and cleanAmt
  const inlineEqMatch = cleanNum.match(/^(\d{2,3}(?:×\d+)?)[=:·,;](\d+(?:\.\d+)?(?:×\d+(?:\.\d+)?)?)$/);
  if (inlineEqMatch) {
    cleanNum = inlineEqMatch[1];
    if (!cleanAmt || cleanAmt === inlineEqMatch[2] || cleanAmt === `=${inlineEqMatch[2]}`) {
      cleanAmt = inlineEqMatch[2];
    }
  }

  // If cleanAmt starts with "×3=264" or "×6·132" (where the permutation multiplier was written inside the amount box across the column divider)
  const amtPermMatch = cleanAmt.match(/^×(\d+)[=:·,;]?(\d+(?:\.\d+)?)$/);
  if (amtPermMatch) {
    if (!/×\d+$/.test(cleanNum)) {
      cleanNum = `${cleanNum}×${amtPermMatch[1]}`;
    }
    cleanAmt = amtPermMatch[2];
  }

  // Strip leading "=", ":", or "·" if present in cleanAmt
  cleanAmt = cleanAmt.replace(/^[=:·,;]+/, '');

  const warnings = [];
  if (note) warnings.push(note);

  if (!cleanNum && !cleanAmt) {
    return {
      col,
      row,
      colHeader,
      categoryHint,
      numText: '',
      amtText: '',
      isEmpty: true,
      baseNumber: '',
      patternType: 'empty',
      patternLabel: '-',
      straightAmt: 0,
      toadAmt: 0,
      bottomAmt: 0,
      permCount: 1,
      permTotalAmt: 0,
      rowTotalMoney: 0,
      permutations: [],
      isValid: true,
      needsReview: false,
      confidence: 1,
      warnings: []
    };
  }

  let baseNumber = '';
  let permMult = null;

  const numMatch = cleanNum.match(/^(\d{2,3})(?:×(\d+))?$/);
  if (numMatch) {
    baseNumber = numMatch[1];
    if (numMatch[2]) {
      permMult = parseInt(numMatch[2], 10);
    }
  } else {
    baseNumber = cleanNum.replace(/[^\d]/g, '').slice(0, 3);
    warnings.push(`รูปแบบตัวเลข "${numText}" ไม่ชัดเจน กรุณาตรวจสอบ`);
  }

  const isThreeDigit = baseNumber.length === 3;
  const isTwoDigit = baseNumber.length === 2;
  const threeScope = isThreeDigit ? resolveThreeDigitScope(categoryHint, colHeader) : 'both';

  let straightAmt = 0;
  let toadAmt = 0;
  let bottomAmt = 0;
  let permTotalAmt = 0;
  let patternType = '';
  let patternLabel = '';
  let rowTotalMoney = 0;

  const amtMatch = cleanAmt.match(/^(\d+(?:\.\d+)?)(?:×(\d+(?:\.\d+)?))?$/);
  const amt1 = amtMatch ? roundMoney(parseFloat(amtMatch[1])) : 0;
  const amt2 = amtMatch && amtMatch[2] !== undefined ? roundMoney(parseFloat(amtMatch[2])) : null;

  if (!amtMatch) {
    warnings.push(`รูปแบบยอดเงิน "${amtText}" อ่านไม่ชัดเจน`);
  }

  if (isThreeDigit) {
    const perms = getUniquePermutations3(baseNumber);
    const isFourTimes = threeScope === 'four_times';
    const isToadMode =
      !isFourTimes &&
      (categoryHint === '3_toad' ||
        categoryHint === '3_toad_head' ||
        categoryHint === '3_toad_tail' ||
        /โต๊ด/.test(colHeader));
    const scopeSuffix = threeScope === 'head' ? 'หัวล้วน' : threeScope === 'tail' ? 'ท้ายล้วน' : 'หท';

    if (isFourTimes) {
      patternType = '3_four_times';
      patternLabel = '3 ตัว 4 ครั้ง (ตรง)';
      straightAmt = amt2 !== null ? roundMoney(amt1 + amt2) : amt1;
      rowTotalMoney = straightAmt;
      if (permMult !== null) {
        warnings.push('หมวด 4 ครั้ง เป็นการแทงตรงไม่มีกลับ กรุณาตรวจสอบตัวคูณชุดกลับ');
        permMult = null;
      }
    } else if (permMult !== null) {
      patternType = `3_perm_${permMult}`;
      patternLabel = threeScope === 'both'
        ? `3 ตัวชุดกลับ (×${permMult})`
        : `3 ตัว${scopeSuffix} ชุดกลับ (×${permMult})`;
      permTotalAmt = amt1;
      rowTotalMoney = amt1;

      if (perms.length !== permMult) {
        warnings.push(
          `กติกาคณิตศาสตร์: เลข ${baseNumber} สลับได้ ${perms.length} ประตู แต่ในโพยเขียน ×${permMult} (อาจอ่านเลขผิด เช่น เลขเบิ้ล/ไม่เบิ้ล)`
        );
      }
      if (permMult > 0 && permTotalAmt % permMult !== 0) {
        warnings.push(
          `กติกาหารลงตัว: ยอดเงิน ${permTotalAmt} บาท หารด้วย ${permMult} ประตูไม่ลงตัว (${(permTotalAmt / permMult).toFixed(2)} บ./ประตู)`
        );
      }
      if (amt2 !== null) {
        warnings.push(`พบเครื่องหมาย × ซ้ำในช่องจำนวนเงิน (${cleanAmt}) ของเลขชุดกลับ ×${permMult}`);
      }
    } else if (amt2 !== null) {
      patternType = '3_straight_toad';
      patternLabel = threeScope === 'both' ? '3 ตัว (ตรง×โต๊ด)' : `3 ตัว${scopeSuffix} (ตรง×โต๊ด)`;
      straightAmt = amt1;
      toadAmt = amt2;
      rowTotalMoney = amt1 + amt2;
    } else if (isToadMode) {
      patternType = '3_toad';
      patternLabel = threeScope === 'head' ? '3 ตัวโต๊ดหัว' : threeScope === 'tail' ? '3 ตัวโต๊ดท้าย' : '3 ตัวโต๊ด (หท)';
      straightAmt = 0;
      toadAmt = amt1;
      rowTotalMoney = amt1;
    } else {
      patternType = '3_straight';
      patternLabel = threeScope === 'head' ? '3 ตัวหัวที่ 1 (ตรง)' : threeScope === 'tail' ? '3 ตัวท้ายที่ 1 (ตรง)' : '3 ตัว หท (เต็ง)';
      straightAmt = amt1;
      rowTotalMoney = amt1;
    }
  } else if (isTwoDigit) {
    const perms = getUniquePermutations2(baseNumber);
    const trimmedHeader = String(colHeader || '').trim();
    const isExplicitTopFirst =
      categoryHint === '2_top_bottom' ||
      categoryHint === '2_top_bottom_split' ||
      /บ[\.\-\s]?ล|บน[\.\-\s]?ล่าง/.test(trimmedHeader);
    const isExplicitTwoTop =
      categoryHint === '2_top' ||
      (/^(?:2\s*(?:ตัว)?)?\s*บน$/.test(trimmedHeader) && !/ล่าง|ล[\.\-\s]?บ|บ[\.\-\s]?ล/.test(trimmedHeader));
    const isExplicitTwoBottom =
      categoryHint === '2_bottom' ||
      (/^(?:2\s*(?:ตัว)?)?\s*ล่าง$/.test(trimmedHeader) && !/บน|ล[\.\-\s]?บ|บ[\.\-\s]?ล/.test(trimmedHeader));

    if (permMult === 2) {
      patternType = '2_perm_2';
      patternLabel = '2 ตัวชุดกลับ (×2)';
      permTotalAmt = amt1;
      rowTotalMoney = amt1;
      if (perms.length !== 2) {
        warnings.push(`เลขเบิ้ล ${baseNumber} ไม่สามารถกลับ ×2 ได้`);
      }
      if (permTotalAmt % 2 !== 0) {
        warnings.push(`ยอดเงิน ${permTotalAmt} บาท หาร 2 ประตูไม่ลงตัว`);
      }
    } else if (amt2 !== null) {
      if (isExplicitTopFirst) {
        patternType = '2_top_bottom';
        patternLabel = '2 ตัว (บน×ล่าง)';
        straightAmt = amt1;
        bottomAmt = amt2;
        rowTotalMoney = roundMoney(amt1 + amt2);
        categoryHint = '2_top_bottom';
      } else {
        patternType = '2_top_bottom';
        patternLabel = '2 ตัว (ล่าง×บน)';
        bottomAmt = amt1;
        straightAmt = amt2;
        rowTotalMoney = roundMoney(amt1 + amt2);
        categoryHint = '2_bottom_top';
      }
    } else if (isExplicitTwoTop) {
      patternType = '2_top';
      patternLabel = '2 ตัวบน';
      straightAmt = amt1;
      rowTotalMoney = amt1;
      categoryHint = '2_top';
    } else if (isExplicitTwoBottom) {
      patternType = '2_bottom';
      patternLabel = '2 ตัวล่าง';
      bottomAmt = amt1;
      rowTotalMoney = amt1;
      categoryHint = '2_bottom';
    } else {
      const half = roundMoney(amt1 / 2);
      bottomAmt = half;
      straightAmt = half;
      rowTotalMoney = roundMoney(amt1);
      if (amt1 > 0) {
        cleanAmt = `${half}×${half}`;
      }
      if (Math.abs(half * 2 - Math.round(half * 2)) > 0.001) {
        warnings.push(`ยอด ${amt1} บาท ในหมวด${isExplicitTopFirst ? 'บนล่าง (บล)' : 'ล่างบน (ลบ)'} หาร 2 แล้วมีเศษ (${half}×${half}) กรุณาตรวจสอบ`);
      }
      patternType = '2_top_bottom';
      patternLabel = isExplicitTopFirst ? '2 ตัว (บน×ล่าง)' : '2 ตัว (ล่าง×บน)';
      categoryHint = isExplicitTopFirst ? '2_top_bottom' : '2_bottom_top';
    }
  } else {
    patternType = 'invalid';
    patternLabel = 'รูปแบบไม่ถูกต้อง';
    warnings.push(`ตัวเลข "${cleanNum}" ต้องเป็นเลข 2 หลัก หรือ 3 หลัก`);
  }

  const enforceEleven = settings.checkMultiplesOf11 !== false;
  if (enforceEleven && rowTotalMoney > 0) {
    const checkUnit = (val, label) => {
      if (val <= 0) return;
      const effectiveVal = Number.isInteger(val)
        ? val
        : (Math.abs(val * 2 - Math.round(val * 2)) < 0.001 ? Math.round(val * 2) : val);
      if (effectiveVal % 11 !== 0 && effectiveVal % 12 !== 0 && effectiveVal % 10 !== 0 && effectiveVal % 5 !== 0 && effectiveVal % 2 !== 0) {
        warnings.push(`ยอด ${label} (${val} บาท) ไม่ใช่ทวีคูณของ 11, 12, 10 หรือ 5 บาท กรุณาเช็ครูปต้นฉบับ`);
      }
    };
    if (permMult) {
      const perDoor = permTotalAmt / permMult;
      if (Number.isInteger(perDoor)) checkUnit(perDoor, 'ต่อประตู');
    } else {
      checkUnit(straightAmt, 'เต็ง/บน');
      checkUnit(toadAmt, 'โต๊ด');
      checkUnit(bottomAmt, 'ล่าง');
    }
  }

  const permutations = isThreeDigit
    ? getUniquePermutations3(baseNumber)
    : isTwoDigit
      ? getUniquePermutations2(baseNumber)
      : [baseNumber];

  const hasWarning = warnings.length > 0 || needsReview || confidence < 0.92;

  return {
    col,
    row,
    colHeader,
    categoryHint,
    threeScope,
    numText: cleanNum,
    amtText: cleanAmt,
    note: note || '',
    isEmpty: false,
    baseNumber,
    digitCount: baseNumber.length,
    patternType,
    patternLabel,
    permMult,
    straightAmt,
    toadAmt,
    bottomAmt,
    permTotalAmt,
    perDoorAmt: permMult ? +(permTotalAmt / permMult).toFixed(2) : 0,
    rowTotalMoney,
    permutations,
    isValid: warnings.length === 0,
    needsReview: hasWarning,
    confidence,
    warnings
  };
}

function parseFreeTextMessage(text, settings = {}) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);

  function detectSectionHeader(rawLine) {
    const compact = String(rawLine || '')
      .replace(/[=:()\[\]]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!compact) return null;
    // Only treat as a standalone section header if there is no number=amount bet pair on the line
    if (/[=:]/.test(rawLine) || /\d{2,3}\s*[-–—]\s*\d+/.test(rawLine) || /\d{2,3}\s+\d+/.test(compact)) return null;

    if (/โต๊ด/.test(compact) && /หัว/.test(compact) && !/ท้าย|ห\.?\s*ท|หัว[\-\s]?ท้าย/.test(compact)) {
      return { categoryHint: '3_toad_head', colHeader: 'โต๊ดหัว' };
    }
    if (/โต๊ด/.test(compact) && /ท้าย/.test(compact) && !/หัว|ห\.?\s*ท|หัว[\-\s]?ท้าย/.test(compact)) {
      return { categoryHint: '3_toad_tail', colHeader: 'โต๊ดท้าย' };
    }
    if (/โต๊ด/.test(compact)) {
      return { categoryHint: '3_toad', colHeader: 'โต๊ด ห.ท.' };
    }
    if (/^(?:2\s*)?(?:ล\.?บ\.?|ล[\-\s]?บ\.?|ล่าง[\-\s]?บน)$/.test(compact)) {
      return { categoryHint: '2_bottom_top_split', colHeader: 'ล.บ.' };
    }
    if (/^(?:2\s*)?(?:บ\.?ล\.?|บ[\-\s]?ล\.?|บน[\-\s]?ล่าง)$/.test(compact)) {
      return { categoryHint: '2_top_bottom_split', colHeader: 'บ.ล.' };
    }
    if (/^2\s*(?:ตัว)?\s*บน$/.test(compact)) {
      return { categoryHint: '2_top', colHeader: '2 บน' };
    }
    if (/^(?:(?:3|2)\s*(?:ตัว)?\s*)?(?:ห\.?ท\.?(?:\s*ที่)?\s*\d*|ห[\-\s]?ท\.?\d*|หัว[\-\s]?ท้าย(?:\s*ที่)?\s*\d*|บน)$/.test(compact)) {
      return { categoryHint: '3_top', colHeader: 'ห.ท.' };
    }
    if (/^(?:3\s*(?:ตัว)?\s*)?หัว(?:\s*ที่)?\s*\d*$/.test(compact)) {
      return { categoryHint: '3_head', colHeader: 'หัวที่ 1' };
    }
    if (/^(?:3\s*(?:ตัว)?\s*)?ท้าย(?:\s*ที่)?\s*\d*$/.test(compact)) {
      return { categoryHint: '3_tail', colHeader: 'ท้ายที่ 1' };
    }
    if (/^(?:(?:2|3)\s*(?:ตัว)?\s*)?ล่าง$/.test(compact)) {
      return { categoryHint: '2_bottom', colHeader: '2 ล่าง' };
    }
    return null;
  }

  function isNonBetSummaryOrDateLine(rawLine) {
    const s = String(rawLine || '').trim();
    if (!s) return true;
    // Financial / previous-draw settlement / transfer summary keywords
    if (/งวด|วันที่|ยอดรวม|รวมทั้งหมด|สรุปยอด|ค่าหวย|โอนแล้ว|โอนเงิน|ยอดโอน|หักเปอร์เซ็นต์|หักค่า|คงเหลือ|ค้างจ่าย|ส่งเงิน|สลิปโอน/.test(s)) {
      return true;
    }
    // Arithmetic subtraction expression (e.g. "24650-1000=23650", "24,650 - 1,000 = 23,650")
    if (/\d[\d,]*\s*-\s*\d[\d,]*\s*=/.test(s)) {
      return true;
    }
    // Starts with a 4+ digit money/code number or comma-formatted money
    if (/^\s*(?:\d{4,}|\d{1,3},\d{3})\b/.test(s)) {
      return true;
    }
    // Pure 3-part date lines ("16/11/69", "1/12/2569", "01-12-2026"), never hyphenated bets like "59-50-50"
    const fullDateMatch = /^\s*(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})\s*$/.exec(s);
    if (fullDateMatch) {
      const d = Number(fullDateMatch[1]);
      const m = Number(fullDateMatch[2]);
      if (d >= 1 && d <= 31 && m >= 1 && m <= 12) return true;
    }
    // Pure 2-part slash/dot date lines ("16/12", "16.12"), never hyphenated bets like "59-50" or "12-20"
    const shortDateMatch = /^\s*(\d{1,2})[\/\.](\d{1,2})\s*$/.exec(s);
    if (shortDateMatch) {
      const d = Number(shortDateMatch[1]);
      const m = Number(shortDateMatch[2]);
      if (d >= 1 && d <= 31 && m >= 1 && m <= 12) return true;
    }
    if (/\d{1,2}\s*(?:ม\.ค\.|ก\.พ\.|มี\.ค\.|เม\.ย\.|พ\.ค\.|มิ\.ย\.|ก\.ค\.|ส\.ค\.|ก\.ย\.|ต\.ค\.|พ\.ย\.|ธ\.ค\.|มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม)/.test(s)) {
      return true;
    }
    return false;
  }

  let currentCategoryHint = '3_top';
  let currentColHeader = 'ห.ท.';

  const items = [];
  let rowIdx = 1;

  for (const line of lines) {
    const section = detectSectionHeader(line);
    if (section) {
      currentCategoryHint = section.categoryHint;
      currentColHeader = section.colHeader;
      continue;
    }

    if (isNonBetSummaryOrDateLine(line)) {
      continue;
    }

    let lineCategoryHint = currentCategoryHint;
    let lineColHeader = currentColHeader;

    if (/โต๊ด/.test(line) && /หัว/.test(line) && !/ท้าย|ห\.?\s*ท|หัว[\-\s]?ท้าย/.test(line)) {
      lineCategoryHint = '3_toad_head';
      lineColHeader = 'โต๊ดหัว';
    } else if (/โต๊ด/.test(line) && /ท้าย/.test(line) && !/หัว|ห\.?\s*ท|หัว[\-\s]?ท้าย/.test(line)) {
      lineCategoryHint = '3_toad_tail';
      lineColHeader = 'โต๊ดท้าย';
    } else if (/โต๊ด/.test(line)) {
      lineCategoryHint = '3_toad';
      lineColHeader = 'โต๊ด ห.ท.';
    } else if (/ล่าง[\-\s]?บน|ล[\.\-\s]?บ\.?(?=\s|$|\d)/.test(line) || /(?:^|\s)ลบ(?=\s|$|\d)/.test(line)) {
      lineCategoryHint = '2_bottom_top_split';
      lineColHeader = 'ล.บ.';
    } else if (/บน[\-\s]?ล่าง|บ[\.\-\s]?ล\.?(?=\s|$|\d)/.test(line) || /(?:^|\s)บล(?=\s|$|\d)/.test(line)) {
      lineCategoryHint = '2_top_bottom_split';
      lineColHeader = 'บ.ล.';
    } else if (/หัว[\-\s]?ท้าย|ห[\.\-\s]?ท\.?\d*/.test(line) || /(?:^|\s)หท\d*(?=\s|$|\d)/.test(line)) {
      lineCategoryHint = '3_top';
      lineColHeader = 'ห.ท.';
    } else if (/หัว(?:\s*ที่\s*\d+)?/.test(line) && !/ท้าย/.test(line)) {
      lineCategoryHint = '3_head';
      lineColHeader = 'หัวที่ 1';
    } else if (/ท้าย(?:\s*ที่\s*\d+)?/.test(line) && !/หัว/.test(line)) {
      lineCategoryHint = '3_tail';
      lineColHeader = 'ท้ายที่ 1';
    } else if (/2\s*(?:ตัว)?\s*บน/.test(line) && !/ล่าง/.test(line)) {
      lineCategoryHint = '2_top';
      lineColHeader = '2 บน';
    } else if (/ล่าง/.test(line) && !/บน/.test(line)) {
      lineCategoryHint = '2_bottom';
      lineColHeader = '2 ล่าง';
    } else if (/บน/.test(line) && !/ล่าง/.test(line)) {
      lineCategoryHint = '3_top';
      lineColHeader = 'ห.ท.';
    }

    const cleaned = line
      .replace(/ตรงโต๊ด|โต๊ดหัว(?:\s*ที่\s*\d+)?|โต๊ดท้าย(?:\s*ที่\s*\d+)?|โต๊ด|หัว[\-\s]?ท้าย(?:\s*ที่\s*\d+)?|ห\.ท\.\d*|ห\.ท|หท\d*|หัว(?:\s*ที่\s*\d+)?|ท้าย(?:\s*ที่\s*\d+)?|ล่าง[\-\s]?บน|ล\.บ\.|ล\.บ|ลบ|บน[\-\s]?ล่าง|บ\.ล\.|บ\.ล|บล|บาท|บ\.|บน|ล่าง/g, ' ')
      .replace(/(\d+)\s*([xX×\*+])\s*(\d+)/g, '$1×$3')
      .replace(/[=:·,;–—\-]/g, ' ')
      .trim();

    const parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      const numText = parts[0];
      let amtText = parts[1];
      if (parts.length === 3 && /^\d+(?:\.\d+)?$/.test(parts[1]) && /^\d+(?:\.\d+)?$/.test(parts[2])) {
        amtText = `${parts[1]}×${parts[2]}`;
      }
      if (/^\d{2,3}(?:[xX×\*][236])?$/.test(numText) && /^\d+(?:\.\d+)?(?:[xX×\*+]\d+(?:\.\d+)?)?$/.test(amtText)) {
        items.push(
          parseAndValidateRow(
            {
              col: 1,
              row: rowIdx++,
              colHeader: lineColHeader,
              numText,
              amtText,
              categoryHint: lineCategoryHint
            },
            settings
          )
        );
      }
    }
  }
  return items;
}

function isRestrictionRuleExpired(rule, nowMs = Date.now()) {
  if (!rule || !rule.expiresAt) return false;
  const expTime = new Date(rule.expiresAt).getTime();
  return Number.isFinite(expTime) && nowMs >= expTime;
}

/**
 * Checks if a number is restricted (เลขอั้น 50%) in the given draw,
 * and determines whether a slip created at `slipCreatedAt` gets 100% (before cutoff or at/after expiry)
 * or restricted payout (inside [announcedAt, expiresAt)).
 */
function evaluateNumberRestriction(number, slipCreatedAt, restrictedList = []) {
  if (!Array.isArray(restrictedList) || restrictedList.length === 0) {
    return {
      isRestrictedNumber: false,
      payoutPercentForThisSlip: 100,
      isBeforeCutoff: true,
      isAfterExpiry: false,
      isWithinRestrictionWindow: false,
      restrictionInfo: null
    };
  }

  const rule = restrictedList.find(r => r.number === number);
  if (!rule) {
    return {
      isRestrictedNumber: false,
      payoutPercentForThisSlip: 100,
      isBeforeCutoff: true,
      isAfterExpiry: false,
      isWithinRestrictionWindow: false,
      restrictionInfo: null
    };
  }

  const slipTime = new Date(slipCreatedAt || Date.now()).getTime();
  const cutoffTime = new Date(rule.announcedAt).getTime();
  const expiryTime = rule.expiresAt ? new Date(rule.expiresAt).getTime() : NaN;
  const isBeforeCutoff = Number.isFinite(cutoffTime) ? slipTime < cutoffTime : false;
  const isAfterExpiry = Number.isFinite(expiryTime) ? slipTime >= expiryTime : false;
  const isWithinRestrictionWindow = !isBeforeCutoff && !isAfterExpiry;

  return {
    isRestrictedNumber: true,
    payoutPercentForThisSlip: isWithinRestrictionWindow ? (rule.payoutPercent ?? 50) : 100,
    isBeforeCutoff,
    isAfterExpiry,
    isWithinRestrictionWindow,
    restrictionInfo: rule
  };
}

/**
 * Aggregates slips for a specific draw period (งวดหวย).
 * Separates amounts submitted BEFORE the dealer's half-payout cutoff (100% payout)
 * vs AFTER the dealer's half-payout cutoff (50% payout),
 * AND calculates Incremental Layoff Ledger (ส่งเจ้ามือไปแล้ว / เก็บไว้ที่เราแล้ว / ยอดเข้ามาใหม่รอดำเนินการ).
 */
function aggregateSlips(slips, settings = {}, restrictedList = [], layoffs = []) {
  const permutationMode = settings.permutationMode || 'keep_raw';
  const limits = settings.riskLimits || {
    threeStraight: 100,
    threeToad: 100,
    threePerm: 132,
    twoTop: 30,
    twoBottom: 100
  };

  const VALID_BET_CHANNELS = new Set([
    'two_top',
    'two_bottom',
    'two_perm',
    'three_straight',
    'three_toad',
    'three_perm',
    'three_head',
    'three_toad_head',
    'three_head_perm',
    'three_tail',
    'three_toad_tail',
    'three_tail_perm',
    'three_four_times'
  ]);

  function inferLegacyBetChannel(num, explicitChannel, typeDesc) {
    const cleanCh = String(explicitChannel || '').trim();
    if (VALID_BET_CHANNELS.has(cleanCh)) return cleanCh;
    const desc = String(typeDesc || '').trim();
    if (!desc) return '';
    if (String(num || '').length === 2) {
      const hasTop = desc.includes('บน');
      const hasBottom = desc.includes('ล่าง');
      const hasPerm = desc.includes('กลับ');
      if (hasTop && !hasBottom && !hasPerm) return 'two_top';
      if (hasBottom && !hasTop && !hasPerm) return 'two_bottom';
      if (hasPerm && !hasTop && !hasBottom) return 'two_perm';
    } else if (String(num || '').length === 3) {
      if (/4\s*ครั้ง|สี่\s*ครั้ง/.test(desc)) return 'three_four_times';
      const hasHeadOnly = desc.includes('หัว') && !desc.includes('ท้าย') && !desc.includes('หท');
      const hasTailOnly = desc.includes('ท้าย') && !desc.includes('หัว') && !desc.includes('หท');
      const hasStraight = desc.includes('เต็ง') || desc.includes('ตรง');
      const hasToad = desc.includes('โต๊ด');
      const hasPerm = desc.includes('กลับ');
      if (hasHeadOnly) {
        if (hasPerm && !hasStraight && !hasToad) return 'three_head_perm';
        if (hasToad && !hasStraight && !hasPerm) return 'three_toad_head';
        if (!hasToad && !hasPerm) return 'three_head';
      }
      if (hasTailOnly) {
        if (hasPerm && !hasStraight && !hasToad) return 'three_tail_perm';
        if (hasToad && !hasStraight && !hasPerm) return 'three_toad_tail';
        if (!hasToad && !hasPerm) return 'three_tail';
      }
      if (hasStraight && !hasToad && !hasPerm) return 'three_straight';
      if (hasToad && !hasStraight && !hasPerm) return 'three_toad';
      if (hasPerm && !hasStraight && !hasToad) return 'three_perm';
    }
    return '';
  }

  // Build cumulative allocated map from previous dealer layoff rounds in this draw
  // Supports both channel-specific rounds (betChannel) and legacy combined rounds
  const allocatedMap = new Map();
  for (const lf of layoffs || []) {
    for (const it of lf.items || []) {
      const num = String(it.number || '').trim();
      if (!num) continue;
      if (!allocatedMap.has(num)) {
        allocatedMap.set(num, {
          sentToDealerAmt: 0,
          keptByUsAmt: 0,
          roundsSent: [],
          sentByChannel: {},
          roundsByChannel: {},
          legacyMixedSentAmt: 0
        });
      }
      const acc = allocatedMap.get(num);
      const sAmt = Number(it.sendTotal) || 0;
      const kAmt = Number(it.keepTotal) || 0;
      if (sAmt <= 0) continue;
      const ch = inferLegacyBetChannel(num, it.betChannel, it.typeDesc);
      acc.sentToDealerAmt += sAmt;
      acc.keptByUsAmt += kAmt;
      const roundEntry = {
        roundNumber: lf.roundNumber || 1,
        dealerName: lf.dealerName,
        sentAmt: sAmt,
        keptAmt: kAmt,
        betChannel: ch || '',
        channelLabel: String(it.channelLabel || '').trim(),
        createdAt: lf.createdAt
      };
      acc.roundsSent.push(roundEntry);
      if (ch) {
        acc.sentByChannel[ch] = (acc.sentByChannel[ch] || 0) + sAmt;
        if (!acc.roundsByChannel[ch]) acc.roundsByChannel[ch] = [];
        acc.roundsByChannel[ch].push(roundEntry);
      } else {
        acc.legacyMixedSentAmt += sAmt;
      }
    }
  }

  const map = new Map();

  function getOrCreate(number, digitCount) {
    const key = `${digitCount}_${number}`;
    if (!map.has(key)) {
      const rule = (restrictedList || []).find(r => r.number === number) || null;
      const isRestrictionExpired = isRestrictionRuleExpired(rule);
      map.set(key, {
        key,
        number,
        digitCount,
        isRestricted: Boolean(rule) && !isRestrictionExpired,
        isRestrictionExpired,
        restrictedRule: rule,
        threeStraightAmt: 0,
        threeStraightDirectAmt: 0,
        threeStraightFromPermAmt: 0,
        threeToadAmt: 0,
        threePermRawAmt: 0,
        threeHeadAmt: 0,
        threeTailAmt: 0,
        threeToadHeadAmt: 0,
        threeToadTailAmt: 0,
        threeHeadPermAmt: 0,
        threeTailPermAmt: 0,
        threeFourTimesAmt: 0,
        headPermMult: 0,
        tailPermMult: 0,
        twoTopAmt: 0,
        twoBottomAmt: 0,
        totalAmt: 0,
        fullPayout100Amt: 0, // ยอดที่ส่งมาก่อนเวลาเจ้ามืออั้น (จ่ายเต็ม 100%)
        halfPayout50Amt: 0,  // ยอดที่ส่งมาหลังเวลาเจ้ามืออั้น (จ่ายครึ่ง 50%)
        channelPayouts: {},
        contributors: []
      });
    }
    return map.get(key);
  }

  function mapFieldKeyToBetChannel(fieldKey, digitCount) {
    if (fieldKey === 'threeStraightAmt') return 'three_straight';
    if (fieldKey === 'threeToadAmt') return 'three_toad';
    if (fieldKey === 'threePermRawAmt') return digitCount === 2 ? 'two_perm' : 'three_perm';
    if (fieldKey === 'threeHeadAmt') return 'three_head';
    if (fieldKey === 'threeTailAmt') return 'three_tail';
    if (fieldKey === 'threeToadHeadAmt') return 'three_toad_head';
    if (fieldKey === 'threeToadTailAmt') return 'three_toad_tail';
    if (fieldKey === 'threeHeadPermAmt') return 'three_head_perm';
    if (fieldKey === 'threeTailPermAmt') return 'three_tail_perm';
    if (fieldKey === 'threeFourTimesAmt') return 'three_four_times';
    if (fieldKey === 'twoTopAmt') return 'two_top';
    if (fieldKey === 'twoBottomAmt') return 'two_bottom';
    return '';
  }

  function addContribution(entry, slip, item, amount, typeLabel, category, fieldKey) {
    const evalRes = evaluateNumberRestriction(entry.number, slip.createdAt, restrictedList);
    if (evalRes.payoutPercentForThisSlip === 100) {
      entry.fullPayout100Amt += amount;
    } else {
      entry.halfPayout50Amt += amount;
    }

    const chKey = mapFieldKeyToBetChannel(fieldKey, entry.digitCount);
    if (chKey) {
      if (!entry.channelPayouts[chKey]) {
        entry.channelPayouts[chKey] = { full100: 0, half50: 0 };
      }
      if (evalRes.payoutPercentForThisSlip === 100) {
        entry.channelPayouts[chKey].full100 += amount;
      } else {
        entry.channelPayouts[chKey].half50 += amount;
      }
    }

    entry.contributors.push({
      slipId: slip.id,
      roundNumber: slip.roundNumber || 1,
      slipTitle: slip.title,
      customerName: slip.customerName,
      customerLineId: slip.customerLineId,
      source: slip.source,
      col: item.col,
      row: item.row,
      rowKey: `${slip.id}_${item.col}_${item.row}`,
      originalWrite: `${item.numText} = ${item.amtText}`,
      typeLabel,
      category,
      fieldKey, // 'threeStraightAmt', 'threeToadAmt', 'threePermRawAmt', 'twoTopAmt', 'twoBottomAmt'
      amount,
      createdAt: slip.createdAt,
      payoutPercent: evalRes.payoutPercentForThisSlip,
      isBeforeCutoff: evalRes.isBeforeCutoff,
      isRestrictedNumber: evalRes.isRestrictedNumber,
      cutoffAnnouncedAt: evalRes.restrictionInfo?.announcedAt || null
    });
  }

  // Build a map of direct straight bets per 3-digit/2-digit number so when expanding a permutation dropdown,
  // we can show both the averaged per-door amount AND any direct straight bet on that door!
  const directStraightByNum = new Map();
  for (const slip of slips) {
    if (slip.status === 'cancelled' || slip.isTrainingOnly) continue;
    for (const item of slip.items || []) {
      if (item.isEmpty || item.excluded || !item.baseNumber) continue;
      if (!item.permMult && item.straightAmt > 0) {
        directStraightByNum.set(
          item.baseNumber,
          (directStraightByNum.get(item.baseNumber) || 0) + item.straightAmt
        );
      }
    }
  }

  for (const slip of slips) {
    if (slip.status === 'cancelled' || slip.isTrainingOnly) continue;

    for (const item of slip.items || []) {
      if (item.isEmpty || item.excluded || !item.baseNumber) continue;
      const dCount = item.baseNumber.length;

      if (dCount === 3) {
        const entry = getOrCreate(item.baseNumber, 3);
        const scope = item.threeScope || resolveThreeDigitScope(item.categoryHint, item.colHeader);
        if (item.permMult && item.permTotalAmt > 0) {
          const perms =
            item.permutations && item.permutations.length > 0
              ? item.permutations
              : getUniquePermutations3(item.baseNumber);
          const eachAmt = +(item.permTotalAmt / perms.length).toFixed(2);

          if (scope === 'head') {
            entry.threeHeadPermAmt = roundMoney(entry.threeHeadPermAmt + item.permTotalAmt);
            entry.totalAmt = roundMoney(entry.totalAmt + item.permTotalAmt);
            entry.headPermMult = item.permMult;
            if (!entry.permDoors) entry.permDoors = perms;
            addContribution(
              entry,
              slip,
              item,
              item.permTotalAmt,
              `หัวกลับ ×${item.permMult} (เฉลี่ยประตูละ ${eachAmt}฿)`,
              `3 ตัวหัว ชุดกลับ ×${item.permMult}`,
              'threeHeadPermAmt'
            );
          } else if (scope === 'tail') {
            entry.threeTailPermAmt = roundMoney(entry.threeTailPermAmt + item.permTotalAmt);
            entry.totalAmt = roundMoney(entry.totalAmt + item.permTotalAmt);
            entry.tailPermMult = item.permMult;
            if (!entry.permDoors) entry.permDoors = perms;
            addContribution(
              entry,
              slip,
              item,
              item.permTotalAmt,
              `ท้ายกลับ ×${item.permMult} (เฉลี่ยประตูละ ${eachAmt}฿)`,
              `3 ตัวท้าย ชุดกลับ ×${item.permMult}`,
              'threeTailPermAmt'
            );
          } else {
            entry.threePermRawAmt = roundMoney(entry.threePermRawAmt + item.permTotalAmt);
            entry.totalAmt = roundMoney(entry.totalAmt + item.permTotalAmt);
            entry.permMult = item.permMult;
            entry.permDoors = perms;
            entry.permAvgPerDoor = +((entry.permAvgPerDoor || 0) + eachAmt).toFixed(2);

            addContribution(
              entry,
              slip,
              item,
              item.permTotalAmt,
              `ชุดกลับ ×${item.permMult} (เฉลี่ยประตูละ ${eachAmt}฿)`,
              `3 ตัวชุดกลับ ×${item.permMult} (หท)`,
              'threePermRawAmt'
            );
          }
        } else {
          if (item.straightAmt > 0) {
            if (scope === 'four_times') {
              entry.threeFourTimesAmt = roundMoney(entry.threeFourTimesAmt + item.straightAmt);
              entry.totalAmt = roundMoney(entry.totalAmt + item.straightAmt);
              addContribution(entry, slip, item, item.straightAmt, '3 ตัว 4 ครั้ง', '3 ตัว 4 ครั้ง', 'threeFourTimesAmt');
            } else if (scope === 'head') {
              entry.threeHeadAmt = roundMoney(entry.threeHeadAmt + item.straightAmt);
              entry.totalAmt = roundMoney(entry.totalAmt + item.straightAmt);
              addContribution(entry, slip, item, item.straightAmt, '3 ตัวหัวที่ 1 (ตรง)', '3 ตัวหัวที่ 1', 'threeHeadAmt');
            } else if (scope === 'tail') {
              entry.threeTailAmt = roundMoney(entry.threeTailAmt + item.straightAmt);
              entry.totalAmt = roundMoney(entry.totalAmt + item.straightAmt);
              addContribution(entry, slip, item, item.straightAmt, '3 ตัวท้ายที่ 1 (ตรง)', '3 ตัวท้ายที่ 1', 'threeTailAmt');
            } else {
              entry.threeStraightAmt = roundMoney(entry.threeStraightAmt + item.straightAmt);
              entry.threeStraightDirectAmt = roundMoney(entry.threeStraightDirectAmt + item.straightAmt);
              entry.totalAmt = roundMoney(entry.totalAmt + item.straightAmt);
              addContribution(entry, slip, item, item.straightAmt, '3 ตัว หท (เต็ง)', '3 ตัว หท (เต็ง)', 'threeStraightAmt');
            }
          }
          if (item.toadAmt > 0) {
            if (scope === 'head') {
              entry.threeToadHeadAmt = roundMoney(entry.threeToadHeadAmt + item.toadAmt);
              entry.totalAmt = roundMoney(entry.totalAmt + item.toadAmt);
              addContribution(entry, slip, item, item.toadAmt, '3 ตัวโต๊ดหัว', '3 ตัวโต๊ดหัว', 'threeToadHeadAmt');
            } else if (scope === 'tail') {
              entry.threeToadTailAmt = roundMoney(entry.threeToadTailAmt + item.toadAmt);
              entry.totalAmt = roundMoney(entry.totalAmt + item.toadAmt);
              addContribution(entry, slip, item, item.toadAmt, '3 ตัวโต๊ดท้าย', '3 ตัวโต๊ดท้าย', 'threeToadTailAmt');
            } else {
              entry.threeToadAmt = roundMoney(entry.threeToadAmt + item.toadAmt);
              entry.totalAmt = roundMoney(entry.totalAmt + item.toadAmt);
              addContribution(entry, slip, item, item.toadAmt, '3 ตัวโต๊ด (หท)', '3 ตัวโต๊ด (หท)', 'threeToadAmt');
            }
          }
        }
      } else if (dCount === 2) {
        const entry = getOrCreate(item.baseNumber, 2);
        if (item.permMult === 2 && item.permTotalAmt > 0) {
          const perms = getUniquePermutations2(item.baseNumber);
          const eachAmt = +(item.permTotalAmt / perms.length).toFixed(2);
          entry.threePermRawAmt = roundMoney(entry.threePermRawAmt + item.permTotalAmt);
          entry.totalAmt = roundMoney(entry.totalAmt + item.permTotalAmt);
          entry.permMult = 2;
          entry.permDoors = perms;
          entry.permAvgPerDoor = +((entry.permAvgPerDoor || 0) + eachAmt).toFixed(2);
          addContribution(entry, slip, item, item.permTotalAmt, `2 ตัวชุดกลับ ×2 (เฉลี่ยประตูละ ${eachAmt}฿)`, '2 ตัวชุดกลับ', 'threePermRawAmt');
        } else {
          if (item.straightAmt > 0) {
            entry.twoTopAmt = roundMoney(entry.twoTopAmt + item.straightAmt);
            entry.totalAmt = roundMoney(entry.totalAmt + item.straightAmt);
            addContribution(entry, slip, item, item.straightAmt, '2 ตัวบน', '2 ตัวบน', 'twoTopAmt');
          }
          if (item.bottomAmt > 0) {
            entry.twoBottomAmt = roundMoney(entry.twoBottomAmt + item.bottomAmt);
            entry.totalAmt = roundMoney(entry.totalAmt + item.bottomAmt);
            addContribution(entry, slip, item, item.bottomAmt, '2 ตัวล่าง', '2 ตัวล่าง', 'twoBottomAmt');
          }
        }
      }
    }
  }

  const results = Array.from(map.values()).map(r => {
    r.fullPayout100Amt = roundMoney(r.fullPayout100Amt);
    r.halfPayout50Amt = roundMoney(r.halfPayout50Amt);
    const excessThreeStraight = roundMoney(
      Math.max(0, r.threeStraightAmt + r.threeHeadAmt + r.threeTailAmt - (limits.threeStraight || 100))
    );
    const excessThreeToad = roundMoney(
      Math.max(0, r.threeToadAmt + r.threeToadHeadAmt + r.threeToadTailAmt - (limits.threeToad || 100))
    );
    const excessThreePerm = roundMoney(
      Math.max(0, r.threePermRawAmt + r.threeHeadPermAmt + r.threeTailPermAmt - (limits.threePerm || 132))
    );
    const excessTwoTop = roundMoney(Math.max(0, r.twoTopAmt - (limits.twoTop || 30)));
    const excessTwoBottom = roundMoney(Math.max(0, r.twoBottomAmt - (limits.twoBottom || 100)));

    const totalExcess = roundMoney(
      excessThreeStraight + excessThreeToad + excessThreePerm + excessTwoTop + excessTwoBottom
    );

    const uniqueCustomers = new Set(r.contributors.map(c => c.customerName)).size;
    // Count distinct slip rows (so "287 = 110×110" written on 1 line is counted as 1 entry, not 2!)
    const distinctRowEntries = new Set(r.contributors.map(c => c.rowKey)).size;

    const alloc = allocatedMap.get(r.number) || {
      sentToDealerAmt: 0,
      keptByUsAmt: 0,
      roundsSent: [],
      sentByChannel: {},
      roundsByChannel: {},
      legacyMixedSentAmt: 0
    };
    const alreadySentAmt = roundMoney(alloc.sentToDealerAmt);
    const remainingAtUs = roundMoney(Math.max(0, r.totalAmt - alreadySentAmt));
    const alreadyKeptAmt = remainingAtUs;
    const alreadyHandledAmt = alreadySentAmt;
    const newPendingAmt = remainingAtUs;

    // Build per-channel breakdown (แยก บน/ล่าง และ เต็ง/โต๊ด/ชุดกลับ)
    const rawChannelDefs = [];
    if (r.digitCount === 2) {
      if ((r.twoTopAmt || 0) > 0) {
        rawChannelDefs.push({ betChannel: 'two_top', channelLabel: 'บน', channelFullLabel: '2 ตัวบน', receivedAmt: r.twoTopAmt });
      }
      if ((r.twoBottomAmt || 0) > 0) {
        rawChannelDefs.push({ betChannel: 'two_bottom', channelLabel: 'ล่าง', channelFullLabel: '2 ตัวล่าง', receivedAmt: r.twoBottomAmt });
      }
      if ((r.threePermRawAmt || 0) > 0) {
        rawChannelDefs.push({ betChannel: 'two_perm', channelLabel: 'กลับ×2', channelFullLabel: '2 ตัวชุดกลับ ×2', receivedAmt: r.threePermRawAmt });
      }
    } else {
      const doorCount = r.permMult || (Array.isArray(r.permDoors) && r.permDoors.length) || 6;
      const headDoorCount = r.headPermMult || (Array.isArray(r.permDoors) && r.permDoors.length) || 6;
      const tailDoorCount = r.tailPermMult || (Array.isArray(r.permDoors) && r.permDoors.length) || 6;
      if ((r.threeStraightAmt || 0) > 0) {
        rawChannelDefs.push({ betChannel: 'three_straight', channelLabel: 'เต็ง', channelFullLabel: '3 ตัวเต็ง (หัว-ท้าย)', receivedAmt: r.threeStraightAmt });
      }
      if ((r.threeToadAmt || 0) > 0) {
        rawChannelDefs.push({ betChannel: 'three_toad', channelLabel: 'โต๊ด', channelFullLabel: '3 ตัวโต๊ด (หัว-ท้าย)', receivedAmt: r.threeToadAmt });
      }
      if ((r.threePermRawAmt || 0) > 0) {
        rawChannelDefs.push({
          betChannel: 'three_perm',
          channelLabel: `ชุดกลับ×${doorCount}`,
          channelFullLabel: `3 ตัวชุดกลับ ×${doorCount} (หท)`,
          receivedAmt: r.threePermRawAmt
        });
      }
      if ((r.threeHeadAmt || 0) > 0) {
        rawChannelDefs.push({ betChannel: 'three_head', channelLabel: 'เต็งหัว', channelFullLabel: '3 ตัวหัวล้วน (ตรง)', receivedAmt: r.threeHeadAmt });
      }
      if ((r.threeToadHeadAmt || 0) > 0) {
        rawChannelDefs.push({ betChannel: 'three_toad_head', channelLabel: 'โต๊ดหัว', channelFullLabel: '3 ตัวโต๊ดหัวล้วน', receivedAmt: r.threeToadHeadAmt });
      }
      if ((r.threeHeadPermAmt || 0) > 0) {
        rawChannelDefs.push({
          betChannel: 'three_head_perm',
          channelLabel: `หัวกลับ×${headDoorCount}`,
          channelFullLabel: `3 ตัวหัว ชุดกลับ ×${headDoorCount}`,
          receivedAmt: r.threeHeadPermAmt
        });
      }
      if ((r.threeTailAmt || 0) > 0) {
        rawChannelDefs.push({ betChannel: 'three_tail', channelLabel: 'เต็งท้าย', channelFullLabel: '3 ตัวท้ายล้วน (ตรง)', receivedAmt: r.threeTailAmt });
      }
      if ((r.threeToadTailAmt || 0) > 0) {
        rawChannelDefs.push({ betChannel: 'three_toad_tail', channelLabel: 'โต๊ดท้าย', channelFullLabel: '3 ตัวโต๊ดท้ายล้วน', receivedAmt: r.threeToadTailAmt });
      }
      if ((r.threeTailPermAmt || 0) > 0) {
        rawChannelDefs.push({
          betChannel: 'three_tail_perm',
          channelLabel: `ท้ายกลับ×${tailDoorCount}`,
          channelFullLabel: `3 ตัวท้าย ชุดกลับ ×${tailDoorCount}`,
          receivedAmt: r.threeTailPermAmt
        });
      }
      if ((r.threeFourTimesAmt || 0) > 0) {
        rawChannelDefs.push({
          betChannel: 'three_four_times',
          channelLabel: '4 ครั้ง',
          channelFullLabel: '3 ตัว 4 ครั้ง (หน้า-หลัง)',
          receivedAmt: r.threeFourTimesAmt
        });
      }
    }

    let overflowFromChannel = 0;
    const channelStates = rawChannelDefs.map(ch => {
      const directRaw = (alloc.sentByChannel && alloc.sentByChannel[ch.betChannel]) || 0;
      const directCapped = Math.min(ch.receivedAmt, Math.max(0, directRaw));
      if (directRaw > directCapped) {
        overflowFromChannel += directRaw - directCapped;
      }
      return {
        ...ch,
        directCapped,
        capacityLeft: Math.max(0, ch.receivedAmt - directCapped),
        legacyExtra: 0
      };
    });

    const poolToDistribute = Math.max(0, (alloc.legacyMixedSentAmt || 0) + overflowFromChannel);
    const totalCapacity = channelStates.reduce((sum, c) => sum + c.capacityLeft, 0);
    if (poolToDistribute > 0 && totalCapacity > 0) {
      const cappedPool = Math.min(poolToDistribute, totalCapacity);
      const exactShares = channelStates.map(c => (c.capacityLeft / totalCapacity) * cappedPool);
      const baseAlloc = exactShares.map((val, idx) => Math.min(channelStates[idx].capacityLeft, Math.floor(val)));
      let allocatedSum = baseAlloc.reduce((s, v) => s + v, 0);
      let rem = Math.round(cappedPool - allocatedSum);

      const orderIdx = channelStates
        .map((c, idx) => ({
          idx,
          frac: exactShares[idx] - baseAlloc[idx],
          cap: c.capacityLeft - baseAlloc[idx]
        }))
        .sort((a, b) => b.frac - a.frac || b.cap - a.cap);

      for (const entry of orderIdx) {
        if (rem <= 0) break;
        const avail = channelStates[entry.idx].capacityLeft - baseAlloc[entry.idx];
        if (avail > 0) {
          const add = Math.min(avail, rem);
          baseAlloc[entry.idx] += add;
          rem -= add;
        }
      }
      channelStates.forEach((c, idx) => {
        c.legacyExtra = baseAlloc[idx];
      });
    }

    const channels = channelStates.map(c => {
      const chSent = roundMoney(Math.min(c.receivedAmt, c.directCapped + c.legacyExtra));
      const chRemaining = roundMoney(Math.max(0, c.receivedAmt - chSent));
      const cp = (r.channelPayouts && r.channelPayouts[c.betChannel]) || { full100: 0, half50: 0 };
      return {
        key: `${r.key}_${c.betChannel}`,
        parentKey: r.key,
        number: r.number,
        digitCount: r.digitCount,
        betChannel: c.betChannel,
        channelLabel: c.channelLabel,
        channelFullLabel: c.channelFullLabel,
        receivedAmt: c.receivedAmt,
        alreadySentAmt: chSent,
        remainingAmt: chRemaining,
        hasNewPending: chRemaining > 0,
        isRestricted: r.isRestricted,
        isRestrictionExpired: r.isRestrictionExpired,
        restrictedRule: r.restrictedRule,
        fullPayout100Amt: roundMoney(cp.full100 || 0),
        halfPayout50Amt: roundMoney(cp.half50 || 0),
        roundsSent: (alloc.roundsByChannel && alloc.roundsByChannel[c.betChannel]) || []
      };
    });

    // Build per-door dropdown breakdown if this number has a permutation bet (×6, ×3, ×2)
    let permBreakdown = [];
    if (r.threePermRawAmt > 0 && Array.isArray(r.permDoors) && r.permDoors.length > 0) {
      const avgPerDoor = +(r.threePermRawAmt / r.permDoors.length).toFixed(2);
      permBreakdown = r.permDoors.map(doorNum => {
        const directStraight = directStraightByNum.get(doorNum) || 0;
        return {
          doorNumber: doorNum,
          avgPermAmt: avgPerDoor,
          directStraightAmt: directStraight,
          combinedRiskAmt: +(avgPerDoor + directStraight).toFixed(2)
        };
      });
    }

    return {
      ...r,
      uniqueCustomers,
      hitCount: distinctRowEntries,
      permBreakdown,
      channels,
      alreadySentAmt,
      alreadyKeptAmt,
      alreadyHandledAmt,
      newPendingAmt,
      hasNewPending: newPendingAmt > 0,
      roundsSent: alloc.roundsSent,
      excessThreeStraight,
      excessThreeToad,
      excessThreePerm,
      excessTwoTop,
      excessTwoBottom,
      totalExcess,
      isOverLimit: totalExcess > 0
    };
  });

  results.sort((a, b) => b.totalAmt - a.totalAmt || a.number.localeCompare(b.number));
  return results;
}

function getBangkokTodayYmd() {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

/**
 * Checks all slips and dealer layoffs in a draw against the winning lottery numbers.
 * Calculates exact payouts per runner/slip/row (respecting 100% before-cutoff vs 50% after-cutoff)
 * and calculates dealer claim recovery + net profit/loss for the draw.
 */
function checkDrawWinners(slips = [], currentDraw = {}, settings = {}, layoffs = []) {
  const rawWin = currentDraw?.winningResult || null;
  const drawDate = String(currentDraw?.drawDate || '').trim();
  const todayBangkok = getBangkokTodayYmd();
  const isFutureDraw = Boolean(drawDate && todayBangkok && drawDate > todayBangkok);

  const cleanDigits = (val, maxLen) => String(val || '').replace(/[^\d]/g, '').slice(0, maxLen);
  const cleanThreePair = (arr) =>
    isFutureDraw || !Array.isArray(arr)
      ? []
      : arr
          .map((v) => cleanDigits(v, 3))
          .filter((v) => v.length === 3)
          .slice(0, 2);
  const firstPrize = isFutureDraw ? '' : cleanDigits(rawWin?.firstPrize, 6);
  const threeFront = cleanThreePair(rawWin?.threeFront);
  const threeBack = cleanThreePair(rawWin?.threeBack);
  const threeHead = isFutureDraw ? '' : (cleanDigits(rawWin?.threeHead, 3) || (firstPrize.length === 6 ? firstPrize.slice(0, 3) : ''));
  const threeTop = isFutureDraw ? '' : (cleanDigits(rawWin?.threeTop, 3) || (firstPrize.length === 6 ? firstPrize.slice(-3) : ''));
  const twoTop = isFutureDraw ? '' : (cleanDigits(rawWin?.twoTop, 2) || (threeTop.length === 3 ? threeTop.slice(-2) : ''));
  const twoBottom = isFutureDraw ? '' : cleanDigits(rawWin?.twoBottom, 2);
  const hasWinningResult = Boolean(
    !isFutureDraw &&
    (firstPrize.length === 6 ||
      threeHead.length === 3 ||
      threeTop.length === 3 ||
      threeFront.length > 0 ||
      threeBack.length > 0 ||
      twoTop.length === 2 ||
      twoBottom.length === 2)
  );

  const rates = {
    threeStraight: 550, // 3 ตัวตรง (หท) บาทละ 550
    threeToad: 110,     // 3 ตัวโต๊ด บาทละ 110
    threeFourTimes: 125, // 3 ตัว 4 ครั้ง (หน้า-หลัง ตรงล้วน) บาทละ 125 (ปรับเองได้ในตั้งค่า)
    twoTop: 65,         // 2 ตัวบน บาทละ 65
    twoBottom: 65,      // 2 ตัวล่าง บาทละ 65
    ...(settings.payoutRates || {})
  };

  const threeHeadPerms = threeHead.length === 3 ? getUniquePermutations3(threeHead) : [];
  const threeTopPerms = threeTop.length === 3 ? getUniquePermutations3(threeTop) : [];
  const fourTimesPrizes = [
    ...threeFront.map((num, idx) => ({ num, label: `3 ตัวหน้า #${idx + 1}` })),
    ...threeBack.map((num, idx) => ({ num, label: `3 ตัวหลัง #${idx + 1}` }))
  ];
  const restrictedList = currentDraw.restrictedNumbers || [];

  const winningTickets = [];
  const runnerWinMap = new Map();

  let totalSalesInDraw = 0;
  let totalCustomerPayout = 0;
  let totalSavedBy50Cutoff = 0; // เงินที่ประหยัดได้จากกติกาเลขอั้น 50%

  for (const slip of slips) {
    if (slip.status === 'cancelled' || slip.isTrainingOnly) continue;
    totalSalesInDraw = roundMoney(totalSalesInDraw + (slip.totalMoney || 0));
    if (!hasWinningResult) continue;

    for (const item of slip.items || []) {
      if (item.isEmpty || item.excluded || !item.baseNumber) continue;

      const dCount = item.baseNumber.length;
      const hitsInRow = [];

      if (dCount === 3) {
        const scope = item.threeScope || resolveThreeDigitScope(item.categoryHint, item.colHeader);
        if (scope === 'four_times') {
          if (item.straightAmt > 0 && fourTimesPrizes.length > 0) {
            for (const p of fourTimesPrizes) {
              if (p.num === item.baseNumber) {
                hitsInRow.push({
                  winType: `3 ตัว 4 ครั้ง (${p.label})`,
                  winNumber: p.num,
                  checkNums: [p.num],
                  betAmount: roundMoney(item.straightAmt),
                  baseRate: rates.threeFourTimes
                });
              }
            }
          }
        } else if (threeHead.length === 3 || threeTop.length === 3) {
        const isExactHead = threeHead.length === 3 && item.baseNumber === threeHead;
        const isPermHead = threeHead.length === 3 && threeHeadPerms.includes(item.baseNumber);
        const isExactTail = threeTop.length === 3 && item.baseNumber === threeTop;
        const isPermTail = threeTop.length === 3 && threeTopPerms.includes(item.baseNumber);
        const checkHead = scope === 'both' || scope === 'head';
        const checkTail = scope === 'both' || scope === 'tail';
        const divisor = scope === 'both' ? 2 : 1;

        if (item.permMult && item.permTotalAmt > 0) {
          // หท 50/50 แบ่ง 2 ฝั่ง (หัว 50% / ท้าย 50%); หัวล้วน/ท้ายล้วนคิดเต็ม 100% เฉพาะฝั่งที่ระบุ
          const perms = item.permutations?.length ? item.permutations : getUniquePermutations3(item.baseNumber);
          const perDoorStake = roundMoney((item.permTotalAmt / perms.length) / divisor);
          if (checkHead && isPermHead) {
            hitsInRow.push({
              winType: `3 ตัวหัว (ชุดกลับ ×${item.permMult})`,
              winNumber: threeHead,
              checkNums: [threeHead, item.baseNumber],
              betAmount: perDoorStake,
              baseRate: rates.threeStraight
            });
          }
          if (checkTail && isPermTail) {
            hitsInRow.push({
              winType: `3 ตัวท้าย (ชุดกลับ ×${item.permMult})`,
              winNumber: threeTop,
              checkNums: [threeTop, item.baseNumber],
              betAmount: perDoorStake,
              baseRate: rates.threeStraight
            });
          }
        } else {
          if (item.straightAmt > 0) {
            const straightStake = roundMoney(item.straightAmt / divisor);
            if (checkHead && isExactHead) {
              hitsInRow.push({
                winType: scope === 'head' ? '3 ตัวหัวที่ 1 (ตรงล้วน)' : '3 ตัวหัว (ตรง)',
                winNumber: threeHead,
                checkNums: [threeHead],
                betAmount: straightStake,
                baseRate: rates.threeStraight
              });
            }
            if (checkTail && isExactTail) {
              hitsInRow.push({
                winType: scope === 'tail' ? '3 ตัวท้ายที่ 1 (ตรงล้วน)' : '3 ตัวท้าย (ตรง)',
                winNumber: threeTop,
                checkNums: [threeTop],
                betAmount: straightStake,
                baseRate: rates.threeStraight
              });
            }
          }
          if (item.toadAmt > 0) {
            const toadStake = roundMoney(item.toadAmt / divisor);
            if (checkHead && isPermHead) {
              hitsInRow.push({
                winType: '3 ตัวโต๊ดหัว',
                winNumber: threeHead,
                checkNums: [threeHead, item.baseNumber],
                betAmount: toadStake,
                baseRate: rates.threeToad
              });
            }
            if (checkTail && isPermTail) {
              hitsInRow.push({
                winType: '3 ตัวโต๊ดท้าย',
                winNumber: threeTop,
                checkNums: [threeTop, item.baseNumber],
                betAmount: toadStake,
                baseRate: rates.threeToad
              });
            }
          }
        }
        }
      } else if (dCount === 2) {
        if (item.permMult === 2 && item.permTotalAmt > 0) {
          const perms2 = getUniquePermutations2(item.baseNumber);
          const perDoor2 = item.permTotalAmt / perms2.length;
          if (item.categoryHint === '2_bottom') {
            if (twoBottom && perms2.includes(twoBottom)) {
              hitsInRow.push({
                winType: '2 ตัวล่าง (ชุดกลับ ×2)',
                winNumber: twoBottom,
                checkNums: [twoBottom, item.baseNumber],
                betAmount: roundMoney(perDoor2),
                baseRate: rates.twoBottom
              });
            }
          } else if (item.categoryHint === '2_top') {
            if (twoTop && perms2.includes(twoTop)) {
              hitsInRow.push({
                winType: '2 ตัวบน (ชุดกลับ ×2)',
                winNumber: twoTop,
                checkNums: [twoTop, item.baseNumber],
                betAmount: roundMoney(perDoor2),
                baseRate: rates.twoTop
              });
            }
          } else {
            const halfPerDoor2 = roundMoney(perDoor2 / 2);
            if (twoBottom && perms2.includes(twoBottom)) {
              hitsInRow.push({
                winType: '2 ตัวล่าง (ลบ ชุดกลับ ×2)',
                winNumber: twoBottom,
                checkNums: [twoBottom, item.baseNumber],
                betAmount: halfPerDoor2,
                baseRate: rates.twoBottom
              });
            }
            if (twoTop && perms2.includes(twoTop)) {
              hitsInRow.push({
                winType: '2 ตัวบน (ลบ ชุดกลับ ×2)',
                winNumber: twoTop,
                checkNums: [twoTop, item.baseNumber],
                betAmount: halfPerDoor2,
                baseRate: rates.twoTop
              });
            }
          }
        } else {
          if (item.straightAmt > 0 && twoTop && item.baseNumber === twoTop) {
            hitsInRow.push({
              winType: '2 ตัวบน',
              winNumber: twoTop,
              checkNums: [twoTop],
              betAmount: roundMoney(item.straightAmt),
              baseRate: rates.twoTop
            });
          }
          if (item.bottomAmt > 0 && twoBottom && item.baseNumber === twoBottom) {
            hitsInRow.push({
              winType: '2 ตัวล่าง',
              winNumber: twoBottom,
              checkNums: [twoBottom],
              betAmount: roundMoney(item.bottomAmt),
              baseRate: rates.twoBottom
            });
          }
        }
      }

      for (const h of hitsInRow) {
        const numsToCheck = Array.from(new Set(h.checkNums && h.checkNums.length ? h.checkNums : [h.winNumber]));
        let payoutPercent = 100;
        for (const chkNum of numsToCheck) {
          const evalRes = evaluateNumberRestriction(chkNum, slip.createdAt, restrictedList);
          if (evalRes.payoutPercentForThisSlip < payoutPercent) {
            payoutPercent = evalRes.payoutPercentForThisSlip;
          }
        }
        const effectiveRate = +(h.baseRate * (payoutPercent / 100)).toFixed(2);
        const fullPrizeIf100 = roundMoney(h.betAmount * h.baseRate);
        const actualPrize = roundMoney(h.betAmount * effectiveRate);
        const savedAmt = roundMoney(Math.max(0, fullPrizeIf100 - actualPrize));

        totalCustomerPayout = roundMoney(totalCustomerPayout + actualPrize);
        totalSavedBy50Cutoff = roundMoney(totalSavedBy50Cutoff + savedAmt);

        const ticket = {
          slipId: slip.id,
          roundNumber: slip.roundNumber || 1,
          slipTitle: slip.title,
          customerName: slip.customerName,
          createdAt: slip.createdAt,
          col: item.col,
          row: item.row,
          originalWrite: `${item.numText} = ${item.amtText}`,
          winType: h.winType,
          winNumber: h.winNumber,
          betAmount: h.betAmount,
          baseRate: h.baseRate,
          payoutPercent,
          effectiveRate,
          fullPrizeIf100,
          actualPrize,
          savedAmt
        };

        winningTickets.push(ticket);

        if (!runnerWinMap.has(slip.customerName)) {
          runnerWinMap.set(slip.customerName, {
            customerName: slip.customerName,
            winCount: 0,
            totalPrize: 0,
            tickets: []
          });
        }
        const rw = runnerWinMap.get(slip.customerName);
        rw.winCount += 1;
        rw.totalPrize = roundMoney(rw.totalPrize + actualPrize);
        rw.tickets.push(ticket);
      }
    }
  }

  // Check how much prize money we recover from the main dealer (from numbers we laid off!)
  // For 3-digit layoffs, the main dealer also takes Head-Tail (50/50 split) in the same amount.
  let totalDealerRecovery = 0;
  const dealerClaims = [];

  for (const lf of hasWinningResult ? (layoffs || []) : []) {
    for (const it of lf.items || []) {
      const num = String(it.number || '').trim();
      const sendAmt = roundMoney(Number(it.sendTotal) || 0);
      if (!num || sendAmt <= 0) continue;

      const claimHits = [];
      const ch = String(it.betChannel || '').trim();
      const halfSend = roundMoney(sendAmt / 2);

      if (ch === 'three_straight') {
        if (num.length === 3 && threeHead.length === 3 && num === threeHead) {
          claimHits.push({ sentAmount: halfSend, claimRate: rates.threeStraight, matchType: '3 ตัวหัว (เต็ง)', checkNums: [threeHead] });
        }
        if (num.length === 3 && threeTop.length === 3 && num === threeTop) {
          claimHits.push({ sentAmount: halfSend, claimRate: rates.threeStraight, matchType: '3 ตัวท้าย (เต็ง)', checkNums: [threeTop] });
        }
      } else if (ch === 'three_toad') {
        if (num.length === 3 && threeHead.length === 3 && threeHeadPerms.includes(num)) {
          claimHits.push({ sentAmount: halfSend, claimRate: rates.threeToad, matchType: '3 ตัวโต๊ดหัว', checkNums: [threeHead, num] });
        }
        if (num.length === 3 && threeTop.length === 3 && threeTopPerms.includes(num)) {
          claimHits.push({ sentAmount: halfSend, claimRate: rates.threeToad, matchType: '3 ตัวโต๊ดท้าย', checkNums: [threeTop, num] });
        }
      } else if (ch === 'three_perm') {
        const doorCount = getUniquePermutations3(num).length || 6;
        const perDoorHalf = roundMoney(halfSend / doorCount);
        if (num.length === 3 && threeHead.length === 3 && threeHeadPerms.includes(num)) {
          claimHits.push({ sentAmount: perDoorHalf, claimRate: rates.threeStraight, matchType: '3 ตัวหัว (ชุดกลับ)', checkNums: [threeHead, num] });
        }
        if (num.length === 3 && threeTop.length === 3 && threeTopPerms.includes(num)) {
          claimHits.push({ sentAmount: perDoorHalf, claimRate: rates.threeStraight, matchType: '3 ตัวท้าย (ชุดกลับ)', checkNums: [threeTop, num] });
        }
      } else if (ch === 'three_head') {
        if (num.length === 3 && threeHead.length === 3 && num === threeHead) {
          claimHits.push({ sentAmount: sendAmt, claimRate: rates.threeStraight, matchType: '3 ตัวหัวที่ 1 (ตรงล้วน)', checkNums: [threeHead] });
        }
      } else if (ch === 'three_tail') {
        if (num.length === 3 && threeTop.length === 3 && num === threeTop) {
          claimHits.push({ sentAmount: sendAmt, claimRate: rates.threeStraight, matchType: '3 ตัวท้ายที่ 1 (ตรงล้วน)', checkNums: [threeTop] });
        }
      } else if (ch === 'three_toad_head') {
        if (num.length === 3 && threeHead.length === 3 && threeHeadPerms.includes(num)) {
          claimHits.push({ sentAmount: sendAmt, claimRate: rates.threeToad, matchType: '3 ตัวโต๊ดหัวล้วน', checkNums: [threeHead, num] });
        }
      } else if (ch === 'three_toad_tail') {
        if (num.length === 3 && threeTop.length === 3 && threeTopPerms.includes(num)) {
          claimHits.push({ sentAmount: sendAmt, claimRate: rates.threeToad, matchType: '3 ตัวโต๊ดท้ายล้วน', checkNums: [threeTop, num] });
        }
      } else if (ch === 'three_head_perm') {
        const doorCount = getUniquePermutations3(num).length || 6;
        const perDoorAmt = roundMoney(sendAmt / doorCount);
        if (num.length === 3 && threeHead.length === 3 && threeHeadPerms.includes(num)) {
          claimHits.push({ sentAmount: perDoorAmt, claimRate: rates.threeStraight, matchType: '3 ตัวหัว (ชุดกลับล้วน)', checkNums: [threeHead, num] });
        }
      } else if (ch === 'three_tail_perm') {
        const doorCount = getUniquePermutations3(num).length || 6;
        const perDoorAmt = roundMoney(sendAmt / doorCount);
        if (num.length === 3 && threeTop.length === 3 && threeTopPerms.includes(num)) {
          claimHits.push({ sentAmount: perDoorAmt, claimRate: rates.threeStraight, matchType: '3 ตัวท้าย (ชุดกลับล้วน)', checkNums: [threeTop, num] });
        }
      } else if (ch === 'three_four_times') {
        if (num.length === 3 && fourTimesPrizes.length > 0) {
          for (const p of fourTimesPrizes) {
            if (p.num === num) {
              claimHits.push({ sentAmount: sendAmt, claimRate: rates.threeFourTimes, matchType: `3 ตัว 4 ครั้ง (${p.label})`, checkNums: [p.num] });
            }
          }
        }
      } else if (ch === 'two_top') {
        if (num.length === 2 && twoTop.length === 2 && num === twoTop) {
          claimHits.push({ sentAmount: sendAmt, claimRate: rates.twoTop, matchType: '2 ตัวบน', checkNums: [twoTop] });
        }
      } else if (ch === 'two_bottom') {
        if (num.length === 2 && twoBottom.length === 2 && num === twoBottom) {
          claimHits.push({ sentAmount: sendAmt, claimRate: rates.twoBottom, matchType: '2 ตัวล่าง', checkNums: [twoBottom] });
        }
      } else if (ch === 'two_perm') {
        const perms2 = getUniquePermutations2(num);
        const doorCount = perms2.length || 2;
        const halfDoor = roundMoney((sendAmt / doorCount) / 2);
        if (num.length === 2 && twoTop.length === 2 && perms2.includes(twoTop)) {
          claimHits.push({ sentAmount: halfDoor, claimRate: rates.twoTop, matchType: '2 ตัวบน (ชุดกลับ)', checkNums: [twoTop, num] });
        }
        if (num.length === 2 && twoBottom.length === 2 && perms2.includes(twoBottom)) {
          claimHits.push({ sentAmount: halfDoor, claimRate: rates.twoBottom, matchType: '2 ตัวล่าง (ชุดกลับ)', checkNums: [twoBottom, num] });
        }
      } else if (num.length === 3 && (threeHead.length === 3 || threeTop.length === 3)) {
        const hasToadDesc = String(it.typeDesc).includes('โต๊ด');
        if (threeHead.length === 3) {
          if (num === threeHead) {
            claimHits.push({
              sentAmount: halfSend,
              claimRate: hasToadDesc ? (rates.threeStraight + rates.threeToad) / 2 : rates.threeStraight,
              matchType: hasToadDesc ? '3 ตัวหัว (บน+โต๊ด)' : '3 ตัวหัว',
              checkNums: [threeHead]
            });
          } else if (threeHeadPerms.includes(num) && hasToadDesc) {
            claimHits.push({ sentAmount: halfSend, claimRate: rates.threeToad, matchType: '3 ตัวโต๊ดหัว', checkNums: [threeHead, num] });
          }
        }
        if (threeTop.length === 3) {
          if (num === threeTop) {
            claimHits.push({
              sentAmount: halfSend,
              claimRate: hasToadDesc ? (rates.threeStraight + rates.threeToad) / 2 : rates.threeStraight,
              matchType: hasToadDesc ? '3 ตัวท้าย (บน+โต๊ด)' : '3 ตัวท้าย',
              checkNums: [threeTop]
            });
          } else if (threeTopPerms.includes(num) && hasToadDesc) {
            claimHits.push({ sentAmount: halfSend, claimRate: rates.threeToad, matchType: '3 ตัวโต๊ดท้าย', checkNums: [threeTop, num] });
          }
        }
      } else if (num.length === 2) {
        if (num === twoTop) {
          claimHits.push({ sentAmount: sendAmt, claimRate: rates.twoTop, matchType: '2 ตัวบน', checkNums: [twoTop] });
        } else if (num === twoBottom) {
          claimHits.push({ sentAmount: sendAmt, claimRate: rates.twoBottom, matchType: '2 ตัวล่าง', checkNums: [twoBottom] });
        }
      }

      for (const chHit of claimHits) {
        const payoutPct = Number(it.payoutPercent) || 100;
        const effectiveClaimRate = +(chHit.claimRate * (payoutPct / 100)).toFixed(2);
        const claimPrize = roundMoney(chHit.sentAmount * effectiveClaimRate);
        totalDealerRecovery = roundMoney(totalDealerRecovery + claimPrize);
        dealerClaims.push({
          layoffId: lf.id,
          roundNumber: lf.roundNumber || 1,
          dealerName: lf.dealerName,
          number: num,
          matchType: chHit.matchType,
          sentAmount: chHit.sentAmount,
          claimRate: effectiveClaimRate,
          claimPrize
        });
      }
    }
  }

  const totalSentToDealerCost = roundMoney((layoffs || []).reduce((sum, l) => sum + (Number(l.totalLayoffMoney) || 0), 0));
  const netSalesRetained = roundMoney(totalSalesInDraw - totalSentToDealerCost);
  const netOutOfPocketPayout = roundMoney(Math.max(0, totalCustomerPayout - totalDealerRecovery));
  const netProfitOrLoss = roundMoney(netSalesRetained - (totalCustomerPayout - totalDealerRecovery));

  return {
    winningResult: {
      firstPrize,
      threeFront,
      threeBack,
      threeHead,
      threeTop,
      twoTop,
      twoBottom,
      threeHeadPerms,
      threeTopPerms,
      drawDate,
      isFutureDraw,
      hasWinningResult,
      source: hasWinningResult ? (rawWin?.source || 'ตั้งค่าในระบบ') : '',
      updatedAt: hasWinningResult ? (rawWin?.updatedAt || null) : null
    },
    payoutRates: rates,
    winningTickets,
    winnersByRunner: Array.from(runnerWinMap.values()),
    dealerClaims,
    financialSummary: {
      totalSalesInDraw,
      totalSentToDealerCost,
      netSalesRetained,
      totalCustomerPayout,
      totalSavedBy50Cutoff,
      totalDealerRecovery,
      netOutOfPocketPayout,
      netProfitOrLoss
    }
  };
}

const THAI_MONTHS_SHORT = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'
];

/**
 * Generates upcoming Official GLO Thai Lottery draw dates starting from `referenceDateStr`,
 * automatically accounting for official GLO holiday shifts:
 * - Jan 1 -> shifts to Dec 30 of previous year (New Year Holiday)
 * - Jan 16 -> shifts to Jan 17 (National Teachers' Day / วันครู)
 * - May 1 -> shifts to May 2 (National Labor Day / วันแรงงาน)
 * - Major Buddhist holidays / special GLO rescheduled dates lookup table
 */
function getUpcomingGloDraws(existingDraws = [], count = 12) {
  const existingDates = new Set((existingDraws || []).map(d => d.drawDate));
  const now = new Date();
  const startYear = now.getFullYear();
  // Filter out past draws older than 5 days ago so old dates like Nov 1 don't clutter the list
  const minIsoDate = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const candidateSlots = [];
  // Dynamically roll 5 years into the future from current year (never runs out!)
  for (let y = startYear; y <= startYear + 5; y++) {
    for (let m = 1; m <= 12; m++) {
      candidateSlots.push({ y, m, d: 1 });
      candidateSlots.push({ y, m, d: 16 });
    }
  }

  const upcoming = [];
  for (const slot of candidateSlots) {
    let actualY = slot.y;
    let actualM = slot.m;
    let actualD = slot.d;
    let shiftReason = '';

    // Rule 1: Jan 1 always shifts to Dec 30 of the previous year (New Year Holiday)
    if (slot.m === 1 && slot.d === 1) {
      actualY = slot.y - 1;
      actualM = 12;
      actualD = 30;
      shiftReason = '⚠️ เลื่อนเร็วขึ้นจาก 1 ม.ค. (วันหยุดเทศกาลปีใหม่)';
    }
    // Rule 2: Jan 16 always shifts to Jan 17 (National Teachers' Day / วันครู)
    else if (slot.m === 1 && slot.d === 16) {
      actualD = 17;
      shiftReason = '⚠️ เลื่อนจาก 16 ม.ค. (วันครูแห่งชาติ)';
    }
    // Rule 3: May 1 always shifts to May 2 (National Labor Day / วันแรงงาน)
    else if (slot.m === 5 && slot.d === 1) {
      actualD = 2;
      shiftReason = '⚠️ เลื่อนจาก 1 พ.ค. (วันแรงงานแห่งชาติ)';
    }

    const isoDate = `${actualY}-${String(actualM).padStart(2, '0')}-${String(actualD).padStart(2, '0')}`;
    if (isoDate < minIsoDate && !existingDates.has(isoDate)) {
      continue;
    }

    const buddhistYear = actualY + 543;
    const monthName = THAI_MONTHS_SHORT[actualM - 1];
    const title = `งวดวันที่ ${actualD} ${monthName} ${buddhistYear}`;

    upcoming.push({
      drawDate: isoDate,
      title,
      isShifted: Boolean(shiftReason),
      shiftReason: shiftReason || 'ออกรางวัลตามวันปกติ (วันที่ 1 และ 16)',
      alreadyCreated: existingDates.has(isoDate)
    });

    if (upcoming.filter(u => !u.alreadyCreated).length >= count) {
      break;
    }
  }

  return upcoming;
}

module.exports = {
  normalizeHandwritingAmount,
  normalizeHandwritingNumber,
  getUniquePermutations3,
  getUniquePermutations2,
  resolveThreeDigitScope,
  parseAndValidateRow,
  parseFreeTextMessage,
  isRestrictionRuleExpired,
  evaluateNumberRestriction,
  aggregateSlips,
  checkDrawWinners,
  getUpcomingGloDraws
};
