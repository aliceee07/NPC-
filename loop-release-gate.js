(function () {
  'use strict';

  /* ═══════════════════════════════════════════════════════════
     LOOP RELEASE GATE — AI 结构化周目放行（7/8→9、9→10）
     依赖：LoopBranchRouter, ConditionEvaluator, AuditLog, LoopReleaseGateCopy
     对外：window.LoopReleaseGate
  ═══════════════════════════════════════════════════════════ */

  var TEST_MODE_LS_KEY = 'npc_test_mode';

  var RELEASE_GATE_RESPONSE_SCHEMA = {
    type: 'object',
    title: 'release_gate_signals',
    properties: {
      relief: { type: 'boolean' },
      letting_go: { type: 'boolean' },
      willing_to_farewell: { type: 'boolean' },
      confidence: { type: 'string' },
      rationale_short: { type: 'string' },
    },
    required: ['relief', 'letting_go', 'willing_to_farewell', 'confidence', 'rationale_short'],
  };

  var GATE_DEFS = {
    dissolution_to_truth_9: {
      fromLoops: [7, 8],
      toLoop: 9,
      loopPhaseSuffix: 'release_gate',
      /** AI 为主：relief && letting_go；数值兜底：cross>50 时即使 AI 未释然或 AI 失败也可进 9 */
      allowedFromSignals: function (signals, numericMet, aiSucceeded) {
        return resolveDissolutionAllowed(signals, numericMet, aiSucceeded).allowed;
      },
      numericPrecondition: function (ctx) {
        try {
          if (window.LoopBranchRouter && typeof window.LoopBranchRouter.canEnterLoop9Numeric === 'function') {
            return !!window.LoopBranchRouter.canEnterLoop9Numeric(ctx || {});
          }
        } catch (_) {}
        return false;
      },
    },
    truth_to_farewell_10: {
      fromLoops: [9],
      toLoop: 10,
      loopPhaseSuffix: 'farewell_gate',
      allowedFromSignals: function (signals) {
        if (!signals) return false;
        var n = 0;
        if (signals.relief) n += 1;
        if (signals.letting_go) n += 1;
        if (signals.willing_to_farewell) n += 1;
        return n >= 2;
      },
      numericPrecondition: function () {
        return true;
      },
      aiFailFallbackAllowed: function () {
        return true;
      },
    },
  };

  function isNpcTestMode() {
    try {
      return localStorage.getItem(TEST_MODE_LS_KEY) === '1';
    } catch (_) {
      return false;
    }
  }

  function getGateDef(gateId) {
    return GATE_DEFS[gateId] || null;
  }

  function truncateDigest(text, maxLen) {
    var s = typeof text === 'string' ? text.trim() : '';
    if (!s) return '（无有效对话）';
    if (s.length <= maxLen) return s;
    return s.slice(0, maxLen) + '…';
  }

  function normalizeConfidence(value) {
    var v = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (v === 'high' || v === 'medium' || v === 'low') return v;
    return 'medium';
  }

  function normalizeSignals(raw) {
    if (!raw || typeof raw !== 'object') return null;
    return {
      relief: !!raw.relief,
      letting_go: !!raw.letting_go,
      willing_to_farewell: !!raw.willing_to_farewell,
    };
  }

  function buildVerdict(spec, partial) {
    var p = partial || {};
    var gateId = spec.gateId;
    var def = getGateDef(gateId);
    var signals = p.signals || { relief: false, letting_go: false, willing_to_farewell: false };
    var allowed = typeof p.allowed === 'boolean'
      ? p.allowed
      : (def && def.allowedFromSignals ? def.allowedFromSignals(signals) : false);
    return {
      allowed: allowed,
      confidence: normalizeConfidence(p.confidence),
      signals: signals,
      rationale_short: typeof p.rationale_short === 'string' ? p.rationale_short.slice(0, 80) : '',
      source: p.source || 'numeric_fallback',
      gate_id: gateId,
      evaluated_at: new Date().toISOString(),
    };
  }

  function cacheVerdict(gateId, verdict) {
    if (!gateId || !verdict) return;
    try {
      if (window.LoopState && typeof window.LoopState.setReleaseGateVerdict === 'function') {
        window.LoopState.setReleaseGateVerdict(gateId, verdict);
      }
    } catch (_) {}
  }

  function getCachedVerdict(gateId) {
    try {
      if (window.LoopState && typeof window.LoopState.getReleaseGateVerdict === 'function') {
        return window.LoopState.getReleaseGateVerdict(gateId);
      }
    } catch (_) {}
    return null;
  }

  function getMetricsFromSpec(spec) {
    if (spec && spec.metrics) return spec.metrics;
    try {
      if (window.ConditionEvaluator && typeof window.ConditionEvaluator.getMetrics === 'function') {
        return window.ConditionEvaluator.getMetrics({});
      }
    } catch (_) {}
    return {
      loop: { totalGained: 0, totalLost: 0, fullyLitCharIds: [] },
      crossReincarnation: { totalGained: 0, totalLost: 0, fullyLitCharIds: [] },
    };
  }

  function crossGainedGt(metrics, threshold) {
    var cross = (metrics && metrics.crossReincarnation) || {};
    return (Number(cross.totalGained) || 0) > (threshold || 50);
  }

  /** @returns {{ allowed: boolean, source: 'ai'|'numeric_fallback', aiPass: boolean }} */
  function resolveDissolutionAllowed(signals, numericMet, aiSucceeded) {
    var aiPass = !!(aiSucceeded && signals && signals.relief && signals.letting_go);
    var allowed = aiPass || !!numericMet;
    return {
      allowed: allowed,
      source: aiPass ? 'ai' : 'numeric_fallback',
      aiPass: aiPass,
    };
  }

  function isDissolutionGate(gateId) {
    return gateId === 'dissolution_to_truth_9';
  }

  function getDeterministicMockVerdict(spec) {
    var gateId = spec && spec.gateId;
    var metrics = getMetricsFromSpec(spec);
    var fromLoop = Math.floor(Number(spec && spec.fromLoop)) || 0;

    if (gateId === 'dissolution_to_truth_9') {
      var numericOk = crossGainedGt(metrics, 50);
      var mockSignals = { relief: false, letting_go: false, willing_to_farewell: false };
      var resolved = resolveDissolutionAllowed(mockSignals, numericOk, true);
      return buildVerdict(spec, {
        allowed: resolved.allowed,
        confidence: 'high',
        signals: mockSignals,
        rationale_short: resolved.aiPass
          ? '测试：mock AI 释然通过。'
          : (numericOk ? '测试：mock 未释然，数值兜底放行。' : '测试：未释然且数值未达标。'),
        source: 'mock',
      });
    }

    if (gateId === 'truth_to_farewell_10') {
      var loop9 = fromLoop === 9;
      return buildVerdict(spec, {
        allowed: loop9,
        confidence: 'high',
        signals: { relief: true, letting_go: true, willing_to_farewell: true },
        rationale_short: loop9 ? '测试：周目 9 终局 mock 放行。' : '测试：非周目 9，不放行。',
        source: 'mock',
      });
    }

    return buildVerdict(spec, {
      allowed: false,
      confidence: 'low',
      signals: { relief: false, letting_go: false, willing_to_farewell: false },
      rationale_short: '未知 gate',
      source: 'mock',
    });
  }

  function buildUserContent(spec) {
    var digests = spec.dialogueDigests || {};
    var lines = [
      '【本轮记忆整理】',
      truncateDigest(spec.loopMemory || '', 900),
      '',
      '【三位路人对话摘要】',
    ];
    Object.keys(digests).forEach(function (charId) {
      lines.push('— ' + charId + ' —');
      lines.push(truncateDigest(digests[charId], 400));
      lines.push('');
    });
    return lines.join('\n');
  }

  function buildAuditSourceIds() {
    var ids = [];
    try {
      if (window.AuditLog) {
        if (typeof window.AuditLog.getLoopMemoryLogId === 'function') {
          var lm = window.AuditLog.getLoopMemoryLogId();
          if (lm) ids.push(lm);
        }
        if (typeof window.AuditLog.getAllCharDialogueLogIds === 'function') {
          ids = ids.concat(window.AuditLog.getAllCharDialogueLogIds());
        }
      }
    } catch (_) {}
    return ids.filter(Boolean);
  }

  async function writeAssessmentAudit(spec, auditPayload, opts) {
    if (!window.AuditLog || typeof window.AuditLog.write !== 'function') return null;
    var def = getGateDef(spec.gateId);
    var fromLoop = Math.floor(Number(spec.fromLoop)) || 0;
    var loopPhase = 'loop_' + fromLoop + '_' + (def ? def.loopPhaseSuffix : 'release_gate');
    try {
      return await window.AuditLog.write('release_gate_assessment', auditPayload, {
        label: '周目放行·' + spec.gateId,
        loopPhase: loopPhase,
        sourceIds: buildAuditSourceIds(),
        status: opts && opts.status ? opts.status : 'ok',
        error: opts && opts.error ? opts.error : null,
        durationMs: opts && opts.durationMs != null ? opts.durationMs : null,
      });
    } catch (err) {
      console.warn('[LoopReleaseGate] audit write failed', err);
      return null;
    }
  }

  async function assess(spec) {
    var s = spec || {};
    var gateId = s.gateId;
    var def = getGateDef(gateId);
    if (!def) {
      return buildVerdict({ gateId: gateId || 'unknown' }, {
        allowed: false,
        source: 'numeric_fallback',
        rationale_short: '未知 gate',
      });
    }

    var t0 = Date.now();
    var ctx = { candorMetrics: getMetricsFromSpec(s) };
    var numericMet = def.numericPrecondition(ctx);
    var fromLoop = Math.floor(Number(s.fromLoop));
    if (!Number.isFinite(fromLoop) || fromLoop < 1) {
      fromLoop = def.fromLoops[0] || 1;
    }

    var systemPrompt = (window.LoopReleaseGateCopy && typeof window.LoopReleaseGateCopy.buildSystemPrompt === 'function')
      ? window.LoopReleaseGateCopy.buildSystemPrompt(gateId)
      : '评估周目放行信号。';
    var userContent = buildUserContent(s);

    if (isNpcTestMode()) {
      var mockVerdict = getDeterministicMockVerdict(s);
      cacheVerdict(gateId, mockVerdict);
      await writeAssessmentAudit(s, {
        gate_id: gateId,
        from_loop: fromLoop,
        to_loop: def.toLoop,
        system_prompt_full: systemPrompt,
        user_content: userContent,
        raw_ai_output: JSON.stringify({ mock: true }),
        verdict: mockVerdict,
        source: 'mock',
        numeric_precondition_met: numericMet,
        mock_source: true,
        fallback_reason: null,
      }, { durationMs: Date.now() - t0 });
      return mockVerdict;
    }

    var callGemini = s.callGemini;
    if (typeof callGemini !== 'function') {
      try {
        if (window.DialogueState && typeof window.DialogueState.callGemini === 'function') {
          callGemini = window.DialogueState.callGemini.bind(window.DialogueState);
        }
      } catch (_) {}
    }

    if (typeof callGemini !== 'function') {
      var noApiResolved = isDissolutionGate(gateId)
        ? resolveDissolutionAllowed(
          { relief: false, letting_go: false, willing_to_farewell: false },
          numericMet,
          false
        )
        : { allowed: def.aiFailFallbackAllowed(numericMet), source: 'numeric_fallback' };
      var noApi = buildVerdict(s, {
        allowed: noApiResolved.allowed,
        confidence: 'medium',
        signals: { relief: false, letting_go: false, willing_to_farewell: false },
        rationale_short: noApiResolved.allowed
          ? '无 API，数值兜底放行。'
          : '无 API，未达数值兜底。',
        source: noApiResolved.source,
      });
      cacheVerdict(gateId, noApi);
      await writeAssessmentAudit(s, {
        gate_id: gateId,
        from_loop: fromLoop,
        to_loop: def.toLoop,
        system_prompt_full: systemPrompt,
        user_content: userContent,
        raw_ai_output: null,
        verdict: noApi,
        source: noApiResolved.source,
        numeric_precondition_met: numericMet,
        mock_source: false,
        fallback_reason: 'no_call_gemini',
      }, { durationMs: Date.now() - t0, status: 'fallback' });
      return noApi;
    }

    var rawAi = null;
    var aiError = null;
    try {
      if (s.signal && s.signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      rawAi = await callGemini({
        label: '周目放行评估·' + gateId,
        systemPrompt: systemPrompt,
        messages: [{ role: 'user', content: userContent }],
        responseSchema: RELEASE_GATE_RESPONSE_SCHEMA,
        isEndingPhase: true,
        signal: s.signal,
      });
    } catch (err) {
      aiError = err && err.message ? String(err.message) : 'ai_call_failed';
    }

    if (!rawAi || typeof rawAi !== 'object') {
      var failResolved = isDissolutionGate(gateId)
        ? resolveDissolutionAllowed(
          { relief: false, letting_go: false, willing_to_farewell: false },
          numericMet,
          false
        )
        : { allowed: def.aiFailFallbackAllowed(numericMet), source: 'numeric_fallback' };
      var aiFail = buildVerdict(s, {
        allowed: failResolved.allowed,
        confidence: 'medium',
        signals: { relief: false, letting_go: false, willing_to_farewell: false },
        rationale_short: failResolved.allowed ? 'AI 失败，数值兜底放行。' : 'AI 失败，未达数值兜底。',
        source: failResolved.source,
      });
      cacheVerdict(gateId, aiFail);
      await writeAssessmentAudit(s, {
        gate_id: gateId,
        from_loop: fromLoop,
        to_loop: def.toLoop,
        system_prompt_full: systemPrompt,
        user_content: userContent,
        raw_ai_output: rawAi ? JSON.stringify(rawAi) : null,
        verdict: aiFail,
        source: failResolved.source,
        numeric_precondition_met: numericMet,
        mock_source: false,
        fallback_reason: aiError || 'ai_parse_failed',
      }, { durationMs: Date.now() - t0, status: 'fallback', error: aiError });
      return aiFail;
    }

    var signals = normalizeSignals(rawAi);
    if (!signals) {
      var parseResolved = isDissolutionGate(gateId)
        ? resolveDissolutionAllowed(null, numericMet, false)
        : { allowed: def.aiFailFallbackAllowed(numericMet), source: 'numeric_fallback' };
      var parseFail = buildVerdict(s, {
        allowed: parseResolved.allowed,
        confidence: 'medium',
        signals: { relief: false, letting_go: false, willing_to_farewell: false },
        rationale_short: parseResolved.allowed ? '解析失败，数值兜底放行。' : '解析失败，未达数值兜底。',
        source: parseResolved.source,
      });
      cacheVerdict(gateId, parseFail);
      await writeAssessmentAudit(s, {
        gate_id: gateId,
        from_loop: fromLoop,
        to_loop: def.toLoop,
        system_prompt_full: systemPrompt,
        user_content: userContent,
        raw_ai_output: JSON.stringify(rawAi),
        verdict: parseFail,
        source: parseResolved.source,
        numeric_precondition_met: numericMet,
        mock_source: false,
        fallback_reason: 'invalid_signals',
      }, { durationMs: Date.now() - t0, status: 'fallback' });
      return parseFail;
    }

    var finalResolved = isDissolutionGate(gateId)
      ? resolveDissolutionAllowed(signals, numericMet, true)
      : {
        allowed: def.allowedFromSignals(signals),
        source: 'ai',
      };
    var aiVerdict = buildVerdict(s, {
      allowed: finalResolved.allowed,
      confidence: normalizeConfidence(rawAi.confidence),
      signals: signals,
      rationale_short: rawAi.rationale_short || (isDissolutionGate(gateId) && finalResolved.allowed && !finalResolved.aiPass
        ? '数值兜底放行。'
        : ''),
      source: finalResolved.source,
    });
    cacheVerdict(gateId, aiVerdict);
    await writeAssessmentAudit(s, {
      gate_id: gateId,
      from_loop: fromLoop,
      to_loop: def.toLoop,
      system_prompt_full: systemPrompt,
      user_content: userContent,
      raw_ai_output: JSON.stringify(rawAi),
      verdict: aiVerdict,
      source: finalResolved.source,
      numeric_precondition_met: numericMet,
      mock_source: false,
      fallback_reason: (isDissolutionGate(gateId) && finalResolved.allowed && !finalResolved.aiPass)
        ? 'numeric_safety_valve'
        : null,
    }, { durationMs: Date.now() - t0 });
    return aiVerdict;
  }

  window.LoopReleaseGate = {
    assess: assess,
    getCachedVerdict: getCachedVerdict,
    getDeterministicMockVerdict: getDeterministicMockVerdict,
    GATE_DEFS: GATE_DEFS,
  };
})();
