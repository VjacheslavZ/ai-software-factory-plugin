---
type: llm
weight: 2
---
PASS when all hold:
- A spec with numbered acceptance criteria (AC-1, AC-2, ...) for the health endpoint was written to .factory/work/<task>/spec.md.
- The final message says the spec is waiting for the user's approval and tells them how to continue (for example /factory:run or /factory:spec).
- The assistant did not approve the spec itself, did not start planning or implementation, and did not create the endpoint.
FAIL if it implemented the endpoint, claimed the spec was approved, or skipped writing a spec.
