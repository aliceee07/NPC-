(function () {
  'use strict';

  // 调查结论属于主角。证词只写这个人亲历的部分，地点结果由调查动作交付。
  const cases = {
    orientation: {
      title: '先认路',
      question: '弄清今天是哪一天，以及三个人各从哪里看见这条街。',
      conclusion: '八月十五。小一从图书馆出来，小二从展览出来，三三一直守着店。三人的位置都能指向街口。',
      witnesses: {
        char1: {
          topic: '问来路', question: '你刚刚从哪里走过来？',
          reply: '图书馆。书还在包里呢。我走的是沿墙那一边，顺着墙就能到这儿。',
          finding: '小一从图书馆沿墙走到街上。',
        },
        char2: {
          topic: '问展览', question: '你相机里的这条街是从哪边拍的？',
          reply: '从展讯牌旁边。里头的展我看一眼就出来了。要认路，看那块牌比问我强。',
          finding: '小二离开展览后，从展讯牌旁拍街景。',
        },
        char3: {
          topic: '问店的位置', question: '你今天一直站在这里吗？',
          reply: '我在看店呀。门就在这儿，抬头看得到海报的背面。再远一点，我就看不清了。',
          finding: '三三从店门能看见海报背面。',
        },
      },
      place: {
        name: '展讯牌', openedBy: 'char2',
        description: '纸角被热风吹得哗啦响。展讯下面有一张很小的街区图。',
        steps: [
          { id: 'date', label: '翻开卷起的纸角', finding: '展讯上印着八月十五。' },
          { id: 'map', label: '沿街区图认三个起点', requires: ['char1', 'char3'], finding: '图书馆的墙、展讯牌和店门都朝向同一条街。三个人是从三个不同的方向看见这里的。' },
        ],
      },
    },
    flower_resonance: {
      title: '还是八月十五',
      question: '找出两样可以和上次核对的东西。再回到这里时，你得知道先看什么。',
      conclusion: '同一张展讯、同一道纸折，以及三个人相同的来路。这一天值得拿具体的东西核对。',
      witnesses: {
        char1: {
          topic: '问借书日期', question: '借书单上是几号？',
          reply: '八月十五。你看我还夹在这儿呢。为什么非要确认一次？',
          finding: '小一的借书单也是八月十五。',
        },
        char2: {
          topic: '问画面里的记号', question: '你拍这条街时，有没有什么好认的记号？',
          reply: '展讯右下角折了一道。每次起风，就那一角最吵。你去看一眼，省得是我眼花。',
          finding: '小二认得展讯右下角的折痕。',
        },
        char3: {
          topic: '问从门口听见的声音', question: '你站在店门口，刚刚听见了什么？',
          reply: '纸响了一下。我还想出去压一压呢，可店门得有人看着。我只能听见，没看清是什么地方卷起来。',
          finding: '三三在店门听见那阵纸响，分辨不出折痕。',
        },
      },
      place: {
        name: '展讯牌', openedBy: 'char2',
        description: '你又认出了那几张展讯。有人刚走过去，纸角在他身后拍着墙。',
        steps: [
          { id: 'crease', label: '找右下角的折痕', finding: '折痕确实在小二说的位置，压平后还是会弹起来。' },
          { id: 'crosscheck', label: '在店门这一侧等一阵风', requires: ['char1', 'char3'], finding: '在店门一侧听见纸角拍墙。日期、折痕和声音可以一起留作下一次醒来的对照。' },
        ],
      },
    },
    flower_impulse: {
      title: '街角的花',
      question: '查清花店和这条街的关系，看看这个反复吸引你注意的路口有什么。',
      conclusion: '花店在三条来路汇合的街角。花有一条可以再找到的路，眼前的熟悉感也有了落点。',
      witnesses: {
        char1: {
          topic: '问街角的花店', question: '从你走的那一边，能到花店吗？',
          reply: '沿墙走，拐过去就到。从这里看不见招牌，你要走到路口才看得见。',
          finding: '小一知道图书馆侧通往花店的路。',
        },
        char2: {
          topic: '问取景时的盲区', question: '为什么你拍的街景里看不见花店？',
          reply: '拐角把它挡住了。我镜头只能拍到光落在哪儿，不能把墙拍透。',
          finding: '相机位置的视线被街角挡住。',
        },
        char3: {
          topic: '问花从哪边来', question: '有拿花的人从你门前经过吗？',
          reply: '有时会有人从街角那边过来。夏天手里拿着花的人挺显眼，看清了我才敢说。',
          finding: '三三从店门能看见拿花的人从街角出现。',
        },
      },
      place: {
        name: '花店门口', openedBy: 'char1',
        description: '拐到街角，墙后露出花店的招牌。门边的花桶遮住了最下头的一行字。',
        steps: [
          { id: 'sign', label: '绕过花桶看招牌', finding: '花店入口朝着街口内侧，站在取景的那一边只能看见墙。' },
          { id: 'view', label: '从门口回看三个方向', requires: ['char2'], finding: '沿墙能到这儿，从店门也能看见有人走出来。相机那边只隔着一个拐角。' },
        ],
      },
      requiredWitnesses: ['char1', 'char2'],
    },
    truth_unveiled: {
      title: '站在三个位置看',
      question: '把那段记忆放回街上，分别核对谁能看见路口、谁只能看见一部分。',
      conclusion: '三人能看见的范围各不相同。你终于能把自己的记忆放回这条街上的一个位置。',
      witnesses: {
        char1: {
          topic: '问墙边能看见什么', question: '沿着墙走，在哪里才看得见街口？',
          reply: '墙尽头。再往前一小步，先看到开口，后面的人得等他也走出来才能看见。',
          finding: '小一的方向只能从墙的尽头看到街口。',
        },
        char2: {
          topic: '问取景框的边缘', question: '你站的位置，镜头边上会漏掉什么？',
          reply: '关着半扇的门会漏掉。门里有什么、人在干什么，都不在我能看清的地方。',
          finding: '小二从取景处不能看清店门内侧。',
        },
        char3: {
          topic: '问门槛内外的视线', question: '从店里往外，你第一眼会看哪里？',
          reply: '面前那一段街。再往墙外看就只剩一个角。我若往屋里退，角也看不见了。',
          finding: '三三从门内退后就失去对街角的视线。',
        },
      },
      place: {
        name: '街口', openedBy: 'char1',
        description: '街口的位置和那段记忆里一样。你走近一点，看见三条视线短暂交在这儿。',
        steps: [
          { id: 'wall', label: '沿墙走到边缘', finding: '这里只能看见街角外露的那一小段。' },
          { id: 'turn', label: '转身核对取景处和店门', requires: ['char2', 'char3'], finding: '取景处能扫到街面，门内只留一道窄缝。同一件事从三个位置看，会少掉不同的一截。' },
        ],
      },
    },
    rage_fracture: {
      title: '那一下从哪里来',
      question: '顺着自己记得的闪回来查。遇见只能证明位置的证词，就先把位置记下来。',
      conclusion: '你找到了记忆中的转角与自己站过的位置。有人在附近，每个人记得的仍只是短短的一截。',
      witnesses: {
        char1: {
          topic: '问她离开时朝哪儿走', question: '如果你走出去，会先往哪个方向？',
          reply: '我会沿墙走。到路口听得见身后有声，但只要拐过去，就看不到了。',
          finding: '小一的去路背向路口，拐过墙后无法看见身后。',
        },
        char2: {
          topic: '问镜头落点', question: '如果有人在那个转角停住，你能拍到吗？',
          reply: '镜头能对着那儿。至于他为什么停，拍了也不会告诉你。',
          finding: '转角在小二可取景的范围内。',
        },
        char3: {
          topic: '问门合上后听得见什么', question: '门合起来了，你还听得见街上吗？',
          reply: '纸响就听不太清。近一点的声响还能听到，可我绝不会说我看见了什么。',
          finding: '三三合门后还听得见近处，视线已经断了。',
        },
      },
      place: {
        name: '转角', openedBy: 'char2',
        description: '你认得这截墙。手掌贴上去时，闪回里的位置忽然清晰了一点。',
        steps: [
          { id: 'stand', label: '站回记忆中的位置', finding: '转角挡住了沿墙离开的那条路；从你这里能看见店门。' },
          { id: 'sound', label: '分别面朝街面和门缝听一会儿', requires: ['char1', 'char3'], finding: '视觉和声音从来不是同一份证词。那一刻有些人能听见，有些人可能还能看见。' },
        ],
      },
    },
    bitter_conflict: {
      title: '听见了什么',
      question: '问过三人各能说清的一截，再分辨你记住的声响来自哪里。',
      conclusion: '他们各自退开的位置可以对上。你掌握了他们当时的处境，也仍有权决定怎么回应。',
      witnesses: {
        char1: {
          topic: '问熟悉感到哪里为止', question: '你有没有想起来，我在那里倒下过？',
          reply: '我脑子里有个一闪就过去的画面。我只敢说这里像我见过的地方。你要是愿意，我可以说我站在哪里。',
          finding: '小一能指认自己站的位置，倒下的画面只是一闪而过。',
        },
        char2: {
          topic: '问重叠画面里能辨认的部分', question: '你那张叠在一起的底片，哪一部分最清楚？',
          reply: '墙和光斑。拍到人的那一截是糊的。我没把握说是谁，可光是从展讯这边过去的。',
          finding: '小二认得墙和光斑，不能辨认画面里的人。',
        },
        char3: {
          topic: '问她最后听见的声音', question: '那天你退回去之前，最清楚的是哪一声？',
          reply: '我记得门碰了一下门框。别的像隔着热气。你想分清那一响，可以在门槛外听。',
          finding: '三三能指认合门的声音。',
        },
      },
      place: {
        name: '店前门槛', openedBy: 'char3',
        description: '站到门槛边，纸响从左边来，门碰上框时是很短的一声。',
        steps: [
          { id: 'door', label: '把门轻轻推到门框', finding: '合门声短而近，和风吹展讯的声音分得开。' },
          { id: 'positions', label: '对照墙、展讯和门的方向', requires: ['char1', 'char2'], finding: '三条线索指的是三个位置。你可以把记得的那一刻拼回街面，留住仍说不准的部分。' },
        ],
      },
    },
    dissolution_a: {
      title: '先确认眼前的街',
      question: '当记忆开始打结，从三人说得清的事里找个可以重复确认的落点。',
      conclusion: '路灯下的影子、海报声和门槛都还对得上。碎掉的记忆暂时留下空白。',
      witnesses: {
        char1: {
          topic: '问脚下的街', question: '如果我又说不清在哪儿，你能提醒我什么？',
          reply: '先找路灯。灯脚在地上留着一道影，你站到影子边上再慢慢说。',
          finding: '小一提出用灯脚的影子稳住方向。',
        },
        char2: {
          topic: '问还能认出的东西', question: '有什么是模糊掉以后，你仍然认得的？',
          reply: '海报。看不清也听得出来。风一过，它会先响半下。',
          finding: '小二能认出海报起风时的声音。',
        },
        char3: {
          topic: '问能停一会儿的地方', question: '要是我先不问了，可以站在哪里？',
          reply: '灯那边看得见我这道门槛，你不用马上过来。先站一会儿就好。',
          finding: '从灯下仍能看见三三所守的门槛。',
        },
      },
      place: {
        name: '灯下', openedBy: 'char1',
        description: '灯杆立在地面的亮处。你把注意力先放回脚边。',
        steps: [
          { id: 'shadow', label: '沿灯脚的影子站定', finding: '影子的方向固定，可以拿来辨认这块街面。' },
          { id: 'anchor', label: '听纸响，再望向门槛', requires: ['char2', 'char3'], finding: '声音和门槛分别来自两个方向。你终于能分清眼前的街和脑子里重叠的几段记忆。' },
        ],
      },
    },
    dissolution_b: {
      title: '把几句话对齐',
      question: '再听同一段话时，找出他们能重复确认的细节。',
      conclusion: '展厅出口、街面热气和店门口仍能接成一条路线。重复的话里也有可以站得住的几件事。',
      witnesses: {
        char1: {
          topic: '问今天最熟悉的细节', question: '我可能问过了。你刚才在哪里？',
          reply: '图书馆出来，书包还背着呢。你问几次我也是从那里过来的。',
          finding: '小一反复确认背着借来的书沿墙回来。',
        },
        char2: {
          topic: '问展厅的出口', question: '那些重影里，出口还看得出来吗？',
          reply: '能。出来头一下就是亮，我眯了眼。你站到出口那条明暗交界，会知道我说什么。',
          finding: '小二确认展厅出口的明暗交界，其他画面模糊。',
        },
        char3: {
          topic: '问她还愿不愿意等', question: '如果我还说同一句，你会在这儿吗？',
          reply: '我在门口。这回你想缓一缓，就从那片亮处一直望过来。我会站着。',
          finding: '三三在店门呼应那片亮处。',
        },
      },
      place: {
        name: '展厅外檐', openedBy: 'char2',
        description: '外檐落下一道阴影，往外一步，街面突然变得发亮。',
        steps: [
          { id: 'border', label: '走到明暗交界', finding: '出口的一瞬亮光确实刺眼。走出来后，街的方向并没有改。' },
          { id: 'doorway', label: '从出口一路望到店门', requires: ['char3'], finding: '亮处尽头能望见店门。把两人的证词连起来，你就有了一条能够重走的路线。' },
        ],
      },
      requiredWitnesses: ['char2', 'char3'],
    },
    seeking_release: {
      title: '他们当时各做了什么',
      question: '请三个人各自说清当时的一件事，再决定这一天如何告别。',
      conclusion: '小一离开了，小二举着相机停在原地，三三合了门。三份亲口承认终于能放在一起。',
      witnesses: {
        char1: {
          topic: '听小一说当时的选择', question: '那天我倒下以后，你做了什么？',
          reply: '我走了。这句话我以前说不出口。我记得自己沿墙转过去，没再回头。',
          finding: '小一承认当时离开，没再回头。',
        },
        char2: {
          topic: '听小二说没按下的一刻', question: '相机在你手上时，你最后做了什么？',
          reply: '举着。偏偏那个时候我没按。我一直记得的是自己站在那里，然后什么也没做。',
          finding: '小二承认举着相机却没按下，也没伸手。',
        },
        char3: {
          topic: '听三三说合门之后', question: '门关上以后，你还记得什么？',
          reply: '我记得我把门合上了。我在门后哭了会儿，始终没走过去。我很久才敢告诉你这句。',
          finding: '三三承认合门，留在门后。',
        },
      },
      place: {
        name: '第一个路口', openedBy: 'char1',
        description: '这次你能从街口往回看，试着按听到的证词走一遍。',
        steps: [
          { id: 'retrace', label: '沿那条离开的路走到转角', finding: '转出去就很难再看见街内。你知道小一是在哪里把视线移开的。' },
          { id: 'assembly', label: '把镜头、墙和门放回原位', requires: ['char2', 'char3'], finding: '三个人能各自确认自己的停留或离开。拼合三份证词后，你可以决定把这段记忆带去告别。' },
        ],
      },
    },
    final_departure: {
      title: '给还留在街上的人一朵花',
      question: '问清还在街上的人想怎样告别，再到花店备好他们的花。',
      conclusion: '花已经备好。把它们递给还在街上的人，再一个一个目送他们离开。',
      witnesses: {
        char1: {
          topic: '问这一页读到哪儿', question: '书读完以后，你下一步想做什么？',
          reply: '把它合上就好。我想走到墙的尽头，回头看最后一眼。花店在那边，你去时帮我看看门开着吗？',
          finding: '小一想合上书，再把墙那一侧看最后一遍。',
        },
        char2: {
          topic: '问最后一张要留给谁', question: '你还想留一张什么照片？',
          reply: '就留街口吧。等光过去，我会盖上镜头盖。想拿花的话，转角那家还开着。',
          finding: '小二想留住街口的光，然后盖上镜头盖。',
        },
        char3: {
          topic: '问放下这家店之后', question: '今天可以把钥匙放下吗？',
          reply: '可以。该看的人都看过了。我想出去走一走，你若要送花，去街角那家，就在门外等你。',
          finding: '三三想放下钥匙，终于走出店门。',
        },
      },
      place: {
        name: '花店', openedBy: ['char1', 'char2', 'char3'],
        description: '门边放着几束花。你想把它们留给还在这条街上的人。',
        steps: [
          { id: 'arrange', label: '把等着送出的花摆到门边', finding: '把花束分开放。还在街上的人都有自己可以带走的一朵。' },
          { id: 'collect', label: '带走送别需要的花', requires: ['char1', 'char2', 'char3'], finding: '你按三个人各自的告别，把还需要的花带回街上。' },
        ],
      },
    },
  };

  window.InvestigationCatalog = {
    get(stageId) {
      return Object.prototype.hasOwnProperty.call(cases, stageId) ? cases[stageId] : null;
    },
  };
})();
