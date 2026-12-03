# Local development on Windows

Run from the project root in PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\start-local.ps1
```

The launcher starts the backend and frontend in the background and reuses servers
that already respond on their expected ports. MongoDB must be running first
(the local Windows service is named `MongoDB`).

- App: http://localhost:3000
- API health: http://localhost:8001/api/health
- API documentation: http://localhost:8001/docs
- Demo store: http://localhost:3000/s/amperaa-demo

Use the admin credentials already configured in `backend/.env`. Do not commit
environment files or share their contents.

## Open from a phone on the same Wi-Fi

```powershell
powershell -ExecutionPolicy Bypass -File .\start-local.ps1 -Lan -LocalDatabase
```

`-Lan` binds both servers to `0.0.0.0` and permits login cookies over local HTTP
for this development process. Production cookies remain secure by default.
`-LocalDatabase` uses the existing MongoDB service on this PC without editing
`backend/.env`; omit this switch to use the configured database.

Run `ipconfig` and open `http://<Wi-Fi IPv4 address>:3000` on your phone.
The frontend proxies `/api` to the backend, so phone requests never point to the
phone's own `localhost`. Keep the phone and PC on the same Wi-Fi. Stop any older
localhost-only servers before switching launch modes.

## Configuration

The backend uses `backend/.env`, with local MongoDB on port 27017 and
`CORS_ORIGINS="http://localhost:3000"`. The frontend uses `frontend/.env`, with
`REACT_APP_BACKEND_URL=http://localhost:8001`.

These settings are intentionally blank until credentials are available:

- `SMS_API_KEY`
- `WHATSAPP_TOKEN`
- `RAZORPAY_WEBHOOK_SECRET`
- `RESEND_API_KEY`
- `RAZORPAY_KEY_SECRET`
- `RAZORPAY_KEY_ID`
- `CNAME_TARGET`

The app can start without them. Their associated messaging, email recovery,
Razorpay payment/webhook, and custom-domain configuration features remain
subject to the application's existing configuration checks.

## Dependencies and logs

Python dependencies are installed in `backend/.venv`; frontend dependencies are
in `frontend/node_modules`. Production dependencies are in
`backend/requirements.txt`; tests and quality tools are in
`backend/requirements-dev.txt`. Production packages install from PyPI. Optional AI drafting calls the OpenAI API directly when `OPENAI_API_KEY` and `AI_MODEL` are configured; media uploads use the `R2_*` settings.

To resume the backend installation if necessary:

```powershell
& .\backend\.venv\Scripts\python.exe -m pip install --disable-pip-version-check --no-input -r backend\requirements-dev.txt
```

Launcher logs and process IDs are written under `backend/.cache/logs` and
`frontend/.cache/logs`. Check `backend.err.log` and `frontend.err.log` if startup
fails, and `frontend.out.log` for compilation status.


## QR links and printing

Public links use the frontend browser origin (for example, `http://localhost:3000`),
independently of `REACT_APP_BACKEND_URL`. Dynamic QR images encode `/q/<code>`;
the frontend resolves the permanent code through the API and opens the current
store destination. The production SPA rewrite must serve `/q/*` from `index.html`
(the repository's Vercel configuration already does this).

For backward compatibility with old QR images pointing directly to an API port,
set backend `FRONTEND_URL` to the public frontend origin. In local development,
matching hosts in `CORS_ORIGINS` also supply the frontend origin for old redirects.
New images do not depend on the API port. Re-download and replace printed images
that contain an incorrect hostname/port; changing code cannot alter an image
already printed.

Table codes default to type `table`. Old `store` codes with numbered table labels
(such as `table 9`) and home/menu destinations remain valid table codes without
changing their code values. Other store/review codes cannot authorize food orders.
QR codes have no automatic expiry or temporary authentication token. Explicitly
disabled codes and unavailable businesses remain blocked. Keep the production
domain and code active for long-lived printed materials.

`localhost` QR images open only on the scanning device's own localhost. For phone
tests on Wi-Fi, open the console through the server computer's LAN address before
downloading the QR. Print production QR images from the production domain.
