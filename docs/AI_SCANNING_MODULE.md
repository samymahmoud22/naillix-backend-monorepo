# Nail scans

A patient can create and submit in one request or save a draft first. Routes use the existing JWT and the `/api/v1` prefix. Swagger is available locally at `/api/docs`.

| Request | Behaviour |
| --- | --- |
| POST /scans | Send a new UUID in Idempotency-Key. JSON accepts symptoms, patientNote and geneticDiagnosisFlag. Multipart additionally accepts repeated images and immediately queues the scan. Reusing the key for this patient returns 409, including after deletion. |
| POST /scans/{id}/images | Append JPEG or PNG images to an owned draft. Each file is limited to 10 MiB and 40 million pixels. The stored client policy caps the total across uploads. |
| POST /scans/{id}/submit | Returns 202 for an owned nonempty draft. Poll GET /scans/{id}. |
| GET /scans | Own live history. page begins at 1, limit defaults to 20 and caps at 100. q accepts an exact UUID or UTC YYYY-MM-DD. healthy, monitor and see_a_doctor filter stored AI categories. pending and reviewed filter doctor-review status. |
| GET /scans/{id} | Own scan or an authorized linked doctor. Includes expiring private image links, technical dimensions when known, a preview, report access and separate doctor assessments. |
| GET /scans/{id}/pdf | Entitled patient with a completed real screening. Streams a generated PDF. |
| DELETE /scans/{id} | Owner only. Returns 204. A deletion timestamp hides history, denies new access and fences workers. Retention remains pending. |

Symptoms use pain, discoloration, swelling, itching, cracking and other. The genetic flag accepts yes, no and not_sure. Notes allow 2,000 characters. These fields stay in the API database.

The mobile policy defaults to three images. A web deployment can select ten through SCAN_CLIENT_POLICY. The API stores the limit at creation. Deployments serving both policies need trusted routing or a future authenticated client identity under PEND-03. Request headers and form fields cannot select a larger limit.

400 covers malformed input and cumulative policy limits, 401 requires login, 403 covers role or entitlement, 404 covers inaccessible scans, 409 covers duplicates, invalid transitions and unavailable PDFs, 413 covers oversized files, and 429 covers creation/upload rate limits.

For a containerized API, configure S3_SERVICE_ENDPOINT with a storage hostname reachable by both the API container and the client receiving the signed URLs. The host-launched API uses S3_ENDPOINT. Changing the hostname of an already signed link invalidates its signature.

## Manual check with synthetic data

Start the services described in the [architecture guide](AI_SERVICE_ARCHITECTURE.md), apply migrations with `npm run prisma:migrate:deploy` against the intended database, and start the Nest API. Use a local test patient token in the process environment. In PowerShell:

```powershell
$api = 'http://localhost:3000/api/v1/scans'
$auth = @{ Authorization = "Bearer $env:TEST_PATIENT_TOKEN"; 'Idempotency-Key' = [guid]::NewGuid().ToString() }
$draft = Invoke-RestMethod -Method Post -Uri $api -Headers $auth -ContentType 'application/json' -Body '{"geneticDiagnosisFlag":"not_sure"}'
$photo = Join-Path ([IO.Path]::GetTempPath()) ("scan-" + [guid]::NewGuid() + ".png")
python -c "from PIL import Image; import sys; Image.linear_gradient('L').save(sys.argv[1])" $photo
curl.exe -fsS -H "Authorization: $($auth.Authorization)" -F "images=@$photo;type=image/png" "$api/$($draft.id)/images"
Invoke-RestMethod -Method Post -Headers $auth -Uri "$api/$($draft.id)/submit"
Invoke-RestMethod -Headers $auth -Uri "$api/$($draft.id)"
```

Poll until completed or failed. A locked patient's report is null. The automated scan E2E suite exercises a synthetic unlock and checks signed and unsigned image requests. Existing signed download links expire according to S3_PRESIGNED_TTL_SEC.
