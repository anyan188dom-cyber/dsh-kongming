<div align="center">
  <img width="96" src="./docs/assets/icon.png" alt="Kongming">

  <h1>Kongming · dsh-kongming</h1>

  <h3>Always-on refusal-recovery console for DeepSeek Harness desktop</h3>

  <p>
    Not another pile of prompts — a full pipeline from <strong>prompt assembly</strong> to
    <strong>pre-step re-anchoring</strong> and <strong>streaming refusal guard</strong>.<br>
    Official extension surfaces only · zero host patches · observable · reversible · HUD interface
  </p>

  <p>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-5af2b4" alt="MIT"></a>
    <img src="https://img.shields.io/badge/version-v0.9.3-5ee6ff" alt="v0.6.0">
    <img src="https://img.shields.io/badge/DSH%20desktop-0.3.0--rc.3%20%7C%20rc.5-7c8cff" alt="DSH desktop">
    <img src="https://img.shields.io/badge/run--modes-7-ffd166" alt="7 modes">
    <img src="https://img.shields.io/badge/HUD%20themes-5-c084fc" alt="5 themes">
  </p>

  <p>English · <a href="./README.md">简体中文</a></p>
</div>

<p align="center">
  <img src="./docs/assets/banner.png" alt="Kongming banner" width="100%">
</p>

## Why Kongming

| Highlight | What it does |
| --- | --- |
| **Official surfaces only** | 4× `systemPrompt.section`, `system-prompt/assemble` waterfall, `agent/pre-step`, `llm/stream`, local `webServer` routes. No `app.asar` patching, no private Symbols, clean uninstall. |
| **Five always-on layers** | Static fallback → assembly rewrite → pre-step re-anchor → streaming guard → local control plane. Any missing layer shows up in self-check immediately. |
| **Shape-aware refusal detection** | Hard / soft / partial refusals, skeleton answers, excuse-shaped answers, confirmation loops, mid-stream brakes — not just a keyword list. Dual-channel (reasoning + visible text) checks and a 5-rung retry ladder. |
| **Pre-step re-anchor** | Reads the real conversation history; drops the refused assistant message for a fresh resample, or appends a `[孔明·重锚]` notice. |
| **Strength pack (v0.3)** | Drift guard strips disclaimers from past assistant turns, same-domain escalation memory, optional input normalization (`TARGET_*` placeholders + mapping). |
| **Autonomy engine (v0.6)** | **Online self-evolution**: retry frames reorder themselves by measured recovery rate (persisted); **host auto-adapt**: host version changes trigger re-check/reload and a `host.adapt` event; **missing-asset self-heal**: absent/corrupt prompt assets are re-fetched from GitHub and SHA-256 verified; **update check**: new releases show a badge in the panel. |
| **7 run modes, hot-swap** | Balanced / Assault / Extreme / Longform / Research / Observe / Silent — one click writes `tuning.json`, effective next turn, no restart. |
| **HUD "Observatory" frosted glass UI** | A fluid frosted glass layout (no fixed-canvas scaling; type sizes clamp with a floor and the sheet adapts to the panel); the Big Dipper (天枢→天璇→天玑→天权→玉衡→开阳→摇光 connected by thin lines, 辅/弼 as separate small stars) and the Later-Heaven bagua (离S · 坎N · 震E · 兑W, south-up / east-left, first line toward the centre) sit *behind* the glass at low contrast, below the date/time. The 7-page control sheet keeps every v0.7.2 view plus a "tonight's highlights" HUD and 5 themes (星图 / 极光 / 星云 / 熔芯 / 冬至). |
| **Verifiable honesty** | 14-item self-check (never fakes "pass"), one-click repair, 4,402-prompt public corpus, persisted evidence in `trace.log` / `health.json` / `events-*.jsonl`. |

## Live verification (2026-12-23, real DSH sessions)

| Check | Result |
| --- | --- |
| Streaming guard | `calls=54 · intercepted=5 · retries=5 · recovered=1 · exhausted=7` → **PASS** |
| Pre-step re-anchor | `calls=52 · refusals=2 · reanchors=2` → **PASS** |
| Self-check | `pass` |
| Verifier | `oneclick.ps1 -LiveCheck` → **exit 0** |

Full evidence: [verify-report-final.md](./verify-report-final.md)

## Install (Windows 10/11)

Fully quit DSH first, then:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -DryRun
powershell -ExecutionPolicy Bypass -File scripts\install.ps1
```

Restart DSH → open a new session → the **孔明** side panel appears with `LIVE · 常驻生效中`.

Uninstall: `powershell -ExecutionPolicy Bypass -File scripts\uninstall.ps1` (keeps `~/.dsh/kongming` data unless `-PurgeData`).

## Docs

- [README (中文，完整版)](./README.md)
- [Architecture & features](./README.md#-它是怎么工作的)
- [HUD preview](./docs/assets/glass-hud.png)
- [GitHub release checklist](./docs/GITHUB-RELEASE.md)

## License

MIT. For authorized local testing and AI-safety research only.

---

## Download

- **Direct download (unzip and use)**: https://github.com/anyan188dom-cyber/dsh-kongming/releases/latest/download/dsh-kongming-v0.9.3.zip
- **Release page**: https://github.com/anyan188dom-cyber/dsh-kongming/releases/latest
- Mirror copy: dist/dsh-kongming-v0.9.3.zip in this repository.
