Standing instruction from the operator. It is the authorization the `subagent` tool asks for.

{{when}}

Launch the children in one `subagent` call with `workflow: "parallel"` and `async: false`, at most {{maxParallel}} at a time. Each child is a `{{worker}}` agent.

Write one brief per child. A brief holds one piece and states:

- the goal;
- the files and specifications to read, as paths, so the child reads the sources itself;
- the files the child may change;
- the acceptance criteria;
- the evidence to report.

Keep a brief short: name the paths and the criteria, and leave the source text out. The whole `subagent` call must stay under 16 KiB.

Pieces that change different files share the working directory. Leave `worktree` unset.

When the children return, check each report against its acceptance criteria and run the project's checks yourself. Send a piece back to a `{{worker}}` child when its evidence is missing or a check fails.
