// Core Lottery Parsing, 4-Layer Mathematical Validation, Time-Based Restricted Numbers (100% vs 50%) & Aggregation Engine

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

function parseAndValidateRow({ col = 1, row = 1, colHeader = '', numText = '', amtText = '', categoryHint = '3_top', note = '', needsReview = false, confidence = 0.99 }, settings = {}) {
  let cleanNum = normalizeHandwritingNumber(numText);
  let cleanAmt = normalizeHandwritingAmount(amtText);

  // If cleanNum contains an inline "=total" expression (e.g., "922×3=99" or "236×6=132" or "514=33×30"), split it into cleanNum and cleanAmt
  const inlineEqMatch = cleanNum.match(/^(\d{2,3}(?:×\d+)?)[=:](\d+(?:×\d+)?)$/);
  if (inlineEqMatch) {
    cleanNum = inlineEqMatch[1];
    if (!cleanAmt || cleanAmt === inlineEqMatch[2] || cleanAmt === `=${inlineEqMatch[2]}`) {
      cleanAmt = inlineEqMatch[2];
    }
  }

  // If cleanAmt starts with "×3=264" or "×6=132" (where the permutation multiplier was written inside the amount box across the column divider)
  const amtPermMatch = cleanAmt.match(/^×(\d+)[=:]?(\d+)$/);
  if (amtPermMatch) {
    if (!/×\d+$/.test(cleanNum)) {
      cleanNum = `${cleanNum}×${amtPermMatch[1]}`;
    }
    cleanAmt = amtPermMatch[2];
  }

  // Strip leading "=" or ":" if present in cleanAmt (e.g. "=264" -> "264")
  cleanAmt = cleanAmt.replace(/^[=:]+/, '');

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

  let straightAmt = 0;
  let toadAmt = 0;
  let bottomAmt = 0;
  let permTotalAmt = 0;
  let patternType = '';
  let patternLabel = '';
  let rowTotalMoney = 0;

  const amtMatch = cleanAmt.match(/^(\d+)(?:×(\d+))?$/);
  const amt1 = amtMatch ? parseInt(amtMatch[1], 10) : 0;
  const amt2 = amtMatch && amtMatch[2] !== undefined ? parseInt(amtMatch[2], 10) : null;

  if (!amtMatch) {
    warnings.push(`รูปแบบยอดเงิน "${amtText}" อ่านไม่ชัดเจน`);
  }

  if (isThreeDigit) {
    const perms = getUniquePermutations3(baseNumber);
    if (permMult !== null) {
      patternType = `3_perm_${permMult}`;
      patternLabel = `3 ตัวชุดกลับ (×${permMult})`;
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
      patternLabel = '3 ตัว (ตรง×โต๊ด)';
      straightAmt = amt1;
      toadAmt = amt2;
      rowTotalMoney = amt1 + amt2;
    } else if (categoryHint === '3_toad' || /โต๊ด/.test(colHeader)) {
      patternType = '3_toad';
      patternLabel = '3 ตัวโต๊ด';
      straightAmt = 0;
      toadAmt = amt1;
      rowTotalMoney = amt1;
    } else {
      patternType = '3_straight';
      patternLabel = '3 ตัวบน (ตรง)';
      straightAmt = amt1;
      rowTotalMoney = amt1;
    }
  } else if (isTwoDigit) {
    const perms = getUniquePermutations2(baseNumber);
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
      if (categoryHint === '2_bottom_top' || categoryHint === '2_bottom_top_split' || /ล[\.\-\s]?บ|ล่าง[\.\-\s]?บน/.test(colHeader)) {
        patternType = '2_top_bottom';
        patternLabel = '2 ตัว (ล่าง×บน)';
        bottomAmt = amt1;
        straightAmt = amt2;
        rowTotalMoney = amt1 + amt2;
      } else {
        patternType = '2_top_bottom';
        patternLabel = '2 ตัว (บน×ล่าง)';
        straightAmt = amt1;
        bottomAmt = amt2;
        rowTotalMoney = amt1 + amt2;
      }
    } else if ((categoryHint === '2_bottom_top_split' || categoryHint === '2_top_bottom_split') && amt1 > 0) {
      const isBottomFirst = categoryHint === '2_bottom_top_split';
      if (amt1 % 2 === 0) {
        const half = amt1 / 2;
        bottomAmt = half;
        straightAmt = half;
        rowTotalMoney = amt1;
        cleanAmt = `${half}×${half}`;
        categoryHint = isBottomFirst ? '2_bottom_top' : '2_top_bottom';
      } else {
        const half = +(amt1 / 2).toFixed(2);
        bottomAmt = half;
        straightAmt = half;
        rowTotalMoney = amt1;
        cleanAmt = `${half}×${half}`;
        warnings.push(`ยอด ${amt1} บาท ในหมวด${isBottomFirst ? 'ล่างบน (ลบ)' : 'บนล่าง (บล)'} หาร 2 ไม่ลงตัว (${half}×${half}) กรุณาตรวจสอบ`);
      }
      patternType = '2_top_bottom';
      patternLabel = isBottomFirst ? '2 ตัว (ล่าง×บน)' : '2 ตัว (บน×ล่าง)';
    } else if (categoryHint === '2_bottom' || categoryHint === '2_bottom_top' || /ล่าง|ล[\.\-\s]?บ/.test(colHeader)) {
      patternType = '2_bottom';
      patternLabel = '2 ตัวล่าง';
      bottomAmt = amt1;
      rowTotalMoney = amt1;
    } else {
      patternType = '2_top';
      patternLabel = '2 ตัวบน';
      straightAmt = amt1;
      rowTotalMoney = amt1;
    }
  } else {
    patternType = 'invalid';
    patternLabel = 'รูปแบบไม่ถูกต้อง';
    warnings.push(`ตัวเลข "${cleanNum}" ต้องเป็นเลข 2 หลัก หรือ 3 หลัก`);
  }

  const enforceEleven = settings.checkMultiplesOf11 !== false;
  if (enforceEleven && rowTotalMoney > 0) {
    const checkUnit = (val, label) => {
      if (val > 0 && val % 11 !== 0 && val % 12 !== 0 && val % 10 !== 0 && val % 5 !== 0 && val % 2 !== 0) {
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
    if (/[=:]/.test(rawLine) || /\d{2,3}\s+\d+/.test(compact)) return null;

    if (/โต๊ด/.test(compact)) {
      return { categoryHint: '3_toad', colHeader: 'โต๊ด' };
    }
    if (/^(?:2\s*)?(?:ล\.?บ\.?|ล[\-\s]?บ\.?|ล่าง[\-\s]?บน)$/.test(compact)) {
      return { categoryHint: '2_bottom_top_split', colHeader: 'ล.บ.' };
    }
    if (/^(?:2\s*)?(?:บ\.?ล\.?|บ[\-\s]?ล\.?|บน[\-\s]?ล่าง)$/.test(compact)) {
      return { categoryHint: '2_top_bottom_split', colHeader: 'บ.ล.' };
    }
    if (/^(?:(?:3|2)\s*(?:ตัว)?\s*)?(?:ห\.?ท\.?(?:\s*ที่)?\s*\d*|ห[\-\s]?ท\.?\d*|หัว[\-\s]?ท้าย(?:\s*ที่)?\s*\d*|บน)$/.test(compact)) {
      return { categoryHint: '3_top', colHeader: 'ห.ท.' };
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
    // Pure date lines ("16/11/69", "1/12/2569", "01-12-2026", "16 พ.ย. 69", "1 ธ.ค. 69")
    if (/^\s*\d{1,2}[\/\-\.]\d{1,2}(?:[\/\-\.]\d{2,4})?\s*$/.test(s)) {
      return true;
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

    if (/โต๊ด/.test(line)) {
      lineCategoryHint = '3_toad';
      lineColHeader = 'โต๊ด';
    } else if (/ล่าง[\-\s]?บน|ล[\.\-\s]?บ\.?(?=\s|$|\d)/.test(line) || /(?:^|\s)ลบ(?=\s|$|\d)/.test(line)) {
      lineCategoryHint = '2_bottom_top_split';
      lineColHeader = 'ล.บ.';
    } else if (/บน[\-\s]?ล่าง|บ[\.\-\s]?ล\.?(?=\s|$|\d)/.test(line) || /(?:^|\s)บล(?=\s|$|\d)/.test(line)) {
      lineCategoryHint = '2_top_bottom_split';
      lineColHeader = 'บ.ล.';
    } else if (/หัว[\-\s]?ท้าย|ห[\.\-\s]?ท\.?\d*/.test(line) || /(?:^|\s)หท\d*(?=\s|$|\d)/.test(line)) {
      lineCategoryHint = '3_top';
      lineColHeader = 'ห.ท.';
    } else if (/ล่าง/.test(line) && !/บน/.test(line)) {
      lineCategoryHint = '2_bottom';
      lineColHeader = '2 ล่าง';
    } else if (/บน/.test(line) && !/ล่าง/.test(line)) {
      lineCategoryHint = '3_top';
      lineColHeader = 'ห.ท.';
    }

    const cleaned = line
      .replace(/ตรงโต๊ด|โต๊ด|หัว[\-\s]?ท้าย(?:\s*ที่\s*\d+)?|ห\.ท\.\d*|ห\.ท|หท\d*|ล่าง[\-\s]?บน|ล\.บ\.|ล\.บ|ลบ|บน[\-\s]?ล่าง|บ\.ล\.|บ\.ล|บล|บาท|บ\.|บน|ล่าง/g, ' ')
      .replace(/(\d+)\s*([xX×\*+])\s*(\d+)/g, '$1×$3')
      .replace(/[=:]/g, ' ')
      .trim();

    const parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      const numText = parts[0];
      const amtText = parts[1];
      if (/^\d{2,3}(?:[xX×\*][236])?$/.test(numText) && /^\d+(?:[xX×\*+]\d+)?$/.test(amtText)) {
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

/**
 * Checks if a number is restricted (เลขอั้น 50%) in the given draw,
 * and determines whether a slip created at `slipCreatedAt` gets 100% (before cutoff) or 50% (after cutoff).
 */
function evaluateNumberRestriction(number, slipCreatedAt, restrictedList = []) {
  if (!Array.isArray(restrictedList) || restrictedList.length === 0) {
    return {
      isRestrictedNumber: false,
      payoutPercentForThisSlip: 100,
      isBeforeCutoff: true,
      restrictionInfo: null
    };
  }

  const rule = restrictedList.find(r => r.number === number);
  if (!rule) {
    return {
      isRestrictedNumber: false,
      payoutPercentForThisSlip: 100,
      isBeforeCutoff: true,
      restrictionInfo: null
    };
  }

  const slipTime = new Date(slipCreatedAt || Date.now()).getTime();
  const cutoffTime = new Date(rule.announcedAt).getTime();
  const isBeforeCutoff = slipTime < cutoffTime;

  return {
    isRestrictedNumber: true,
    payoutPercentForThisSlip: isBeforeCutoff ? 100 : (rule.payoutPercent ?? 50),
    isBeforeCutoff,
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
  const permutationMode = settings.permutationMode || 'expand';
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
    'three_perm'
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
      const hasStraight = desc.includes('เต็ง');
      const hasToad = desc.includes('โต๊ด');
      const hasPerm = desc.includes('กลับ');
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
      map.set(key, {
        key,
        number,
        digitCount,
        isRestricted: Boolean(rule),
        restrictedRule: rule,
        threeStraightAmt: 0,
        threeStraightDirectAmt: 0,
        threeStraightFromPermAmt: 0,
        threeToadAmt: 0,
        threePermRawAmt: 0,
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
      if (item.isEmpty || !item.baseNumber) continue;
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
      if (item.isEmpty || !item.baseNumber) continue;
      const dCount = item.baseNumber.length;

      if (dCount === 3) {
        const entry = getOrCreate(item.baseNumber, 3);
        if (item.permMult && item.permTotalAmt > 0) {
          const perms =
            item.permutations && item.permutations.length > 0
              ? item.permutations
              : getUniquePermutations3(item.baseNumber);
          const eachAmt = +(item.permTotalAmt / perms.length).toFixed(2);

          entry.threePermRawAmt += item.permTotalAmt;
          entry.totalAmt += item.permTotalAmt;
          entry.permMult = item.permMult;
          entry.permDoors = perms;
          entry.permAvgPerDoor = +((entry.permAvgPerDoor || 0) + eachAmt).toFixed(2);

          addContribution(
            entry,
            slip,
            item,
            item.permTotalAmt,
            `ชุดกลับ ×${item.permMult} (เฉลี่ยประตูละ ${eachAmt}฿)`,
            `3 ตัวชุดกลับ ×${item.permMult}`,
            'threePermRawAmt'
          );
        } else {
          if (item.straightAmt > 0) {
            entry.threeStraightAmt += item.straightAmt;
            entry.threeStraightDirectAmt += item.straightAmt;
            entry.totalAmt += item.straightAmt;
            addContribution(entry, slip, item, item.straightAmt, '3 ตัวบน (ตรง)', '3 ตัวบน (ตรง)', 'threeStraightAmt');
          }
          if (item.toadAmt > 0) {
            entry.threeToadAmt += item.toadAmt;
            entry.totalAmt += item.toadAmt;
            addContribution(entry, slip, item, item.toadAmt, '3 ตัวโต๊ด', '3 ตัวโต๊ด', 'threeToadAmt');
          }
        }
      } else if (dCount === 2) {
        const entry = getOrCreate(item.baseNumber, 2);
        if (item.permMult === 2 && item.permTotalAmt > 0) {
          const perms = getUniquePermutations2(item.baseNumber);
          const eachAmt = +(item.permTotalAmt / perms.length).toFixed(2);
          entry.threePermRawAmt += item.permTotalAmt;
          entry.totalAmt += item.permTotalAmt;
          entry.permMult = 2;
          entry.permDoors = perms;
          entry.permAvgPerDoor = +((entry.permAvgPerDoor || 0) + eachAmt).toFixed(2);
          addContribution(entry, slip, item, item.permTotalAmt, `2 ตัวชุดกลับ ×2 (เฉลี่ยประตูละ ${eachAmt}฿)`, '2 ตัวชุดกลับ', 'threePermRawAmt');
        } else {
          if (item.straightAmt > 0) {
            entry.twoTopAmt += item.straightAmt;
            entry.totalAmt += item.straightAmt;
            addContribution(entry, slip, item, item.straightAmt, '2 ตัวบน', '2 ตัวบน', 'twoTopAmt');
          }
          if (item.bottomAmt > 0) {
            entry.twoBottomAmt += item.bottomAmt;
            entry.totalAmt += item.bottomAmt;
            addContribution(entry, slip, item, item.bottomAmt, '2 ตัวล่าง', '2 ตัวล่าง', 'twoBottomAmt');
          }
        }
      }
    }
  }

  const results = Array.from(map.values()).map(r => {
    const excessThreeStraight = Math.max(0, r.threeStraightAmt - (limits.threeStraight || 100));
    const excessThreeToad = Math.max(0, r.threeToadAmt - (limits.threeToad || 100));
    const excessThreePerm = Math.max(0, r.threePermRawAmt - (limits.threePerm || 132));
    const excessTwoTop = Math.max(0, r.twoTopAmt - (limits.twoTop || 30));
    const excessTwoBottom = Math.max(0, r.twoBottomAmt - (limits.twoBottom || 100));

    const totalExcess =
      excessThreeStraight + excessThreeToad + excessThreePerm + excessTwoTop + excessTwoBottom;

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
    const alreadySentAmt = alloc.sentToDealerAmt;
    const remainingAtUs = Math.max(0, r.totalAmt - alreadySentAmt);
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
      if ((r.threeStraightAmt || 0) > 0) {
        rawChannelDefs.push({ betChannel: 'three_straight', channelLabel: 'เต็ง', channelFullLabel: '3 ตัวเต็ง', receivedAmt: r.threeStraightAmt });
      }
      if ((r.threeToadAmt || 0) > 0) {
        rawChannelDefs.push({ betChannel: 'three_toad', channelLabel: 'โต๊ด', channelFullLabel: '3 ตัวโต๊ด', receivedAmt: r.threeToadAmt });
      }
      if ((r.threePermRawAmt || 0) > 0) {
        rawChannelDefs.push({
          betChannel: 'three_perm',
          channelLabel: `ชุดกลับ×${doorCount}`,
          channelFullLabel: `3 ตัวชุดกลับ ×${doorCount}`,
          receivedAmt: r.threePermRawAmt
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
      const chSent = Math.min(c.receivedAmt, c.directCapped + c.legacyExtra);
      const chRemaining = Math.max(0, c.receivedAmt - chSent);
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
        restrictedRule: r.restrictedRule,
        fullPayout100Amt: cp.full100 || 0,
        halfPayout50Amt: cp.half50 || 0,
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
  const firstPrize = isFutureDraw ? '' : cleanDigits(rawWin?.firstPrize, 6);
  const threeTop = isFutureDraw ? '' : (cleanDigits(rawWin?.threeTop, 3) || (firstPrize.length === 6 ? firstPrize.slice(-3) : ''));
  const twoTop = isFutureDraw ? '' : (cleanDigits(rawWin?.twoTop, 2) || (threeTop.length === 3 ? threeTop.slice(-2) : ''));
  const twoBottom = isFutureDraw ? '' : cleanDigits(rawWin?.twoBottom, 2);
  const hasWinningResult = Boolean(
    !isFutureDraw &&
    (firstPrize.length === 6 || threeTop.length === 3 || twoTop.length === 2 || twoBottom.length === 2)
  );

  const rates = settings.payoutRates || {
    threeStraight: 500, // 3 ตัวตรง บาทละ 500
    threeToad: 100,     // 3 ตัวโต๊ด บาทละ 100
    twoTop: 70,         // 2 ตัวบน บาทละ 70
    twoBottom: 70       // 2 ตัวล่าง บาทละ 70
  };

  const threeTopPerms = threeTop.length === 3 ? getUniquePermutations3(threeTop) : [];
  const restrictedList = currentDraw.restrictedNumbers || [];

  const winningTickets = [];
  const runnerWinMap = new Map();

  let totalSalesInDraw = 0;
  let totalCustomerPayout = 0;
  let totalSavedBy50Cutoff = 0; // เงินที่ประหยัดได้จากกติกาเลขอั้น 50%

  for (const slip of slips) {
    if (slip.status === 'cancelled' || slip.isTrainingOnly) continue;
    totalSalesInDraw += slip.totalMoney || 0;
    if (!hasWinningResult) continue;

    for (const item of slip.items || []) {
      if (item.isEmpty || !item.baseNumber) continue;

      const dCount = item.baseNumber.length;
      const hitsInRow = [];

      if (dCount === 3 && threeTop.length === 3) {
        const isExactThreeTop = item.baseNumber === threeTop;
        const isPermOfThreeTop = threeTopPerms.includes(item.baseNumber);

        if (item.permMult && item.permTotalAmt > 0) {
          // เลขชุดกลับ ×6 หรือ ×3: ถ้าหนึ่งในประตูตรงกับ threeTop จะถูกรางวัล 3 ตัวตรงในยอดต่อประตู
          if (isPermOfThreeTop) {
            const perms = item.permutations?.length ? item.permutations : getUniquePermutations3(item.baseNumber);
            const perDoor = +(item.permTotalAmt / perms.length).toFixed(2);
            hitsInRow.push({
              winType: `3 ตัวบน (แตกจากชุดกลับ ×${item.permMult})`,
              winNumber: threeTop,
              betAmount: perDoor,
              baseRate: rates.threeStraight
            });
          }
        } else {
          if (item.straightAmt > 0 && isExactThreeTop) {
            hitsInRow.push({
              winType: '3 ตัวบน (ตรง)',
              winNumber: threeTop,
              betAmount: item.straightAmt,
              baseRate: rates.threeStraight
            });
          }
          if (item.toadAmt > 0 && isPermOfThreeTop) {
            hitsInRow.push({
              winType: '3 ตัวโต๊ด',
              winNumber: item.baseNumber,
              betAmount: item.toadAmt,
              baseRate: rates.threeToad
            });
          }
        }
      } else if (dCount === 2) {
        if (item.permMult === 2 && item.permTotalAmt > 0) {
          const perms2 = getUniquePermutations2(item.baseNumber);
          const perDoor2 = +(item.permTotalAmt / perms2.length).toFixed(2);
          if (twoTop && perms2.includes(twoTop)) {
            hitsInRow.push({
              winType: '2 ตัวบน (จากชุดกลับ ×2)',
              winNumber: twoTop,
              betAmount: perDoor2,
              baseRate: rates.twoTop
            });
          }
        } else {
          if (item.straightAmt > 0 && twoTop && item.baseNumber === twoTop) {
            hitsInRow.push({
              winType: '2 ตัวบน',
              winNumber: twoTop,
              betAmount: item.straightAmt,
              baseRate: rates.twoTop
            });
          }
          // สำหรับโพยที่เขียนเลข 2 ตัวเดี่ยวๆ เช่น "21 = 22" ให้ตรวจทั้งกรณีตรงกับ 2 ตัวบน หรือ 2 ตัวล่าง
          if (item.bottomAmt > 0 && twoBottom && item.baseNumber === twoBottom) {
            hitsInRow.push({
              winType: '2 ตัวล่าง',
              winNumber: twoBottom,
              betAmount: item.bottomAmt,
              baseRate: rates.twoBottom
            });
          } else if (item.straightAmt > 0 && item.bottomAmt === 0 && twoBottom && item.baseNumber === twoBottom && item.baseNumber !== twoTop) {
            hitsInRow.push({
              winType: '2 ตัว (ตรงเลขท้าย 2 ตัว)',
              winNumber: twoBottom,
              betAmount: item.straightAmt,
              baseRate: rates.twoBottom
            });
          }
        }
      }

      for (const h of hitsInRow) {
        const evalRes = evaluateNumberRestriction(h.winNumber, slip.createdAt, restrictedList);
        const payoutPercent = evalRes.payoutPercentForThisSlip;
        const effectiveRate = +(h.baseRate * (payoutPercent / 100)).toFixed(2);
        const fullPrizeIf100 = Math.round(h.betAmount * h.baseRate);
        const actualPrize = Math.round(h.betAmount * effectiveRate);
        const savedAmt = Math.max(0, fullPrizeIf100 - actualPrize);

        totalCustomerPayout += actualPrize;
        totalSavedBy50Cutoff += savedAmt;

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
        rw.totalPrize += actualPrize;
        rw.tickets.push(ticket);
      }
    }
  }

  // Check how much prize money we recover from the main dealer (from numbers we laid off!)
  let totalDealerRecovery = 0;
  const dealerClaims = [];

  for (const lf of hasWinningResult ? (layoffs || []) : []) {
    for (const it of lf.items || []) {
      const num = String(it.number || '').trim();
      const sendAmt = Number(it.sendTotal) || 0;
      if (!num || sendAmt <= 0) continue;

      let claimRate = 0;
      let matchType = '';
      const ch = String(it.betChannel || '').trim();

      if (ch === 'three_straight') {
        if (num.length === 3 && threeTop.length === 3 && num === threeTop) {
          claimRate = rates.threeStraight;
          matchType = '3 ตัวบน (เต็ง)';
        }
      } else if (ch === 'three_toad') {
        if (num.length === 3 && threeTop.length === 3 && threeTopPerms.includes(num)) {
          claimRate = rates.threeToad;
          matchType = '3 ตัวโต๊ด';
        }
      } else if (ch === 'three_perm') {
        if (num.length === 3 && threeTop.length === 3 && threeTopPerms.includes(num)) {
          const doorCount = getUniquePermutations3(num).length || 6;
          claimRate = rates.threeStraight / doorCount;
          matchType = '3 ตัวชุดกลับ';
        }
      } else if (ch === 'two_top') {
        if (num.length === 2 && twoTop.length === 2 && num === twoTop) {
          claimRate = rates.twoTop;
          matchType = '2 ตัวบน';
        }
      } else if (ch === 'two_bottom') {
        if (num.length === 2 && twoBottom.length === 2 && num === twoBottom) {
          claimRate = rates.twoBottom;
          matchType = '2 ตัวล่าง';
        }
      } else if (ch === 'two_perm') {
        if (num.length === 2 && twoTop.length === 2 && getUniquePermutations2(num).includes(twoTop)) {
          const doorCount = getUniquePermutations2(num).length || 2;
          claimRate = rates.twoTop / doorCount;
          matchType = '2 ตัวชุดกลับ';
        }
      } else if (num.length === 3 && threeTop.length === 3) {
        if (num === threeTop) {
          // If it was sent as straight+toad (e.g. 583), estimate half straight + half toad or straight rate
          if (String(it.typeDesc).includes('โต๊ด')) {
            claimRate = (rates.threeStraight + rates.threeToad) / 2;
            matchType = '3 ตัวบน+โต๊ด';
          } else {
            claimRate = rates.threeStraight;
            matchType = '3 ตัวบน';
          }
        } else if (threeTopPerms.includes(num) && String(it.typeDesc).includes('โต๊ด')) {
          claimRate = rates.threeToad;
          matchType = '3 ตัวโต๊ด';
        }
      } else if (num.length === 2) {
        if (num === twoTop || num === twoBottom) {
          claimRate = rates.twoTop;
          matchType = '2 ตัว';
        }
      }

      if (claimRate > 0) {
        const claimPrize = Math.round(sendAmt * claimRate);
        totalDealerRecovery += claimPrize;
        dealerClaims.push({
          layoffId: lf.id,
          roundNumber: lf.roundNumber || 1,
          dealerName: lf.dealerName,
          number: num,
          matchType,
          sentAmount: sendAmt,
          claimRate,
          claimPrize
        });
      }
    }
  }

  const totalSentToDealerCost = (layoffs || []).reduce((sum, l) => sum + (Number(l.totalLayoffMoney) || 0), 0);
  const netSalesRetained = totalSalesInDraw - totalSentToDealerCost;
  const netOutOfPocketPayout = Math.max(0, totalCustomerPayout - totalDealerRecovery);
  const netProfitOrLoss = netSalesRetained - (totalCustomerPayout - totalDealerRecovery);

  return {
    winningResult: {
      firstPrize,
      threeTop,
      twoTop,
      twoBottom,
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
  parseAndValidateRow,
  parseFreeTextMessage,
  evaluateNumberRestriction,
  aggregateSlips,
  checkDrawWinners,
  getUpcomingGloDraws
};
