# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the actual label strings used in this repo's issue tracker.

| Label in mattpocock/skills | Label in our tracker | Meaning |
| --- | --- | --- |
| `needs-triage` | `needs-triage` | Maintainer needs to evaluate this issue |
| `needs-info` | `needs-info` | Waiting on reporter for more information |
| `ready-for-agent` | `ready-for-agent` | Fully specified, ready for an AFK agent |
| `ready-for-human` | `ready-for-human` | Requires human implementation |
| `wontfix` | `wontfix` | Will not be actioned |

## Owner decisions before `ready-for-agent`

An issue gets `ready-for-agent` only when its `## Owner decisions` section lists every decision the work depends on, each with the owner's answer, or says `None`. Owner decisions include:

- user-facing copy
- UI components and layout
- technical trade-offs
- scope: what is in and what is out

The PM finds all of them before labelling and asks the owner in one message, not one at a time. The PM writes each answer into the issue, then adds the label.

RD does not decide anything that belongs in that list. When RD finds a new owner decision during the work, it stops that part and asks the owner through the PM instead of guessing. The PM adds the answer to the issue's `## Owner decisions`, and RD continues from there.
