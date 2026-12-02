(function () {
  'use strict';

  /* ═══════════════════════════════════════════════════════════
     NOTEBOOK CONFIG  —  跨周目日记骨架（firstVisit / repeatVisit 双轨）
     对外暴露：window.NotebookConfig
  ═══════════════════════════════════════════════════════════ */

  const FINAL_LOOP_INDEX = 10;

  const LOOP_NOTEBOOK_TONE = {
    1: {
      emotion: "初始无知、只知道眼前一黑就回到了原地",
      memoryLevel: "low",
      infoSnippet: "她不知道完整真相，只记得自己和街上的人说话，行走，莫名其妙眼前一黑，回到原点。",
      notebookPromptAddendum: "",
    },
    2: {
      firstVisit: {
        emotion: "莫名重开、恍惚记录、下坠违和，想要探索这个地方",
        memoryLevel: "low",
        infoSnippet: "她只觉得莫名其妙：莫名其妙重开、莫名其妙下坠、莫名其妙又回到相似的街口；先把这些违和记下来。想要多问问其他人发现更多信息。",
        notebookPromptAddendum: "语气：困惑、恍惚、莫名其妙；像刚经历一段说不清的过场后又落回原地。",
      },
      repeatVisit: {
        emotion: "习惯重开、更短更疲惫",
        memoryLevel: "low",
        infoSnippet: "她又重开了；语气更短、更习惯。",
        notebookPromptAddendum: "重复停留：信息量逐渐增加。强调要继续和其他人对话获得信息。",
      },
    },
    3: {
      firstVisit: {
        emotion: "震惊、第一次确认被人杀死（此前只有莫名重开/下坠）。想弄清袭击者。",
        memoryLevel: "partial",
        infoSnippet:
          "周目1–2：只有眼前一黑、下坠、回到街口，说不清原因。周目3：第一次遭遇袭击/冷锋/被杀（非「又」一次）。可写忽然想买一朵花的闪念，不要写窗台常开花或熟悉的花束。",
        notebookPromptAddendum:
          "本局首次到达周目3：写「第一次确认被人杀死」的震惊与不信；禁止「又死了」「第几次」「三四次」；禁止把页眉「轮回 N」当成被杀次数；禁止周目4+的买花执念/窗台花；不要重复周目2「只是重开」语气。",
      },
      repeatVisit: {
        emotion: "又死了、疲惫，对花的执念。",
        memoryLevel: "partial",
        infoSnippet: "她又死了；用「又」「再一次」口吻，不重复首次震惊的长篇揭秘。",
        notebookPromptAddendum: "重复：「又死了/又被杀了」；缩短，不要像第一次发现凶杀那样展开。",
      },
    },
    4: {
      firstVisit: {
        emotion: "买花执念与被杀、困在轮回",
        memoryLevel: "clear",
        infoSnippet: "八月十五这天，她想起自己来买花，却被陌生路人杀死，困在无尽轮回；记忆里好像也出现了另外三个人的身影，但是十分模糊。",
        notebookPromptAddendum: "首次：完整写出买花→被杀→轮回困局；可提花店橱窗。另外三个人本轮的举动，和记忆里模糊的其他的身影的疑惑。",
      },
      repeatVisit: {
        emotion: "记忆仍在、更疲惫",
        memoryLevel: "clear",
        infoSnippet: "记忆仍在，但更疲惫；不重复完整揭秘，用碎片语气。",
        notebookPromptAddendum: "重复：不要重复首次完整揭秘句；写疲惫与片段。",
      },
    },
    5: {
      firstVisit: {
        emotion: "想起了新的画面，不确定画面是那个轮回，疑惑",
        memoryLevel: "fractured",
        infoSnippet: "八月十五的某个画面又浮上来：也是自己死掉，别人看着自己死去；小一装作路过，小二在拍照，三三悄悄关上了店门。",
        notebookPromptAddendum: "首次：可展开小一路过、小二拍照、三三关店的画面与之前的其他轮回和他们的交流的撕裂，和与本轮三个人行动的差异，主角感到疑惑，不知道那是哪个世界，也不知道什么是真实",
      },
      repeatVisit: {
        emotion: "疑惑，陷入回忆",
        memoryLevel: "fractured",
        infoSnippet: "片段再现；可以有对三人这一轮选择和之前的画面选择的追问；对整个轮回和不断变化的世界的存在意义的疑惑。",
        notebookPromptAddendum: "重复：短句、碎片，不要像第一次展开三个人的故事。",
      },
    },
    6: {
      firstVisit: {
        emotion: "确认三人见死不救的画面即现实、矛盾疲惫",
        memoryLevel: "fractured",
        infoSnippet:
          '八月十五那天，她确认之前闪回里看见的才是真实——小一离开，小二在拍照，三三关上了店门。轮回里那些愉快的瞬间，和那一刻的痛苦叠在一起；这一刻，和那一刻重合了。',
        notebookPromptAddendum:
          '首次：写「发现」式确信——闪回（小一离开/小二拍照/三三关门）即真实；愉快瞬间与那一刹痛苦重叠、两刻重合，非再次惊讶。',
      },
      repeatVisit: {
        emotion: "已确信、矛盾疲惫",
        memoryLevel: "fractured",
        infoSnippet: "已确信；写矛盾与疲惫，非再次「发现」。",
        notebookPromptAddendum: "重复：不再写「原来如此」式发现。",
      },
    },
    7: {
      firstVisit: {
        emotion: "模糊、疲惫、反复",
        memoryLevel: "fractured",
        infoSnippet: "难以分清第几次；脸、声音、花与死亡的碎片。过去的记忆。",
        notebookPromptAddendum: "7/8 首次：允许 2–6 处 <del>，末尾截断句。",
      },
      repeatVisit: {
        emotion: "更短更重复",
        memoryLevel: "fractured",
        infoSnippet: "更短、更重复；更多划掉与半截句。",
        notebookPromptAddendum: "重复：比首次更短，更多 <del>，禁止重复首次关键词堆叠。",
      },
    },
    8: {
      firstVisit: {
        emotion: "麻木中寻找出口",
        memoryLevel: "fractured",
        infoSnippet: "删改越来越多；记忆被折叠；句子常半截停下。难以分清第几次；脸、声音、花与死亡的碎片。过去的记忆。",
        notebookPromptAddendum: "允许 <del> 与截断。",
      },
      repeatVisit: {
        emotion: "更短更重复",
        memoryLevel: "fractured",
        infoSnippet: "更重复；更少字，更多删改。简单记录自己的行动和撕裂的记忆",
        notebookPromptAddendum: "重复：更短、更多 <del>，策略相近。",
      },
    },
    9: {
      firstVisit: {
        emotion: "释然节拍、可暗示送花",
        memoryLevel: "clear",
        infoSnippet: "她感到疲惫，释然。也感觉一切足够了，想要放下。她想起了自己的花，想起过去轮回经历的事情，他们在轮回中送给她的花朵，也许她想要还回去。",
        notebookPromptAddendum: "可暗示「花」与告别，不要写「送花就能离开」的完整剧透。",
      },
      repeatVisit: {
        emotion: "释然，平静的语调记录行动和回忆",
        memoryLevel: "clear",
        infoSnippet: "平静的日常，",
        notebookPromptAddendum: "平静的记录自己在这个世界的生活，就好像是普通的一天一样。",
      },
    },
    10: {
      firstVisit: {
        emotion: "消散与真正离开",
        memoryLevel: "resolved",
        infoSnippet: "送花的行为导致了其他的人消失，平静回忆其他人的记忆，记录自己也要离别。",
        notebookPromptAddendum: "收束：景物先没，我再没；向包括杀手在内的人道别。",
      },
      repeatVisit: {
        emotion: "超度进度不同",
        memoryLevel: "resolved",
        infoSnippet: "她已超度若干人；街更空；仍走向告别。",
        notebookPromptAddendum: "重复：可与 liberationCount 呼应，写「又送走一个」式疲惫释然。",
      },
    },
  };

  function pickTrack(preset, isFirstVisit) {
    if (!preset) return null;
    if (preset.firstVisit && preset.repeatVisit) {
      return isFirstVisit ? preset.firstVisit : preset.repeatVisit;
    }
    return preset;
  }

  function getTonePresetFor(loopIndex, options) {
    const idx = Number(loopIndex);
    if (!Number.isFinite(idx)) return null;
    const preset = LOOP_NOTEBOOK_TONE[idx];
    if (!preset) return null;
    const opt = options || {};
    const isFirst = opt.isFirstVisit !== false;
    const track = pickTrack(preset, isFirst);
    if (!track) return null;
    return {
      emotion: track.emotion || "",
      memoryLevel: track.memoryLevel || "",
      infoSnippet: track.infoSnippet || "",
      notebookPromptAddendum: track.notebookPromptAddendum || "",
      isFirstVisit: opt.isFirstVisit !== false,
    };
  }

  function getFinalLoopIndex() {
    return FINAL_LOOP_INDEX;
  }

  function isObfuscatedLoop(loopIndex) {
    const idx = Number(loopIndex);
    return idx === 7 || idx === 8;
  }

  window.NotebookConfig = {
    LOOP_NOTEBOOK_TONE: LOOP_NOTEBOOK_TONE,
    getTonePresetFor: getTonePresetFor,
    getFinalLoopIndex: getFinalLoopIndex,
    isObfuscatedLoop: isObfuscatedLoop,
    getTonePresetByStageId: function (stageId, options) {
      var idx = window.StageCatalog ? window.StageCatalog.toLoopIndex(stageId) : null;
      if (idx === null) idx = 1;
      return getTonePresetFor(idx, options);
    },
    isObfuscatedStage: function (stageId) {
      return stageId === 'dissolution_a' || stageId === 'dissolution_b';
    },
  };
})();
