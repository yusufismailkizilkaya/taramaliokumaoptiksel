/**
 * EvalBee Web - OMR Sheet Template Geometry Engine
 *
 * Defines canonical A4 coordinates (1240 x 1754 px @ 150 DPI)
 * and normalized coordinates relative to the 4 corner alignment markers
 * so that both sheet-renderer.js and omr-scanner.js share 100% identical geometry.
 */
(function (global) {
  'use strict';

  // Canonical A4 canvas size (150 DPI)
  const PAGE_W = 1240;
  const PAGE_H = 1754;

  // Fiducial frame (the 4 outer corner black squares)
  // Using generous margins so printer clipping never cuts markers.
  const MARKER_SIZE = 34;
  const FRAME = {
    left: 72,
    top: 72,
    right: PAGE_W - 72,   // 1168
    bottom: PAGE_H - 72   // 1682
  };
  const FRAME_W = FRAME.right - FRAME.left;   // 1096
  const FRAME_H = FRAME.bottom - FRAME.top;   // 1610

  /**
   * Computes exact positions (in canonical PAGE_W x PAGE_H pixels) of:
   * - 4 corner markers (centers)
   * - intermediate side markers (for visual & fine-alignment)
   * - roll number bubble matrix (digits x 10)
   * - exam set bubble row (A, B, C, D)
   * - all question rows across 2-4 balanced columns
   */
  function buildLayout(exam) {
    const rollDigits = Math.max(2, Math.min(10, Number(exam.rollDigits) || 4));
    const examSets = Number(exam.examSets) || 1;
    const subjects = exam.subjects || [];

    // 1. Corner alignment marker centers
    const corners = {
      tl: { x: FRAME.left, y: FRAME.top },
      tr: { x: FRAME.right, y: FRAME.top },
      br: { x: FRAME.right, y: FRAME.bottom },
      bl: { x: FRAME.left, y: FRAME.bottom }
    };

    // 2. Top Header Zone: y = 105 .. 235 (inside frame)
    const headerBox = {
      x: FRAME.left + 36,
      y: FRAME.top + 32,
      w: FRAME_W - 72,
      h: 120
    };

    // 3. Top Control Zone (Roll Number + Exam Set): y = 245 .. 540
    const controlY = FRAME.top + 178; // 250
    const rollBubbleR = 11.5;
    const rollColGap = 32;
    const rollFirstRow = 72; // yazma kutusunun (30..56) altında boşluk bırakır
    const rollRowGap = 26;

    const rollBoxX = FRAME.left + 48;
    const rollBoxY = controlY;
    const rollBubbles = []; // [digitIdx][0..9]
    for (let d = 0; d < rollDigits; d++) {
      const col = [];
      for (let num = 0; num < 10; num++) {
        col.push({
          digit: d,
          value: num,
          x: rollBoxX + 26 + d * rollColGap,
          y: rollBoxY + rollFirstRow + num * rollRowGap,
          r: rollBubbleR
        });
      }
      rollBubbles.push(col);
    }

    // Exam Set (Kitapçık Türü) placed to the right of Roll Number block (no overlap!)
    const rollBlockWidth = Math.max(180, rollDigits * rollColGap + 48);
    const setBoxX = rollBoxX + rollBlockWidth + 28;
    const setBoxY = controlY;
    const setBubbles = [];
    if (examSets > 1) {
      for (let s = 0; s < examSets; s++) {
        setBubbles.push({
          index: s,
          label: global.EvalBeeModels.SET_LABELS[s],
          x: setBoxX + 34 + s * 46,
          y: setBoxY + 60,
          r: 13
        });
      }
    }

    // QR Code / Form Identifier box on top-right of header/control zone
    const qrBox = {
      x: FRAME.right - 168,
      y: FRAME.top + 28,
      size: 128
    };

    // 4. Question Grid Zone: starts cleanly below Roll Number block!
    const gridTop = rollBoxY + rollFirstRow + 9 * rollRowGap + 40; // ~596
    const gridBottom = FRAME.bottom - 38;                 // 1644
    const availH = gridBottom - gridTop;                  // ~1054

    // Flatten all questions with subject metadata
    const flatQuestions = [];
    let qNum = 1;
    subjects.forEach((sub, sIdx) => {
      const count = Number(sub.questionCount) || 0;
      const opts = Number(sub.optionCount) || 5;
      for (let i = 0; i < count; i++) {
        flatQuestions.push({
          qNum: qNum++,
          subjectId: sub.id,
          subjectIndex: sIdx,
          subjectName: sub.name,
          subQNum: i + 1,
          isFirstInSubject: i === 0,
          optionCount: opts,
          positiveMark: Number(sub.positiveMark) || 1,
          negativeMark: Number(sub.negativeMark) ?? Number(exam.negativeRatio) ?? 0
        });
      }
    });

    // Her ders kendi başlık satırıyla başlar; sütun sonunda bölünürse başlık tekrarlanır.
    // Aynı yerleşimi hem çizim hem kamera okuma kullanır.
    const totalQ = flatQuestions.length;
    function pack(rows) {
      const slots = [];
      const headers = [];
      let col = 0;
      let row = 0;
      flatQuestions.forEach((q, i) => {
        const size = Number(subjects[q.subjectIndex].questionCount) || 0;
        const first = q.subQNum === 1;
        // Başlık sütun dibinde tek başına kalmasın
        if (row >= rows || (first && row > 0 && row + 1 + Math.min(3, size) > rows)) {
          col++;
          row = 0;
        }
        if (first || row === 0) {
          headers.push({ colIdx: col, rowIdx: row++, name: q.subjectName, continued: !first });
        }
        slots[i] = { colIdx: col, rowIdx: row++ };
      });
      return { slots, headers, cols: col + 1, rows };
    }

    const minCols = totalQ <= 40 ? 2 : totalQ <= 90 ? 3 : 4;
    let packed = null;
    for (const minPitch of [27, 22, 19]) {
      const maxRows = Math.floor(availH / minPitch);
      for (let cols = minCols; cols <= 4 && !packed; cols++) {
        for (let rows = 10; rows <= maxRows; rows++) {
          const p = pack(rows);
          if (p.cols <= cols) {
            packed = { ...p, numCols: cols };
            break;
          }
        }
      }
      if (packed) break;
    }
    const overflow = !packed;
    if (!packed) packed = { ...pack(Math.floor(availH / 19)), numCols: 4 };

    const numCols = packed.numCols;
    const maxRowsPerCol = packed.rows;
    const rowPitch = Math.min(34, Math.floor(availH / (maxRowsPerCol + 0.5)));
    const bubbleR = Math.min(11.5, Math.max(7.5, rowPitch * 0.36));

    const gridLeft = FRAME.left + 44;
    const gridRight = FRAME.right - 44;
    const colWidth = (gridRight - gridLeft) / numCols;

    const questions = [];
    flatQuestions.forEach((q, idx) => {
      const { colIdx, rowIdx } = packed.slots[idx];
      const baseX = gridLeft + colIdx * colWidth;
      const y = gridTop + 26 + rowIdx * rowPitch;

      const optGap = Math.min(32, Math.max(22, (colWidth - 62) / Math.max(q.optionCount, 4)));
      const firstBubbleX = baseX + 44;

      const options = [];
      for (let o = 0; o < q.optionCount; o++) {
        options.push({
          index: o,
          label: global.EvalBeeModels.OPTION_LABELS[o],
          x: firstBubbleX + o * optGap,
          y,
          r: bubbleR
        });
      }

      questions.push({
        ...q,
        colIdx,
        rowIdx,
        labelX: baseX + 6,
        y,
        options
      });
    });

    const headers = packed.headers.map((h) => ({
      ...h,
      x: gridLeft + h.colIdx * colWidth,
      y: gridTop + 26 + h.rowIdx * rowPitch,
      w: colWidth - 18
    }));

    // Helper to convert canonical page coordinates to normalized [0..1] inside the 4 corner frame
    function toNorm(pt) {
      return {
        nx: (pt.x - FRAME.left) / FRAME_W,
        ny: (pt.y - FRAME.top) / FRAME_H
      };
    }

    return {
      pageW: PAGE_W,
      pageH: PAGE_H,
      markerSize: MARKER_SIZE,
      frame: { ...FRAME, w: FRAME_W, h: FRAME_H },
      corners,
      headerBox,
      qrBox,
      rollBox: { x: rollBoxX, y: rollBoxY, w: rollBlockWidth, h: rollFirstRow + 9 * rollRowGap + 18 },
      rollBubbles,
      setBox: { x: setBoxX, y: setBoxY, w: examSets > 1 ? examSets * 46 + 44 : 0, h: 100 },
      setBubbles,
      gridTop,
      gridBottom,
      numCols,
      maxRowsPerCol,
      rowPitch,
      bubbleR,
      questions,
      headers,
      overflow,
      toNorm
    };
  }

  global.EvalBeeTemplateEngine = {
    PAGE_W,
    PAGE_H,
    MARKER_SIZE,
    FRAME,
    buildLayout
  };
})(window);
