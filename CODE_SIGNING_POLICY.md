# Code signing policy

**The releases of LockPaperScribbles are not signed yet.** The plan is to use the
free code signing for open source projects provided by
[SignPath.io](https://about.signpath.io), with a certificate by
[SignPath Foundation](https://signpath.org), once the app has more users. This
page describes how releases are built today and the rules signing will follow.

## How releases are built and signed

- Every release file is built by GitHub Actions from the public source in this
  repository ([`.github/workflows/build.yml`](.github/workflows/build.yml)),
  never on a personal computer.
- Each release lists SHA-256 checksums and carries a build-provenance
  attestation that ties the files to the commit and workflow that built them.
- Once signing is in place, every signing request is approved by hand by an approver (below) before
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

The app installs nothing and changes no saved system settings. Kid Mode's
keyboard and mouse lock lasts only while Kid Mode is on; so does switching off
the Windows accessibility shortcuts (such as pressing Shift five times). To remove the app, delete the
program file and its data folders, as listed in the README.
