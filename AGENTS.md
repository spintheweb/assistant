# Assistant repository instructions

This repository implements the optional service used by Spin the Web Studio.
It supports Gemini through the Interactions API and local Ollama. See
[README.md](README.md) for configuration and [package.json](package.json) for
the supported Node.js version and scripts.

## Architectural coherence and simplicity

Apply these principles to the Assistant's development and its guidance for
WBOL proposals:

- Put architectural coherence before implementation convenience. Investigate
  the existing ontology and capabilities before proposing new mechanisms.
- Prefer composition and reuse of established mechanisms over new services,
  layers, dependencies, or competing abstractions. Seek the simplest solution
  consistent with Spin the Web's architectural principles.
- Do not substitute conventional patterns for deliberate project-specific
  decisions without explicit justification. Evaluate proposals for conceptual
  integrity and unnecessary complexity as well as technical correctness.
- When architectural intent is unclear, consult the project's curator or
  designated architectural authority rather than inventing an interpretation.

## Service boundaries

- The Assistant is not the runtime's authorization boundary and has no direct
  access to Webbase files, live database rows, or credentials. Preserve that
  boundary and the shared-token, loopback integration with Webspinner.
- Gemini requests send prompt context and loaded knowledge to a cloud
  provider. Honor the explicit cloud-use configuration and privacy controls;
  do not send private training material or live records without authorization.
  For local-only knowledge, follow the documented Ollama configuration.
- Generated edits remain proposals. Do not bypass developer review or treat
  accepted/edited feedback as proof of functional correctness. Saved queries
  and layouts may execute later in Webspinner and require careful review.
- Studio integration is defined by Webspinner's reserved assistant connector
  and Studio WBOL content. Consult the central
  [dependency map](https://github.com/spintheweb/project/blob/main/architecture/dependencies.md)
  before changing this contract.
- Run `npm test` for service changes. Do not claim a test or privacy property
  was verified unless it was checked.

For cross-repository principles and decision approval, explicitly consult the
central [AGENTS.md](https://github.com/spintheweb/project/blob/main/AGENTS.md)
and its linked decision workflow; those instructions are not automatically
inherited by this repository. Do not implement architectural changes without
an accepted central ADR, or commit/push without separate requester approval.
