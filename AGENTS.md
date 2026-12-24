# Assistant repository instructions

This repository implements the optional service used by Spin the Web Studio.
It supports Gemini through the Interactions API and local Ollama. See
[README.md](README.md) for configuration and [package.json](package.json) for
the supported Node.js version and scripts.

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
