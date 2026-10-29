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
in `frontend/node_modules`. The existing local requirements copy is
`backend/.cache/requirements-local.txt`. It uses PyPI `litellm==1.80.0` in place
of the original private wheel URL. The repository requirements file is unchanged.

To resume the backend installation if necessary:

```powershell
& .\backend\.venv\Scripts\python.exe -m pip install --disable-pip-version-check --no-input --cache-dir .cache/pip --find-links https://d33sy5i8bnduwe.cloudfront.net/simple/emergentintegrations/ -r backend/.cache/requirements-local.txt
```

Launcher logs and process IDs are written under `backend/.cache/logs` and
`frontend/.cache/logs`. Check `backend.err.log` and `frontend.err.log` if startup
fails, and `frontend.out.log` for compilation status.
