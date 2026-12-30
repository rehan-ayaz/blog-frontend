# Admin password controls — 24 December 2026

## Scope and status
Implemented in the existing local ContentFlow checkout only. No public website, database schema, production configuration, or unrelated admin feature was changed. Existing password hashing, authentication, permissions, login and refresh token behavior are retained. The original changed files were backed up locally before edits.

## Existing fields
- Admin Login: reusable eye control, advisory strength label, existing credentials can still sign in. Blocking a previously saved weak password would lock the account out, so the new policy applies only to password creation and changes.
- Admin Register: secure generation, copy, reveal, strength display, explicit Medium Allow and submit gating.
- Admin Users → Add / Edit User: same component, including administrator-initiated password reset/change. Empty optional edit retains the original password.
- Forgot password page: existing page has no password input and directs the user to the administrator. No new reset flow was invented.
- Settings / SMTP and API connection key: show/hide control only for external provider-issued credentials. Generating or rejecting a provider-issued secret based on CMS strength would break integrations. Existing API-key generation/copy and Google credential eye controls were kept.
- No generic public form collects passwords.

## Policy
- Weak: rejected on create/update/register, including if a forged Allow flag is submitted.
- Medium: only accepted with explicit boolean Allow in the request. Editing the field resets UI approval.
- Strong: directly accepted; Allow is not rendered.
- Generator: browser Web Crypto, unbiased rejection sampling, shuffled uppercase/lowercase/digits/symbols, default 22 characters. No password is printed or stored by the generator.
- Policy is shared between UI and server. Maximum supported password length remains 128. Existing scrypt verification and hash upgrade logic is unchanged.
- No actual account credential was changed in UI testing. All write tests used disposable local fixture databases.

## Tests
- Backend TypeScript build and frontend type check passed.
- Focused policy/auth/rate limit suite: 13 passed, 0 failed, one opt-in DB fixture skipped.
- Generator property checks: 500 distinct synthetic passwords, all Strong, all four character classes.
- Disposable PostgreSQL user fixture: Weak with forged Allow rejected; Medium without Allow rejected; Medium with Allow and Strong accepted; no-password update preserves prior hash; changed password hashes verified; media/publishing regression passed.
- Disposable Google/reCAPTCHA registration fixture: Weak rejected even with Allow; Medium without Allow rejected; Medium approved accepted; Strong registration and ordinary login verified. 3/3 tests passed.
- Browser: Register and Add User Weak/Medium/Strong states, medium approval reset, generator, enabled Copy, eye toggle verified. Edit User optional blank password retained existing Save eligibility. Login still permits existing credentials. Dark admin modal and 390 px registration layout checked; no horizontal overflow.
- Final full synthetic suite: 219 total, 209 passed, 0 failed, 10 opt-in skipped. Secret-file tests 3/3 passed. Real PostgreSQL authentication fixture 5/5 passed separately. User creation/change and registration DB fixture groups separately passed. Local SMTP and API test-key eye controls were verified in the browser, with no existing secrets revealed and no settings saved.

## Local runtime
Final backend restarted after tests and health OK, PostgreSQL connected; local frontend and registration HTTP 200. Redis was subsequently restored using the official SHA-512-verified, Authenticode-signed Memurai Developer portable runtime on D:. Redis is bound only to 127.0.0.1:6379, PING returned PONG, backend health reported Redis true, and the separate live Redis cache/rate-limit fixture passed 6/6. Restart helper saved in the local runtime folder. No Windows service or firewall rule was added. Remote services were unchanged during that historical check.
