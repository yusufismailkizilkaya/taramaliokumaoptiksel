/**
 * EvalBee Web - Domain Models (Aligned with com.evalbee.core.scanning_engine.models)
 */
(function (global) {
  'use strict';

  const OPTION_LABELS = ['A', 'B', 'C', 'D', 'E', 'F'];
  const SET_LABELS = ['A', 'B', 'C', 'D'];

  function uid(prefix = 'id') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function createDefaultSubject(index = 0) {
    const defaults = ['Türkçe', 'Matematik', 'Fen Bilimleri', 'Sosyal Bilgiler'];
    return {
      id: uid('sub'),
      name: defaults[index] || `Bölüm ${index + 1}`,
      questionCount: 20,
      optionCount: 5, // 3, 4, 5
      positiveMark: 1,
      negativeMark: 0.25
    };
  }

  function createExamTemplate(overrides = {}) {
    return {
      id: overrides.id || uid('exam'),
      name: overrides.name || 'Yeni Deneme Sınavı',
      className: overrides.className || 'Genel',
      rollDigits: Number(overrides.rollDigits) || 4,
      examSets: Number(overrides.examSets) || 4, // 1, 2, 4
      negativeRatio: overrides.negativeRatio !== undefined ? Number(overrides.negativeRatio) : 0.25,
      includeQR: overrides.includeQR !== undefined ? Boolean(overrides.includeQR) : true,
      subjects: overrides.subjects || [
        { id: uid('sub'), name: 'Türkçe', questionCount: 20, optionCount: 5, positiveMark: 1, negativeMark: 0.25 },
        { id: uid('sub'), name: 'Matematik', questionCount: 20, optionCount: 5, positiveMark: 1, negativeMark: 0.25 }
      ],
      answerKeys: overrides.answerKeys || {}, // { 'A': { 1: 0, 2: 2, ... }, 'B': { ... } }
      createdAt: overrides.createdAt || Date.now(),
      updatedAt: Date.now()
    };
  }

  function getTotalQuestions(exam) {
    return (exam.subjects || []).reduce((acc, s) => acc + (Number(s.questionCount) || 0), 0);
  }

  // qNum sınav genelinde benzersizdir (kayıt/puanlama); ekranda ders içi numara gösterilir.
  function questionLabel(exam, qNum) {
    let start = 0;
    for (const s of exam.subjects || []) {
      const n = Number(s.questionCount) || 0;
      if (qNum <= start + n) return { subjectName: s.name, no: qNum - start };
      start += n;
    }
    return { subjectName: '', no: qNum };
  }

  global.EvalBeeModels = {
    questionLabel,
    OPTION_LABELS,
    SET_LABELS,
    uid,
    createDefaultSubject,
    createExamTemplate,
    getTotalQuestions
  };
})(window);
