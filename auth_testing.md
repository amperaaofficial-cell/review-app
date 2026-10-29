# Auth testing
- Login: POST /api/auth/login {email,password} → sets access_token & refresh_token httpOnly cookies.
- GET /api/auth/me with cookies returns user (+ stores for store_admin).
- 5 failed attempts per ip+email → 429 for 15 min.
- Passwords hashed with Argon2 (`$argon2id$`).
- Credentials: /app/memory/test_credentials.md
