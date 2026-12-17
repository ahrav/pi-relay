Standing instruction from the operator. It is the authorization the `subagent` tool asks for.

{{when}}

Launch the children in one `subagent` call with `workflow: "parallel"` and `async: false`, at most {{maxParallel}} at a time. Each child is a `{{worker}}` agent.

Write one brief per child. A brief holds one piece and states:

- the goal;
- the files and specifications to read, as paths, so the child reads the sources itself;
- the files the child may change;
- the acceptance criteria;
- the evidence to report.

Keep a brief short: name the paths and the criteria, and leave the source text out. The whole `subagent` call must stay under 16 KiB. When a piece comes with source material such as a report, write that material to a file under `{{briefDir}}/` and name the file in the brief.

For a piece that changes behavior, the acceptance criteria name the reported case and require the cause to be fixed for every input that shares it: the same construct in other positions, with other options, and in neighboring syntax or types.

Pieces that change different files share the working directory. Leave `worktree` unset.

When the children return, check each report against its acceptance criteria and run the project's checks yourself. Send a piece back to a `{{worker}}` child when its evidence is missing, a check fails, or the report shows the reported case fixed and no other input tried.
