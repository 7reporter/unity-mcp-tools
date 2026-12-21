# Security

This bridge is for trusted local development, not remote hosting. Keep project folders private to the intended OS user; do not share the spool folder or run untrusted processes with access to it. The session identifier prevents stale requests, not malicious local actors.

Report security problems privately to the repository maintainer via GitHub's private vulnerability reporting once enabled. Do not publish live tokens, private project data or exploitable details before coordination.

Writes must remain explicitly opted in at both server and editor. Never expose unrestricted file operations, shell execution or arbitrary code evaluation.
