/**
 * Sonuçları EvalBee "Reports" düzeninde .xlsx olarak verir (internet ve kütüphane gerekmez).
 */
(function (global) {
  'use strict';

  const L = ['A', 'B', 'C', 'D', 'E', 'F'];
  // Örnekteki gibi: 1.0, -0.25, 0.0
  const dec = (n) => {
    const v = Math.round((Number(n) || 0) * 100) / 100;
    return Number.isInteger(v) ? v.toFixed(1) : String(v);
  };

  function buildRows(exam, results, students) {
    const total = global.EvalBeeModels.getTotalQuestions(exam);
    const header = ['Exam', 'Exam Set', 'RollNo', 'Name', 'Total Marks', 'Grade', 'Rank',
      'Correct Answers', 'Incorrect Answers', 'Not attempted', ...exam.subjects.map((s) => s.name)];
    for (let q = 1; q <= total; q++) header.push(`Q ${q} Options`, `Q ${q} Key`, `Q ${q} Marks`);

    const sorted = [...results].sort((a, b) => b.score - a.score);
    const rows = sorted.map((r) => {
      const details = r.details || [];
      const byQ = new Map(details.map((d) => [d.qNum, d]));
      const st = students.get(r.rollNo);
      const row = [
        exam.name,
        Number(exam.examSets) > 1 ? r.examSet : '',
        String(r.rollNo).padStart(5, '0'),
        st ? st.name : (r.studentName || ''),
        dec(r.score),
        '',
        String(sorted.findIndex((x) => x.score === r.score) + 1),
        String(r.correct),
        String(r.incorrect),
        String(r.blank),
        ...exam.subjects.map((s) => dec(details.filter((d) => d.subjectId === s.id)
          .reduce((sum, d) => sum + d.score, 0)))
      ];
      for (let q = 1; q <= total; q++) {
        const d = byQ.get(q) || {};
        row.push(
          d.marked || (d.selectedOption >= 0 ? L[d.selectedOption] : ''),
          d.correctOption >= 0 && d.correctOption !== null ? L[d.correctOption] || '' : '',
          dec(d.score)
        );
      }
      return row;
    });
    return [header, ...rows];
  }

  const xml = (s) => String(s ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function crc32(bytes) {
    let c = -1;
    for (const b of bytes) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1));
    }
    return (c ^ -1) >>> 0;
  }

  // Sıkıştırmasız ZIP
  function zip(files) {
    const enc = new TextEncoder();
    const parts = [];
    const dir = [];
    let offset = 0;
    const header = (size, fields) => {
      const v = new DataView(new ArrayBuffer(size));
      fields.forEach(([at, val, len]) => (len === 2 ? v.setUint16(at, val, true) : v.setUint32(at, val, true)));
      return new Uint8Array(v.buffer);
    };
    files.forEach(([name, text]) => {
      const n = enc.encode(name);
      const data = enc.encode(text);
      const crc = crc32(data);
      const local = header(30, [[0, 0x04034b50], [4, 20, 2], [6, 0x800, 2], [12, 33, 2],
        [14, crc], [18, data.length], [22, data.length], [26, n.length, 2]]);
      const central = header(46, [[0, 0x02014b50], [4, 20, 2], [6, 20, 2], [8, 0x800, 2], [14, 33, 2],
        [16, crc], [20, data.length], [24, data.length], [28, n.length, 2], [42, offset]]);
      parts.push(local, n, data);
      dir.push(central, n);
      offset += 30 + n.length + data.length;
    });
    const dirSize = dir.reduce((s, p) => s + p.length, 0);
    const end = header(22, [[0, 0x06054b50], [8, files.length, 2], [10, files.length, 2], [12, dirSize], [16, offset]]);
    return [...parts, ...dir, end];
  }

  function workbook(rows) {
    const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const pkg = 'http://schemas.openxmlformats.org/package/2006';
    const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
    const data = rows.map((r) => `<row>${r.map((v) => `<c t="inlineStr"><is><t>${xml(v)}</t></is></c>`).join('')}</row>`).join('');
    return zip([
      ['[Content_Types].xml', `${head}<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${type}.worksheet+xml"/></Types>`],
      ['_rels/.rels', `${head}<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ['xl/workbook.xml', `${head}<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="Reports" sheetId="1" r:id="rId1"/></sheets></workbook>`],
      ['xl/_rels/workbook.xml.rels', `${head}<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`],
      ['xl/worksheets/sheet1.xml', `${head}<worksheet xmlns="${main}"><sheetData>${data}</sheetData></worksheet>`]
    ]);
  }

  function exportResultsXLSX(exam, results, students) {
    const blob = new Blob(workbook(buildRows(exam, results, students)), {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${exam.name.replace(/[\\/:*?"<>|\s]+/g, '_')}_sonuclar.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  global.EvalBeeXlsx = { exportResultsXLSX, buildRows, workbook };
})(window);
