/**
 * EvalBee Web - Excel/CSV & JSON Exporter
 */
(function (global) {
  'use strict';

  function escapeCsvCell(val) {
    const s = String(val ?? '');
    if (s.includes(';') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  }

  function exportResultsCSV(exam, results, studentsMap) {
    const headers = ['Sıra', 'Öğrenci No', 'Ad Soyad', 'Sınıf', 'Kitapçık', 'Doğru', 'Yanlış', 'Boş', 'Net', 'Puan', 'Tarih'];
    const sorted = [...results].sort((a, b) => (b.score || 0) - (a.score || 0));

    const rows = [headers.join(';')];
    sorted.forEach((r, idx) => {
      const st = studentsMap.get(r.rollNo);
      rows.push([
        idx + 1,
        r.rollNo,
        st ? st.name : (r.studentName || 'Bilinmeyen'),
        st ? st.className : (exam.className || ''),
        r.examSet || 'A',
        r.correct,
        r.incorrect,
        r.blank,
        String(r.net).replace('.', ','),
        String(r.score).replace('.', ','),
        new Date(r.scannedAt).toLocaleString('tr-TR')
      ].map(escapeCsvCell).join(';'));
    });

    // UTF-8 BOM for seamless Turkish characters in Microsoft Excel
    const bom = '\uFEFF';
    const blob = new Blob([bom + rows.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    downloadBlob(blob, `${(exam.name || 'sinav').replace(/\s+/g, '_')}_sonuclar.csv`);
  }

  function downloadJSON(data, filename) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    downloadBlob(blob, filename);
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  global.EvalBeeExporter = {
    exportResultsCSV,
    downloadJSON
  };
})(window);
