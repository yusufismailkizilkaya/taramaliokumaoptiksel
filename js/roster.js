/**
 * Öğrenci listesi okuyucu: e-Okul "Sınıf Listesi" CSV'si ve sade "No;Ad Soyad;Sınıf;İletişim" listesi.
 */
(function (global) {
  'use strict';

  // Tırnak içindeki satır sonlarını koruyan CSV ayrıştırıcı
  function parseRows(text) {
    const src = text.replace(/^\uFEFF/, '');
    const delim = src.includes(';') ? ';' : src.includes('\t') ? '\t' : ',';
    const rows = [];
    let row = [], cell = '', quoted = false;
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (quoted) {
        if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') quoted = false;
        else cell += c;
      } else if (c === '"' && cell === '') quoted = true;
      else if (c === delim) { row.push(cell.trim()); cell = ''; }
      else if (c === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
      else if (c !== '\r') cell += c;
    }
    row.push(cell.trim());
    rows.push(row);
    return rows.filter((r) => r.some(Boolean));
  }

  function classFromTitle(text) {
    const m = text.match(/-\s*([^-\n]*?)\s*\/\s*([^\s/]+)\s+Şubesi/);
    if (!m) return null;
    return `${m[1].replace(/\.\s*Sınıf[ıi]?/, '').trim()}/${m[2]}`;
  }

  function parseStudents(text) {
    const rows = parseRows(text);
    const isSchoolList = rows.some((r) => r.includes('Öğrenci No') && r.includes('Adı'));
    const out = [];
    let className = '';
    let cols = null;

    rows.forEach((r, i) => {
      if (isSchoolList) {
        const cls = classFromTitle(r.join(' '));
        if (cls) { className = cls; cols = null; return; }
        if (r.includes('Öğrenci No') && r.includes('Adı')) {
          cols = { no: r.indexOf('Öğrenci No'), name: r.indexOf('Adı'), last: r.indexOf('Soyadı') };
          return;
        }
        if (!cols || !/^\d+$/.test(r[cols.no] || '')) return;
        const name = [r[cols.name], r[cols.last]].filter(Boolean).join(' ');
        if (name) out.push({ rollNo: r[cols.no], name, className });
      } else {
        if (!r[0] || (i === 0 && /no|numara|roll/i.test(r[0]))) return;
        out.push({ rollNo: r[0], name: r[1] || `Öğrenci ${r[0]}`, className: r[2] || '', contact: r[3] || '' });
      }
    });
    return out;
  }

  global.EvalBeeRoster = { parseStudents, parseRows };
})(window);
