(function () {
  /* ═══════════════════════════════════════════════════════════
     NPC LOOP MEMORY  —  NPC 跨周目静态补丁表
     职责：持有每个 NPC 在 1–10 周目对"眼前这个陌生人"的感受层变化。
     分期规则（与剧情节拍对齐）：
       1–3 周目 = null（NPC 完全没有违和，原始人设状态）
       4–6 周目 = 莫名亲近 / 不愿反击 / 心软（感受层，不直说记忆）
       7–8 周目 = 即便对方表现疯狂，仍感到熟悉与同情
       9 周目   = 完全放开，直接承认记忆与愧疚
      10 周目  = 经过很多日夜后的熟悉与释然（终局 stage3 NPC 退场见 ending-participation.js）
     依赖：无
     被消费：loop.js 在 injectArchive 时通过 getStaticPatchFor 注入到 systemPrompt
     对外暴露：window.NPCLoopMemory
  ═══════════════════════════════════════════════════════════ */

  const STATIC_PATCH_BY_CHAR_LOOP = {
    char1: {
      1: null, 2: null, 3: null,
      4: '跟她说时会莫名放松，有点想亲近。',
      5: '看着她觉得这人值得信任。',
      6: '她说恨时你本该反驳，却莫名心软，下不去口。',
      7: '她说话很乱，但你熟悉、同情，不想烦她。',
      8: '她重复同样的话，你仍愿意再听一遍。',
      9: '你想起来了：她已经在同一天里回来过很多次。你记得这些轮回，也有愧疚，想听她说完。',
      10: '你记得这场漫长轮回，也记得她一次次回来。现在像经过很多日夜再见到她，很熟悉，也释然了。',
    },
    char2: {
      1: null, 2: null, 3: null,
      4: '跟她说时会没那么烦躁，愿意多听一点。',
      5: '看着她觉得这人值得多说一句。',
      6: '她骂恨时你本该顶回去，却愣了，不太想吵。',
      7: '她说话很乱，但你熟悉、同情，不想刻薄。',
      8: '她又在重复，你嫌烦但没走。',
      9: '你想起来了：她已经在同一天里回来过很多次。你记得这些轮回，也有愧疚，想替她说几句。',
      10: '你记得这场漫长轮回，也记得她一次次回来。现在像经过很多日夜再见到她，很熟悉，也释然，不太想再刺她。',
    },
    char3: {
      1: null, 2: null, 3: null,
      4: '跟她说时心里变软，有点想亲近。',
      5: '看着她觉得可以真心待她，不必再套路。',
      6: '她说恨时你喉咙发紧，既想躲又想听她说完。',
      7: '她说话很乱，但你熟悉、同情，不害怕。',
      8: '她又在重复，你没把她当麻烦，愿意陪着。',
      9: '你想起来了：她已经在同一天里回来过很多次。你记得这些轮回，也有愧疚，想帮她。',
      10: '你记得这场漫长轮回，也记得她一次次回来。现在像经过很多日夜再见到她，很熟悉，也释然，想好好陪她。',
    },
  };

  function getStaticPatchFor(charId, loopIndex) {
    const idx = Number(loopIndex);
    if (!charId || !Number.isFinite(idx)) return "";
    const row = STATIC_PATCH_BY_CHAR_LOOP[charId];
    if (!row) return "";
    const v = row[idx];
    return typeof v === "string" && v.trim() ? v : "";
  }

  // Phase 1 追加——by-stageId wrapper
  window.NPCLoopMemory = {
    STATIC_PATCH_BY_CHAR_LOOP,
    getStaticPatchFor,
    getStaticPatchByStageId: function (charId, stageId) {
      var idx = window.StageCatalog ? window.StageCatalog.toLoopIndex(stageId) : null;
      if (idx === null) idx = 1;
      return getStaticPatchFor(charId, idx);
    },
  };
})();
