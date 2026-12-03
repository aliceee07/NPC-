(function () {
  'use strict';

  /* ═══════════════════════════════════════════════════════════
     NPC MASTERED INFO  —  NPC「掌握的信息」（window.PlayerMasteredInfo 保留名）
     轨 1 PUBLIC_STREET：1–10 三人共用街景
     轨 2 按 charId：当天行程、当前周目的亲历、轮回记忆、现实与愧疚
     当前亲历来自 StageCatalog 与 InvestigationCatalog
     被消费：dialogue/flow.js、tools/loop-canon-viewer
  ═══════════════════════════════════════════════════════════ */

  var PUBLIC_STREET =
    '今天是八月十五，热得像要把柏油路烤软。街上的人比往常少，远处好像有艺术展的动静，风一过，海报边角哗啦啦响，但大多数人只是匆匆路过。';

  var SELF_BEFORE_MEET = {
    char1:
      '遇见这个陌生人之前，你从图书馆借了书出来，书包里装着大概三本，看了一下午，这会儿正慢慢往家走，顺路经过这条街。',
    char2:
      '遇见这个陌生人之前，你背着相机在街上转悠；附近有个艺术展，你进去看了一眼就嫌没意思出来了，剩下的时间都在街头拍照、找光线。',
    char3:
      '遇见这个陌生人之前，你守在店门口或小摊边，天热得闷，街上人少，你心里惦记着出去玩，却又一时走不开。',
  };

  var REINCARNATION_VAGUE = {
    char1:
      '从某个八月十五起，这条街像被卡住了——日子会重来，街上的人也在循环里碰面。你隐约觉得眼前这个陌生人会一次次倒下，像闪回里看过的画面，却说不清是梦还是真的发生过。',
    char2:
      '从某个八月十五起，一切像在原地打转：同样的热、同样的街、同样的人。你模糊地感到她会反复出事、反复离开，像底片曝光过度后叠在一起的影子，具体细节对不上焦距。',
    char3:
      '从某个八月十五起，世界像被折回同一个傍晚。你记得她会在街上反复出现、反复消失，像心里早就知道结局却说不出口——像周目里闪过的那种碎片，没有刀，只有闷热的空气和来不及伸出去的手。',
  };

  var REINCARNATION_REVEALED = {
    char1:
      '你已经知道这一天不是单次相遇：她一次次回到这条街，与你们反复说话、反复试着改变结局。你未必记得每一句话，但你知道自己见过她很多次，也知道她不是在胡言乱语。',
    char2:
      '你已经知道这一天反复发生过：她不是第一次站到你镜头前，也不是第一次带着疲惫和告别回来。你记不起所有细节，但你知道这些相遇累积过，不是梦，也不是巧合。',
    char3:
      '你已经知道她在轮回里反复回来过：她一次次经过你的门口、坐下、说话、离开。那些记忆不再只是雾，你知道自己见过她很多次，也知道她一直独自记着。',
  };

  var REALITY_AND_GUILT = {
    char1:
      '你越来越清楚：循环里的「今天」不是当初那个八月十五的现实。现实中，她出事时你沿墙离开了。你记的只有离开前亲眼看到的那一截。你当时只是站着，没有伸手——这份迟来的明白让你心虚，却还不知道该怎么开口。',
    char2:
      '你越来越清楚：循环里的「今天」不是当初那个八月十五的现实。现实中，她出事时你举着相机却没有按下该按的那一下。你记得取景框里和自己手上发生的事。你嘴上刻薄，心里却知道自己也在场——愧疚像镜头盖卡住了。',
    char3:
      '你越来越清楚：循环里的「今天」不是当初那个八月十五的现实。现实中，她出事时你把店门关上了。你只敢说自己在门槛内看到、听到的部分。你哭了，却没有走过去——此刻的愧疚是软的、烫的，你不想再用「我只是老板娘」搪塞过去。',
  };

  var BLOCK_HEADER =
    '【你此刻的生活与见闻】\n' +
    '先回应对方说出来的话。打招呼或只问这里是哪儿时，从眼前的街景简短回答。去处不清楚，可以问一句要去哪，别替对方设定目的。\n' +
    '下面是你自己的经历。聊到你正在做的事，或两人说到了同一件眼前的东西，可以顺势提起相关的一点，说到够对方接话就好。说起发生过的事，只讲自己见过、听过、做过的部分，拿不准的就保留。';

  var REVEALED_MEMORY_GUIDANCE =
    '你现在认得这个多次见过的人，可以自然流露熟悉、愧疚与关心。顺着此刻的谈话说你终于说得出口的那一点。';

  function normalizeLoopIndex(loopIndex) {
    var idx = Math.floor(Number(loopIndex));
    if (!Number.isFinite(idx) || idx < 1) return 1;
    return idx;
  }

  function normalizeCharId(charId) {
    if (charId === 'char1' || charId === 'char2' || charId === 'char3') return charId;
    return 'char1';
  }

  function getSectionsFor(loopIndex, charId) {
    var idx = normalizeLoopIndex(loopIndex);
    var cid = normalizeCharId(charId);
    var stageId = window.StageCatalog?.fromLoopIndex(idx);
    var witness = window.InvestigationCatalog?.get(stageId)?.witnesses[cid];
    var sections = {
      publicStreet: PUBLIC_STREET,
      selfBeforeMeet: SELF_BEFORE_MEET[cid] || '',
      experience: witness?.experience || '',
      reincarnation: '',
      realityGuilt: '',
    };
    if (idx >= 6 && idx <= 8) {
      sections.reincarnation = REINCARNATION_VAGUE[cid] || '';
    }
    if (idx >= 9) {
      sections.reincarnation = REINCARNATION_REVEALED[cid] || '';
      sections.realityGuilt = REALITY_AND_GUILT[cid] || '';
    }
    return sections;
  }

  function sectionsToLines(sections) {
    var lines = [];
    if (sections.publicStreet) {
      lines.push('【共同街景】' + sections.publicStreet);
    }
    if (sections.selfBeforeMeet) {
      lines.push('【你今天做过的事】' + sections.selfBeforeMeet);
    }
    if (sections.experience) {
      lines.push('【你当下留意的事】' + sections.experience);
    }
    if (sections.reincarnation) {
      lines.push('【关于轮回的模糊认知】' + sections.reincarnation);
    }
    if (sections.realityGuilt) {
      lines.push('【现实与愧疚】' + sections.realityGuilt);
    }
    return lines;
  }

  function getUnlockedLines(loopIndex, charId) {
    return sectionsToLines(getSectionsFor(loopIndex, charId));
  }

  function formatDialogueBlock(loopIndex, charId) {
    var idx = normalizeLoopIndex(loopIndex);
    var lines = getUnlockedLines(loopIndex, charId);
    if (!lines.length) return '';
    return [BLOCK_HEADER, idx >= 9 ? REVEALED_MEMORY_GUIDANCE : '', ...lines]
      .filter(Boolean).join('\n');
  }

  window.PlayerMasteredInfo = {
    PUBLIC_STREET: PUBLIC_STREET,
    SELF_BEFORE_MEET: SELF_BEFORE_MEET,
    REINCARNATION_VAGUE: REINCARNATION_VAGUE,
    REINCARNATION_REVEALED: REINCARNATION_REVEALED,
    REALITY_AND_GUILT: REALITY_AND_GUILT,
    getSectionsFor: getSectionsFor,
    getUnlockedLines: getUnlockedLines,
    formatDialogueBlock: formatDialogueBlock,
  };
})();
