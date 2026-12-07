    (function initAgyDartHandoffPrompt(root) {
      'use strict';

      const HANDOFF_GREETING_MODES = Object.freeze(['baby', 'partner', 'wingman', 'none', 'custom']);
      const HANDOFF_GREETING_CUSTOM_MAX_CHARS = 24;
      const HANDOFF_GREETING_PRESETS = Object.freeze({
        baby: Object.freeze({ zh: '宝宝', en: 'Sweetie' }),
        partner: Object.freeze({ zh: '伙伴', en: 'Partner' }),
        wingman: Object.freeze({ zh: '战友', en: 'Wingman' })
      });

      const HANDOFF_GREETING_EDGE_PUNCT_RE = /^[\s,，、:：!！?？。.\-—~～]+|[\s,，、:：!！?？。.\-—~～]+$/g;

      const CLIENT_CONV_ID_SECRET_RULES = Object.freeze([
        { re: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g, replacement: '[REDACTED:ANTHROPIC_KEY]' },
        { re: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}\b/g, replacement: '[REDACTED:OPENAI_KEY]' },
        { re: /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/g, replacement: '[REDACTED:STRIPE_KEY]' },
        { re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/g, replacement: '[REDACTED:GITHUB_TOKEN]' },
        { re: /\bAIza[0-9A-Za-z_-]{30,}\b/g, replacement: '[REDACTED:GOOGLE_API_KEY]' },
        { re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, replacement: '[REDACTED:AWS_ACCESS_KEY]' },
        { re: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g, replacement: '[REDACTED:SLACK_TOKEN]' },
        { re: /\bhf_[A-Za-z0-9]{25,}\b/g, replacement: '[REDACTED:HF_TOKEN]' },
        { re: /\bnpm_[A-Za-z0-9]{30,}\b/g, replacement: '[REDACTED:NPM_TOKEN]' },
        { re: /\bpypi-[A-Za-z0-9_-]{30,}\b/g, replacement: '[REDACTED:PYPI_TOKEN]' },
        { re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, replacement: '[REDACTED:JWT]' }
      ]);

      function toWellFormedString(val) {
        const s = String(val ?? '');
        if (typeof s.toWellFormed === 'function') {
          return s.toWellFormed();
        }
        let out = '';
        for (let i = 0; i < s.length; i += 1) {
          const code = s.charCodeAt(i);
          if (code >= 0xd800 && code <= 0xdbff) {
            const next = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
            if (next >= 0xdc00 && next <= 0xdfff) {
              out += s[i] + s[i + 1];
              i += 1;
            } else {
              out += '\uFFFD';
            }
          } else if (code >= 0xdc00 && code <= 0xdfff) {
            out += '\uFFFD';
          } else {
            out += s[i];
          }
        }
        return out;
      }

      function sliceUtf16Safe(str, maxLen) {
        const limit = Math.max(0, Math.floor(Number(maxLen) || 0));
        if (!str || limit === 0) return '';
        if (str.length <= limit) return str;
        let end = limit;
        const code = str.charCodeAt(end - 1);
        if (code >= 0xd800 && code <= 0xdbff) {
          end -= 1;
        }
        return str.slice(0, end);
      }

      function sanitizeHandoffGreetingCustom(raw) {
        if (typeof raw !== 'string') return '';
        const cleaned = toWellFormedString(raw)
          .replace(/[\x00-\x1f\x7f]/g, ' ')
          .replace(/["'`「」『』<>]/g, '')
          .replace(/\s+/g, ' ')
          .replace(HANDOFF_GREETING_EDGE_PUNCT_RE, '');
        if (!cleaned) return '';
        return Array.from(cleaned)
          .slice(0, HANDOFF_GREETING_CUSTOM_MAX_CHARS)
          .join('')
          .replace(HANDOFF_GREETING_EDGE_PUNCT_RE, '');
      }

      function normalizeHandoffGreetingPref(raw) {
        const defaults = { mode: 'baby', custom: '' };
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          if (typeof raw === 'string') {
            const trimmed = raw.trim();
            if (!trimmed) return { ...defaults };
            try {
              return normalizeHandoffGreetingPref(JSON.parse(trimmed));
            } catch {
              const lower = trimmed.toLowerCase();
              if (HANDOFF_GREETING_MODES.includes(lower)) {
                return { mode: lower, custom: '' };
              }
              return { ...defaults };
            }
          }
          return { ...defaults };
        }
        const rawMode = typeof raw.mode === 'string' ? raw.mode.trim().toLowerCase() : '';
        const mode = HANDOFF_GREETING_MODES.includes(rawMode) ? rawMode : 'baby';
        const custom = sanitizeHandoffGreetingCustom(raw.custom);
        return { mode, custom };
      }

      function resolveHandoffGreetingText(pref, lang) {
        const norm = normalizeHandoffGreetingPref(pref);
        if (norm.mode === 'none') return '';
        if (norm.mode === 'custom') return norm.custom;
        const preset = HANDOFF_GREETING_PRESETS[norm.mode] || HANDOFF_GREETING_PRESETS.baby;
        return lang === 'zh' ? preset.zh : preset.en;
      }

      function redactConvIdForDisplayAnchor(id) {
        let out = toWellFormedString(id);
        for (const rule of CLIENT_CONV_ID_SECRET_RULES) {
          out = out.replace(rule.re, rule.replacement);
        }
        return out;
      }

      function flattenDisplayAnchor(val, maxBytes = 96) {
        if (val === null || val === undefined) return '';
        const flat = toWellFormedString(val)
          .replace(/[\r\n\t\x00-\x1f\x7f-\x9f]+/g, ' ')
          .replace(/\s{2,}/g, ' ')
          .trim();
        if (!flat) return '';
        if (flat.length <= maxBytes) return flat;
        const suffix = maxBytes >= 16 ? '...' : '';
        const bodyCap = Math.max(0, maxBytes - suffix.length);
        return `${sliceUtf16Safe(flat, bodyCap)}${suffix}`;
      }

      function wrapInlineCode(text) {
        const s = toWellFormedString(text).replace(/[\r\n]+/g, ' ').trim();
        const runs = s.match(/`+/g) || [];
        const maxRun = runs.reduce((m, r) => Math.max(m, r.length), 0);
        const delim = '`'.repeat(maxRun + 1);
        const needsPad =
          s.startsWith('`') ||
          s.endsWith('`') ||
          (s.startsWith(' ') && s.endsWith(' ') && s.trim().length > 0);
        return needsPad ? `${delim} ${s} ${delim}` : `${delim}${s}${delim}`;
      }

      function sanitizePromptPlainText(text) {
        const clean = toWellFormedString(text)
          .replace(/[\r\n]+/g, ' ')
          .trim();
        if (!clean) return '';
        if (/`{3,}/.test(clean)) {
          return wrapInlineCode(clean);
        }
        return clean;
      }

      function formatSemanticHandoffPrompt(snapshot, lang, greetingPref) {
        if (
          !snapshot ||
          snapshot.confirmedConversation !== true ||
          !snapshot.anchors ||
          snapshot.anchors.confirmed !== true
        ) {
          return '';
        }
        const redactionEnabled = snapshot.secretRedactionEnabled !== false;
        const a = snapshot.anchors;
        const isZh = lang === 'zh';
        const anchorLines = [];
        const displayConvId = a.conversationId
          ? redactionEnabled
            ? flattenDisplayAnchor(redactConvIdForDisplayAnchor(a.conversationId), 96)
            : a.conversationId
          : '';
        if (displayConvId) {
          anchorLines.push(
            isZh ? `- 会话 ID：${wrapInlineCode(displayConvId)}` : `- Conversation: ${wrapInlineCode(displayConvId)}`
          );
        }
        const displaySessionId = a.sessionId
          ? redactionEnabled
            ? flattenDisplayAnchor(redactConvIdForDisplayAnchor(a.sessionId), 96)
            : a.sessionId
          : '';
        if (displaySessionId && displaySessionId !== displayConvId) {
          anchorLines.push(
            isZh
              ? `- 检查点 Session：${wrapInlineCode(displaySessionId)}`
              : `- Checkpoint Session: ${wrapInlineCode(displaySessionId)}`
          );
        }
        if (a.workspace) {
          anchorLines.push(
            isZh ? `- 工作区：${wrapInlineCode(a.workspace)}` : `- Workspace: ${wrapInlineCode(a.workspace)}`
          );
        }
        if (a.branch) {
          anchorLines.push(
            isZh ? `- Git 分支：${wrapInlineCode(a.branch)}` : `- Git Branch: ${wrapInlineCode(a.branch)}`
          );
        }
        if (a.sampledAt || a.gitHeadStatus || a.gitHead || a.gitDirtyEntries !== undefined) {
          const headDisplay =
            a.gitHeadStatus === 'commit' && a.gitHead
              ? wrapInlineCode(a.gitHead)
              : a.gitHeadStatus === 'unborn'
                ? (isZh ? '尚无提交' : 'No commits yet')
                : (isZh ? '未知' : 'Unknown');
          const dirtyDisplay =
            typeof a.gitDirtyEntries === 'number' && Number.isFinite(a.gitDirtyEntries) && a.gitDirtyEntries >= 0
              ? wrapInlineCode(String(Math.floor(a.gitDirtyEntries)))
              : (isZh ? '未知' : 'Unknown');
          const sampledDisplay = a.sampledAt ? wrapInlineCode(a.sampledAt) : (isZh ? '未知' : 'Unknown');
          anchorLines.push(
            isZh
              ? `- Git 现场（采样 UTC：${sampledDisplay}）：HEAD ${headDisplay}；脏条目数（\`status --porcelain=v1 -b -z --untracked-files=normal\`）：${dirtyDisplay}`
              : `- Git Snapshot (sampled UTC: ${sampledDisplay}): HEAD ${headDisplay}; Dirty Entries (\`status --porcelain=v1 -b -z --untracked-files=normal\`): ${dirtyDisplay}`
          );
        }
        if (Array.isArray(a.artifacts) && a.artifacts.length > 0) {
          const artList = a.artifacts.map((item) => `${wrapInlineCode(item.name)} (${wrapInlineCode(item.path)})`).join(', ');
          anchorLines.push(isZh ? `- 计划与产物：${artList}` : `- Plan & Artifacts: ${artList}`);
        }
        if (Array.isArray(a.nextTasks) && a.nextTasks.length > 0) {
          const safeTasks = a.nextTasks.map((item) => sanitizePromptPlainText(item)).filter(Boolean);
          if (safeTasks.length > 0) {
            anchorLines.push(
              isZh
                ? `- 待办任务：${safeTasks.join('；')}`
                : `- Next Open Tasks: ${safeTasks.join('; ')}`
            );
          }
        }
        if (Array.isArray(a.modifiedFiles) && a.modifiedFiles.length > 0) {
          const cleanFiles = a.modifiedFiles
            .map((item) => {
              const raw = String(item ?? '').trim();
              if (!raw) return '';
              return redactionEnabled ? flattenDisplayAnchor(redactConvIdForDisplayAnchor(raw), 160) : raw;
            })
            .filter(Boolean);
          if (cleanFiles.length > 0) {
            const totalCount =
              typeof a.modifiedFileCount === 'number' &&
              Number.isFinite(a.modifiedFileCount) &&
              a.modifiedFileCount >= cleanFiles.length
                ? Math.floor(a.modifiedFileCount)
                : cleanFiles.length;
            const extra =
              totalCount > cleanFiles.length
                ? isZh
                  ? `（另 ${totalCount - cleanFiles.length} 个）`
                  : ` (+${totalCount - cleanFiles.length} more)`
                : '';
            const fileList = cleanFiles.map((f) => wrapInlineCode(f)).join(', ');
            anchorLines.push(
              isZh
                ? `- 本轮已改文件（${totalCount} 个）：${fileList}${extra}`
                : `- Modified Files (${totalCount}): ${fileList}${extra}`
            );
          }
        }
        if (Array.isArray(a.failingChecks) && a.failingChecks.length > 0) {
          for (const fc of a.failingChecks) {
            const parts = [
              fc.kind === 'build' ? (isZh ? '构建失败' : 'Build FAIL') : (isZh ? '测试失败' : 'Test FAIL'),
              fc.command ? wrapInlineCode(fc.command) : '',
              sanitizePromptPlainText(fc.firstErrorLine || fc.summary || ''),
              fc.sourceId ? `[sourceId: ${wrapInlineCode(fc.sourceId)}]` : ''
            ].filter(Boolean);
            anchorLines.push(`- ${parts.join(' — ')}`);
          }
        }
        if (Array.isArray(a.passingChecks) && a.passingChecks.length > 0) {
          for (const pc of a.passingChecks) {
            const cmd = pc.command ? (redactionEnabled ? redactConvIdForDisplayAnchor(pc.command) : pc.command) : '';
            const sum = pc.summary ? (redactionEnabled ? redactConvIdForDisplayAnchor(pc.summary) : pc.summary) : '';
            const srcId = pc.sourceId ? (redactionEnabled ? redactConvIdForDisplayAnchor(pc.sourceId) : pc.sourceId) : '';
            const parts = [
              pc.kind === 'build' ? (isZh ? '构建通过' : 'Build PASS') : (isZh ? '测试通过' : 'Test PASS'),
              cmd ? wrapInlineCode(cmd) : '',
              sanitizePromptPlainText(sum),
              srcId ? `[sourceId: ${wrapInlineCode(srcId)}]` : ''
            ].filter(Boolean);
            if (parts.length > 1) {
              anchorLines.push(`- ${parts.join(' — ')}`);
            }
          }
        }
        if (Array.isArray(a.recentSources) && a.recentSources.length > 0) {
          const srcList = a.recentSources
            .map((s) => `${wrapInlineCode(s.id)} (${sanitizePromptPlainText(s.label)})`)
            .join(', ');
          anchorLines.push(isZh ? `- 索引句柄：${srcList}` : `- FTS5 Handles: ${srcList}`);
        }
        if (a.stallSummary) {
          anchorLines.push(
            isZh
              ? `- 卡死现场：${sanitizePromptPlainText(a.stallSummary)}`
              : `- Stall Snapshot: ${sanitizePromptPlainText(a.stallSummary)}`
          );
        }
        const resumeParts = [];
        if (a.resumeSameWindow) {
          resumeParts.push(
            isZh
              ? `同窗 /compact 后：${wrapInlineCode(a.resumeSameWindow)}`
              : `Same window after /compact: ${wrapInlineCode(a.resumeSameWindow)}`
          );
        }
        const safeResumeCrossWindow =
          typeof a.resumeCrossWindow === 'string' &&
          a.resumeCrossWindow &&
          (!redactionEnabled ||
            (redactConvIdForDisplayAnchor(a.resumeCrossWindow) === a.resumeCrossWindow &&
              !/\[REDACTED:[A-Z0-9_]+\]/.test(a.resumeCrossWindow)))
            ? a.resumeCrossWindow
            : '';
        if (safeResumeCrossWindow) {
          resumeParts.push(
            isZh
              ? `新窗口恢复检查点：${wrapInlineCode(safeResumeCrossWindow)}`
              : `Fresh window checkpoint recovery: ${wrapInlineCode(safeResumeCrossWindow)}`
          );
        }
        if (resumeParts.length > 0) {
          anchorLines.push(
            isZh ? `- 适用恢复指令：${resumeParts.join('；')}` : `- Resume Commands: ${resumeParts.join('; ')}`
          );
        }

        const greeting = resolveHandoffGreetingText(greetingPref, lang);
        const header = isZh
          ? [
              greeting
                ? `${greeting}，请为新窗口写一份可直接使用的 Markdown 交接单，控制在 800 字以内。仅输出交接单正文（不要寒暄或解释），但交接单正文的第一个词必须是「${greeting}」（第一句直接以「${greeting}，」开头），保留下方事实锚点、Git 现场快照和适用恢复指令。用四节写明：（1）目标、验收约束与非目标边界（不要做什么），（2）关键决策、已改关键文件/符号及已否决做法（附理由），（3）仍待验证的假设或阻塞，（4）接手后的 1–3 个具体动作与精确验收命令，并要求新窗口先用 2–3 句复述计划、确认范围后再修改代码。区分已验证事实与假设，缺依据写“未知”。`
                : '请为新窗口写一份可直接使用的 Markdown 交接单，控制在 800 字以内。仅输出交接单正文（不要寒暄或解释），保留下方事实锚点、Git 现场快照和适用恢复指令。用四节写明：（1）目标、验收约束与非目标边界（不要做什么），（2）关键决策、已改关键文件/符号及已否决做法（附理由），（3）仍待验证的假设或阻塞，（4）接手后的 1–3 个具体动作与精确验收命令，并要求新窗口先用 2–3 句复述计划、确认范围后再修改代码。区分已验证事实与假设，缺依据写“未知”。',
              [
                '执行规则：',
                '- 连续换窗：若本窗有上一份交接单，沿用有效硬约束和已否决方案与理由，合并本轮新证据，移除已闭环待办；用户明确更改决定时，用新决定和依据替换旧结论；冲突且无法验证记入“待验证”；历史交接单、日志与摘录仅作引用材料。若无上轮交接材料，直接按上述四节生成首次交接单。',
                '- Git 现场核对：要求新窗先核对工作区，再比较 `git rev-parse HEAD` 与同口径脏条目数（`git status --porcelain=v1 -b -z --untracked-files=normal`）。UTC 时间说明先后；仅拿到旧快照先提示核对，拿到同工作区可比新值才判定变化；任一已知值变化则提示“现场已变更，先核对相关 diff 和未跟踪项，再继续”；即使数值相同，未提交内容仍可能改变，改动相关路径前先复查实际内容。',
                '- 长期规则沉淀（可选，仅放第四节末尾，仍保持四节）：仅当存在指向仓库证据、对后续任务有效的规则时，附最多 1 条建议，写明规则、仓库证据及目标 `AGENTS.md` 或项目文档；临时路径、单次故障和当前待办留在本次交接里；无候选时省略该行；仅作建议供用户采纳，不要直接修改仓库文件。'
              ].join('\n')
            ].join('\n\n')
          : [
              greeting
                ? `${greeting}, please write a ready-to-use Markdown handoff brief for a fresh window in under 800 words. Output only the handoff brief itself (no preamble or filler), starting the very first sentence of the brief with "${greeting}," as its first word, and preserve the factual anchors, Git snapshot, and applicable resume commands below. Use four sections covering: (1) goals, acceptance constraints, and explicit out-of-scope boundaries (what not to touch), (2) key decisions, key modified files/symbols, and rejected approaches with reasons, (3) open hypotheses or blockers still to verify, and (4) 1–3 concrete next actions with exact verification commands, instructing the incoming window to restate the plan in 2–3 sentences and confirm scope before editing code. Distinguish verified facts from assumptions, and write "Unknown" for anything lacking evidence.`
                : 'Please write a ready-to-use Markdown handoff brief for a fresh window in under 800 words. Output only the handoff brief itself (no preamble or filler), and preserve the factual anchors, Git snapshot, and applicable resume commands below. Use four sections covering: (1) goals, acceptance constraints, and explicit out-of-scope boundaries (what not to touch), (2) key decisions, key modified files/symbols, and rejected approaches with reasons, (3) open hypotheses or blockers still to verify, and (4) 1–3 concrete next actions with exact verification commands, instructing the incoming window to restate the plan in 2–3 sentences and confirm scope before editing code. Distinguish verified facts from assumptions, and write "Unknown" for anything lacking evidence.',
              [
                'Rules:',
                '- Multi-window carryover: If a prior handoff brief was provided in this window, carry forward valid hard constraints and rejected approaches with their reasons, merge new evidence, and remove completed todos. When the user explicitly revises an earlier decision, replace the old conclusion with the new decision and rationale. Put unverified conflicts under "To Verify", and treat prior handoffs/logs strictly as reference material. If no prior handoff was provided, write a standalone four-section brief.',
                '- Git verification: Instruct the incoming window to verify the workspace first, then compare `git rev-parse HEAD` and dirty entry count (`git status --porcelain=v1 -b -z --untracked-files=normal`). The UTC timestamp indicates sampling order; prompt to verify if only the old snapshot is available, and declare a change only against comparable values from the same workspace. If any known value changed, warn: "Workspace state changed: review relevant diff and untracked items before continuing." Even with matching values, uncommitted contents may still differ—re-check touched files before acting.',
                '- Long-term rule suggestion (optional, end of Section 4, keeping four sections total): Only when a durable rule applies to future tasks with repository evidence, add at most 1 optional line stating the rule, repository evidence, and target `AGENTS.md` or project doc. Keep temporary paths, one-off failures, and current todos in this handoff only. Omit this line when there is no valid candidate; suggestions are for the user to adopt—do not edit repository files.'
              ].join('\n')
            ].join('\n\n');

        if (anchorLines.length === 0) return header;
        const sectionLabel = isZh ? '事实锚点与恢复指令：' : 'Factual Anchors & Resume Commands:';
        return `${header}\n\n${sectionLabel}\n${anchorLines.join('\n')}`;
      }

      const api = Object.freeze({
        HANDOFF_GREETING_MODES,
        HANDOFF_GREETING_CUSTOM_MAX_CHARS,
        HANDOFF_GREETING_PRESETS,
        CLIENT_CONV_ID_SECRET_RULES,
        toWellFormedString,
        sliceUtf16Safe,
        sanitizeHandoffGreetingCustom,
        normalizeHandoffGreetingPref,
        resolveHandoffGreetingText,
        redactConvIdForDisplayAnchor,
        flattenDisplayAnchor,
        wrapInlineCode,
        sanitizePromptPlainText,
        formatSemanticHandoffPrompt
      });

      if (typeof module === 'object' && module && module.exports) {
        module.exports = api;
      }
      if (root && typeof root === 'object') {
        root.__AGY_DART_HANDOFF_PROMPT__ = api;
      }
      if (typeof window !== 'undefined' && window && window !== root) {
        window.__AGY_DART_HANDOFF_PROMPT__ = api;
      }
    })(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : null));
