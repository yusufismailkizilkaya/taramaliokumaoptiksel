/**
 * EvalBee Web - Grading & Analytics Engine
 */
(function (global) {
  'use strict';

  function gradeSheet(exam, scanAnswers, examSet = 'A') {
    const keyMap = (exam.answerKeys && (exam.answerKeys[examSet] || exam.answerKeys['A'])) || {};
    const negRatio = Number(exam.negativeRatio) || 0;

    let correct = 0;
    let incorrect = 0;
    let blank = 0;
    let score = 0;

    const subjectStats = {};
    (exam.subjects || []).forEach((s) => {
      subjectStats[s.id] = { name: s.name, correct: 0, incorrect: 0, blank: 0, score: 0 };
    });

    const details = scanAnswers.map((ans) => {
      const correctOption = keyMap[ans.qNum] !== undefined ? Number(keyMap[ans.qNum]) : null;
      const sel = ans.selectedOption;
      let status = 'UNATTEMPTED';
      let qScore = 0;

      if (sel === -1) {
        blank++;
        status = 'UNATTEMPTED';
      } else if (sel === -2) {
        incorrect++;
        status = 'INVALID';
        qScore = -(ans.positiveMark * negRatio);
      } else if (correctOption === null) {
        status = 'NOT_ASSIGNED';
      } else if (sel === correctOption) {
        correct++;
        status = 'CORRECT';
        qScore = ans.positiveMark;
      } else {
        incorrect++;
        status = 'INCORRECT';
        qScore = -(ans.positiveMark * negRatio);
      }

      score += qScore;
      const sub = subjectStats[ans.subjectId];
      if (sub) {
        if (status === 'CORRECT') sub.correct++;
        else if (status === 'INCORRECT' || status === 'INVALID') sub.incorrect++;
        else if (status === 'UNATTEMPTED') sub.blank++;
        sub.score += qScore;
      }

      return {
        qNum: ans.qNum,
        subjectId: ans.subjectId,
        selectedOption: sel,
        correctOption,
        status,
        score: qScore
      };
    });

    const net = correct - incorrect * negRatio;

    return {
      correct,
      incorrect,
      blank,
      net: Number(net.toFixed(2)),
      score: Number(score.toFixed(2)),
      subjectStats,
      details
    };
  }

  function computeClassAnalytics(exam, results) {
    if (!results.length) {
      return { count: 0, avg: 0, max: 0, min: 0, questionStats: [] };
    }

    const scores = results.map((r) => Number(r.score) || 0);
    const sum = scores.reduce((a, b) => a + b, 0);
    const totalQ = global.EvalBeeModels.getTotalQuestions(exam);
    const questionStats = [];

    for (let q = 1; q <= totalQ; q++) {
      let c = 0;
      let w = 0;
      let b = 0;
      results.forEach((r) => {
        const d = (r.details || []).find((x) => x.qNum === q);
        if (!d || d.status === 'UNATTEMPTED') b++;
        else if (d.status === 'CORRECT') c++;
        else w++;
      });
      const rate = results.length ? Math.round((c / results.length) * 100) : 0;
      questionStats.push({ qNum: q, correct: c, incorrect: w, blank: b, successRate: rate });
    }

    return {
      count: results.length,
      avg: Number((sum / results.length).toFixed(2)),
      max: Math.max(...scores),
      min: Math.min(...scores),
      questionStats
    };
  }

  global.EvalBeeGrader = {
    gradeSheet,
    computeClassAnalytics
  };
})(window);
