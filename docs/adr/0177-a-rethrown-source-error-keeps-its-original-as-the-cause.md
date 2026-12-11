# A rethrown source error keeps its original as the cause

Status: accepted

Extends the sanitized failure record of [ADR 0081](0081-error-reports-sent-by-hand.md) and [ADR 0109](0109-a-failed-snapshot-check-names-itself-in-the-failure-diagnostic.md). The E.SUN canonical admission catch already keeps its cause under [ADR 0168](0168-e-sun-leaves-zero-value-card-rows-out-of-its-capture.md) (`WangWilly/OctopusBeak#594`).

## Context

Several bank workflows catch a builder or parser error and throw a fixed message in its place (`catch { throw new Error("E.SUN source failed canonical admission validation.") }`). The failure diagnostic follows `cause`, so the replacement hid which builder rejected the source: only the outer type and frames remained. A product failure also reported the stage the run last emitted, not the one the collector had reached, and a collector that returned without staging or no-data evidence left no diagnostic line.

## Decision

- A catch that rethrows a fixed message passes the caught error as `cause`. The outer message, type and classification do not change.
- The diagnostic keeps what it already keeps from a cause: the error type from a fixed list, SQLSTATE, HTTP status, response check, and at most eight repo-local frames. It never keeps a message or a field value.
- The Product collection run reports the last stage a collector reached to the diagnostics port, and reports a product that failed with nothing staged and no error.

## Deliberately not recorded

Error messages, row indexes, card numbers, names and amounts. A new field needs an amendment to ADR 0081 and a matching change in the receiver.

## Scope

E.SUN (three catches: timeline, bill summary parse and bill summary validation), Cathay foreign, Post statements, Yuanta domestic and credit-card parser, and the CTBC and Post current-deposit request body parsers. Catches that map to a typed error on purpose are left as they are.
