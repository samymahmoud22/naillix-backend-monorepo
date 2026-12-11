# Consultation records

The assigned verified Pro doctor can write one final ConsultationNote for a paid, started clinic or video visit. The client supplies a professional impression from healthy, monitor or see_a_doctor, a follow-up from none, one_week, two_weeks or one_month, and a nonblank patient-facing note. The server determines the author, patient, status and timestamps. A unique consultation key, a row lock and a single transaction protect finalization and its audit events.

The patient or assigned eligible doctor can read the finalized patient-visible fields. Reads are audited. The response excludes internal audit metadata, payment details and private file locations. No approved private-note field or amendment workflow exists. Corrections, versioned amendments and retention await records policy. Clinical notes do not overwrite AI results.

An owning patient can submit one rating on a completed paid visit. The server locks the doctor's profile while recalculating count and mean from stored ratings. The current public directory retains its existing presentation policy. Rating updates, removal and moderation need separate approval.
