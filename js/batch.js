/**
 * Toplu okuma: resim/PDF sayfalarını açar, formdaki FORM ID deseninden sınavı tanır.
 * Kamera okuma motorunu değiştirmeden kullanır.
 */
(function (global) {
  'use strict';

  const script = (src) => new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = ok;
    s.onerror = () => fail(new Error('PDF okuyucu yüklenemedi (js/vendor klasörü eksik olabilir)'));
    document.head.appendChild(s);
  });

  let pdfReady = null;
  function loadPdfLib() {
    if (!pdfReady) {
      pdfReady = script('js/vendor/pdf.worker.min.js').then(() => script('js/vendor/pdf.min.js'))
        .catch((err) => { pdfReady = null; throw err; });
    }
    return pdfReady;
  }

  // Her sayfa için ihtiyaç anında tuval üreten bir liste döndürür
  async function openPages(files) {
    const pages = [];
    for (const file of files) {
      if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
        try {
          await loadPdfLib();
          const pdf = await global.pdfjsLib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
          for (let n = 1; n <= pdf.numPages; n++) {
            pages.push({
              label: `${file.name} – sayfa ${n}`,
              load: async () => {
                const page = await pdf.getPage(n);
                const base = page.getViewport({ scale: 1 });
                const viewport = page.getViewport({ scale: 1700 / Math.max(base.width, base.height) });
                const canvas = document.createElement('canvas');
                canvas.width = Math.round(viewport.width);
                canvas.height = Math.round(viewport.height);
                await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
                return canvas;
              }
            });
          }
        } catch (err) {
          pages.push({ label: file.name, load: async () => { throw err; } });
        }
      } else {
        pages.push({
          label: file.name,
          load: async () => {
            const bmp = await createImageBitmap(file);
            const canvas = document.createElement('canvas');
            canvas.width = bmp.width;
            canvas.height = bmp.height;
            canvas.getContext('2d').drawImage(bmp, 0, 0);
            bmp.close();
            return canvas;
          }
        });
      }
    }
    return pages;
  }

  function rotate(src, deg) {
    const c = document.createElement('canvas');
    const side = deg % 180 !== 0;
    c.width = side ? src.height : src.width;
    c.height = side ? src.width : src.height;
    const ctx = c.getContext('2d');
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate((deg * Math.PI) / 180);
    ctx.drawImage(src, -src.width / 2, -src.height / 2);
    return c;
  }

  // Düzeltilmiş görüntüdeki FORM ID karesini her sınavın beklenen deseniyle karşılaştırır
  function matchExam(scan, exams) {
    const sx = scan.workW / global.EvalBeeTemplateEngine.PAGE_W;
    const sy = scan.workH / global.EvalBeeTemplateEngine.PAGE_H;
    const px = scan.warpedRgba;
    const gray = (x, y) => px[(Math.round(y) * scan.workW + Math.round(x)) * 4 + 1];

    const scores = exams.filter((e) => e.includeQR).map((exam) => {
      const { qrBox } = global.EvalBeeTemplateEngine.buildLayout(exam);
      const grid = global.EvalBeeSheetRenderer.qrGrid(`${exam.id}:${global.EvalBeeModels.getTotalQuestions(exam)}`);
      const cell = qrBox.size / 21;
      let best = 0;
      for (let ox = -2; ox <= 2; ox++) {
        for (let oy = -2; oy <= 2; oy++) {
          const values = [];
          grid.forEach((row, r) => row.forEach((dark, c) => {
            // köşe desenleri her formda aynı, sadece veri hücreleri
            if ((r < 8 && (c < 8 || c > 12)) || (r > 12 && c < 8) || r === 6 || c === 6) return;
            values.push([gray((qrBox.x + (c + 0.5) * cell) * sx + ox, (qrBox.y + (r + 0.5) * cell) * sy + oy), dark]);
          }));
          const lums = values.map((v) => v[0]);
          const lo = Math.min(...lums);
          const hi = Math.max(...lums);
          if (hi - lo < 60) continue;
          const mid = (lo + hi) / 2;
          best = Math.max(best, values.filter(([v, dark]) => (v < mid) === Boolean(dark)).length / values.length);
        }
      }
      return { exam, score: best };
    }).sort((a, b) => b.score - a.score);

    const [first, second] = scores;
    const sure = first && first.score >= 0.8 && first.score - (second ? second.score : 0) >= 0.1;
    return sure ? first.exam : null;
  }

  // Sayfayı okur; yan veya ters çevrilmişse de dener
  function readPage(canvas, exams, fallbackExam, threshold) {
    const scanner = global.EvalBeeOMRScanner;
    const options = { thresholdPercent: threshold };
    let firstOk = null;
    for (const deg of [0, 180, 90, 270]) {
      const src = deg ? rotate(canvas, deg) : canvas;
      const probe = scanner.scanFrame(src, fallbackExam, options);
      if (!probe.ok) continue;
      const exam = matchExam(probe, exams);
      if (exam) return { exam, sure: true, scan: scanner.scanFrame(src, exam, options) };
      if (!firstOk) firstOk = probe;
    }
    return firstOk
      ? { exam: fallbackExam, sure: false, scan: firstOk }
      : { exam: fallbackExam, sure: false, scan: scanner.scanFrame(canvas, fallbackExam, options) };
  }

  global.EvalBeeBatch = { openPages, readPage, matchExam };
})(window);
