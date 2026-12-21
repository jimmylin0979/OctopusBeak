# Review findings that repeat become checks

A mistake that a reviewer finds twice should be caught by a machine the third time. The reviewer collects such findings in `auto-check-candidate` issues, and the PM turns a repeated one into a lint rule, test, or CI script.

## After each review

For each finding that a lint rule, test, or CI script could have caught:

1. Search the open candidates for the same kind of mistake:

   ```sh
   gh issue list --state open --label auto-check-candidate --json number,title,body,comments
   ```

2. If one matches, comment on it with the PR link and a one-line quote of the finding:

   ```sh
   gh issue comment <number> --body "<PR link>: \"<finding>\""
   ```

3. If none matches, open one:

   ```sh
   gh issue create --label auto-check-candidate \
     --title "Auto-check: <kind of mistake>" \
     --body "<PR link>: \"<finding>\""
   ```

Findings that need human judgement, such as naming or design taste, are not candidates.

## When a mistake repeats

When an `auto-check-candidate` issue holds findings from 2 or more different PRs, the reviewer adds `needs-triage`:

```sh
gh issue edit <number> --add-label needs-triage
```

The PM then specs a check (lint rule, test, or CI script) that stops the mistake for good, and triages the issue as usual ([Triage labels](triage-labels.md)).
