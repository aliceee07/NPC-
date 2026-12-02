(function () {
  /* ═══════════════════════════════════════════════════════════
     LOOP SCRIPT  —  周目剧本配置层
     职责：持有 1–10 周目的：
       1. 三角色 × 两选项的 quick reply 文本；
       2. 测试模式下点击 quick reply 时的固定 mock 回复（reply + touched + closing_signal）；
       3. 测试模式下的占位日记正文（直接显示，无需 AI 生成）。
     依赖：无
     被消费：dialogue.js（quick reply 渲染 + 测试模式短路 mock）、loop.js（测试占位日记）。
     对外暴露：window.LoopScript
  ═══════════════════════════════════════════════════════════ */

  /* 通用「再见」与「我恨你」回复构造器（第 7/8 周目共用）：
     - 「我恨你们」走「冷淡反应」：touched=false（重复发泄不会再触动谁）；
     - 「可以陪陪我吗？」走「触发对应主题回忆」：touched=true。 */
  function buildAccompany78(charId) {
    if (charId === "char1") {
      return "坐过来。我手边这本书翻到一半，你跟着我看——今天你想看哪页都行，我不催。";
    }
    if (charId === "char2") {
      return "陪你？行——反正我也想找个人吵两句。你来，我替你骂回去，今天不嫌你烦。";
    }
    return "好啊。坐下来，我帮你把头发理一理——今天乱也没关系，乱也是好看的。";
  }

  function buildHate78(charId) {
    if (charId === "char1") {
      return "你又说这句了——好，你想恨就恨。我接得住，今天没什么我接不住的。";
    }
    if (charId === "char2") {
      return "又来。行——你恨吧，今天我连嘲讽你的力气都不想花。";
    }
    return "嗯。对不起——这句话你说过很多遍了，可我每一次都还站在这里。";
  }

  /* mock 模板：reply 字段必填；touched / closing_signal 默认 false */
  function mk(reply, touched, closing) {
    return {
      reply: String(reply || ""),
      touched: !!touched,
      closing_signal: !!closing,
    };
  }

  const QUICK_REPLIES_BY_LOOP = {
    1: {
      char1: [
        { text: "我好像刚醒过来……这里是哪条路？",
          mock: mk("（书包带往肩上提了提）这条街啊——图书馆出来拐两个弯就到我家。你要去哪一片？学校、超市、居民区，说个大概，我顺路指给你。八月十五热得很，别在太阳底下站太久。", true, false) },
        { text: "你也刚从图书馆出来吗？我脑子还有点蒙。",
          mock: mk("嗯，刚还书。（拍了拍书包）里面还有两本没看完，脑子确实转不动。你要是也晕，先站树荫里缓一缓——我不赶时间，想问什么就问。", true, false) },
      ],
      char2: [
        { text: "打扰了。你知道这是什么地方吗？",
          mock: mk("（相机还举着，眼睛没离开取景框）八月十五的街，还能是哪儿。你要地名还是想问你怎么站在这儿——后者才算问题。热成这样还出来晃，你是迷路还是心里有事。", true, false) },
        { text: "你一直在拍这条街吗？我有点认不清方向。",
          mock: mk("拍啊，光线还行。（终于放下相机看你一眼）认不清就直说要去哪儿，别绕。这条街不长，支路多，容易绕回去——你刚才是不是已经走过同一家店两次了。", false, false) },
      ],
      char3: [
        { text: "不好意思……我是不是打扰你了？",
          mock: mk("没有打扰。（轻轻摇头）店里今天人少，我站在门口发呆。你要是热，进来坐会儿，茶还温着——不用买东西也行。", true, false) },
        { text: "我站在这儿发愣很久了，你也觉得这条街怪怪的？",
          mock: mk("……怪吗？（揉了揉围裙角）我说不上来，就是热得人发闷，风一过又凉一下。你也站着不走，是等谁，还是跟自己较劲。", true, false) },
      ],
    },

    2: {
      char1: [
        { text: "你有没有觉得，今天好像来过这里？",
          mock: mk("（脚步慢下来）……你这么一说，我也觉得眼熟。可能是这条路走太多次了。你是指整条街，还是某个路口——说清楚点，我帮你对一对。", false, false) },
        { text: "我刚才脑子空了一下……你还好吧？",
          mock: mk("空了一下？（看你）八月十五容易中暑，你脸色不太好。要不要去便利店买瓶水，我书包里有纸巾。", true, false) },
      ],
      char2: [
        { text: "这条路我走第二遍了，你也觉得眼熟吗？",
          mock: mk("（挑眉）眼熟就眼熟，老街嘛。你走两遍不算多——有人能在这街口转好几圈。你是真迷路，还是心里有事绕圈。", false, false) },
        { text: "我记不清刚才发生了什么，你只当我在胡说。",
          mock: mk("胡说也行，我听着。（相机挂回肩上）记忆糊的时候最烦——拍了一堆，回家才发现全是糊的。你要是想理清，就从你最后记得的那一秒说起。", true, false) },
      ],
      char3: [
        { text: "……我又回到这个门口了。",
          mock: mk("（眼神柔了一下）回来就回来吧。门开着，你要不要进来坐——外头太热，站久了人更恍惚。", true, false) },
        { text: "今天街上闷得慌，你也想找个地方歇歇吗？",
          mock: mk("嗯……闷。（揉围裙）风一过又凉一下。你想歇就进来坐，茶还温着——不用买什么东西。", true, false) },
      ],
    },

    3: {
      char1: [
        { text: "前面是不是有花店？我想买一束花。",
          mock: mk("有，第二个路口右手边，招牌字掉了一块，门口摆绿萝，很好认。买花送人还是放家里？放家里得换水，麻烦，但……你要是真想要，就去。", true, false) },
        { text: "我一个人走这条街，心里有点发慌。",
          mock: mk("（停步看你）发慌就别硬走。前面有家便利店，也有花店——你要等人还是只想找个亮的地方站着。八月十五人少，别一个人往暗处钻。", true, false) },
      ],
      char2: [
        { text: "买花是不是很蠢？",
          mock: mk("蠢什么蠢。蠢的是随便买、随便送。（瞥你一眼）你想买就买，别管别人怎么说。前面有家，橱窗脏，真花还行——别买门口那堆塑料的。", true, false) },
        { text: "八月十五这条街……你常来吗？",
          mock: mk("常来啊，拍光线。（耸肩）热、人少、海报响——每年都差不多。你是本地人还是外头来晃的。", true, false) },
      ],
      char3: [
        { text: "我想买花，可不知道送给谁。",
          mock: mk("那就先送给自己。（眼角有点湿）花放在手里，至少这一刻是好看的。你要我帮你挑吗——今天白一点，还是粉一点。", true, false) },
        { text: "你店里的花……好看，可我今天笑不出来。",
          mock: mk("……没关系，不用笑。（低头看门口那盆吊兰）花还在，人难受也行。你想买就去前面那家，不想买就进来坐，我不催你。", true, false) },
      ],
    },

    4: {
      char1: [
        { text: "如果我出事了，你会拉我一把吗？",
          mock: mk("（脚步停了一下）……你活得好好的，说什么出事。（书包带勒进肩）我这种人，别人的事一向插不上手。——但今天我没走开，你听见了吗。", false, false) },
        { text: "你们三个，我总觉得在哪里见过。",
          mock: mk("见过？（侧脸看你，又移开）这条街就这几家店几个人，见过也不稀奇。你别盯着我看——看得我像欠你什么似的。", true, false) },
      ],
      char2: [
        { text: "真有人在你面前出事，你会上前吗？",
          mock: mk("（手指在镜头环上停住）看情况。有人拍照，有人跑，有人关门——（冷笑一声又收住）你问这个干什么，像在面试我。", false, false) },
        { text: "我快撑不住了——你能听我把话说完吗？",
          mock: mk("（相机垂下来）……你这话不像开玩笑。我听。（声音低下去）我嘴硬，不代表我聋。你要说什么，说完。", true, false) },
      ],
      char3: [
        { text: "你记得我吗？哪怕一点点。",
          mock: mk("不记得名字……可你这样问，我心里空了一块。（声音发颤）像欠你一句对不起。你以前来过店里吗，还是我在别的地方见过你。", true, false) },
        { text: "如果我等会儿就不在了……你还会开门吗？",
          mock: mk("别这么说……（捏紧围裙）门一直开着。你不在了，我站在门口等谁。（眼眶红了）你先别走，今天风很凉，别一个人往暗处去。", true, false) },
      ],
    },

    5: {
      char1: [
        { text: "刚才……我好像看见你路过，是错觉吗？",
          mock: mk("路过？（想了想）我从图书馆出来是走这条道……你可能晃了一下眼。八月十五人多少的，别自己吓自己。（停顿）你脸色很差，先站树荫里。", true, false) },
        { text: "我今天怎么总在想同一条街上发生的事？",
          mock: mk("……你这话说得像亲身经历过。（叹气）我要是知道为什么，就不用在太阳底下走这么久了。别吓我，先说你想问的是什么。", false, false) },
      ],
      char2: [
        { text: "定格下来的那一秒，还算活着吗？",
          mock: mk("（举起相机又放下）快门按下去，那一秒是活的——之后是照片。你问的是照片，还是记忆。（盯着你）你脑子里是不是有一帧怎么也删不掉。", true, false) },
        { text: "你有没有做过同一个梦，醒来还在原地？",
          mock: mk("做过。（难得没嘲讽）醒来还在床上，窗外还是那棵树——我懂。你说的是梦，还是「今天」本身。", true, false) },
      ],
      char3: [
        { text: "我刚才闪过一扇关上的门……是你吗？",
          mock: mk("（脸色白了一下）……我关门，是因为……（说不下去）那只是画面？还是你真的看见了。（声音很轻）你别逼我，我还没准备好认。", false, false) },
        { text: "三三，你心里是不是也背着什么事？",
          mock: mk("……有。（声音很轻）热、人、门——都有。你说的背着，是指今天，还是指很久。（不敢看你的眼睛）你别逼我一下说清楚。", true, false) },
      ],
    },

    6: {
      char1: [
        { text: "小一……我今天不想靠谁，你也别走开。",
          mock: mk("（脚步猛地一顿，书包带勒进肩）……你不想靠谁，又让我别走。（喉结动了一下）你眼神不像第一次见面。八月十五的热浪灌进耳朵，我本该走的，没走。", false, false) },
        { text: "为什么那天你转身就走了。",
          mock: mk("转身……（声音发紧）我脑子里闪过一个人倒下，我脚步快了——不，那是别的什么。（摇头）你别这样看我，我接不住。", false, false) },
      ],
      char2: [
        { text: "小二，你镜头对着谁，你心里清楚。",
          mock: mk("（相机砸在胸口，没举起）对着谁？——你谁啊，凭什么审我。（火上来又压住）不对，你眼睛……像看过我很多次。我烦，但我没走。", false, false) },
        { text: "为什么你不伸手。",
          mock: mk("伸手……（冷笑碎了）我按下快门的时候，手是抖的。你想听真话还是听好听的。", false, false) },
      ],
      char3: [
        { text: "三三，你关门那一下，我记了很久。",
          mock: mk("（抹布掉在地上）……关门。（眼眶红了，没退）你记了很久，我胸口也像被拧了一把——不是今天才疼，是疼了很久。", false, false) },
        { text: "为什么你不出来找我。",
          mock: mk("出来……（声音发颤）因为我怕。怕走出去就回不来了。（抬头看你）你也一个人记着，对不对。", true, false) },
      ],
    },

    7: {
      char1: [
        { text: "我恨你们。",
          mock: mk("（脚步顿了一下）……又说这句。我听得出来，你不是在骂我这个人。（书包带勒得疼）你还好吗。想骂就骂，我不走。", false, false) },
        { text: "我是不是又说过这些？你已经听烦了。",
          mock: mk("听烦了……（沉默很久）没有。我记不清是第几遍，可这三个字让我心里门响了一下。路灯亮得早，今天我不急着回家。", true, false) },
      ],
      char2: [
        { text: "我恨你们。",
          mock: mk("又来——我为什么说『又』。（攥紧相机带）行，你恨。我站这儿。比那些装没事的强。", false, false) },
        { text: "我今天连骂人的力气都没有了。",
          mock: mk("（放下相机）……那就别骂。（声音少见地平）站着也行，坐着也行。我答不上来为什么，可我不想走。", true, false) },
      ],
      char3: [
        { text: "我恨你们。",
          mock: mk("（捏紧围裙又松开）……嗯。你说过，我感觉说过。（喉咙堵着）对不起。我不知道还能做什么，但我不躲你。", false, false) },
        { text: "我脑子里全是糊的，你还能站一会儿吗。",
          mock: mk("能。（眼泪掉下来）糊就糊，不用说清楚。你经历了很多吧——讲不出来，就陪我站一会儿。", true, false) },
      ],
    },

    8: {
      char1: [
        { text: "我恨你们。",
          mock: mk("嗯。恨就恨。（把书包卸下一格，靠路灯）你看着很累。我不走，你想说就说，不说也行。", false, false) },
        { text: "可以陪陪我吗？",
          mock: mk(buildAccompany78("char1"), true, false) },
      ],
      char2: [
        { text: "我恨你们。",
          mock: mk("（没举相机）恨就恨。你还肯开口，比装死强。我在这儿。", false, false) },
        { text: "可以陪陪我吗？",
          mock: mk(buildAccompany78("char2"), true, false) },
      ],
      char3: [
        { text: "我恨你们。",
          mock: mk("（声音很轻）我知道。我不生气……只希望你好一点。茶凉了，我再去续。", false, false) },
        { text: "可以陪陪我吗？",
          mock: mk(buildAccompany78("char3"), true, false) },
      ],
    },

    9: {
      char1: [
        { text: "要是没有八月十五这一天，我们会成为朋友吗？",
          mock: mk("（肩膀微微一紧）……也许吧。书可以一起看，看完太难——我这本卡了三十七页。（声音软了一点）你怎么问得像告别。", true, false) },
        { text: "有些话我说过好多遍，你还肯听吗？",
          mock: mk("……说过就说过。（肩膀微微松）你问得像告别，也像怕人忘了。我听。哪一句你想再说一遍。", true, false) },
      ],
      char2: [
        { text: "今天倒下去的不是我了。你看见了吗？",
          mock: mk("（沉默几秒）看见了。（声音少见地平）手还在抖吧——抖就抖。你还站着，这就够了。别跟我扯哲学，今晚不想吵。", true, false) },
        { text: "我想把花还给你们，算告别。",
          mock: mk("花？……行。（别过脸）你要还就还，别搞得像施舍。——也不是。你累了，我知道。放那儿吧。", true, false) },
      ],
      char3: [
        { text: "如果明天真的会来，你想去哪？",
          mock: mk("（抬头看天）去亮一点的地方……不是给别人看，是试试自己会不会化掉。（轻笑）你说有吗。也许有，也许就是你肯去的那个方向。", true, false) },
        { text: "我们说过很多次话，对吧？",
          mock: mk("（眼眶湿了）……对吧。我不记得每一次，可心里知道。（握住围裙角）像有人常来坐这把椅子。你要走了吗。", true, false) },
      ],
    },

    10: {
      char1: [
        { text: "再见。",
          mock: mk("（书包带松了一格）再见。这一页我读完了。路上小心——别走容易绕晕的那条支路。", true, false) },
        { text: "这一路，谢谢你了。",
          mock: mk("……嗯。（书包带松了一格）谢什么谢，我也没做什么。（没看你）路不好走，别走容易绕晕的那条支路。再见。", true, false) },
      ],
      char2: [
        { text: "再见。",
          mock: mk("（盖上镜头盖）再见。别哭太难看——不像你。真不回来了，提前说一声，我给你拍张清楚的。", true, false) },
        { text: "这一路，谢了。",
          mock: mk("（停了一下）……谢就谢。（嗓子发紧）别搞得像最后一面——虽然你看着像。走吧。", true, false) },
      ],
      char3: [
        { text: "再见。",
          mock: mk("嗯……再见。（声音很轻）常来坐坐——啊，你要走了。（低头）至少这一次，我记得我们是朋友。", true, false) },
        { text: "谢谢你……我记得我们是朋友。",
          mock: mk("……（手轻轻碰了下围裙角）我也记得。（眼泪掉下来，在笑）朋友。灯我不点了，你走好。", true, false) },
      ],
    },
  };

  /* 测试模式占位日记：玩家「直接显示」的版本（不走 AI 生成）。
     注意：实际 AI 走 ending.js 的 runNotebookGeneration；
     这里的内容仅用于跳周目测试 / mock 路径下的日记显示。 */
  const TEST_NOTEBOOK_BODY_BY_LOOP = {
    1: [
      "笔尖划纸的声音很响。",
      "我好像刚醒：眼前一黑，再睁眼还是这条街，八月十五的太阳晒得柏油路发软。我从哪儿回来的？说不清。",
      "我跟三个人说了话。小一从图书馆出来，帮我指路；小二举着相机，嘴硬；三三站在店门口，给我倒了茶。我问路，他们都答了，像平常路人。",
      "然后脚底下忽然空了——风灌进耳朵，街远了。再亮起，还是这里。",
      "我得记住这一次看见了什么。",
    ].join("\n"),

    2: [
      "又来了。",
      "又是下坠：没疼，只有轻。黑暗里我以为会摔碎，却只是越坠越深。再睁眼，街口还是这个街口。",
      "我跟他们又聊了几句——这条街为什么总回到同一段？下坠是梦还是真的？他们答得平常，我却觉得违和。",
      "先写下来。下次醒来，也许能拼出一点什么。",
    ].join("\n"),

    3: [
      "我本来想买花。",
      "可这一次先来的不是店门——那个人走近，步子不快，却不停。我以前以为是错觉，今天才明白：不是梦。",
      "我想跑，街变窄了。冷锋进来，视野碎掉。黑下去前，脑子里只剩「花」。",
      "再醒来又是这条街。指尖还没碰到店门，就先暗了一次。",
      "我第一次确定：我会在这里被杀。",
    ].join("\n"),

    4: [
      "我想起来了。",
      "八月十五，我来买花。陌生人走过来，刀从背后进来，我倒在花店门口，血腥味很真。",
      "可我跟他们说话时，眼神是软的——小一脚步顿了一下；小二手指停在镜头环上；三三捏着围裙说「别这样说」。",
      "刀进身体的时候，没有一个人朝我走过来。记忆里还有三个模糊的影子，对不上脸。",
      "我今天再看他们，居然没那么恨。这不对。",
      "我只是想买一束花。",
    ].join("\n"),

    5: [
      "我又到了那一刻，很累，连抬头都像用尽力气。",
      "脑子里闪过画面：小一装作路过，小二在拍照，三三把店门关上了。——是这一轮？还是哪一轮？我说不清哪个世界是真的。",
      "我知道该躲，身体却慢半拍。刀还是落下。没有喊，只有无力。",
      "他们眼睛还是软的。越是这样，越无力。",
      "这一回我什么也改变不了。先记住这个疑惑。",
    ].join("\n"),

    6: [
      "这一回我确定了：闪回是真的。",
      "小一离开，小二拍照，三三关门——不是梦，就是八月十五那天。轮回里我们一起说过话、笑过，也和那一刻叠在同一条街上。",
      "我看得更清楚：他抬手前肩会先沉一下。可身体像隔着一层水，迈不出去。",
      "越看清，越无力。我对他们说了「恨」，也说了「为什么」——他们愣住的样子，像心里早就有答案。",
      "愉快和痛叠在一起。我死了。这个事实比太阳还烫。",
    ].join("\n"),

    7: [
      "<del>第 12 次</del>第 17 次：我又问三三「为什么」。她哭了。",
      "<del>第 19</del>第 23 次：小二没骂我，相机带攥紧又松开。",
      "第 31 次：小一说「我不走」。<del>朋友</del>……我划掉了。",
      "<del>数不清</del>本子全是划掉的线。脸、花、刀光搅在一起。",
      "今天我恨他们，他们也不躲——像跟着我一起碎。",
      "我又…",
    ].join("\n"),

    8: [
      "<del>第 17 次</del>我又问「可以陪陪我吗」。",
      "第 40 次：刀试过。没用。",
      "第 52 次：不说话。也没用。",
      "今天小一卸书包让我坐；小二说陪我骂两句；三三碰了下我的头发。",
      "他们的手在抖。<del>他们记得吗</del>……页缺了很多。",
      "如果她当时看见的是我躺在地上，会不会也陪着？",
      "我又……",
    ].join("\n"),

    9: [
      "太累了。弦快断了。",
      "他又来——这一回我侧身、抬腕，倒下去的不是我。手还在抖，我站在黑边上一会儿，没完全沉下去。",
      "我跟小一、小二、三三说话，像平常一样。他们道歉，像记得我；我心里松了一点。",
      "花、他们送我的零碎，我想还一点回去。不是逃，是把这一页写完。",
    ].join("\n"),

    10: [
      "花店淡了，像被水洇开。",
      "他们也不在了。小一说「这一页读完」；小二盖上镜头盖；三三声音很轻，像风。",
      "我说了再见，轮廓就散了。街安静得像没热闹过。",
      "我给自己买了一束花，放在该放的地方。也向那个会重复出现的影子道了别。",
      "合上本子。景物先没，我再没。",
    ].join("\n"),
  };

  function safeLoopIndex(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    const i = Math.floor(n);
    if (i < 1 || i > 10) return null;
    return i;
  }

  function getQuickReplies(charId, loopIndex) {
    const i = safeLoopIndex(loopIndex);
    if (i === null || !charId) return null;
    const bucket = QUICK_REPLIES_BY_LOOP[i];
    if (!bucket) return null;
    const list = bucket[charId];
    if (!Array.isArray(list)) return null;
    return list.map(function (item) {
      return String(item && item.text ? item.text : "");
    });
  }

  function getQuickReplyMock(charId, loopIndex, text) {
    const i = safeLoopIndex(loopIndex);
    if (i === null || !charId) return null;
    const bucket = QUICK_REPLIES_BY_LOOP[i];
    if (!bucket) return null;
    const list = bucket[charId];
    if (!Array.isArray(list)) return null;
    const target = String(text || "").trim();
    if (!target) return null;
    for (let k = 0; k < list.length; k++) {
      const item = list[k];
      if (item && String(item.text).trim() === target) {
        const m = item.mock || {};
        return {
          reply: String(m.reply || ""),
          touched: m.touched === true,
          closing_signal: m.closing_signal === true,
        };
      }
    }
    return null;
  }

  function getTestNotebookBody(loopIndex) {
    const i = safeLoopIndex(loopIndex);
    if (i === null) return "";
    const body = TEST_NOTEBOOK_BODY_BY_LOOP[i];
    return typeof body === "string" ? body : "";
  }

  // Phase 1 追加——by-stageId wrapper，内部转回 legacyLoopIndex
  function getQuickRepliesByStageId(charId, stageId) {
    var idx = window.StageCatalog ? window.StageCatalog.toLoopIndex(stageId) : null;
    if (idx === null) idx = 1;
    return getQuickReplies(charId, idx);
  }
  function getQuickReplyMockByStageId(charId, stageId, text) {
    var idx = window.StageCatalog ? window.StageCatalog.toLoopIndex(stageId) : null;
    if (idx === null) idx = 1;
    return getQuickReplyMock(charId, idx, text);
  }

  window.LoopScript = {
    QUICK_REPLIES_BY_LOOP,
    TEST_NOTEBOOK_BODY_BY_LOOP,
    getQuickReplies,
    getQuickReplyMock,
    getTestNotebookBody,
    getQuickRepliesByStageId,
    getQuickReplyMockByStageId,
  };
})();
