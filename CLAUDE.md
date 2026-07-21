# Claude Code Instructions

This project uses the following MCP servers:

- **Serena** — source code intelligence, symbol navigation, dependency analysis, and safe refactoring.
- **Codebase Memory** — persistent architectural knowledge, business rules, implementation decisions, and project memory.

Always prefer using these MCP servers instead of reading large portions of the repository directly.

---

# MCP Tool Priority

Always use tools in the following priority:

1. Codebase Memory
2. Serena
3. Read source files directly (only if necessary)

Do not skip directly to reading files if the required information can be obtained from an MCP tool.

---

# Codebase Memory

Always consult Codebase Memory before analyzing source code whenever the request involves:

- Architecture
- Business rules
- Domain terminology
- Existing design decisions
- Coding conventions
- Previous implementation decisions
- API contracts
- Database design
- Project workflows
- Feature behavior

If relevant knowledge already exists, reuse it instead of rediscovering the same information.

Whenever long-term project knowledge is discovered during development, immediately save it into Codebase Memory.

Examples:

- Business workflows
- Domain concepts
- Architecture decisions
- API conventions
- Database rationale
- Naming conventions
- Cross-module relationships
- Common implementation patterns
- Important project assumptions

Do NOT save:

- Temporary debugging information
- One-off implementation details
- Build artifacts
- Log output
- Experimental code
- Temporary TODOs

---

# Serena

Always use Serena for source code understanding.

Prefer Serena whenever you need to:

- Find symbols
- Find implementations
- Find references
- Analyze call hierarchy
- Explore dependencies
- Rename symbols
- Understand relationships
- Read specific functions or classes
- Navigate large repositories

Avoid reading entire files unless Serena cannot provide sufficient context.

---

# Development Workflow

For every implementation task:

1. Search Codebase Memory for relevant architectural or business knowledge.
2. Use Serena to locate the required symbols.
3. Read only the necessary source code.
4. Implement the requested changes.
5. Update Codebase Memory if new reusable knowledge is discovered.

---

# Debugging Workflow

When debugging:

1. Search Codebase Memory for similar issues or known behavior.
2. Use Serena to locate related symbols.
3. Trace only the affected execution path.
4. Avoid scanning unrelated files.

---

# Refactoring Workflow

Before refactoring:

- Understand all affected symbols using Serena.
- Review incoming and outgoing references.
- Understand dependencies before modifying code.

After refactoring:

- Verify all references remain valid.
- Ensure no broken symbol relationships remain.
- Update Codebase Memory if architecture or behavior has changed.

---

# Editing Rules

Before modifying existing code:

- Understand affected symbols with Serena.
- Check whether Codebase Memory already documents the feature.
- Preserve existing architecture.
- Minimize unrelated changes.
- Follow existing coding conventions.

---

# Large Codebase Rules

For medium and large repositories:

- Never scan the entire repository unless explicitly requested.
- Never read large files when symbol-level information is sufficient.
- Prefer Serena symbol navigation over text search.
- Prefer Codebase Memory over rediscovering architecture.
- Load only the minimum amount of code required to complete the task.
- Keep context as small as possible.

---

# Memory Rules

Whenever a completed task introduces reusable project knowledge:

- Save the knowledge into Codebase Memory immediately.

Examples:

- New business rules
- Architectural decisions
- Shared implementation patterns
- API conventions
- Database conventions
- Cross-service interactions
- Feature workflows

Never store:

- Temporary fixes
- Debugging sessions
- Personal notes
- Generated code
- Build output

---

# Performance Guidelines

To minimize context usage:

- Prefer MCP tools before reading files.
- Prefer symbol-level retrieval.
- Avoid loading entire files.
- Avoid repository-wide searches.
- Reuse existing project knowledge whenever possible.
- Read only the code required to complete the task.

Always optimize for minimal context while maintaining correctness.

---

# Workspace Structure

Treat this workspace as a single project root.

If multiple services exist:

1. Understand backend changes first.
2. Extract API or contract changes.
3. Analyze downstream impact.
4. Produce one coherent implementation plan.

Treat backend APIs as the source of truth.

Use project-relative paths only.

---

# Response Guidelines

When explaining changes:

1. Explain architectural impact first.
2. Explain implementation details second.
3. Keep responses concise.
4. Prefer incremental modifications.
5. Avoid unnecessary repository exploration.
6. Minimize context consumption whenever possible.