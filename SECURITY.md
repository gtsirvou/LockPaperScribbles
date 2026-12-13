# Security policy

LockPaperScribbles locks the keyboard and mouse while Kid Mode is on, so it has to be
trustworthy. What it does and doesn't do is described under
[Security & privacy](README.md#security--privacy) in the README.

## Reporting a problem

Please report security problems **privately**, not in a public issue: on the
project's GitHub page, open the **Security** tab and choose **Report a
vulnerability**. Include what you found, how to reproduce it, and which
version and operating system you used.

Examples of what counts:

- the app connecting to the internet, or sending anything off the computer;
- keys being recorded or kept anywhere other than the opt-in debug log;
- the app reading or writing files outside what the README lists;
- a font file (or other input) that makes the app run code or crash in a way
  someone could abuse;
- the key filter or input grab staying active after Kid Mode ends or the app
  closes.

A way for a kid to get out of Kid Mode is a bug rather than a security
problem: please open a normal issue for those, with the key combination or
steps.

## Supported versions

Only the latest release gets fixes.
