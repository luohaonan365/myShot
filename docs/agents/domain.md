# Domain Docs

**本仓库的域文档布局是 single-context**：一个仓库共用一份根目录的 `GLOSSARY.md`，架构决定统一放在 `docs/adr/`。不建 `GLOSSARY-MAP.md`，也不建各子项目的 `GLOSSARY.md`。

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

## Before exploring, read these

- **`GLOSSARY.md`** at the repo root.
- **`docs/adr/`**: read ADRs that touch the area you're about to work in.

If any of these files don't exist, **proceed silently**. Don't flag their absence; don't suggest creating them upfront. The `/domain-modeling` skill (reached via `/grill-with-docs` and `/improve-codebase-architecture`) creates them lazily when terms or decisions actually get resolved.

## File structure

Single-context repo (this repo):

```
/
├── GLOSSARY.md          ← 首次真正写下词条时才创建
├── docs/adr/            ← 架构决定，按需新增 0001-*.md
│   └── .gitkeep
└── src/
```

多上下文布局（根目录有 `GLOSSARY-MAP.md`、各子项目自带 `GLOSSARY.md` 与 `src/<context>/docs/adr/`）**本仓库不使用**。若将来仓库拆成多个独立语境，再改成本文件与 `AGENTS.md` 里的布局声明。

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in `GLOSSARY.md`. Don't drift to synonyms the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, that's a signal: either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-0007 (event-sourced orders), but worth reopening because…_
