/**
 * EvalBee Web - A4 OMR Sheet Renderer (1240 x 1754 px @ 150 DPI)
 * Renders alignment markers, offline 2D QR-style form ID, roll block, exam set block, and question bubbles.
 */
(function (global) {
  'use strict';

  function drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  /**
   * Self-contained 21x21 QR-like 2D Matrix encoding exam ID + question count.
   * Uses standard 3 finder patterns (TL, TR, BL) + deterministic data bits (100% offline).
   */
  function qrGrid(payloadStr) {
    const modules = 21;
    const grid = Array.from({ length: modules }, () => Array(modules).fill(0));

    function setFinder(ox, oy) {
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 7; c++) {
          const border = r === 0 || r === 6 || c === 0 || c === 6;
          const inner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          grid[oy + r][ox + c] = border || inner ? 1 : 0;
        }
      }
    }

    setFinder(0, 0);
    setFinder(modules - 7, 0);
    setFinder(0, modules - 7);

    // Timing patterns
    for (let i = 8; i < modules - 8; i++) {
      grid[6][i] = i % 2 === 0 ? 1 : 0;
      grid[i][6] = i % 2 === 0 ? 1 : 0;
    }

    // Deterministic hash stream from payloadStr
    let hash = 2166136261;
    for (let i = 0; i < payloadStr.length; i++) {
      hash ^= payloadStr.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }

    for (let r = 0; r < modules; r++) {
      for (let c = 0; c < modules; c++) {
        const inFinder =
          (r < 8 && c < 8) ||
          (r < 8 && c >= modules - 8) ||
          (r >= modules - 8 && c < 8);
        if (inFinder || r === 6 || c === 6) continue;
        hash ^= (r * 31 + c * 17);
        hash = Math.imul(hash, 16777619);
        grid[r][c] = (hash >>> 31) & 1;
      }
    }
    return grid;
  }

  function drawFormQR(ctx, x, y, size, payloadStr) {
    const modules = 21;
    const cell = size / modules;
    const grid = qrGrid(payloadStr);

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x - 4, y - 4, size + 8, size + 8);
    ctx.fillStyle = '#111111';
    for (let r = 0; r < modules; r++) {
      for (let c = 0; c < modules; c++) {
        if (grid[r][c]) {
          ctx.fillRect(x + c * cell, y + r * cell, Math.ceil(cell), Math.ceil(cell));
        }
      }
    }
  }

  function drawBubble(ctx, x, y, r, label) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = '#1f2937';
    ctx.stroke();

    if (label !== undefined && label !== null) {
      ctx.fillStyle = '#6b7280';
      ctx.font = `600 ${Math.max(9, Math.round(r * 0.95))}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(label), x, y + 0.5);
    }
  }

  function renderSheet(canvas, exam) {
    const layout = global.EvalBeeTemplateEngine.buildLayout(exam);
    canvas.width = layout.pageW;
    canvas.height = layout.pageH;

    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, layout.pageW, layout.pageH);

    // 1. 4 Corner Fiducial Alignment Squares (centered at corners)
    const ms = layout.markerSize;
    const half = ms / 2;
    ctx.fillStyle = '#000000';
    Object.values(layout.corners).forEach((pt) => {
      ctx.fillRect(pt.x - half, pt.y - half, ms, ms);
    });

    // Subtle side alignment ticks (strictly along frame border, never touching bubbles)
    const tickCount = 6;
    for (let i = 1; i < tickCount; i++) {
      const ty = layout.frame.top + (layout.frame.h * i) / tickCount;
      ctx.fillRect(layout.frame.left - 8, ty - 5, 14, 10);
      ctx.fillRect(layout.frame.right - 6, ty - 5, 14, 10);
    }

    // 2. Header Box
    const hb = layout.headerBox;
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.5;
    drawRoundedRect(ctx, hb.x, hb.y, hb.w - (exam.includeQR ? 150 : 0), hb.h, 8);
    ctx.stroke();

    ctx.fillStyle = '#0f172a';
    ctx.font = '700 24px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(exam.name || 'Optik Cevap Kağıdı', hb.x + 16, hb.y + 14);

    ctx.fillStyle = '#475569';
    ctx.font = '500 15px sans-serif';
    const totalQ = global.EvalBeeModels.getTotalQuestions(exam);
    ctx.fillText(`Sınıf: ${exam.className || 'Genel'}   |   Toplam Soru: ${totalQ}`, hb.x + 16, hb.y + 48);

    ctx.strokeStyle = '#94a3b8';
    ctx.beginPath();
    ctx.moveTo(hb.x + 16, hb.y + 92);
    ctx.lineTo(hb.x + 360, hb.y + 92);
    ctx.stroke();
    ctx.fillStyle = '#64748b';
    ctx.font = '500 12px sans-serif';
    ctx.fillText('Öğrenci Adı Soyadı & İmza', hb.x + 16, hb.y + 97);

    // 3. QR Code (optional)
    if (exam.includeQR) {
      drawFormQR(ctx, layout.qrBox.x, layout.qrBox.y, layout.qrBox.size, `${exam.id}:${totalQ}`);
      ctx.fillStyle = '#64748b';
      ctx.font = '600 10px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('FORM ID', layout.qrBox.x + layout.qrBox.size / 2, layout.qrBox.y + layout.qrBox.size + 12);
    }

    // 4. Student Roll Number Block
    const rb = layout.rollBox;
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.5;
    drawRoundedRect(ctx, rb.x, rb.y, rb.w, rb.h, 8);
    ctx.stroke();

    ctx.fillStyle = '#0f172a';
    ctx.font = '700 14px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('ÖĞRENCİ NUMARASI', rb.x + 14, rb.y + 10);

    // Digit write-in boxes at top of each column
    layout.rollBubbles.forEach((col, dIdx) => {
      const topB = col[0];
      ctx.strokeStyle = '#94a3b8';
      ctx.strokeRect(topB.x - 12, rb.y + 30, 24, 26);
      col.forEach((b) => drawBubble(ctx, b.x, b.y, b.r, b.value));
    });

    // 5. Exam Set (Kitapçık Türü) Block
    if (layout.setBubbles.length > 0) {
      const sb = layout.setBox;
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.5;
      drawRoundedRect(ctx, sb.x, sb.y, sb.w, sb.h, 8);
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.font = '700 14px sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('KİTAPÇIK TÜRÜ', sb.x + 14, sb.y + 10);

      layout.setBubbles.forEach((b) => drawBubble(ctx, b.x, b.y, b.r, b.label));
    }

    // 6. Question Grid
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.2;
    drawRoundedRect(
      ctx,
      layout.frame.left + 28,
      layout.gridTop - 8,
      layout.frame.w - 56,
      layout.gridBottom - layout.gridTop + 16,
      8
    );
    ctx.stroke();

    // Draw column dividers
    const gridLeft = layout.frame.left + 44;
    const gridRight = layout.frame.right - 44;
    const colW = (gridRight - gridLeft) / layout.numCols;
    for (let c = 1; c < layout.numCols; c++) {
      const dx = gridLeft + c * colW - 8;
      ctx.beginPath();
      ctx.strokeStyle = '#e2e8f0';
      ctx.moveTo(dx, layout.gridTop);
      ctx.lineTo(dx, layout.gridBottom);
      ctx.stroke();
    }

    // Ders başlıkları ve ayırıcı çizgiler
    layout.headers.forEach((h) => {
      const bh = Math.min(22, layout.rowPitch - 4);
      ctx.fillStyle = '#eef2f7';
      ctx.fillRect(h.x, h.y - bh / 2, h.w, bh);
      ctx.fillStyle = '#334155';
      ctx.fillRect(h.x, h.y - bh / 2 - 2, h.w, 2);
      ctx.font = '700 12px sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const name = h.name.toLocaleUpperCase('tr-TR') + (h.continued ? ' (devam)' : '');
      ctx.fillText(name, h.x + 6, h.y + 1, h.w - 12);
    });

    // Draw questions
    layout.questions.forEach((q) => {
      ctx.fillStyle = '#1e293b';
      ctx.font = '700 13px sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${q.subQNum}.`, q.labelX + 26, q.y + 0.5);

      q.options.forEach((opt) => {
        drawBubble(ctx, opt.x, opt.y, opt.r, opt.label);
      });
    });

    // Footer instruction
    ctx.fillStyle = '#64748b';
    ctx.font = '500 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(
      'Baloncukları kurşun kalem veya siyah/mavi tükenmez kalemle taşırmadan tam doldurunuz. Köşe kareleri kapatmayınız.',
      layout.pageW / 2,
      layout.frame.bottom + 24
    );

    return layout;
  }

  global.EvalBeeSheetRenderer = {
    renderSheet,
    qrGrid
  };
})(window);
