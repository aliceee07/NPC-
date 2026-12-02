(function () {
  'use strict';

  /* Prompt / rubric 文案 — 供 loop-release-gate.js 引用 */

  var RUBRIC_SIGNALS = [
    'relief（释然）：主角与 NPC 对本周目创伤/执念是否出现可辨认的松动或接纳，而非仍在激烈对抗或完全否认。',
    'letting_go（放下）：是否不再执着于改写已发生的事、或不再把全部责任钉死在单一对象上（允许复杂与犹豫，但需有「松手」迹象）。',
    'willing_to_farewell（愿意告别）：是否出现面向分离/终结的心理准备（不必煽情，但不宜仍完全封闭未来可能性）。',
  ].join('\n');

  window.LoopReleaseGateCopy = {
    buildSystemPrompt: function (gateId) {
      if (gateId === 'truth_to_farewell_10') {
        return [
          '你是「周目放行评估者」（truth→farewell）。根据本轮记忆与对话摘要，判断主角是否具备进入「告别周」的心理结构。',
          '只依据输入文本，不编造未出现的情节，不剧透未来周目编号或机制。',
          '',
          '信号 rubric：',
          RUBRIC_SIGNALS,
          '',
          '输出 JSON 字段：relief, letting_go, willing_to_farewell（布尔）, confidence（high|medium|low）, rationale_short（≤80 字，中文，无剧透）。',
        ].join('\n');
      }
      return [
        '你是「周目放行评估者」（dissolution→truth）。根据本轮记忆与对话摘要，判断主角是否已从消解/执念周目中走出，可进入「真相周」。',
        '只依据输入文本，不编造未出现的情节，不剧透未来周目编号或机制。',
        '',
        '信号 rubric：',
        RUBRIC_SIGNALS,
        '',
        '输出 JSON 字段：relief, letting_go, willing_to_farewell（布尔）, confidence（high|medium|low）, rationale_short（≤80 字，中文，无剧透）。',
      ].join('\n');
    },
  };
})();
