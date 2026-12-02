(function () {
  'use strict';

  const dock = document.getElementById('investigation-dock');
  const dockTitle = document.getElementById('investigation-dock-title');
  const dockStatus = document.getElementById('investigation-dock-status');
  const entry = document.getElementById('investigation-place-entry');
  const topic = document.getElementById('investigation-topic');
  const dialog = document.getElementById('investigation-dialog');
  const title = document.getElementById('investigation-title');
  const content = document.getElementById('investigation-content');
  const back = document.getElementById('investigation-back');

  if (!dock || !dialog || !topic) return;

  const names = window.Investigation.names;
  let scene = 'case';
  let currentCharacterId = null;
  let characterBusy = false;
  let refreshDialogue = null;

  function create(tag, text, className) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function action(text, onClick) {
    const button = create('button', text, 'investigation-button');
    button.type = 'button';
    button.addEventListener('click', onClick);
    return button;
  }

  function progressText(stage) {
    const total = stage.needed.length + stage.definition.place.steps.length;
    const done = total - stage.missingWitnesses.length - stage.missingSite.length;
    return '核对 ' + done + ' / ' + total;
  }

  function renderDock() {
    const stage = window.Investigation.getCase();
    dock.hidden = !stage;
    const interview = window.Investigation.getInterview(currentCharacterId);
    topic.hidden = !interview;
    topic.disabled = characterBusy;
    if (interview) topic.textContent = '调查 · ' + interview.topic;
    if (!stage) return;

    dockTitle.textContent = '第 ' + stage.loopIndex + ' 周目 · ' + stage.definition.title;
    dockStatus.textContent = stage.complete ? '线索已拼齐' : progressText(stage);
    entry.hidden = !stage.placeOpen;
    entry.textContent = '前往' + stage.definition.place.name;
  }

  function showEvidence(parent, evidence) {
    if (evidence.length === 0) return;
    const list = create('ul', '', 'investigation-evidence');
    for (const item of evidence) {
      const row = create('li');
      row.append(create('strong', item.source), create('span', item.text));
      list.append(row);
    }
    parent.append(list);
  }

  function showPreviousCases() {
    const cases = window.StageCatalog.getAll()
      .map((stage) => window.Investigation.getCase(stage.legacyLoopIndex))
      .filter((stage) => stage.loopIndex !== window.LoopState.getLoopIndex() && stage.evidence.length > 0);
    if (!cases.length) return;
    const previous = create('details', '', 'investigation-previous');
    previous.append(create('summary', '已带回的线索'));
    for (const stage of cases) {
      previous.append(create('h3', '第 ' + stage.loopIndex + ' 周目 · ' + stage.definition.title));
      showEvidence(previous, stage.evidence);
    }
    content.append(previous);
  }

  function showCase(stage) {
    const definition = stage.definition;
    title.textContent = definition.title;
    content.append(create('p', '第 ' + stage.loopIndex + ' 周目 · ' + progressText(stage), 'investigation-kicker'));
    content.append(create('p', definition.question));
    const witnessList = create('ul', '', 'investigation-witnesses');
    for (const id of Object.keys(definition.witnesses)) {
      const interview = definition.witnesses[id];
      const status = stage.seen.includes(id) ? '已记录'
        : stage.gone.includes(id) ? '已送别'
        : stage.needed.includes(id) ? '待核对' : '补充线索';
      const row = create('li');
      row.append(create('strong', names[id]), create('span', interview.topic), create('span', status));
      witnessList.append(row);
    }
    content.append(witnessList);

    if (stage.placeOpen) {
      content.append(action('前往' + definition.place.name, () => render('place')));
    } else {
      const leads = [definition.place.openedBy].flat().map((id) => names[id]).join('、');
      content.append(create('p', '先从' + leads + '那里打听去哪儿查。', 'investigation-muted'));
    }
    if (stage.complete) {
      content.append(create('h3', '已拼出的结论'), create('p', definition.conclusion));
      if (stage.loopIndex < 10) {
        content.append(create('p', '本周目的调查已完成。结束这次轮回时可以带着结论推进。', 'investigation-confirmed'));
      }
    }
    showEvidence(content, stage.evidence);
    showPreviousCases();
  }

  function showPlace(stage) {
    const place = stage.definition.place;
    title.textContent = place.name;
    content.append(create('p', place.description));
    showEvidence(content, stage.evidence.filter((item) => item.source === place.name));

    if (!stage.nextStep) {
      content.append(create('p', '这里的线索已经核对完。', 'investigation-confirmed'));
      return;
    }
    if (stage.missingForStep.length) {
      const missing = stage.missingForStep.map((id) => names[id]).join('、');
      content.append(
        create('p', '要继续核对，先回街上听听' + missing + '的说法。', 'investigation-muted'),
        action('回街上找' + missing, () => dialog.close()),
      );
      return;
    }
    const next = action(stage.nextStep.label, () => {
      if (window.Investigation.inspectPlace(stage.nextStep.id)) {
        renderDock();
        refreshDialogue?.();
        render('place');
      }
    });
    content.append(next);
  }

  function render(view) {
    const stage = window.Investigation.getCase();
    if (!stage) return;
    scene = view === 'place' && stage.placeOpen ? 'place' : 'case';
    content.replaceChildren();
    back.textContent = scene === 'place' ? '返回线索' : '回到街上';
    if (scene === 'place') showPlace(stage);
    else showCase(stage);
    back.focus();
  }

  function open(view) {
    if (!dialog.open) dialog.showModal();
    render(view);
  }

  document.getElementById('investigation-open').addEventListener('click', () => open('case'));
  document.getElementById('investigation-close').addEventListener('click', () => dialog.close());
  entry.addEventListener('click', () => open('place'));
  back.addEventListener('click', () => {
    if (scene === 'place') render('case');
    else dialog.close();
  });

  window.InvestigationUI = {
    sync(characterId, busy) {
      currentCharacterId = characterId;
      characterBusy = Boolean(busy);
      renderDock();
    },
    setRefreshDialogue(callback) { refreshDialogue = callback; },
    refresh: renderDock,
  };
})();
