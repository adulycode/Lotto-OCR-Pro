// Gemini 2.5 Pro High-Precision Lottery Slip OCR Engine with Self-Learning Handwriting Memory

const dns = require('dns');
dns.setDefaultResultOrder('ipv4first');

const { parseAndValidateRow, getUniquePermutations2, getUniquePermutations3 } = require('./lotteryEngine');
const { RAW_COLUMNS_16_11 } = require('./seedData');

const LOTTERY_OCR_SYSTEM_PROMPT = `คุณคือระบบ AI OCR ผู้เชี่ยวชาญการอ่านโพยหวยไทยแบบเขียนด้วยลายมือที่มีความแม่นยำสูงสุด (Zero-Error Financial Grade)
กฎสำคัญในการอ่านลายมือโพยหวยนี้:
0. **ตรวจสอบก่อนว่าภาพนี้เป็น "โพยหวย" หรือ "สลิปโอนเงิน" หรือรูปทั่วไป:**
   - หากภาพเป็น **สลิปโอนเงินธนาคาร / พร้อมเพย์** (SCB, KBank, KTB, BBL, Krungsri, TTB, GSB, PromptPay ฯลฯ): ให้ตั้งค่า \`isLotterySlip = false\`, \`imageCategory = "bank_transfer_slip"\`, ระบุ \`nonLotteryReason\` สั้นๆ (เช่น "สลิปโอนเงินธนาคาร SCB 10,000 บาท"), ส่ง \`items: []\`, และ **อ่านข้อมูลสลิปใส่ใน \`transferSlip\` ให้ครบทุกช่องที่เห็น**:
     * \`amount\`: จำนวนเงินที่โอน (ตัวเลขล้วน เช่น 10000 หรือ 2169.50)
     * \`bankName\`: ชื่อย่อธนาคารต้นทาง เช่น "SCB", "KBank", "KTB", "BBL", "BAY", "TTB", "GSB"
     * \`transferDate\`: วันที่โอนรูปแบบ ค.ศ. YYYY-MM-DD (ถ้าสลิปเป็น พ.ศ. ให้ลบ 543 เช่น "03 ธ.ค. 2569" -> "2026-12-03")
     * \`transferTime\`: เวลาโอน HH:mm เช่น "13:17"
     * \`refNo\`: รหัสอ้างอิง / เลขที่รายการ
     * \`senderName\`: ชื่อบัญชีผู้โอน (ถ้ามี)
     * \`receiverName\`: ชื่อบัญชีผู้รับเงิน (ถ้ามี)
     * \`note\`: บันทึกช่วยจำ (ถ้ามี)
   - หากภาพไม่ใช่ทั้งโพยหวยและไม่ใช่สลิปโอนเงิน — เช่น รูปขนม/อาหาร/สินค้า, รูปถ่ายบุคคล/สัตว์, สติกเกอร์, ภาพแคปหน้าจอแชทที่ไม่มีรายการแทงหวย, หรือใบเสร็จสินค้าทั่วไป — ให้ตั้งค่า \`isLotterySlip = false\`, ระบุ \`imageCategory\` (\`food_or_product\`, \`chat_screenshot\`, หรือ \`other_non_lottery\`), ระบุเหตุผลสั้นๆ ภาษาไทยใน \`nonLotteryReason\`, และส่ง \`items: []\` กลับมา (ห้ามฝืนสร้างแถวหลอกขึ้นมา!)
   - หากเป็นโพยหวยจริง (กระดาษโพย, สมุดจดหวย, หรือภาพตาราง/รายชื่อเลขหวย) ให้ตั้งค่า \`isLotterySlip = true\` และ \`imageCategory = "lottery_slip"\`
1. รูปแบบกระดาษโพยหวยมีความหลากหลาย (ระบบต้องอ่านได้ทุกรูปแบบและทุกแนวการวางภาพ):
   - โพยตารางมาตรฐาน 4 คอลัมน์, 5 คอลัมน์, หรือ 8 คอลัมน์ (มีแถว 1 ถึง 25-30 แถว) หรือโพยสมุดเส้นเขียนอิสระ 2-3 คอลัมน์
   - หากรูปภาพถูกถ่ายตะแคง 90 องศา หรือกลับหัว ให้หมุนแกนสายตาอ่านตามแนวตัวหนังสือจริงจากซ้ายไปขวา และบนลงล่างให้ครบทุกคอลัมน์ (col = 1 ถึง 8 หรือตามจำนวนคอลัมน์จริงในหน้ากระดาษ) พร้อมระบุค่า rotationNeededDeg (0, 90, 180, หรือ 270 องศาตามเข็มนาฬิกา) เพื่อให้หน้าเว็บหมุนภาพกลับมาตั้งตรงได้ถูกต้อง (เช่น ภาพตะแคงซ้ายหัวตารางอยู่ฝั่งขวา ต้องหมุนทวนเข็ม = 270° ตามเข็ม; ภาพตะแคงขวาหัวตารางอยู่ฝั่งซ้าย ต้องหมุนขวา = 90° ตามเข็ม; ภาพกลับหัว = 180°)
2. การอ่านหัวตาราง (colHeader) และการจำแนกประเภทหวย (categoryHint) ของแต่ละคอลัมน์ — สำคัญมาก ห้ามปะปนระหว่าง หท กับ หัวล้วน / ท้ายล้วน:
   - "หท" / "หท1" / "ห.ท." / "ห.ท.1" / "หัว-ท้าย" / "หัวท้าย" / "หัวท้ายที่ 1" / "บน" = เลข 3 ตัว **หัว-ท้าย (50/50)** (ตรง / ตรง×โต๊ด / ชุดกลับ ×6, ×3; ระบบแบ่ง 50/50 ระหว่าง 3 ตัวหัวและ 3 ตัวท้ายของรางวัลที่ 1) -> ตั้งค่า categoryHint = "3_top"
   - "หัวที่ 1" / "หัวที่1" / "หัว" / "3 ตัวหัว" (ที่ไม่ได้เขียนว่า ท้าย หรือ หท) = เลข 3 ตัว **หัวรางวัลที่ 1 ล้วน (100% ฝั่งหัวเท่านั้น)** -> ตั้งค่า categoryHint = "3_head"
   - "ท้ายที่ 1" / "ท้ายที่1" / "ท้าย" / "3 ตัวท้าย" (ที่ไม่ได้เขียนว่า หัว หรือ หท) = เลข 3 ตัว **ท้ายรางวัลที่ 1 ล้วน (100% ฝั่งท้ายเท่านั้น)** -> ตั้งค่า categoryHint = "3_tail"
   - "4 ครั้ง" / "4ครั้ง" / "สี่ครั้ง" / "4 ค." = เลข 3 ตัว **4 ครั้ง (แทงตรงไม่มีกลับ เทียบ 3 ตัวหน้า 2 รางวัล + 3 ตัวหลัง 2 รางวัล)** -> ตั้งค่า categoryHint = "3_four_times"
   - "โต๊ด ห.ท.ที่ 1" / "โต๊ด หท1" / "โต๊ด หท" / "โต๊ด" = เลข 3 ตัวโต๊ด (หัว-ท้าย 50/50) -> ตั้งค่า categoryHint = "3_toad" (สำคัญมาก: หากเขียนเลข 3 ตัวในคอลัมน์ที่หัวตารางเขียนว่า "โต๊ด" และมียอดเงินตัวเดียว เช่น "213 = 132" หรือ "958 = 80" ยอดนั้นคือ 3 ตัวโต๊ด ไม่ใช่ 3 ตัวตรง!)
   - "โต๊ดหัว" / "โต๊ดหัวที่ 1" = เลข 3 ตัวโต๊ด **ฝั่งหัวล้วน (100%)** -> ตั้งค่า categoryHint = "3_toad_head"
   - "โต๊ดท้าย" / "โต๊ดท้ายที่ 1" = เลข 3 ตัวโต๊ด **ฝั่งท้ายล้วน (100%)** -> ตั้งค่า categoryHint = "3_toad_tail"
   - "ลบ" / "ล-บ" / "ล.บ" / "ล.บ." / "ล่าง-บน" / "ล่างบน" (หรือเลข 2 ตัวที่ไม่มีหัวคอลัมน์กำกับ) = เลข 2 ตัว ล่าง×บน (ถ้ามียอดเดียวให้ถือเป็น 50/50 ล่าง×บน; ถ้ามี 2 ยอดเช่น 44×40 ตัวหน้าคือล่าง ตัวหลังคือบน) -> ตั้งค่า categoryHint = "2_bottom_top"
   - "2 ล่าง" / "ล่าง" = เลข 2 ตัวล่างล้วน -> ตั้งค่า categoryHint = "2_bottom"
   - "2 บน" = เลข 2 ตัวบนล้วน (2 ตัวท้ายรางวัลที่ 1) -> ตั้งค่า categoryHint = "2_top"
3. ในแต่ละแถวจะมี 2 ช่องย่อย:
   - ช่องซ้าย (numText): ตัวเลขหวย 3 ตัว หรือ 2 ตัว อาจมีเครื่องหมายคูณชุดกลับต่อท้าย เช่น "072×6" (กลับ 6 ประตู) หรือ "979×3", "144×3", "922×3" (เลขเบิ้ลกลับ 3 ประตู) หรือเลขเดี่ยว เช่น "426", "317", "79"
   - ช่องขวา (amtText): จำนวนเงิน เช่น "66", "132", "22", "44", "33" หรือแบบ ตรง×โต๊ด / บน×ล่าง เช่น "22×22", "33×30", "55×50", "24×24", "48×24", "110×110"
4. กฎการอ่านเครื่องหมายปีกกา "}" และเส้นลากยาวแนวตั้ง "|" (Bracket / Vertical Ditto Grouping):
   - คนเขียนโพยมักเขียนตัวเลขหลายบรรทัดเรียงลงมาในช่องซ้าย แล้วลากเส้นตรงแนวตั้ง "|" หรือเขียนวงเล็บปีกกา "}" คลุม 2 ถึง 10 แถว พร้อมเขียนตัวคูณ/ยอดเงินเพียงครั้งเดียว:
     * กรณีปีกกามีแต่ยอดเงิน เช่น "154, 156, 583, 254, 139 } 66" หรือ "16, 61, 31, 13 } 30": ให้ใส่ amtText = "66" (หรือ "30") ให้ครบทุกแถวในปีกกา
     * กรณีปีกกามีชุดกลับ "×3" หรือ "×6" ร่วมอยู่หน้า/หลังปีกกาด้วย เช่น "988, 688, 887 } ×3, 132" หรือ "121, 007 } ×3, 33" หรือ "993, 994 } ×3, 132": **สำคัญมาก** ต้องกระจายทั้ง "×3" (หรือ "×6") ต่อท้าย numText ให้ครบทุกตัวในกลุ่ม เช่น numText = "988×3", "688×3", "887×3" และใส่ amtText = "132" ครบทุกแถว!
   - กฎเหล็ก: เมื่อพบเส้นลากยาวแนวตั้ง "|" หรือปีกกา "}" คลุมกลุ่มตัวเลข ห้ามปล่อยให้แถวใต้ปีกกามียอดเงินว่าง หรือลืมใส่ ×3/×6 ของกลุ่มเด็ดขาด!
5. ข้อควรระวังพิเศษสำหรับลายมือคนไทยในโพยหวยจริง:
   - เลข "4" เขียนหัวแหลมปิดเป็นรูปสามเหลี่ยมคล้ายตัว "A" หรือ "Δ" (พบบ่อยมาก เช่น "A9" คือ "49", "9A" คือ "94", "2A0" คือ "240", "2A×2A" คือ "24×24", "A8×2A" คือ "48×24", "2AA×3" คือ "244×3", "AA9×3" คือ "449×3", "1AA" คือ "144", "A0" คือ "40", "11A×3" คือ "114×3") ให้แปลง "A" หรือ "Δ" เป็นเลข "4" เสมอ
   - เครื่องหมาย "=" ในโพยสมุดเส้นบางครั้งคนเขียนแต้มเป็นจุดสั้นๆ "·" หรือขีดเล็กๆ คล้ายจุลภาค (เช่น "532 × 6 · 132", "753 · 22 × 20", "532 · 44", "254 × 6 , 132") ให้แยกตัวเลขกับยอดเงินตามปกติ และเครื่องหมายคูณ "×" บางครั้งลากคล้าย "+" (เช่น "514 = 33+30" คือ "514 = 33×30")
   - การเขียนชุดกลับคร่อมเส้นแบ่งช่อง เช่น "144 ×3 = 264", "922×3 = 99", "563×6 = 132", "112×3 = 33", "998×3 = 60": ให้แยกช่องตัวเลข numText เป็น "144×3" (หรือ "922×3", "563×6") และช่องยอดเงิน amtText เป็นยอดรวมหลังเครื่องหมายเท่ากับ คือ "264" (หรือ "99", "132", "33", "60")
   - เลข "11" เวลาเขียนเร็วๆ เส้นจะติดกันคล้ายตัว "n" หรือ "ก" (เช่น "n×n" คือ "11×11", "22×n" คือ "22×11")
   - เลข "110" เวลาเขียนเร็วๆ จะดูคล้าย "no" หรือ "n0" (เช่น "no×no" คือ "110×110", "55×no" คือ "55×110")
   - เรทยอดเงินในโพยจริงมีทั้งเรทพหูคูณของ 11 (11, 22, 33, 44, 55, 66, 77, 110, 132), เรทผสม 11×10 (เช่น 33×30, 55×50, 22×20, 44×40, 11×10, 132×120), เรทพหูคูณของ 10/5 (10, 15, 20, 25, 30, 40, 50, 60, 100) และเรทพหูคูณของ 12 (12, 24, 36, 48, 72, 108, 120, 144, 360 เช่น 24×24, 48×24)
   - กฎคณิตศาสตร์ช่วยเช็ค:
     * ถ้าช่องเลขลงท้ายด้วย "×6" เลข 3 ตัวข้างหน้าต้องเป็นเลขไม่ซ้ำกันเลย 3 หลัก และยอดเงินรวมต้องหารด้วย 6 ลงตัว (เช่น 60, 66, 120, 132)
     * ถ้าช่องเลขลงท้ายด้วย "×3" เลข 3 ตัวข้างหน้าต้องมีเลขซ้ำกัน 1 คู่ (เลขเบิ้ล เช่น 977, 144, 244, 449, 922, 112, 998) และยอดเงินรวมต้องหารด้วย 3 ลงตัว (เช่น 15, 30, 33, 60, 66, 72, 99, 108, 132, 264, 360, 990)
6. โหมดประหยัด output token (สำคัญมาก — ห้ามลดความแม่นยำ):
   - ให้ส่งหัวคอลัมน์ \`colHeader\` และ \`categoryHint\` ของแต่ละคอลัมน์ไว้ใน \`columns[]\` แค่คอลัมน์ละ 1 ครั้ง; ใน \`items[]\` แถวปกติ **ไม่ต้องใส่ซ้ำ** (ส่ง \`categoryHint\`/\`colHeader\` ในแถวเฉพาะตอนมีการเปลี่ยนประเภทกลางคอลัมน์เท่านั้น)
   - แถวที่อ่านชัดเจนปกติ **ไม่ต้องส่ง \`needsReview\`, \`note\`, \`box2d\`, \`confidence\`**; ส่งเฉพาะแถวที่มีรอยขีดฆ่า เขียนทับ หรือกำกวม (\`needsReview = true\`) พร้อมเหตุผลใน \`note\` และพิกัด \`box2d\` [ymin, xmin, ymax, xmax] เฉพาะแถวนั้น
7. ส่งพิกัดกรอบตาราง \`tableQuad\`, \`tableMids\`, \`colSplits\` (สเกล 0..1000 และ 0.0..1.0) เว้นแต่คำสั่งระบุให้ข้ามเพราะมีพิกัดเดิมแล้ว
8. หากท้ายคอลัมน์ในแถว "รวม" มีลายมือเขียนยอดรวมคอลัมน์ไว้ ให้อ่านใส่ใน columnSubtotals [{ col, writtenTotal }] (ถ้าช่องรวมว่างไม่ต้องใส่)`;

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    isLotterySlip: {
      type: 'BOOLEAN',
      description: 'true ถ้าภาพนี้เป็นโพยหวยจริง, false ถ้าไม่ใช่โพยหวย เช่น สลิปโอนเงิน รูปขนม/อาหาร รูปทั่วไป'
    },
    imageCategory: {
      type: 'STRING',
      description: 'lottery_slip | bank_transfer_slip | food_or_product | chat_screenshot | other_non_lottery'
    },
    nonLotteryReason: {
      type: 'STRING',
      description: 'คำอธิบายสั้นๆ ภาษาไทยหากไม่ใช่โพยหวย เช่น สลิปโอนเงินธนาคาร SCB 10,000 บาท'
    },
    transferSlip: {
      type: 'OBJECT',
      description: 'ข้อมูลสลิปโอนเงินธนาคาร (กรอกให้ครบเมื่อ imageCategory = bank_transfer_slip)',
      properties: {
        amount: { type: 'NUMBER' },
        bankName: { type: 'STRING' },
        transferDate: { type: 'STRING' },
        transferTime: { type: 'STRING' },
        refNo: { type: 'STRING' },
        senderName: { type: 'STRING' },
        receiverName: { type: 'STRING' },
        note: { type: 'STRING' }
      }
    },
    sheetDate: { type: 'STRING', description: 'วันที่ในหัวกระดาษ เช่น 16/11 หรือ 1/11/69' },
    sheetPage: { type: 'STRING', description: 'แผ่นที่ เช่น 1 หรือ 2' },
    customerName: { type: 'STRING', description: 'ชื่อในหัวกระดาษ (ถ้ามี เช่น ลุงปั่น, ไก่)' },
    totalColumnsDetected: { type: 'INTEGER', description: 'จำนวนคอลัมน์ทั้งหมดที่มีข้อมูลในหน้ากระดาษนี้ เช่น 2, 4, 5 หรือ 8' },
    rotationNeededDeg: { type: 'INTEGER', description: 'องศาที่ต้องหมุนภาพตามเข็มนาฬิกาเพื่อให้กระดาษตั้งตรง (0, 90, 180, หรือ 270)' },
    tableBox: {
      type: 'ARRAY',
      description: 'พิกัดกรอบตารางทั้งหมดในสเกล 0 ถึง 1000 รูปแบบ [ymin, xmin, ymax, xmax]',
      items: { type: 'NUMBER' }
    },
    tableQuad: {
      type: 'ARRAY',
      description: '4 มุมตารางตัวเลข [บนซ้าย, บนขวา, ล่างขวา, ล่างซ้าย] รูปแบบ [x, y] 0..1000 (ขอบบนใต้หัวตาราง ขอบล่างเหนือแถวรวม)',
      items: { type: 'ARRAY', items: { type: 'NUMBER' } }
    },
    tableMids: {
      type: 'ARRAY',
      description: '4 จุดกลางขอบ [กลางบน, กลางขวา, กลางล่าง, กลางซ้าย] [x, y] 0..1000',
      items: { type: 'ARRAY', items: { type: 'NUMBER' } }
    },
    colSplits: {
      type: 'ARRAY',
      description: 'เส้นแบ่งคอลัมน์จากซ้ายไปขวา 0.0..1.0 (เริ่มด้วย 0 จบด้วย 1)',
      items: { type: 'NUMBER' }
    },
    columnSubtotals: {
      type: 'ARRAY',
      description: 'ยอดรวมที่เขียนด้วยลายมือในช่อง รวม ท้ายแต่ละคอลัมน์ (เฉพาะคอลัมน์ที่มีตัวเลขเขียนไว้)',
      items: {
        type: 'OBJECT',
        properties: {
          col: { type: 'INTEGER' },
          writtenTotal: { type: 'NUMBER' }
        },
        required: ['col', 'writtenTotal']
      }
    },
    columns: {
      type: 'ARRAY',
      description: 'หัวตารางและประเภทของแต่ละคอลัมน์ (ส่งคอลัมน์ละ 1 รายการ ไม่ต้องใส่ซ้ำในทุกแถว)',
      items: {
        type: 'OBJECT',
        properties: {
          col: { type: 'INTEGER', description: 'หมายเลขคอลัมน์ 1..10' },
          colHeader: { type: 'STRING', description: 'ข้อความหัวคอลัมน์ เช่น ห.ท.1, หัวที่ 1, ท้ายที่ 1, 4 ครั้ง, โต๊ด ห.ท.1, ล.บ, 2 ล่าง' },
          categoryHint: {
            type: 'STRING',
            description: '3_top | 3_head | 3_tail | 3_four_times | 3_toad | 3_toad_head | 3_toad_tail | 2_top | 2_bottom | 2_bottom_top'
          }
        },
        required: ['col', 'categoryHint']
      }
    },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          col: { type: 'INTEGER', description: 'หมายเลขคอลัมน์ 1 ถึง 10 (เรียงจากซ้ายไปขวาตามแนวอ่าน)' },
          row: { type: 'INTEGER', description: 'หมายเลขแถว 1 ถึง 40 (เรียงจากบนลงล่างในคอลัมน์นั้น)' },
          colHeader: { type: 'STRING', description: 'ใส่เฉพาะเมื่อหัวข้อเปลี่ยนกลางคอลัมน์ (ปกติไม่ต้องส่ง)' },
          categoryHint: {
            type: 'STRING',
            description: 'ใส่เฉพาะเมื่อประเภทหวยเปลี่ยนกลางคอลัมน์ (ปกติไม่ต้องส่ง ใช้ค่าจาก columns[])'
          },
          numText: { type: 'STRING', description: 'ตัวเลขที่อ่านได้ เช่น 072×6, 144×3, 426, 79 (แปลงตัว A หรือ Δ เป็นเลข 4 เสมอ)' },
          amtText: { type: 'STRING', description: 'ยอดเงินที่อ่านได้ เช่น 66, 264, 33×30, 24×24, 110×110 (หากมีปีกกา } หรือเส้นลากยาว | ให้คัดลอกยอดเงินใส่ทุกแถวในกลุ่ม)' },
          confidence: { type: 'NUMBER', description: 'ใส่เฉพาะเมื่อความมั่นใจต่ำกว่า 0.90' },
          needsReview: { type: 'BOOLEAN', description: 'ใส่ true เฉพาะแถวที่ขีดฆ่าหรือก้ำกึ่ง (แถวปกติไม่ต้องส่ง)' },
          note: { type: 'STRING', description: 'ใส่เฉพาะแถวที่ needsReview=true' },
          box2d: {
            type: 'ARRAY',
            description: 'ใส่เฉพาะแถวที่ needsReview=true [ymin, xmin, ymax, xmax] สเกล 0..1000',
            items: { type: 'NUMBER' }
          }
        },
        required: ['col', 'row', 'numText', 'amtText']
      }
    }
  },
  required: ['items']
};

/**
 * Builds concise dynamic prompt instructions from the self-learning memory database (`learnedRules`).
 */
function buildLearnedMemoryPrompt(learnedRules = [], customerName = '') {
  if (!Array.isArray(learnedRules) || learnedRules.length === 0) return '';

  const relevant = learnedRules.filter(
    r => !customerName || r.customerName === customerName || r.customerName === 'ทุกสาย (Global)'
  );
  const rulesToUse = relevant.length > 0 ? relevant : learnedRules.slice(0, 15);

  const safeCust = String(customerName || '').replace(/[\r\n]/g, ' ').slice(0, 80);
  const lines = rulesToUse.slice(0, 15).map((r, idx) => {
    const rWrong = String(r.wrongText || '').replace(/[\r\n]/g, ' ').slice(0, 40);
    const rCorrect = String(r.correctText || '').replace(/[\r\n]/g, ' ').slice(0, 40);
    return `${idx + 1}. [${r.field === 'amtText' ? 'ยอด' : 'เลข'}] "${rWrong}" -> "${rCorrect}"`;
  });

  return `\n\n🧠 กฎจำลายมือเฉพาะสาย "${safeCust || 'ทั่วไป'}":\n${lines.join('\n')}`;
}

function buildRunnerLayoutPrompt(runnerLayout = null, customerName = '') {
  if (!runnerLayout) return '';
  const safeCust = String(customerName || '').replace(/[\r\n]/g, ' ').slice(0, 80);
  const parts = [];
  if (runnerLayout.totalCols) parts.push(`จำนวนคอลัมน์ประจำ: ${Number(runnerLayout.totalCols) || 4} คอลัมน์`);
  if (runnerLayout.rowsPerCol) parts.push(`จำนวนแถวข้อมูลต่อคอลัมน์: ${Number(runnerLayout.rowsPerCol) || 30} แถว`);
  if (Array.isArray(runnerLayout.colHeaders) && runnerLayout.colHeaders.filter(Boolean).length > 0) {
    parts.push(`หัวตารางเรียงซ้ายไปขวา: ${runnerLayout.colHeaders.slice(0, 12).map(h => String(h || '').replace(/[\r\n]/g, ' ').slice(0, 40)).join(' | ')}`);
  }
  if (Array.isArray(runnerLayout.colSplits) && runnerLayout.colSplits.length >= 2) {
    const widths = [];
    for (let i = 1; i < runnerLayout.colSplits.length; i++) {
      widths.push(`ค.${i}=${Math.round((runnerLayout.colSplits[i] - runnerLayout.colSplits[i - 1]) * 100)}%`);
    }
    parts.push(`สัดส่วนความกว้างแต่ละคอลัมน์: ${widths.join(', ')}`);
  }
  if (runnerLayout.preferredRotationDeg) {
    parts.push(`มุมหมุนประจำตอนถ่าย: ${runnerLayout.preferredRotationDeg}°`);
  }
  if (parts.length === 0) return '';
  return `\n\n📐 ความจำแบบฟอร์มกระดาษของ "${safeCust || 'ลูกค้า'}" (เรียนรู้สะสมแล้ว ${Number(runnerLayout.learnedCount) || 1} ครั้ง):\n- ${parts.join('\n- ')}\nใช้โครงสร้างนี้ช่วยจับตำแหน่งและตรวจสอบไม่ให้ตกหล่นแม้แต่คอลัมน์เดียว`;
}

const MESH_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    rotationNeededDeg: { type: 'INTEGER', description: 'องศาตามเข็มนาฬิกาที่ต้องหมุนเพื่อตั้งตรง (0, 90, 180, 270)' },
    totalCols: { type: 'INTEGER', description: 'จำนวนคอลัมน์ทั้งหมดของตารางตัวเลข เช่น 4 หรือ 8' },
    rowsPerCol: { type: 'INTEGER', description: 'จำนวนแถวข้อมูลตัวเลข (นับเฉพาะแถวกรอกเลข ไม่รวมแถวหัวตารางและแถว รวม)' },
    tableQuad: {
      type: 'ARRAY',
      description: '4 มุมของตารางตัวเลข [บนซ้าย, บนขวา, ล่างขวา, ล่างซ้าย] ในสเกล 0..1000 รูปแบบ [x, y] — สำคัญมาก: ขอบบนต้องอยู่ใต้แถวหัวคอลัมน์ (ตรงขอบบนของแถวเลขที่ 1) และขอบล่างต้องอยู่เหนือแถว รวม (ตรงขอบล่างของแถวสุดท้าย)',
      items: { type: 'ARRAY', items: { type: 'NUMBER' } }
    },
    tableMids: {
      type: 'ARRAY',
      description: '4 จุดกึ่งกลางขอบ [กลางบน, กลางขวา, กลางล่าง, กลางซ้าย] ในสเกล 0..1000 [x, y] เพื่อดัดตามความโค้งของกระดาษจริง',
      items: { type: 'ARRAY', items: { type: 'NUMBER' } }
    },
    colSplits: {
      type: 'ARRAY',
      description: 'จุดแบ่งคอลัมน์จากซ้ายไปขวาในสเกล 0.0 ถึง 1.0 เริ่มด้วย 0 และจบด้วย 1 จำนวน totalCols + 1 ค่า (สะท้อนความกว้างจริงของคอลัมน์เลข 3 ตัว vs 2 ตัว)',
      items: { type: 'NUMBER' }
    }
  },
  required: ['totalCols', 'rowsPerCol', 'tableQuad']
};

function resolveGeminiModel(rawModel) {
  const m = String(rawModel || '').trim();
  if (!m || m === 'gemini-2.5-pro') return 'gemini-3.1-pro-preview';
  if (m === 'gemini-2.5-flash') return 'gemini-3-flash-preview';
  if (!/^[a-zA-Z0-9._-]{2,80}$/.test(m)) return 'gemini-3.1-pro-preview';
  return m;
}

function sanitizeImageMimeType(mimeType) {
  const m = String(mimeType || '').trim().toLowerCase();
  if (m === 'image/jpg') return 'image/jpeg';
  if (['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(m)) return m;
  return 'image/jpeg';
}

function sanitizeGeminiErrorText(rawMsg) {
  return String(rawMsg || '')
    .replace(/AIza[0-9A-Za-z_-]{15,}/g, '[REDACTED_KEY]')
    .replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]')
    .slice(0, 180);
}

async function detectPaperMeshWithGemini({ base64Image, mimeType = 'image/jpeg', settings = {}, runnerLayout = null, customerName = '' }) {
  const apiKey = (settings.geminiApiKey || process.env.GEMINI_API_KEY || '').trim();
  const model = resolveGeminiModel(settings.geminiModel);
  const safeMime = sanitizeImageMimeType(mimeType);
  if (!apiKey) {
    throw new Error('ยังไม่ได้ตั้งค่า Gemini API Key');
  }

  const cleanBase64 = String(base64Image || '').replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const layoutHint = buildRunnerLayoutPrompt(runnerLayout, customerName);

  const promptText = [
    'ตรวจหาขอบตารางตัวเลขบนใบโพยหวยเพื่อปรับกระดาษให้ตรงเหมือนโปรแกรมสแกนเอกสาร:',
    '1. หา 4 มุม (tableQuad = [บนซ้าย, บนขวา, ล่างขวา, ล่างซ้าย] พิกัด [x, y] 0..1000) โดยวางขอบบนชิด "ใต้เส้นหัวตาราง (ห.ท.1/โต๊ด/ล.บ)" คือขอบบนสุดของแถวตัวเลขที่ 1 และวางขอบล่างชิด "เหนือเส้นแถว รวม" คือขอบล่างสุดของแถวตัวเลขสุดท้าย (ห้ามรวมหัวตารางและแถวรวม)',
    '2. หา 4 จุดกึ่งกลางขอบ (tableMids = [กลางบน, กลางขวา, กลางล่าง, กลางซ้าย]) ตามแนวโค้งจริงของเส้นกระดาษในภาพ',
    '3. ระบุจำนวนคอลัมน์ (totalCols), จำนวนแถวตัวเลข (rowsPerCol), และสัดส่วนเส้นแบ่งคอลัมน์จริงจากซ้ายไปขวา (colSplits 0.0..1.0)',
    layoutHint
  ].filter(Boolean).join('\n');

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ inlineData: { mimeType: safeMime, data: cleanBase64 } }, { text: promptText }] }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema: MESH_RESPONSE_SCHEMA
      }
    }),
    signal: AbortSignal.timeout(55000)
  });

  if (!response.ok) {
    const errJson = await response.json().catch(() => null);
    const rawMsg = errJson?.error?.message || (await response.text().catch(() => '')) || `HTTP ${response.status}`;
    throw new Error(`Gemini Scan Error (${response.status}): ${sanitizeGeminiErrorText(rawMsg)}`);
  }
  const data = await response.json();
  const textOutput = data?.candidates?.[0]?.content?.parts?.find(p => p.text)?.text;
  if (!textOutput) throw new Error('Gemini ไม่ได้ส่งพิกัดขอบกระดาษกลับมา');
  const parsed = JSON.parse(textOutput);

  const clamp1000 = n => Math.max(0, Math.min(1000, Math.round(Number(n) || 0)));
  const totalCols = Math.max(1, Number(parsed.totalCols) || runnerLayout?.totalCols || 4);
  const rowsPerCol = Math.max(1, Number(parsed.rowsPerCol) || runnerLayout?.rowsPerCol || 21);
  const quad =
    Array.isArray(parsed.tableQuad) && parsed.tableQuad.length === 4
      ? parsed.tableQuad.map(p => [clamp1000(p[0]), clamp1000(p[1])])
      : runnerLayout?.tableQuad || [[80, 140], [920, 140], [920, 900], [80, 900]];

  const defaultMids = [
    [Math.round((quad[0][0] + quad[1][0]) / 2), Math.round((quad[0][1] + quad[1][1]) / 2)],
    [Math.round((quad[1][0] + quad[2][0]) / 2), Math.round((quad[1][1] + quad[2][1]) / 2)],
    [Math.round((quad[3][0] + quad[2][0]) / 2), Math.round((quad[3][1] + quad[2][1]) / 2)],
    [Math.round((quad[0][0] + quad[3][0]) / 2), Math.round((quad[0][1] + quad[3][1]) / 2)]
  ];
  const mids =
    Array.isArray(parsed.tableMids) && parsed.tableMids.length === 4
      ? parsed.tableMids.map(p => [clamp1000(p[0]), clamp1000(p[1])])
      : defaultMids;

  let colSplits = Array.from({ length: totalCols + 1 }, (_, i) => Number((i / totalCols).toFixed(4)));
  if (Array.isArray(parsed.colSplits) && parsed.colSplits.length === totalCols + 1) {
    const nums = parsed.colSplits.map(v => Math.max(0, Math.min(1, Number(v) || 0)));
    nums[0] = 0;
    nums[totalCols] = 1;
    if (nums.every((v, idx) => idx === 0 || v > nums[idx - 1] + 0.01)) {
      colSplits = nums.map(v => Number(v.toFixed(4)));
    }
  } else if (Array.isArray(runnerLayout?.colSplits) && runnerLayout.colSplits.length === totalCols + 1) {
    colSplits = runnerLayout.colSplits;
  }

  return {
    rotationNeededDeg: [0, 90, 180, 270].includes(Number(parsed.rotationNeededDeg)) ? Number(parsed.rotationNeededDeg) : 0,
    totalCols,
    rowsPerCol,
    tableQuad: quad,
    tableMids: mids,
    colSplits
  };
}

/**
 * Applies deterministic post-OCR corrections based on previously learned rules.
 */
function applyLearnedCorrectionsToRow(item, learnedRules = [], customerName = '') {
  if (!Array.isArray(learnedRules) || learnedRules.length === 0) return item;

  let numText = String(item.numText || '').trim();
  let amtText = String(item.amtText || '').trim();
  let appliedNote = item.note || '';

  for (const rule of learnedRules) {
    const matchesCustomer =
      !rule.customerName ||
      rule.customerName === 'ทุกสาย (Global)' ||
      rule.customerName === customerName;
    if (!matchesCustomer) continue;

    if (rule.field === 'numText' && numText === rule.wrongText) {
      numText = rule.correctText;
      appliedNote = appliedNote
        ? `${appliedNote} | 🧠 แก้อัตโนมัติจากความจำ AI (${rule.wrongText}➔${rule.correctText})`
        : `🧠 แก้อัตโนมัติจากความจำ AI (${rule.wrongText}➔${rule.correctText})`;
    } else if (rule.field === 'amtText' && amtText === rule.wrongText) {
      amtText = rule.correctText;
      appliedNote = appliedNote
        ? `${appliedNote} | 🧠 แก้อัตโนมัติจากความจำ AI (${rule.wrongText}➔${rule.correctText})`
        : `🧠 แก้อัตโนมัติจากความจำ AI (${rule.wrongText}➔${rule.correctText})`;
    }
  }

  return {
    ...item,
    numText,
    amtText,
    note: appliedNote
  };
}

function inferCategoryHint(item = {}) {
  const rawHint = String(item.categoryHint || '').trim();
  const header = String(item.colHeader || '').trim();
  if (rawHint === '3_four_times' || /4\s*ครั้ง|สี่\s*ครั้ง|4\s*ค\.?$/.test(header)) return '3_four_times';
  if (rawHint === '3_toad' || /โต๊ด/.test(header)) return '3_toad';
  if (rawHint === '2_top_bottom' || rawHint === '2_top_bottom_split' || /บ[\.\-\s]?ล|บน[\.\-\s]?ล่าง/.test(header)) return '2_top_bottom';
  if (rawHint === '2_bottom_top' || rawHint === '2_bottom_top_split' || /ล[\.\-\s]?บ|ล่าง[\.\-\s]?บน|ลบ/.test(header)) return '2_bottom_top';
  if (rawHint === '2_bottom' || /^(?:2\s*(?:ตัว)?)?\s*ล่าง$/.test(header)) return '2_bottom';
  if (rawHint === '2_top' || /^(?:2\s*(?:ตัว)?)?\s*บน$/.test(header)) return '2_top';
  return rawHint || '3_top';
}

async function callGeminiVisionAPI({
  base64Image,
  mimeType = 'image/jpeg',
  apiKey,
  model = 'gemini-3.1-pro-preview',
  customPrompt = '',
  learnedMemoryPrompt = '',
  thinkingLevel = 'low',
  timeoutMs = 45000,
  hasSavedGeometry = false
}) {
  const resolvedModel = resolveGeminiModel(model);
  const safeMime = sanitizeImageMimeType(mimeType);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(resolvedModel)}:generateContent`;

  const cleanBase64 = String(base64Image || '').replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');

  const makeBody = includeThinking => {
    const generationConfig = {
      temperature: 0.1,
      responseMimeType: 'application/json',
      responseSchema: RESPONSE_SCHEMA
    };
    if (includeThinking && thinkingLevel === 'low') {
      if (/^gemini-3/i.test(resolvedModel)) {
        generationConfig.thinkingConfig = { thinkingLevel: 'LOW' };
      } else if (/^gemini-2\.5-flash/i.test(resolvedModel)) {
        generationConfig.thinkingConfig = { thinkingBudget: 512 };
      }
    }
    return {
      systemInstruction: {
        parts: [{ text: LOTTERY_OCR_SYSTEM_PROMPT + learnedMemoryPrompt }]
      },
      contents: [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType: safeMime,
                data: cleanBase64
              }
            },
            {
              text:
                customPrompt ||
                `อ่านข้อมูลโพยหวยทุกคอลัมน์และทุกแถวอย่างละเอียด ห้ามข้ามแม้แต่แถวเดียว ใส่หัวข้อและประเภทคอลัมน์ไว้ใน columns[] (ไม่ต้องใส่ซ้ำทุกแถว) และส่ง box2d/note เฉพาะแถวที่ needsReview=true${hasSavedGeometry ? ' (โครงตารางของสายนี้บันทึกไว้แล้ว ข้าม tableQuad/tableMids/colSplits/tableBox ได้เลย)' : ''}`
            }
          ]
        }
      ],
      generationConfig
    };
  };

  const runFetch = async includeThinking => {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify(makeBody(includeThinking)),
      signal: AbortSignal.timeout(timeoutMs)
    });

    if (!response.ok) {
      const errJson = await response.json().catch(() => null);
      const rawMsg = errJson?.error?.message || (await response.text().catch(() => '')) || `HTTP ${response.status}`;
      const err = new Error(`Gemini API Error (${response.status}): ${sanitizeGeminiErrorText(rawMsg)}`);
      err.statusCode = response.status;
      err.rawMessage = rawMsg;
      throw err;
    }
    return response.json();
  };

  let data;
  try {
    data = await runFetch(true);
  } catch (err) {
    if (
      err?.statusCode === 400 &&
      /thinkingConfig|thinkingLevel|thinkingBudget/i.test(String(err.rawMessage || err.message || ''))
    ) {
      data = await runFetch(false);
    } else {
      throw err;
    }
  }

  const textOutput = data?.candidates?.[0]?.content?.parts?.find(p => p.text)?.text;
  if (!textOutput) {
    throw new Error('Gemini API ไม่ได้ส่งผลลัพธ์ JSON กลับมา');
  }

  const parsed = JSON.parse(textOutput);
  const usage = data?.usageMetadata || {};
  return { parsed, usage, modelUsed: resolvedModel };
}

function isRetryableGeminiError(err) {
  if (!err) return false;
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return true;
  const code = Number(err.statusCode) || 0;
  if ([429, 500, 502, 503, 504].includes(code)) return true;
  const msg = String(err.message || '');
  return /429|500|502|503|504|timeout|timed out|aborted|overloaded|unavailable|RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(msg);
}

async function callGeminiVisionWithFallback({ candidates, ...opts }) {
  const uniqueModels = [];
  for (const m of candidates || []) {
    const rm = resolveGeminiModel(m);
    if (rm && !uniqueModels.includes(rm)) uniqueModels.push(rm);
  }
  if (uniqueModels.length === 0) uniqueModels.push('gemini-3-flash-preview');

  let lastErr = null;
  for (let i = 0; i < uniqueModels.length; i++) {
    try {
      return await callGeminiVisionAPI({ ...opts, model: uniqueModels[i] });
    } catch (err) {
      lastErr = err;
      const hasNext = i < uniqueModels.length - 1;
      if (!hasNext || !isRetryableGeminiError(err)) {
        throw err;
      }
    }
  }
  throw lastErr || new Error('Gemini API call failed');
}

function sanitizeOpenAiBaseUrl(rawUrl) {
  const cleaned = String(rawUrl || 'https://api.deepseek.com/v1').trim().replace(/\/+$/, '');
  if (!/^https:\/\/[a-zA-Z0-9.-]+(?::\d+)?(?:\/[^\s]*)?$/.test(cleaned)) {
    return 'https://api.deepseek.com/v1';
  }
  return cleaned;
}

async function callDeepSeekVisionAPI({
  base64Image,
  mimeType = 'image/jpeg',
  apiKey,
  baseUrl = 'https://api.deepseek.com/v1',
  model = 'deepseek-flash',
  learnedMemoryPrompt = '',
  timeoutMs = 50000,
  hasSavedGeometry = false
}) {
  const safeBaseUrl = sanitizeOpenAiBaseUrl(baseUrl);
  const safeModel = String(model || 'deepseek-flash').trim() || 'deepseek-flash';
  const safeMime = sanitizeImageMimeType(mimeType);
  const cleanBase64 = String(base64Image || '').replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');

  const userPromptText =
    'กรุณาตรวจสอบภาพนี้ก่อนว่าเป็นโพยหวยจริง, สลิปโอนเงิน, หรือรูปทั่วไป ' +
    'หากเป็นโพยหวยให้อ่านทุกคอลัมน์และทุกแถว ส่งหัวคอลัมน์ไว้ใน columns[] ครั้งเดียว (ไม่ต้องซ้ำใน items[]) ' +
    'แถวปกติไม่ต้องส่ง needsReview/note/box2d/confidence ให้ส่งเฉพาะแถวที่ขีดฆ่าหรือก้ำกึ่ง' +
    (hasSavedGeometry ? ' (ข้ามพิกัดกรอบตาราง tableQuad/tableMids/colSplits เพราะมีพิกัดเดิมแล้ว)' : '');

  const systemText =
    LOTTERY_OCR_SYSTEM_PROMPT +
    learnedMemoryPrompt +
    '\n\nตอบกลับเป็น JSON object เท่านั้น (ห้ามใส่ข้อความอื่นหรือ markdown) โดยมีโครงสร้างคีย์: ' +
    '{"isLotterySlip": true/false, "imageCategory": "lottery_slip|bank_transfer_slip|food_or_product|chat_screenshot|other_non_lottery", ' +
    '"nonLotteryReason": "", "transferSlip": {"amount": 0, "bankName": "", "transferDate": "", "transferTime": "", "refNo": "", "senderName": "", "receiverName": "", "note": ""}, ' +
    '"rotationNeededDeg": 0, "sheetDate": "", "sheetPage": "1", "rowsPerCol": 30, ' +
    '"columns": [{"col": 1, "colHeader": "ห.ท.1", "categoryHint": "3_top"}], ' +
    '"columnSubtotals": [{"col": 1, "writtenTotal": 0}], ' +
    '"items": [{"col": 1, "row": 1, "numText": "581", "amtText": "11×10"}]}';

  const res = await fetch(`${safeBaseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: safeModel,
      temperature: 0.1,
      max_tokens: 8192,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemText },
        {
          role: 'user',
          content: [
            { type: 'text', text: userPromptText },
            { type: 'image_url', image_url: { url: `data:${safeMime};base64,${cleanBase64}` } }
          ]
        }
      ]
    }),
    signal: AbortSignal.timeout(timeoutMs)
  });

  if (!res.ok) {
    const errTxt = await res.text().catch(() => '');
    throw new Error(`DeepSeek API HTTP ${res.status}: ${errTxt.slice(0, 220)}`);
  }

  const data = await res.json();
  let rawText = String(data?.choices?.[0]?.message?.content || '').trim();
  if (!rawText) {
    throw new Error('DeepSeek API returned empty content');
  }
  rawText = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const parsed = JSON.parse(rawText);
  const rawUsage = data?.usage || {};
  const usage = {
    promptTokenCount: Number(rawUsage.prompt_tokens) || 0,
    candidatesTokenCount: Number(rawUsage.completion_tokens) || 0
  };
  return { parsed, usage, modelUsed: safeModel };
}

let balancedProviderCounter = 0;

function buildValidatedOcrPayload({ parsed, usage = {}, modelUsed, settings, learnedRules, customerName, runnerLayout }) {
  let sheetDate = parsed.sheetDate || '16/11';
  const sheetPage = parsed.sheetPage || '1';
  const isLotterySlip = parsed.isLotterySlip !== false;
  const imageCategory = parsed.imageCategory || (isLotterySlip ? 'lottery_slip' : 'other_non_lottery');
  const nonLotteryReason = parsed.nonLotteryReason || '';
  const parsedTransferSlip = parsed.transferSlip && typeof parsed.transferSlip === 'object' ? parsed.transferSlip : null;

  let rotationNeededDeg = 0;
  const rawRot = Number(parsed.rotationNeededDeg);
  if ([0, 90, 180, 270].includes(rawRot)) {
    rotationNeededDeg = rawRot;
  }

  let parsedTableBox = Array.isArray(parsed.tableBox) && parsed.tableBox.length === 4 ? parsed.tableBox : [141, 142, 914, 975];
  let parsedTableQuad = Array.isArray(runnerLayout?.tableQuad) ? runnerLayout.tableQuad : null;
  let parsedTableMids = Array.isArray(runnerLayout?.tableMids) ? runnerLayout.tableMids : null;
  let parsedColSplits = Array.isArray(runnerLayout?.colSplits) ? runnerLayout.colSplits : null;
  const clamp1000 = n => Math.max(0, Math.min(1000, Math.round(Number(n) || 0)));

  if (Array.isArray(parsed.tableQuad) && parsed.tableQuad.length === 4 && parsed.tableQuad.every(p => Array.isArray(p) && p.length === 2)) {
    parsedTableQuad = parsed.tableQuad.map(p => [clamp1000(p[0]), clamp1000(p[1])]);
    const xs = parsedTableQuad.map(p => p[0]);
    const ys = parsedTableQuad.map(p => p[1]);
    parsedTableBox = [Math.min(...ys), Math.min(...xs), Math.max(...ys), Math.max(...xs)];
  }
  if (Array.isArray(parsed.tableMids) && parsed.tableMids.length === 4 && parsed.tableMids.every(p => Array.isArray(p) && p.length === 2)) {
    parsedTableMids = parsed.tableMids.map(p => [clamp1000(p[0]), clamp1000(p[1])]);
  }
  if (Array.isArray(parsed.colSplits) && parsed.colSplits.length >= 2) {
    const nums = parsed.colSplits.map(v => Math.max(0, Math.min(1, Number(v) || 0)));
    nums[0] = 0;
    nums[nums.length - 1] = 1;
    if (nums.every((v, idx) => idx === 0 || v > nums[idx - 1] + 0.01)) {
      parsedColSplits = nums.map(v => Number(v.toFixed(4)));
    }
  }

  let parsedColumnSubtotals = [];
  if (Array.isArray(parsed.columnSubtotals)) {
    parsedColumnSubtotals = parsed.columnSubtotals
      .map(cs => ({ col: Math.max(1, Number(cs.col) || 1), writtenTotal: Number(cs.writtenTotal) || 0 }))
      .filter(cs => cs.writtenTotal > 0);
  }

  const colMetaMap = new Map();
  if (Array.isArray(parsed.columns)) {
    for (const c of parsed.columns) {
      const colKey = Math.max(1, Number(c?.col) || 1);
      colMetaMap.set(colKey, {
        colHeader: c?.colHeader || '',
        categoryHint: c?.categoryHint || ''
      });
    }
  }
  const runningMetaByCol = new Map(colMetaMap);

  const rawItems = parsed.items || [];
  let lowConfidenceCount = 0;
  const validatedItems = rawItems.map(rawIt => {
    if (rawIt.confidence !== undefined && Number(rawIt.confidence) < 0.88) lowConfidenceCount += 1;
    const colKey = Math.max(1, Number(rawIt.col) || 1);
    const prevColMeta = runningMetaByCol.get(colKey) || {};
    const resolvedColHeader = rawIt.colHeader || prevColMeta.colHeader || '';
    const resolvedCategoryHint = rawIt.categoryHint || prevColMeta.categoryHint || '';
    if (rawIt.colHeader || rawIt.categoryHint) {
      runningMetaByCol.set(colKey, {
        colHeader: resolvedColHeader,
        categoryHint: resolvedCategoryHint
      });
    }
    const mergedRaw = {
      ...rawIt,
      colHeader: resolvedColHeader,
      categoryHint: resolvedCategoryHint
    };
    const item = applyLearnedCorrectionsToRow(mergedRaw, learnedRules, customerName);
    const categoryHint = inferCategoryHint(item);
    const parsedRow = parseAndValidateRow(
      {
        col: item.col || 1,
        row: item.row || 1,
        colHeader: item.colHeader || '',
        categoryHint,
        numText: item.numText || '',
        amtText: item.amtText || '',
        confidence: item.confidence ?? 0.96,
        needsReview: Boolean(item.needsReview),
        note: item.note || ''
      },
      settings
    );
    return {
      ...parsedRow,
      colHeader: item.colHeader || parsedRow.colHeader || '',
      categoryHint,
      box2d: Array.isArray(rawIt.box2d) && rawIt.box2d.length === 4 ? rawIt.box2d : null,
      ocrOriginalNumText: parsedRow.numText,
      ocrOriginalAmtText: parsedRow.amtText
    };
  });

  const colSumMap = new Map();
  for (const it of validatedItems) {
    const colKey = Number(it.col) || 1;
    colSumMap.set(colKey, (colSumMap.get(colKey) || 0) + (Number(it.rowTotalMoney) || 0));
  }
  const subtotalMismatchCount = parsedColumnSubtotals.filter(
    cs => Math.abs((colSumMap.get(cs.col) || 0) - cs.writtenTotal) >= 1
  ).length;
  const reviewCount = validatedItems.filter(it => it.needsReview).length;

  const totalInputTokens = usage.promptTokenCount || 0;
  const totalOutputTokens = usage.candidatesTokenCount || 0;
  const isDeepSeek = /deepseek/i.test(String(modelUsed || ''));
  const isFlash = /flash/i.test(String(modelUsed || ''));
  const inputCostUSD = (totalInputTokens / 1_000_000) * (isDeepSeek ? 0.07 : (isFlash ? 0.3 : 1.25));
  const outputCostUSD = (totalOutputTokens / 1_000_000) * (isDeepSeek ? 0.28 : (isFlash ? 2.5 : 10.0));
  const estimatedCostTHB = +((inputCostUSD + outputCostUSD) * 34.5).toFixed(4);

  if (!isLotterySlip || (imageCategory && imageCategory !== 'lottery_slip')) {
    return {
      mode: 'live_gemini',
      modelUsed,
      rawModelUsed: modelUsed,
      isLotterySlip: false,
      imageCategory: imageCategory || 'other_non_lottery',
      nonLotteryReason: nonLotteryReason || 'ภาพนี้ไม่ใช่โพยหวย',
      transferSlip: parsedTransferSlip,
      learnedRulesApplied: learnedRules.length,
      sheetDate,
      sheetPage,
      rotationNeededDeg,
      items: [],
      reviewCount: 0,
      lowConfidenceCount: 0,
      subtotalMismatchCount: 0,
      usage: {
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
        estimatedCostTHB
      }
    };
  }

  return {
    mode: 'live_gemini',
    modelUsed,
    rawModelUsed: modelUsed,
    isLotterySlip: true,
    imageCategory: 'lottery_slip',
    nonLotteryReason: '',
    learnedRulesApplied: learnedRules.length,
    sheetDate,
    sheetPage,
    rotationNeededDeg,
    tableBox: parsedTableBox,
    tableQuad: parsedTableQuad,
    tableMids: parsedTableMids,
    colSplits: parsedColSplits,
    columnSubtotals: parsedColumnSubtotals,
    items: validatedItems,
    reviewCount,
    lowConfidenceCount,
    subtotalMismatchCount,
    usage: {
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      estimatedCostTHB
    }
  };
}

async function analyzeSlipImage({
  base64Image,
  columnSlices,
  useFullImage = true,
  mimeType = 'image/jpeg',
  settings = {},
  learnedRules = [],
  customerName = '',
  runnerLayout = null,
  allowDemoFallback = false,
  onStageChange = null,
  forceProvider = ''
}) {
  const apiKey = (settings.geminiApiKey || process.env.GEMINI_API_KEY || '').trim();
  const deepseekApiKey = (settings.deepseekApiKey || process.env.DEEPSEEK_API_KEY || '').trim();
  const deepseekBaseUrl = sanitizeOpenAiBaseUrl(settings.deepseekBaseUrl || process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com/v1');
  const deepseekModel = String(settings.deepseekModel || 'deepseek-flash').trim() || 'deepseek-flash';
  const aiProviderMode = ['gemini_primary', 'deepseek_primary', 'deepseek_to_gemini', 'balanced'].includes(settings.aiProviderMode)
    ? settings.aiProviderMode
    : 'gemini_primary';

  const model = resolveGeminiModel(settings.geminiModel);
  const pipelineMode = ['flash_only', 'fast_two_stage', 'pro_only'].includes(settings.ocrPipelineMode)
    ? settings.ocrPipelineMode
    : 'fast_two_stage';
  const hasSavedGeometry = Boolean(Array.isArray(runnerLayout?.tableQuad) && runnerLayout.tableQuad.length === 4);
  const learnedMemoryPrompt = buildLearnedMemoryPrompt(learnedRules, customerName) + buildRunnerLayoutPrompt(runnerLayout, customerName);

  const runDeepSeekPass = async (tagLabel = '🐋 DeepSeek Vision') => {
    if (typeof onStageChange === 'function') {
      onStageChange({ stage: 'deepseek_reader', label: `${tagLabel} (${deepseekModel})` });
    }
    const dsRes = await callDeepSeekVisionAPI({
      base64Image,
      mimeType,
      apiKey: deepseekApiKey,
      baseUrl: deepseekBaseUrl,
      model: deepseekModel,
      learnedMemoryPrompt,
      timeoutMs: 50000,
      hasSavedGeometry
    });
    const dsPayload = buildValidatedOcrPayload({
      parsed: dsRes.parsed,
      usage: dsRes.usage,
      modelUsed: dsRes.modelUsed,
      settings,
      learnedRules,
      customerName,
      runnerLayout
    });
    return { ...dsPayload, modelUsed: `${dsPayload.rawModelUsed} ${tagLabel}` };
  };

  if (forceProvider === 'deepseek') {
    if (!deepseekApiKey) {
      throw new Error('ยังไม่ได้ตั้งค่า DeepSeek API Key ในหน้าตั้งค่า');
    }
    return await runDeepSeekPass('🐋 (DeepSeek)');
  }

  // Hybrid 2-Stage: DeepSeek (Stage 1 cheap/fast) -> Gemini Pro (Stage 2 reviewer on mismatch/warnings)
  if (forceProvider !== 'gemini' && aiProviderMode === 'deepseek_to_gemini' && deepseekApiKey) {
    try {
      const dsStage1 = await runDeepSeekPass('🐋 (ด่าน 1 DeepSeek)');
      if (!dsStage1.isLotterySlip || (dsStage1.imageCategory && dsStage1.imageCategory !== 'lottery_slip')) {
        return dsStage1;
      }
      const needsGeminiReview =
        dsStage1.items.length === 0 ||
        dsStage1.subtotalMismatchCount > 0 ||
        dsStage1.reviewCount >= 3 ||
        dsStage1.lowConfidenceCount >= 3;

      if (!needsGeminiReview || !apiKey) {
        return { ...dsStage1, modelUsed: `${dsStage1.rawModelUsed} 🐋 (ด่าน 1 ผ่าน)` };
      }

      if (typeof onStageChange === 'function') {
        onStageChange({ stage: 'deep_reviewer', label: '🎯 ด่าน 2: Gemini Pro ตรวจซ้ำ' });
      }
      const preferredPro = /flash/i.test(model) ? 'gemini-3.1-pro-preview' : model;
      try {
        const proRes = await callGeminiVisionWithFallback({
          candidates: [preferredPro, 'gemini-2.5-pro'],
          base64Image,
          mimeType,
          apiKey,
          learnedMemoryPrompt,
          thinkingLevel: 'low',
          timeoutMs: 52000,
          hasSavedGeometry
        });
        const stage2 = buildValidatedOcrPayload({
          parsed: proRes.parsed,
          usage: proRes.usage,
          modelUsed: proRes.modelUsed,
          settings,
          learnedRules,
          customerName,
          runnerLayout
        });
        const mergedUsage = {
          inputTokens: (dsStage1.usage?.inputTokens || 0) + (stage2.usage?.inputTokens || 0),
          outputTokens: (dsStage1.usage?.outputTokens || 0) + (stage2.usage?.outputTokens || 0),
          estimatedCostTHB: +((dsStage1.usage?.estimatedCostTHB || 0) + (stage2.usage?.estimatedCostTHB || 0)).toFixed(4)
        };
        if ((stage2.isLotterySlip && stage2.items.length > 0) || (!stage2.isLotterySlip && dsStage1.items.length === 0)) {
          return {
            ...stage2,
            modelUsed: `${stage2.rawModelUsed} 🎯 (ด่าน 2 Gemini ตรวจซ้ำ)`,
            usage: mergedUsage
          };
        }
        return { ...dsStage1, usage: mergedUsage };
      } catch {
        return { ...dsStage1, modelUsed: `${dsStage1.rawModelUsed} 🐋 (ด่าน 1 — Gemini ช้า/ข้าม)` };
      }
    } catch (dsErr) {
      if (!apiKey) throw dsErr;
      console.warn('DeepSeek Stage 1 failed, falling back to Gemini:', dsErr?.message || dsErr);
    }
  }

  let pickDeepSeekFirst = false;
  if (forceProvider !== 'gemini' && deepseekApiKey) {
    if (!apiKey || aiProviderMode === 'deepseek_primary') {
      pickDeepSeekFirst = true;
    } else if (aiProviderMode === 'balanced') {
      balancedProviderCounter = (balancedProviderCounter + 1) % 2;
      pickDeepSeekFirst = balancedProviderCounter === 1;
    }
  }

  if (pickDeepSeekFirst) {
    try {
      return await runDeepSeekPass(aiProviderMode === 'balanced' ? '🐋 (แบ่งคิว DeepSeek)' : '🐋 (DeepSeek หลัก)');
    } catch (dsErr) {
      if (!apiKey) throw dsErr;
      console.warn('DeepSeek OCR failed, falling back to Gemini:', dsErr?.message || dsErr);
    }
  }

  if (apiKey) {
    try {
    if (!useFullImage && Array.isArray(columnSlices) && columnSlices.length === 4) {
      let rawItems = [];
      let totalInputTokens = 0;
      let totalOutputTokens = 0;
      const colPromises = columnSlices.map((colBase64, idx) => {
        const colNum = idx + 1;
        return callGeminiVisionAPI({
          base64Image: colBase64,
          mimeType: 'image/jpeg',
          apiKey,
          model,
          learnedMemoryPrompt,
          customPrompt: `ภาพนี้คือคอลัมน์ที่ ${colNum} ของโพยหวย (มีแถวที่ 1 ถึง 30) ของ "${customerName || 'เด็กโพย'}" กรุณาอ่านตัวเลขช่องซ้ายและจำนวนเงินช่องขวาของคอลัมน์ที่ ${colNum} ให้ครบทั้ง 30 แถว โดยกำหนด col = ${colNum} และ row = 1 ถึง 30 ตามลำดับ`
        });
      });

      const colResults = await Promise.all(colPromises);
      for (let i = 0; i < colResults.length; i++) {
        const colNum = i + 1;
        const { parsed, usage } = colResults[i];
        totalInputTokens += usage.promptTokenCount || 0;
        totalOutputTokens += usage.candidatesTokenCount || 0;
        for (const it of parsed.items || []) {
          rawItems.push({ ...it, col: colNum });
        }
      }
      return buildValidatedOcrPayload({
        parsed: { items: rawItems, isLotterySlip: true, imageCategory: 'lottery_slip' },
        usage: { promptTokenCount: totalInputTokens, candidatesTokenCount: totalOutputTokens },
        modelUsed: model,
        settings,
        learnedRules,
        customerName,
        runnerLayout
      });
    }

    if (pipelineMode === 'flash_only' || pipelineMode === 'fast_two_stage') {
      if (typeof onStageChange === 'function') {
        onStageChange({
          stage: 'fast_reader',
          label: pipelineMode === 'flash_only' ? '💸 โหมดประหยัด: Flash ล้วน' : '⚡ ด่าน 1: Fast Reader (Flash)'
        });
      }
      const fastRes = await callGeminiVisionWithFallback({
        candidates: ['gemini-3-flash-preview', 'gemini-2.5-flash'],
        base64Image,
        mimeType,
        apiKey,
        learnedMemoryPrompt,
        thinkingLevel: 'low',
        timeoutMs: 32000,
        hasSavedGeometry
      });
      const stage1 = buildValidatedOcrPayload({
        parsed: fastRes.parsed,
        usage: fastRes.usage,
        modelUsed: fastRes.modelUsed,
        settings,
        learnedRules,
        customerName,
        runnerLayout
      });

      if (pipelineMode === 'flash_only') {
        return { ...stage1, modelUsed: `${stage1.rawModelUsed} 💸 (Flash ล้วน)` };
      }

      if (!stage1.isLotterySlip || (stage1.imageCategory && stage1.imageCategory !== 'lottery_slip')) {
        return { ...stage1, modelUsed: `${stage1.rawModelUsed} ⚡ (ด่าน 1)` };
      }

      const needsEscalation =
        stage1.items.length === 0 ||
        stage1.subtotalMismatchCount > 0 ||
        stage1.reviewCount >= 5 ||
        stage1.lowConfidenceCount >= 5;

      if (!needsEscalation) {
        return { ...stage1, modelUsed: `${stage1.rawModelUsed} ⚡ (ด่าน 1 ผ่าน)` };
      }

      if (typeof onStageChange === 'function') {
        onStageChange({ stage: 'deep_reviewer', label: '🎯 ด่าน 2: Deep Reviewer (Pro ตรวจซ้ำ)' });
      }
      const preferredPro = /flash/i.test(model) ? 'gemini-3.1-pro-preview' : model;
      try {
        const proRes = await callGeminiVisionWithFallback({
          candidates: [preferredPro, 'gemini-2.5-pro'],
          base64Image,
          mimeType,
          apiKey,
          learnedMemoryPrompt,
          thinkingLevel: 'low',
          timeoutMs: 52000,
          hasSavedGeometry
        });
        const stage2 = buildValidatedOcrPayload({
          parsed: proRes.parsed,
          usage: proRes.usage,
          modelUsed: proRes.modelUsed,
          settings,
          learnedRules,
          customerName,
          runnerLayout
        });
        const mergedUsage = {
          inputTokens: (stage1.usage?.inputTokens || 0) + (stage2.usage?.inputTokens || 0),
          outputTokens: (stage1.usage?.outputTokens || 0) + (stage2.usage?.outputTokens || 0),
          estimatedCostTHB: +((stage1.usage?.estimatedCostTHB || 0) + (stage2.usage?.estimatedCostTHB || 0)).toFixed(4)
        };
        if ((stage2.isLotterySlip && stage2.items.length > 0) || (!stage2.isLotterySlip && stage1.items.length === 0)) {
          return {
            ...stage2,
            modelUsed: `${stage2.rawModelUsed} 🎯 (ด่าน 2 Pro)`,
            usage: mergedUsage
          };
        }
        return {
          ...stage1,
          modelUsed: `${stage1.rawModelUsed} ⚡ (ด่าน 1)`,
          usage: mergedUsage
        };
      } catch {
        return { ...stage1, modelUsed: `${stage1.rawModelUsed} ⚡ (ด่าน 1 — Pro ช้า/ข้าม)` };
      }
    }

    if (typeof onStageChange === 'function') {
      onStageChange({ stage: 'pro_only', label: '🎯 โหมด Pro ล้วน' });
    }
    const proOnlyRes = await callGeminiVisionWithFallback({
      candidates: [model, 'gemini-2.5-pro', 'gemini-3-flash-preview'],
      base64Image,
      mimeType,
      apiKey,
      learnedMemoryPrompt,
      thinkingLevel: 'low',
      timeoutMs: 52000,
      hasSavedGeometry
    });
    return buildValidatedOcrPayload({
      parsed: proOnlyRes.parsed,
      usage: proOnlyRes.usage,
      modelUsed: proOnlyRes.modelUsed,
      settings,
      learnedRules,
      customerName,
      runnerLayout
    });
    } catch (geminiErr) {
      if (!pickDeepSeekFirst && forceProvider !== 'gemini' && deepseekApiKey) {
        console.warn('Gemini OCR failed, falling back to DeepSeek:', geminiErr?.message || geminiErr);
        return await runDeepSeekPass('🐋 (DeepSeek สำรอง)');
      }
      throw geminiErr;
    }
  }

  if (!allowDemoFallback) {
    return {
      mode: 'missing_api_key',
      modelUsed: 'รอตั้งค่า Gemini API Key',
      learnedRulesApplied: learnedRules.length,
      sheetDate: '',
      sheetPage: '1',
      rotationNeededDeg: 0,
      items: [],
      error: 'ยังไม่ได้ตั้งค่า Gemini API Key ในเมนู 7. ตั้งค่า ➔ 2. โมเดล AI & รหัส API'
    };
  }

  // Fallback Demo Simulation Mode
  const simulatedItems = [];
  for (const colStr of ['1', '2', '3', '4']) {
    const col = parseInt(colStr, 10);
    for (const r of RAW_COLUMNS_16_11[col]) {
      const itemWithMemory = applyLearnedCorrectionsToRow(
        { col, row: r.row, numText: r.numText, amtText: r.amtText, note: r.note || '', needsReview: Boolean(r.needsReview) },
        learnedRules,
        customerName
      );
      const parsedRow = parseAndValidateRow(
        {
          col,
          row: r.row,
          numText: itemWithMemory.numText,
          amtText: itemWithMemory.amtText,
          note: itemWithMemory.note || '',
          needsReview: Boolean(itemWithMemory.needsReview),
          confidence: itemWithMemory.needsReview ? 0.86 : 0.99
        },
        settings
      );
      simulatedItems.push({
        ...parsedRow,
        ocrOriginalNumText: parsedRow.numText,
        ocrOriginalAmtText: parsedRow.amtText
      });
    }
  }

  return {
    mode: 'demo_simulation',
    modelUsed: `${model} (พร้อมความจำ AI สะสม ${learnedRules.length} กฎ)`,
    learnedRulesApplied: learnedRules.length,
    sheetDate: '16/11',
    sheetPage: '1',
    items: simulatedItems,
    usage: {
      inputTokens: 1850,
      outputTokens: 4200,
      estimatedCostTHB: 0.24
    }
  };
}

const RESTRICTED_NOTICE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    isRestrictedNotice: {
      type: 'BOOLEAN',
      description: 'true หากในภาพมีตัวเลขเลขอั้นหรือเลขปิดรับจากเจ้ามือ, false หากไม่พบตัวเลขหวย'
    },
    summary: {
      type: 'STRING',
      description: 'สรุปสั้นๆ ภาษาไทยว่าใบประกาศอั้นอะไรบ้าง เช่น "อั้น 2 ตัว 6 ชุด (จ่าย 50%) และ 3 ตัว 2 ชุด (ปิดรับ 0%)"'
    },
    groups: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          label: { type: 'STRING', description: 'ชื่อหมวดในใบประกาศ เช่น "2 ตัวจ่ายครึ่ง", "3 ตัวปิดรับ", "เลขอั้น 50%"' },
          payoutPercent: { type: 'INTEGER', description: '50 = จ่ายครึ่ง, 0 = ปิดรับ/ไม่รับ, 70 = จ่าย 70%' },
          expandPermutations: {
            type: 'BOOLEAN',
            description: 'true ถ้าหัวข้อหรือข้อความในกลุ่มนี้ระบุว่า ไป-กลับ / กลับ / 6 กลับ / 3 กลับ / กลับทุกประตู'
          },
          numbers: {
            type: 'ARRAY',
            description: 'รายการเลข 2 หลัก หรือ 3 หลัก ที่อยู่ในกลุ่มนี้ (เก็บเลข 0 นำหน้า เช่น "09", "072")',
            items: { type: 'STRING' }
          }
        },
        required: ['label', 'payoutPercent', 'numbers']
      }
    }
  },
  required: ['isRestrictedNotice', 'groups']
};

async function extractRestrictedNumbersWithGemini({ base64Image, mimeType = 'image/jpeg', settings = {} }) {
  const apiKey = (settings.geminiApiKey || process.env.GEMINI_API_KEY || '').trim();
  const model = resolveGeminiModel(settings.geminiModel);
  const safeMime = sanitizeImageMimeType(mimeType);
  if (!apiKey) {
    throw new Error('ยังไม่ได้ตั้งค่า Gemini API Key ในเมนู 7. ตั้งค่า ➔ 2. โมเดล AI & รหัส API');
  }

  const cleanBase64 = String(base64Image || '').replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const systemPrompt = [
    'คุณคือระบบ AI OCR ผู้เชี่ยวชาญการอ่าน "ใบประกาศเลขอั้น / เลขปิดรับ / จ่ายครึ่ง" จากเจ้ามือหวยไทย ทั้งแบบภาพกราฟิก ข้อความแคปหน้าจอแชท LINE และลายมือเขียน',
    'กติกาการดึงตัวเลขอย่างแม่นยำ:',
    '1. ดึงเฉพาะตัวเลขแทงหวย 2 หลัก (00-99) และ 3 หลัก (000-999) ที่เป็นเลขอั้น/ปิดรับ โดยรักษาเลข 0 นำหน้าไว้ครบ (เช่น "09", "072")',
    '2. ห้ามดึงเลขวันที่ (เช่น 1/12/69, 16/11, 2569), เวลา (14:00), เบอร์โทรศัพท์, ราคาจ่าย (500, 550, 65, 70, 100), หรือเลขเปอร์เซ็นต์ (50%, 0%) มาปะปนเป็นเลขอั้น',
    '3. จำแนกอัตราจ่าย (payoutPercent) ตามหัวข้อในรูป:',
    '   - "จ่ายครึ่ง" / "ครึ่งราคา" / "50%" / "อั้นครึ่ง" / "อั้น" (ไม่ระบุเรท) ➔ payoutPercent = 50',
    '   - "ปิดรับ" / "ไม่รับ" / "งดรับ" / "เต็ม" / "ตัด" / "0%" ➔ payoutPercent = 0',
    '   - "จ่าย 70%" / "70%" ➔ payoutPercent = 70',
    '4. หากเขียนแบบคู่สลับ เช่น "19/91" หรือ "19-91" หรือ "19*91" ให้แยกเป็น "19" และ "91" ครบทั้งคู่',
    '5. หากหัวข้อระบุว่า "ไป-กลับ", "กลับด้วย", "3 กลับ", "6 กลับ", "กลับทุกประตู" ให้ตั้ง expandPermutations = true ในกลุ่มนั้น'
  ].join('\n');

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType: safeMime, data: cleanBase64 } },
            { text: 'อ่านตัวเลขเลขอั้น/เลขปิดรับทั้งหมดจากภาพนี้ แยกกลุ่มตามอัตราจ่าย (50%, 0%, 70%) ให้ครบทุกตัว ห้ามตกหล่น' }
          ]
        }
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema: RESTRICTED_NOTICE_SCHEMA
      }
    }),
    signal: AbortSignal.timeout(55000)
  });

  if (!response.ok) {
    const errJson = await response.json().catch(() => null);
    const rawMsg = errJson?.error?.message || (await response.text().catch(() => '')) || `HTTP ${response.status}`;
    throw new Error(`Gemini OCR Error (${response.status}): ${sanitizeGeminiErrorText(rawMsg)}`);
  }

  const data = await response.json();
  const textOutput = data?.candidates?.[0]?.content?.parts?.find(p => p.text)?.text;
  if (!textOutput) {
    throw new Error('Gemini ไม่ได้ส่งผลลัพธ์ JSON กลับมา');
  }

  const parsed = JSON.parse(textOutput);
  const usage = data?.usageMetadata || {};
  const inputTokens = usage.promptTokenCount || 0;
  const outputTokens = usage.candidatesTokenCount || 0;
  const estimatedCostTHB = +(((inputTokens / 1_000_000) * 1.25 + (outputTokens / 1_000_000) * 10.0) * 34.5).toFixed(4);

  const normalizeNumToken = raw => {
    const parts = String(raw || '').split(/[^\d]+/).filter(p => p.length === 2 || p.length === 3);
    return parts;
  };

  const rawGroups = Array.isArray(parsed.groups) ? parsed.groups : [];
  const groups = [];
  const allSet = new Set();
  const allExpandedSet = new Set();
  let hasAnyExpandFlag = false;

  for (const g of rawGroups) {
    const pctNum = Number(g?.payoutPercent);
    const payoutPercent = Number.isFinite(pctNum) ? Math.max(0, Math.min(100, Math.round(pctNum))) : 50;
    const expandPerms = Boolean(g?.expandPermutations);
    if (expandPerms) hasAnyExpandFlag = true;

    const numSet = new Set();
    const expSet = new Set();
    for (const rawTok of Array.isArray(g?.numbers) ? g.numbers : []) {
      for (const n of normalizeNumToken(rawTok)) {
        if (!/^\d{2,3}$/.test(n)) continue;
        numSet.add(n);
        allSet.add(n);
        if (expandPerms) {
          const perms = n.length === 2 ? getUniquePermutations2(n) : getUniquePermutations3(n);
          for (const p of perms) {
            expSet.add(p);
            allExpandedSet.add(p);
          }
        } else {
          expSet.add(n);
          allExpandedSet.add(n);
        }
      }
    }

    if (numSet.size > 0) {
      groups.push({
        label: String(g?.label || `จ่าย ${payoutPercent}%`).trim().slice(0, 80),
        payoutPercent,
        expandPermutations: expandPerms,
        numbers: Array.from(numSet),
        expandedNumbers: Array.from(expSet)
      });
    }
  }

  return {
    isRestrictedNotice: Boolean(parsed.isRestrictedNotice) && allSet.size > 0,
    summary: String(parsed.summary || '').trim().slice(0, 300),
    modelUsed: model,
    groups,
    allNumbers: Array.from(allSet),
    allNumbersExpanded: Array.from(allExpandedSet),
    hasAnyExpandFlag,
    usage: { inputTokens, outputTokens, estimatedCostTHB }
  };
}

module.exports = {
  analyzeSlipImage,
  detectPaperMeshWithGemini,
  extractRestrictedNumbersWithGemini,
  resolveGeminiModel,
  buildLearnedMemoryPrompt,
  buildRunnerLayoutPrompt,
  applyLearnedCorrectionsToRow,
  LOTTERY_OCR_SYSTEM_PROMPT
};
