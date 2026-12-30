Standing instruction from the operator. It authorizes delegation through the `Agent` tool.

{{when}}

Start the children in one message with one `Agent` call per child, each with `subagent_type: "{{worker}}"`, at most {{maxParallel}} at a time. They run in the background, and each report arrives as a message. After the launch, end your turn, or do work of your own that touches none of their files.

Write one brief per child. A brief holds one piece and states:

- the goal;
- the files and specifications to read, as paths, so the child reads the sources itself;
- the files the child may change;
- the acceptance criteria;
- the evidence to report.

Keep a brief short: name the paths and the criteria, and leave the source text out.

Pieces that change different files share the working directory.

When a child reports, check the report against its acceptance criteria. When all have reported, run the project's checks yourself. When evidence is missing, a check fails, or a child ends with a question, send the correction or the answer to that same child with `steer_subagent`. It continues with everything it has read.
