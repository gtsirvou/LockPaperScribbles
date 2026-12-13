# Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org).

The Windows release files of LockPaperScribbles are to be signed this way. Signing
is being set up: releases published before it is in place (v0.1.1 and
earlier) are not signed.

## How releases are built and signed

- Every release file is built by GitHub Actions from the public source in this
  repository ([`.github/workflows/build.yml`](.github/workflows/build.yml)),
  never on a personal computer.
- Each release lists SHA-256 checksums and carries a build-provenance
  attestation that ties the files to the commit and workflow that built them.
- Every signing request is approved by hand by an approver (below) before
  anything is signed.

## Team roles

LockPaperScribbles is maintained by one person.

- Committers and reviewers: [gtsirvou](https://github.com/gtsirvou)
- Approvers: [gtsirvou](https://github.com/gtsirvou)

Changes from anyone else (pull requests) are reviewed by a committer before
they are merged. All team members use multi-factor authentication for GitHub
and SignPath.

## Privacy policy

This program will not transfer any information to other networked systems
unless specifically requested by the user or the person installing or
operating it.

LockPaperScribbles makes no network connections at all: no update checks, no
analytics, no accounts. This is enforced by a strict Content Security Policy;
see [Security & privacy](README.md#security--privacy) in the README for exactly
what it stores and reads, all of it on the local computer.

## System changes and uninstalling

The app installs nothing and changes no system settings. Kid Mode's keyboard
and mouse lock lasts only while Kid Mode is on. To remove the app, delete the
program file and its data folders, as listed in the README.
