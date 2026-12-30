/**
 * EvalBee Web - Pure-JS Computer Vision OMR Scanning Engine
 *
 * Implements:
 * 1. Grayscale conversion & Integral-Image Adaptive Thresholding
 * 2. 4-Corner Fiducial Square Detection (TL, TR, BR, BL)
 * 3. 4-Point Perspective Homography (DLT + Gaussian Elimination)
 * 4. Inverse Bilinear/Nearest Warp onto Canonical A4 Space
 * 5. EvalBee ROW_AVG & Adaptive Darkness Bubble Sampling (Roll, Exam Set, All Questions)
 * 6. Visual Overlay Rendering (Detected corners + Green/Red/Blue bubble markers)
 */
(function (global) {
  'use strict';

  const WORK_W = 620; // Half of 1240 for fast 60fps-friendly processing
  const WORK_H = 877; // Half of 1754

  function toGrayscale(rgba, w, h) {
    const gray = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      // Luma Rec. 601
      gray[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
    }
    return gray;
  }

  function buildIntegral(gray, w, h) {
    const stride = w + 1;
    const integral = new Int32Array(stride * (h + 1));
    for (let y = 1; y <= h; y++) {
      let rowSum = 0;
      const gOff = (y - 1) * w;
      const iOff = y * stride;
      const prevOff = (y - 1) * stride;
      for (let x = 1; x <= w; x++) {
        rowSum += gray[gOff + x - 1];
        integral[iOff + x] = integral[prevOff + x] + rowSum;
      }
    }
    return integral;
  }

  function adaptiveThreshold(gray, integral, w, h, radius = 18, bias = 14) {
    const bin = new Uint8Array(w * h); // 1 = dark, 0 = light
    const stride = w + 1;
    for (let y = 0; y < h; y++) {
      const y1 = Math.max(0, y - radius);
      const y2 = Math.min(h - 1, y + radius);
      for (let x = 0; x < w; x++) {
        const x1 = Math.max(0, x - radius);
        const x2 = Math.min(w - 1, x + radius);
        const area = (x2 - x1 + 1) * (y2 - y1 + 1);
        const sum =
          integral[(y2 + 1) * stride + (x2 + 1)] -
          integral[y1 * stride + (x2 + 1)] -
          integral[(y2 + 1) * stride + x1] +
          integral[y1 * stride + x1];
        const mean = sum / area;
        bin[y * w + x] = gray[y * w + x] < mean - bias ? 1 : 0;
      }
    }
    return bin;
  }

  /**
   * Finds the best square-like dark fiducial marker in a search box [rx1, ry1, rx2, ry2].
   */
  function findCornerMarkerInRegion(bin, w, h, rx1, ry1, rx2, ry2) {
    const xStart = Math.max(0, Math.floor(rx1));
    const yStart = Math.max(0, Math.floor(ry1));
    const xEnd = Math.min(w - 1, Math.floor(rx2));
    const yEnd = Math.min(h - 1, Math.floor(ry2));

    const visited = new Uint8Array((xEnd - xStart + 1) * (yEnd - yStart + 1));
    const rw = xEnd - xStart + 1;
    const queue = [];

    let best = null;
    let bestScore = -1;

    const minArea = Math.max(36, Math.floor(w * h * 0.00018));
    const maxArea = Math.floor(w * h * 0.015);

    for (let y = yStart; y <= yEnd; y++) {
      for (let x = xStart; x <= xEnd; x++) {
        const vIdx = (y - yStart) * rw + (x - xStart);
        if (visited[vIdx] || bin[y * w + x] === 0) continue;

        // BFS flood fill
        let head = 0;
        queue.length = 0;
        queue.push(x, y);
        visited[vIdx] = 1;

        let minX = x, maxX = x, minY = y, maxY = y;
        let sumX = 0, sumY = 0, count = 0;

        while (head < queue.length) {
          const cx = queue[head++];
          const cy = queue[head++];
          count++;
          sumX += cx;
          sumY += cy;
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;

          if (count > maxArea) break;

          const neighbors = [
            [cx - 1, cy],
            [cx + 1, cy],
            [cx, cy - 1],
            [cx, cy + 1]
          ];
          for (let n = 0; n < 4; n++) {
            const nx = neighbors[n][0];
            const ny = neighbors[n][1];
            if (nx < xStart || nx > xEnd || ny < yStart || ny > yEnd) continue;
            const nv = (ny - yStart) * rw + (nx - xStart);
            if (!visited[nv] && bin[ny * w + nx] === 1) {
              visited[nv] = 1;
              queue.push(nx, ny);
            }
          }
        }

        if (count < minArea || count > maxArea) continue;
        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        const aspect = Math.min(bw, bh) / Math.max(bw, bh);
        const fill = count / (bw * bh);

        // Corner fiducials are solid black squares (fill >= 0.72), unlike QR finder rings (~0.65)
        if (aspect >= 0.65 && fill >= 0.72) {
          const cx = sumX / count;
          const cy = sumY / count;
          const score = count * aspect * fill * fill;
          if (score > bestScore) {
            bestScore = score;
            best = {
              x: cx,
              y: cy,
              w: bw,
              h: bh,
              fill,
              area: count
            };
          }
        }
      }
    }
    return best;
  }

  function detectFourCorners(bin, w, h) {
    // Search outer 36% corner quadrants
    const qw = w * 0.36;
    const qh = h * 0.32;
    const tl = findCornerMarkerInRegion(bin, w, h, 0, 0, qw, qh);
    const tr = findCornerMarkerInRegion(bin, w, h, w - qw, 0, w - 1, qh);
    const br = findCornerMarkerInRegion(bin, w, h, w - qw, h - qh, w - 1, h - 1);
    const bl = findCornerMarkerInRegion(bin, w, h, 0, h - qh, qw, h - 1);

    const foundCount = [tl, tr, br, bl].filter(Boolean).length;
    return { tl, tr, br, bl, foundCount, valid: foundCount === 4 };
  }

  /**
   * Computes 3x3 homography H mapping dst (canonical) -> src (camera image)
   * using 4 point pairs via Gaussian elimination.
   */
  function computeHomography(dstPts, srcPts) {
    const A = [];
    const b = [];
    for (let i = 0; i < 4; i++) {
      const x = dstPts[i].x;
      const y = dstPts[i].y;
      const u = srcPts[i].x;
      const v = srcPts[i].y;
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
      b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
      b.push(v);
    }

    // Solve 8x8 A * h = b
    const n = 8;
    for (let col = 0; col < n; col++) {
      let maxRow = col;
      for (let row = col + 1; row < n; row++) {
        if (Math.abs(A[row][col]) > Math.abs(A[maxRow][col])) maxRow = row;
      }
      [A[col], A[maxRow]] = [A[maxRow], A[col]];
      [b[col], b[maxRow]] = [b[maxRow], b[col]];

      const pivot = A[col][col];
      if (Math.abs(pivot) < 1e-9) return null;

      for (let j = col; j < n; j++) A[col][j] /= pivot;
      b[col] /= pivot;

      for (let row = 0; row < n; row++) {
        if (row === col) continue;
        const factor = A[row][col];
        for (let j = col; j < n; j++) A[row][j] -= factor * A[col][j];
        b[row] -= factor * b[col];
      }
    }

    return [b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], 1];
  }

  function warpToCanonical(srcRgba, srcW, srcH, H, dstW, dstH) {
    const dst = new Uint8ClampedArray(dstW * dstH * 4);
    const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = H;

    for (let y = 0; y < dstH; y++) {
      for (let x = 0; x < dstW; x++) {
        const denom = h6 * x + h7 * y + h8;
        const fx = (h0 * x + h1 * y + h2) / denom;
        const fy = (h3 * x + h4 * y + h5) / denom;
        const dIdx = (y * dstW + x) * 4;

        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        if (x0 >= 0 && x0 < srcW - 1 && y0 >= 0 && y0 < srcH - 1) {
          const dx = fx - x0;
          const dy = fy - y0;
          const idx00 = (y0 * srcW + x0) * 4;
          const idx10 = idx00 + 4;
          const idx01 = idx00 + srcW * 4;
          const idx11 = idx01 + 4;
          const w00 = (1 - dx) * (1 - dy);
          const w10 = dx * (1 - dy);
          const w01 = (1 - dx) * dy;
          const w11 = dx * dy;
          dst[dIdx] = srcRgba[idx00] * w00 + srcRgba[idx10] * w10 + srcRgba[idx01] * w01 + srcRgba[idx11] * w11;
          dst[dIdx + 1] = srcRgba[idx00 + 1] * w00 + srcRgba[idx10 + 1] * w10 + srcRgba[idx01 + 1] * w01 + srcRgba[idx11 + 1] * w11;
          dst[dIdx + 2] = srcRgba[idx00 + 2] * w00 + srcRgba[idx10 + 2] * w10 + srcRgba[idx01 + 2] * w01 + srcRgba[idx11 + 2] * w11;
          dst[dIdx + 3] = 255;
        } else {
          dst[dIdx] = 255;
          dst[dIdx + 1] = 255;
          dst[dIdx + 2] = 255;
          dst[dIdx + 3] = 255;
        }
      }
    }
    return dst;
  }

  /**
   * Measures darkness [0..1] inside the inner 62% radius of a bubble
   * (excluding the printed ring border).
   */
  function measureBubbleDarkness(warpedGray, w, h, cx, cy, r) {
    const innerR = Math.max(2, r * 0.62);
    const r2 = innerR * innerR;
    const x1 = Math.max(0, Math.floor(cx - innerR));
    const x2 = Math.min(w - 1, Math.ceil(cx + innerR));
    const y1 = Math.max(0, Math.floor(cy - innerR));
    const y2 = Math.min(h - 1, Math.ceil(cy + innerR));

    let darkSum = 0;
    let count = 0;
    for (let y = y1; y <= y2; y++) {
      for (let x = x1; x <= x2; x++) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy <= r2) {
          // Darkness: 0 = white (255), 1 = pure black (0)
          darkSum += (255 - warpedGray[y * w + x]) / 255;
          count++;
        }
      }
    }
    return count > 0 ? darkSum / count : 0;
  }

  /**
   * Evaluates a row/column of bubbles using EvalBee-style ROW_AVG + adaptive contrast.
   */
  function pickMarkedBubbles(darknessList, threshold) {
    const maxD = Math.max(...darknessList);
    const minD = Math.min(...darknessList);
    const avgD = darknessList.reduce((a, b) => a + b, 0) / darknessList.length;

    if (maxD - minD < 0.09 && maxD < threshold + 0.15) {
      return [];
    }

    const marked = [];
    for (let i = 0; i < darknessList.length; i++) {
      const d = darknessList[i];
      const absMatch = d >= threshold && (d - minD) >= 0.12 && d >= avgD * 1.10;
      const contrastMatch = (d - minD) >= 0.20 && d >= avgD * 1.35;
      if (absMatch || contrastMatch) {
        marked.push(i);
      }
    }
    return marked;
  }

  /**
   * Main OMR Scan Pipeline on an HTMLCanvasElement / HTMLVideoElement / ImageBitmap
   */
  function scanFrame(sourceEl, exam, options = {}) {
    const threshold = (options.thresholdPercent || 38) / 100;
    const layout = global.EvalBeeTemplateEngine.buildLayout(exam);

    const srcW = sourceEl.videoWidth || sourceEl.width;
    const srcH = sourceEl.videoHeight || sourceEl.height;
    if (!srcW || !srcH) {
      return { ok: false, reason: 'Görüntü boyutu sıfır', corners: null };
    }

    // Scale source to working resolution for corner detection
    const scale = Math.min(1, 900 / Math.max(srcW, srcH));
    const dw = Math.round(srcW * scale);
    const dh = Math.round(srcH * scale);

    const workCanvas = document.createElement('canvas');
    workCanvas.width = dw;
    workCanvas.height = dh;
    const wCtx = workCanvas.getContext('2d', { willReadFrequently: true });
    wCtx.drawImage(sourceEl, 0, 0, dw, dh);
    const imgData = wCtx.getImageData(0, 0, dw, dh);

    const gray = toGrayscale(imgData.data, dw, dh);
    const integral = buildIntegral(gray, dw, dh);
    const bin = adaptiveThreshold(gray, integral, dw, dh, 16, 14);

    const corners = detectFourCorners(bin, dw, dh);
    if (!corners.valid) {
      return {
        ok: false,
        reason: `Köşe kareler algılanamadı (${corners.foundCount}/4)`,
        corners,
        scale,
        srcW,
        srcH
      };
    }

    // Destination canonical corners scaled to WORK_W x WORK_H
    const sX = WORK_W / layout.pageW;
    const sY = WORK_H / layout.pageH;
    const dstCorners = [
      { x: layout.corners.tl.x * sX, y: layout.corners.tl.y * sY },
      { x: layout.corners.tr.x * sX, y: layout.corners.tr.y * sY },
      { x: layout.corners.br.x * sX, y: layout.corners.br.y * sY },
      { x: layout.corners.bl.x * sX, y: layout.corners.bl.y * sY }
    ];
    const srcCorners = [corners.tl, corners.tr, corners.br, corners.bl];

    const H = computeHomography(dstCorners, srcCorners);
    if (!H) {
      return { ok: false, reason: 'Perspektif dönüşümü hesaplanamadı', corners, scale, srcW, srcH };
    }

    const warpedRgba = warpToCanonical(imgData.data, dw, dh, H, WORK_W, WORK_H);
    const warpedGray = toGrayscale(warpedRgba, WORK_W, WORK_H);

    // 1. Read Student Roll Number
    const rollDigitsOut = [];
    const rollMarkedCoords = [];
    layout.rollBubbles.forEach((col) => {
      const darkness = col.map((b) =>
        measureBubbleDarkness(warpedGray, WORK_W, WORK_H, b.x * sX, b.y * sY, b.r * sX)
      );
      const picked = pickMarkedBubbles(darkness, threshold);
      if (picked.length === 1) {
        rollDigitsOut.push(String(picked[0]));
        const b = col[picked[0]];
        rollMarkedCoords.push({ x: b.x * sX, y: b.y * sY, r: b.r * sX, valid: true });
      } else {
        rollDigitsOut.push('?');
        picked.forEach((idx) => {
          const b = col[idx];
          rollMarkedCoords.push({ x: b.x * sX, y: b.y * sY, r: b.r * sX, valid: false });
        });
      }
    });
    const rollNo = rollDigitsOut.join('');

    // 2. Read Exam Set (A/B/C/D)
    let examSet = 'A';
    const setMarkedCoords = [];
    if (layout.setBubbles.length > 0) {
      const setDarkness = layout.setBubbles.map((b) =>
        measureBubbleDarkness(warpedGray, WORK_W, WORK_H, b.x * sX, b.y * sY, b.r * sX)
      );
      const pickedSet = pickMarkedBubbles(setDarkness, threshold);
      if (pickedSet.length === 1) {
        examSet = layout.setBubbles[pickedSet[0]].label;
        const b = layout.setBubbles[pickedSet[0]];
        setMarkedCoords.push({ x: b.x * sX, y: b.y * sY, r: b.r * sX, valid: true });
      } else if (pickedSet.length > 1) {
        examSet = '?';
      }
    }

    // 3. Read All Questions
    const answers = [];
    layout.questions.forEach((q) => {
      const darkness = q.options.map((opt) =>
        measureBubbleDarkness(warpedGray, WORK_W, WORK_H, opt.x * sX, opt.y * sY, opt.r * sX)
      );
      const picked = pickMarkedBubbles(darkness, threshold);
      answers.push({
        qNum: q.qNum,
        subjectId: q.subjectId,
        subjectName: q.subjectName,
        positiveMark: q.positiveMark,
        negativeMark: q.negativeMark,
        markedIndices: picked,
        selectedOption: picked.length === 1 ? picked[0] : picked.length > 1 ? -2 : -1, // -1: blank, -2: multi
        bubbles: q.options.map((opt, idx) => ({
          x: opt.x * sX,
          y: opt.y * sY,
          r: opt.r * sX,
          isMarked: picked.includes(idx)
        }))
      });
    });

    return {
      ok: true,
      corners,
      scale,
      srcW,
      srcH,
      workW: WORK_W,
      workH: WORK_H,
      warpedRgba,
      rollNo,
      examSet,
      rollMarkedCoords,
      setMarkedCoords,
      answers
    };
  }

  function drawCameraOverlay(overlayCanvas, scanRes) {
    const ctx = overlayCanvas.getContext('2d');
    const w = overlayCanvas.width;
    const h = overlayCanvas.height;
    ctx.clearRect(0, 0, w, h);

    if (!scanRes || !scanRes.corners) return;
    const { tl, tr, br, bl } = scanRes.corners;
    const sx = w / (scanRes.srcW * scanRes.scale);
    const sy = h / (scanRes.srcH * scanRes.scale);

    const pts = [tl, tr, br, bl];
    ctx.lineWidth = 3;

    if (scanRes.ok) {
      ctx.strokeStyle = '#22c55e';
      ctx.beginPath();
      ctx.moveTo(tl.x * sx, tl.y * sy);
      ctx.lineTo(tr.x * sx, tr.y * sy);
      ctx.lineTo(br.x * sx, br.y * sy);
      ctx.lineTo(bl.x * sx, bl.y * sy);
      ctx.closePath();
      ctx.stroke();
    }

    pts.forEach((pt) => {
      if (!pt) return;
      ctx.fillStyle = scanRes.ok ? 'rgba(34,197,94,0.85)' : 'rgba(245,158,11,0.85)';
      ctx.fillRect(pt.x * sx - 10, pt.y * sy - 10, 20, 20);
    });
  }

  function drawWarpedResultPreview(canvas, scanRes, gradedResult) {
    canvas.width = scanRes.workW;
    canvas.height = scanRes.workH;
    const ctx = canvas.getContext('2d');
    const imgData = new ImageData(scanRes.warpedRgba, scanRes.workW, scanRes.workH);
    ctx.putImageData(imgData, 0, 0);

    // Highlight Roll & Set bubbles in blue/red
    [...scanRes.rollMarkedCoords, ...scanRes.setMarkedCoords].forEach((b) => {
      ctx.strokeStyle = b.valid ? '#2563eb' : '#dc2626';
      ctx.lineWidth = 2;
      ctx.strokeRect(b.x - b.r - 2, b.y - b.r - 2, (b.r + 2) * 2, (b.r + 2) * 2);
    });

    // Highlight Question bubbles
    scanRes.answers.forEach((ans, idx) => {
      const gradedQ = gradedResult?.details?.[idx];
      ans.bubbles.forEach((b, oIdx) => {
        if (b.isMarked) {
          let color = '#16a34a'; // green
          if (ans.selectedOption === -2) color = '#f59e0b'; // multi-mark
          else if (gradedQ && gradedQ.status === 'INCORRECT') color = '#dc2626';
          ctx.strokeStyle = color;
          ctx.lineWidth = 2.2;
          ctx.strokeRect(b.x - b.r - 2, b.y - b.r - 2, (b.r + 2) * 2, (b.r + 2) * 2);
        } else if (gradedQ && gradedQ.correctOption === oIdx && gradedQ.status !== 'CORRECT') {
          // Show correct answer ring in emerald dashed/thin
          ctx.strokeStyle = '#0f6b4f';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(b.x, b.y, b.r + 2, 0, Math.PI * 2);
          ctx.stroke();
        }
      });
    });
  }

  global.EvalBeeOMRScanner = {
    scanFrame,
    drawCameraOverlay,
    drawWarpedResultPreview
  };
})(window);
