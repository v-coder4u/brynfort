# Security policy

## Reporting a problem

Please report security problems privately, not in a public issue or pull request.

**[Report a vulnerability](https://github.com/v-coder4u/brynfort/security/advisories/new)** (GitHub's private reporting: only you and the maintainer can see it). You need a GitHub account.

If that page isn't available, open an issue that says only "I have a security report" and nothing else, and you will be given a private place to send it.

Helpful to include:

- the version (`npx brynfort status --json`, or Settings), your system, and how you installed it
- what an attacker needs first, and what they get
- the steps, as short as you can make them. Please test on your own computer, and don't send anyone's personal data.

## What happens next

Brynfort is maintained by one person. The aims, not guarantees:

1. a reply within 7 days that says whether it could be repeated
2. a fix or a plan within 30 days for a serious problem
3. a new version, a public advisory, and credit to you if you want it

Please give 90 days before publishing details, or agree an earlier date once a fix is out. Nobody will take action against research done in good faith under this policy.

## Supported versions

Only the newest version gets security fixes. `npx brynfort@latest install` updates it.

| Version | Supported |
|---|---|
| 0.9.2 and newer | the newest one |
| 0.9.1 and older | no |

## What counts

Yes: getting past Brynfort's sign-in, one account using another account's Brynfort, a website reaching it, an install or repair that damages something, a way for an AI agent to use Brynfort's own commands or API to turn it off, keys or passwords in logs.

Known limits, not vulnerabilities (a clearly better defence is still welcome):

- A program that already runs as you, or an administrator, can read, change or stop Brynfort.
- A command can be worded so the guard doesn't recognise it. It is a safety net, not a sandbox.
- The list of what projects start with your coding agent comes from settings files. It doesn't show what a program does once it runs, plugins, or your own settings, and a clean list doesn't prove that a project is safe.
- Malware that no rule describes isn't found.
