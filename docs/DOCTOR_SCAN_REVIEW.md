# Doctor access to a linked scan

FR-19 allows the assigned eligible doctor to inspect the specific patient's attached AI report for a paid incoming consultation request. The existing scan detail and PDF endpoints enforce that relationship for pending, scheduled and completed consultations. The linked scan must belong to the visit's patient. Historical physician review relationships follow the existing Phase 07 policy. A pending-payment booking, a different patient's visit or a verified doctor account on its own cannot grant access.

The patient's independent Plus/unlock policy and full-report/PDF access audit remain in ScansModule. Clinical notes keep the physician's chosen impression and observations separately from original inference outputs. Appointment and attendance responses carry no image data. The provider receives only opaque room and participant identity information.

TASK-07.2 owns the standalone scan queue, professional review submissions and retake requests. TASK-09.1 owns consultation notes, review of linked results and the paid visit workflow. Standalone assignment, writes and retake delivery remain deferred. The documented FR-17 tags are Too blurry, Poor lighting, Wrong angle, Nail not fully visible and Too far away. These tags are available for the future standalone workflow.
