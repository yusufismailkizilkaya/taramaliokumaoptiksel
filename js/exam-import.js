/**
 * Cevap anahtarı CSV'sinden sınav oluşturur.
 * Sütunlar: Sinav;Grup;Ders;Soru;Sik;Kazanim
 */
(function (global) {
  'use strict';

  const norm = (s) => String(s ?? '').trim().toLocaleUpperCase('tr-TR');

  function parseExams(text) {
    const rows = global.EvalBeeRoster.parseRows(text);
    if (!rows.length) return [];
    const head = rows[0].map(norm);
    const find = (...names) => head.findIndex((h) => names.includes(h));
    const c = {
      exam: find('SINAV', 'SİNAV'),
      group: find('GRUP'),
      lesson: find('DERS'),
      no: find('SORU'),
      key: find('SIK', 'ŞIK', 'SİK'),
      topic: find('KAZANIM', 'KAZANİM')
    };
    if (c.exam < 0 || c.lesson < 0 || c.no < 0 || c.key < 0) return [];

    const exams = new Map();
    rows.slice(1).forEach((r) => {
      const name = r[c.exam];
      const lesson = r[c.lesson];
      const no = Number(r[c.no]);
      if (!name || !lesson || !Number.isInteger(no) || no < 1 || no > 120) return;
      const group = r[c.group] || 'Genel';
      const id = `${name}|${group}`;
      if (!exams.has(id)) exams.set(id, { name, className: group, lessons: new Map() });
      const lessons = exams.get(id).lessons;
      if (!lessons.has(lesson)) lessons.set(lesson, new Map());
      lessons.get(lesson).set(no, {
        key: global.EvalBeeModels.OPTION_LABELS.indexOf(norm(r[c.key])), // -1: boş
        topic: r[c.topic] || ''
      });
    });

    return [...exams.values()].map((e) => {
      const subjects = [];
      const key = {};
      const outcomes = {};
      let start = 0;
      let missing = 0;
      e.lessons.forEach((questions, lesson) => {
        const count = Math.max(...questions.keys());
        const top = Math.max(...[...questions.values()].map((q) => q.key));
        subjects.push({ name: lesson, questionCount: count, optionCount: Math.max(5, top + 1) });
        for (let i = 1; i <= count; i++) {
          const q = questions.get(i);
          if (q && q.key >= 0) key[start + i] = q.key;
          else missing++;
          if (q && q.topic) outcomes[start + i] = q.topic;
        }
        start += count;
      });
      return { name: e.name, className: e.className, subjects, key, outcomes, total: start, missing };
    });
  }

  global.EvalBeeExamImport = { parseExams };
})(window);
