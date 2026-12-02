(function () {
  'use strict';

  /* ═══════════════════════════════════════════════════════════
     LOOP ENDING COPY  —  终局相位文案（纯配置）
     被消费：ending.js、tools/loop-canon-viewer
     对外暴露：window.LoopEndingCopy
  ═══════════════════════════════════════════════════════════ */

  var DEFAULT_EPILOGUE_LABEL = '她闭上眼，然后又睁开';

  var ENDING_PHASE_BY_LOOP = {
    1: {
      phase1: '脚下忽然空了——像从梦里栽下去，风灌满耳朵，却不知道要落到哪里。',
      phase2: '没有疼，只有一阵莫名其妙的轻。街道、路灯、人声都远了。',
      phase3: '黑暗落下来。你以为自己会摔碎，却只是越坠越深——然后什么都听不见。',
      epilogue: DEFAULT_EPILOGUE_LABEL,
    },
    2: {
      phase1: '脚下忽然空了——像从梦里栽下去，风灌满耳朵，却不知道要落到哪里。',
      phase2: '没有疼，只有一阵莫名其妙的轻。街道、路灯、人声都远了。',
      phase3: '黑暗落下来。你以为自己会摔碎，却只是越坠越深——然后什么都听不见。',
      epilogue: DEFAULT_EPILOGUE_LABEL,
    },
    3: {
      phase1:
        '街还是那条街，路灯还是昏的。你下意识等脚下再空一次——像前几次那样坠下去。可脚底钉得很实，只有后颈慢慢发凉，像有谁正贴着你的影子。',
      phase2:
        '那股寒意忽然重了，沉得喘不过气。你还来不及回头，已经有人擦着你肩侧站定，近得能闻到一点金属的腥气。',
      phase3:
        '冷锋从肋下捅进来，快得不像真的。疼还没爬上来，视野就先碎了——碎开之前，你忽然很想买一朵花，说不清是为什么。',
      epilogue:
        '你想买一束花。指尖还没碰到店门，视野就先暗了下去——再亮起时，又是一条熟悉的街。',
    },
    4: {
      phase1: '又到了这个时刻。你手里攥着那束花，指节发白，胸口那股恨意比风还冷。',
      phase2: '你盯着他一步步走近，脑子里全是前几次倒下去的画面。你不想退，也不想求，只想问一句为什么偏偏是你。',
      phase3: '可他还是逼到面前，刀还是落下。花从你手里滑下去，恨意没来得及说出口，就和你一起砸进黑暗里。',
      epilogue: DEFAULT_EPILOGUE_LABEL,
    },
    5: {
      phase1:
        '又到了这个时刻。你用力想看清他——脸在哪、手在哪、刀在哪，样样都要对准，可画面始终虚着，怎么眨也聚不拢。',
      phase2:
        '你知道该躲。肩已经侧出去，脚也蹬地了——动作却像陷在雾里，慢半拍，也躲不开。',
      phase3:
        '你还是倒下去。没有认输，只有不甘：就差一点，再清楚一点，再快一点就好了。',
      epilogue: DEFAULT_EPILOGUE_LABEL,
    },
    6: {
      phase1: '又到了这个时刻。这一回你看得更清楚：他抬手前肩会先沉一下，脚步总比预想慢半拍才落地。',
      phase2: '你几乎能提前读出他的每一个动作，知道下一秒会发生什么，可身体还是像隔着一层水，怎样也迈不出那一步。',
      phase3: '你眼睁睁看着一切按预想发生。越看清，越无力——你还是被追上，还是只能沉下去。',
      epilogue: DEFAULT_EPILOGUE_LABEL,
    },
    7: {
      phase1: '又到了这个时刻。你甚至数得清他第几步会贴近——差距明明白白，像一道早就画好的线。',
      phase2:
        '你想动，肌肉却不听使唤，像被钉在原地，只能眼睁眼看着那条线一寸寸压近。你甚至想不起袖中那把刀是什么时候掉的——也许根本没拿出来过。',
      phase3: '你什么也做不了。刀落下来的时候，你只剩下一种清澈的无力。',
      epilogue: DEFAULT_EPILOGUE_LABEL,
    },
    8: {
      phase1: '又到了这个时刻。脑子像被什么东西啃过，昨天、上周、上一辈子叠在同一条街上，分不清哪一层才是今天。',
      phase2:
        '你明明记得结局，却还是忍不住笑出声，骂一句，又重复昨天做过的动作——像一台坏掉的录音机。袖中那把刀又被夺走了。像每一次。',
      phase3: '刀落下来的时候，你分不清疼和笑哪个更响；这一回，声音特别大，大到连自己的心跳都听不见。',
      epilogue: DEFAULT_EPILOGUE_LABEL,
    },
    9: {
      phase1: '又到了这个时刻。你已经把他的动作看得一清二楚：哪一步会逼近，哪只手会先抬起，什么时候会真正动手。',
      phase2: '这一次你没有慌。你在他出手前半拍侧身、抬腕、发力，所有动作像排练过无数次，干净得近乎冷静。',
      phase3: '刀光闪过，倒下去的人不再是你。你站在原地喘气，手还在抖，却仍站着，进入了那片熟悉的黑。',
      epilogue: DEFAULT_EPILOGUE_LABEL,
    },
    10: {
      phase1: '又到了这个时刻——这一回，你已经知道接下来会发生什么。你抬手，握紧了袖中那把每一次都被夺走的刀。',
      phase2: '他还是朝你走来，步子还是那样不肯停。可这一次，你迎了上去，没有躲，也没有再求。',
      phase3: '刀光闪了一下。这一回，倒下的是他。你弯腰，把手里那束刚买的花，轻轻放在他身边——这一次，留下的人不是他，是花。',
      epilogue: '她合上笔记本，转身离开了这条街。',
    },
  };

  function getEndingCopyForLoop(loopIndex) {
    var idx = Math.max(1, Math.min(10, Math.floor(Number(loopIndex)) || 1));
    return ENDING_PHASE_BY_LOOP[idx] || ENDING_PHASE_BY_LOOP[1];
  }

  function getDefaultEpilogueLabel() {
    return DEFAULT_EPILOGUE_LABEL;
  }

  window.LoopEndingCopy = {
    DEFAULT_EPILOGUE_LABEL: DEFAULT_EPILOGUE_LABEL,
    ENDING_PHASE_BY_LOOP: ENDING_PHASE_BY_LOOP,
    getEndingCopyForLoop: getEndingCopyForLoop,
    getDefaultEpilogueLabel: getDefaultEpilogueLabel,
  };
})();
