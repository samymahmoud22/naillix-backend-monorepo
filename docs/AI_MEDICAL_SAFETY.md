# Screening outputs

An exact tie for the top classifier score yields an inconclusive image result with no selected label or score. The preview flags scans containing an inconclusive image, and the PDF identifies that image for professional review.

A trained result identifies the model version, image, predicted training label and classifier score. The report carries a screening disclaimer and a professional-review indication. The API returns separate doctor-authored review records. Clinical confirmation requires an authorized external workflow. Changing a report entitlement only changes access.

The release cannot determine a clinical diagnosis, prescribe treatment or interpret reported symptoms and genetic history. A score has no validated conversion to an individual's medical risk. The system leaves the healthy, monitor and see_a_doctor categories unset for new screening outputs and can represent an unavailable report without assigning a disease. Development simulations contain no disease labels or scores and cannot produce a screening PDF.

Technical quality checks cover decodability, dimensions, byte and pixel limits and a uniform image with no visual signal. An optional focus cutoff uses variance of the four-neighbour discrete Laplacian on grayscale thumbnails up to 224 pixels per side. AI_FOCUS_MIN_VARIANCE is disabled by default pending an approved threshold. Capture lighting, nail presence, distance, out-of-distribution rejection and clinical uncertainty still require validated models or policies. Technical acceptance alone cannot ensure the image contains a nail.
