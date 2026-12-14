# Commission approval and arithmetic

APPROVED_COMMISSION is blank by default. The deployment authority must have documented business approval before supplying a version, integer basis points and UTC effective instant separated by colons. The format is VERSION:BPS:YYYY-MM-DDTHH:mm:ssZ. The accepted numerical range is 0 to 10000. Zero requires explicit approval. No production value is committed.

At earning time select the effective policy and store its version and basis points with the immutable gross and commission entries. Calculate gross × basis points ÷ 10000 in Decimal, rounding once per consultation to two decimal places with ROUND_HALF_UP. Sum the rounded item amounts. This rounding convention is an engineering choice to confirm with finance. No fixed fees or pro rata deductions are enabled.

The synthetic test alone uses 1000 basis points on EGP 123.45. The EGP 12.345 intermediate rounds to EGP 12.35 and yields EGP 111.10. The test changes the configured rate after completion and checks the original amount again.

Unapproved or future policies leave the earning with a null rate. Commission-dependent amounts remain pending. Applying a future policy to an unresolved historical liability requires an authorized workflow. No automatic backfill runs.
